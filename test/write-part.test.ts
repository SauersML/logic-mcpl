import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '../src/logic.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';
import { writePartTool } from '../src/tools/write-part.js';
import { simDeck } from './sim-deck.js';

const BASS = '1-8 | A1 . A1 A1 . G1 . E1 |';

async function setUp(options: SimOptions = {}) {
  const logic = new SimLogic({ tracks: ['Drums', { name: 'Vocals', kind: 'audio' }], ...options });
  const deck = simDeck(logic);
  await logic.clock.pass(300);
  const session: Session = { transport: {}, tracks: [], tempo: 120 };
  const cancel = new AbortController();
  const tool = writePartTool(logic.wires, deck, () => session);
  const write = (part: string, more: object = {}) =>
    logic.clock.finish((async () => String(await tool.run({ part, ...more }, cancel.signal)))().catch((error: Error) => error), 600_000);
  return { logic, deck, write, cancel, notes: () => logic.tracks.map((track) => track.notes.length) };
}

test('eight bars go onto a new track, and the answer says what and where', async () => {
  const { logic, write, notes } = await setUp();
  const answer = await write(BASS);
  assert.match(String(answer), /^Played 40 notes, E1 to A1, into bars 1-8 of the new track 2 "Inst 2", at 120 bpm\. The playhead is at "9 1 1 \d+" now\. Logic doesn't show us the notes/);
  assert.deepEqual(notes(), [0, 40, 0]);
  assert.equal(logic.state, 'stopped');
  const first = logic.tracks[1]!.notes.slice(0, 5).map((note) => [note.pitch, Math.round(note.at / 10) * 10]);
  assert.deepEqual(first, [[45, 0], [45, 960], [45, 1440], [43, 2400], [40, 3360]]);
});

test('nothing is touched if another track would record too, or Logic isn\'t at rest', async () => {
  const cases: [RegExp, SimOptions, (logic: SimLogic) => void][] = [
    [/^Error: Armed: 2 "Vocals"\. The notes would be recorded there too; disarm first\. Nothing was done\./, {}, (logic) => logic.arm(logic.tracks[1]!, true)],
    [/Cycle is on/, {}, (logic) => logic.setCycle(true)],
    [/Logic is running/, {}, (logic) => logic.play()],
    [/hasn't said/, {}, (logic) => logic.openDialog('Save?')],
    [/typing/, {}, (logic) => void (logic.front.typing = true)],
  ];
  for (const [message, options, before] of cases) {
    const { logic, deck, write, notes } = await setUp(options);
    before(logic);
    await logic.clock.pass(200);
    assert.match(String(await write(BASS)), message);
    assert.deepEqual([notes(), deck.presses], [[0, 0], []]);
  }
});

test('it looks again before the take', async () => {
  const { logic, deck, write, notes } = await setUp();
  const add = logic.addTrack.bind(logic);
  logic.addTrack = () => {
    add();
    logic.clock.after(400, () => logic.arm(logic.tracks[0]!, true)); // the person arms the drums, after we counted
  };
  const slow = logic.wires.ui!.front;
  let looks = 0;
  logic.wires.ui!.front = async () => {
    if (++looks === 4) await new Promise<void>((resolve) => logic.clock.after(1000, resolve));
    return slow();
  };
  assert.match(String(await write(BASS)), /Armed: 1 "Drums".*The new track 2 "Inst 2" is there and empty; no note was played/);
  assert.deepEqual(notes(), [0, 0, 0]);
  assert.ok(!deck.presses.includes(0x5f)); // back to bar 1, but no take
});

test('a new track that arms itself is fine, one that isn\'t selected is not', async () => {
  const self = await setUp();
  const add = self.logic.addTrack.bind(self.logic);
  self.logic.addTrack = () => {
    add();
    self.logic.arm(self.logic.selected, true);
  };
  assert.match(String(await self.write('1 | C3 . . . |')), /^Played 1 note, C3, into bar 1 of/);
  assert.deepEqual(self.notes(), [0, 1, 0]);

  const lost = await setUp();
  const addThere = lost.logic.addTrack.bind(lost.logic);
  lost.logic.addTrack = () => {
    addThere();
    lost.logic.select(lost.logic.tracks[0]!);
  };
  assert.match(String(await lost.write(BASS)), /isn't the one selected track.*no note was played/);
  assert.deepEqual(lost.notes(), [0, 0, 0]);
});

test('a refusal of the desk after the track was made is never called nothing', async () => {
  for (const step of ['toStart', 'record'] as const) {
    const { logic, deck, write } = await setUp();
    deck[step] = async () => { throw new Error("The desk can't tell yet. Nothing was done."); };
    assert.match(String(await write(BASS)), /^Error: The desk can't tell yet\. The new track 2 "Inst 2" is there and empty; no note was played\.$/);
    assert.equal(logic.state, 'stopped');
  }
});

test('if the last look fails, the answer still tells about the new track', async () => {
  const { logic, deck, write } = await setUp();
  const { toStart } = deck;
  deck.toStart = async () => {
    const done = await toStart();
    logic.front.typing = true;
    return done;
  };
  assert.match(String(await write(BASS)), /^Error: Someone is typing in Logic\. The new track 2 "Inst 2" is there and empty; no note was played\.$/);
});

test('someone who stops our take and starts their own keeps it, without a note of ours', async () => {
  // Once so that we see the stop, once so that it is over again between two of our looks.
  for (const [options, gap, left] of [
    [{}, 100, ''],
    [{ answerMs: 5, apartMs: 0 }, 10, ' Logic is recording, and was left alone: Our take is over.'],
  ] as const) {
    const { logic, write, notes } = await setUp({ countIn: 0, ...options });
    const drums = logic.tracks[0]!;
    logic.clock.after(8000, () => {
      logic.stop();
      logic.select(drums);
      logic.clock.after(gap, () => logic.record());
    });
    assert.equal(String(await write('3-8 hat | x x x x x x x x x x x x x x x x |')), `Error: The take was stopped, not by us. The part is not complete: track 2 "Inst 2" holds what was played until then.${left}`);
    await logic.clock.pass(1000);
    assert.equal(logic.state, 'recording');
    assert.equal(notes()[0], 0);
    assert.ok(notes()[1]! > 0);
  }
});

test('if the take breaks off, it says so, and nothing keeps running', async () => {
  const stopped = await setUp();
  stopped.logic.clock.after(8000, () => stopped.logic.stop());
  assert.match(String(await stopped.write(BASS)), /^Error: The take was stopped, not by us\. The part is not complete: track 2 "Inst 2" holds what was played until then\.$/);

  const cancelled = await setUp();
  cancelled.logic.clock.after(8000, () => cancelled.cancel.abort());
  assert.match(String(await cancelled.write(BASS)), /^Error: Cancelled\. The part is not complete/);
  assert.equal(cancelled.logic.state, 'stopped');

  const dialog = await setUp();
  dialog.logic.clock.after(8000, () => dialog.logic.openDialog('The disk is full'));
  assert.match(String(await dialog.write(BASS)), /^Error: Logic no longer shows that it records\..* Logic may still be recording, and was left alone: it didn't show that it stopped\.$/);
});

test('a long wait is asked about first', async () => {
  const { write, notes, deck } = await setUp();
  assert.match(String(await write('33-40 | C2 _ G1 _ |')), /from bar 1 to the end of bar 40, about 80 s\. If that is fine, call again with canWait: true\. Nothing was done/);
  assert.deepEqual([notes(), deck.presses], [[0, 0], []]);
  assert.match(String(await write('33-40 | C2 _ G1 _ |', { canWait: true })), /into bars 33-40/);
  assert.match(String(await write('1 | H3 |')), /"H3" is not a note/);
});
