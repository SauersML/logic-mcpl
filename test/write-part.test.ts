import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '../src/logic.js';
import { Mixer } from '../src/mixer.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';
import { writePartTool } from '../src/tools/write-part.js';
import { atTheDesk } from './at-the-desk.js';

const BASS = '1-8 | A1 . A1 A1 . G1 . E1 |';

async function setUp(options: SimOptions = {}) {
  const logic = new SimLogic({ tracks: ['Drums', { name: 'Vocals', kind: 'audio' }], ...options });
  const { surface, desk, presses } = atTheDesk(logic);
  await logic.clock.pass(2000);
  const session: Session = { transport: {}, tracks: [], tempo: 120 };
  const cancel = new AbortController();
  const tool = writePartTool(logic.wires, desk, () => session, undefined, new Mixer(surface, desk, logic.wires.ui, logic.clock));
  const write = (part: string, more: object = {}) =>
    logic.clock.finish((async () => String(await tool.run({ part, ...more }, cancel.signal)))().catch((error: Error) => error), 600_000);
  return { logic, desk, presses, write, cancel, notes: () => logic.tracks.map((track) => track.notes.length) };
}

test('eight bars go onto a new track, and the answer says what and where', async () => {
  const { logic, write, notes } = await setUp();
  const answer = await write(BASS);
  assert.match(String(answer), /^Played 40 notes, E1 to A1, into bars 1-8 of the new track 2 "Inst 2", at 120 bpm\. Every track below it has moved down by one\. The playhead is at "9 1 1 \d+" now\. Logic doesn't show us the notes/);
  assert.deepEqual(notes(), [0, 40, 0]);
  assert.equal(logic.state, 'stopped');
  const first = logic.tracks[1]!.notes.slice(0, 5).map((note) => [note.pitch, Math.round(note.at / 10) * 10]);
  assert.deepEqual(first, [[45, 10], [45, 960], [45, 1440], [43, 2400], [40, 3360]]);
});

test('a pad swells, and afterwards its instrument is back at rest, outside the take', async () => {
  const { logic, write } = await setUp();
  const sent: string[] = [];
  const { send } = logic.wires.keys;
  logic.wires.keys.send = (message) => { sent.push(`${logic.state} ${message}`); send(message); };
  const answer = await write('1-4 | {Am7} | {Fmaj7} | {C} | {G} |\n1-4 expression | 30 ~ 110 ~ |\n4 bend | 0 _ ~ -1 |');
  assert.match(String(answer), /^Played 14 notes, C2 to G3, with expression and bend, into bars 1-4 of the new track 2 .* Not every instrument answers to expression or mod\.$/);
  assert.deepEqual(sent.slice(-2), ['stopped 176,11,127', 'stopped 224,0,64']);
  assert.ok(logic.tracks[1]!.controls.length > 500);
  assert.notDeepEqual(logic.tracks[1]!.controls.at(-1)!.bytes, [224, 0, 64]); // the last chord's tail isn't bent back
});

test('nothing is touched if another track would record too, or Logic isn\'t at rest', async () => {
  const cases: [RegExp, SimOptions, (logic: SimLogic) => void][] = [
    [/^Error: Armed: 2 "Vocals"\. The notes would be recorded there too; disarm first\. Nothing was done\./, {}, (logic) => logic.arm(logic.tracks[1]!, true)],
    [/Cycle is on/, {}, (logic) => logic.setCycle(true)],
    [/Logic is running/, {}, (logic) => logic.play()],
    [/hasn't said/, {}, (logic) => logic.openDialog('Save?')],
    [/typing/, {}, (logic) => void (logic.front.typing = true)],
    [/doesn't show these tracks: 2-3\. .*if one of them is armed/, { tracks: ['Drums', { name: 'Kick', noHeader: true }, { name: 'Snare', noHeader: true, armed: true }, 'Bass'] }, () => {}],
  ];
  for (const [message, options, before] of cases) {
    const { logic, presses, write, notes } = await setUp(options);
    before(logic);
    await logic.clock.pass(200);
    assert.match(String(await write(BASS)), message);
    assert.deepEqual([notes().every((count) => count === 0), notes().length, presses], [true, options.tracks?.length ?? 2, []]);
  }
});

test('a closed stack at the end may hide an armed track, so nothing is touched', async () => {
  const { logic, write, notes } = await setUp();
  const ui = logic.wires.ui!;
  const read = ui.tracks.bind(ui);
  ui.tracks = async (seen) => {
    const list = await read(seen);
    return { ...list, shut: [list.tracks.at(-1)!.number] };
  };
  assert.match(String(await write(BASS)), /^Error: Logic's window doesn't show these tracks: \d+ and on\. .*if one of them is armed.*Nothing was done\.$/);
  assert.ok(notes().every((count) => count === 0));
});

/** Something happens after the new track was found, before the last look. */
function later(logic: SimLogic, happens: () => void): void {
  const { front } = logic.wires.ui!;
  let looks = 0;
  logic.wires.ui!.front = async () => {
    if (++looks === 4) {
      happens();
      await new Promise<void>((resolve) => logic.clock.after(500, resolve));
    }
    return front();
  };
}

test('it looks again before the take', async () => {
  const cases: [RegExp, (logic: SimLogic) => void][] = [
    [/^Error: Another track is armed/, (logic) => logic.arm(logic.tracks[0]!, true)],
    [/^Error: Armed: 13 "Take 12"/, (logic) => logic.arm(logic.tracks[12]!, true)], // the desk shows only eight
    [/^Error: It isn't the one selected track/, (logic) => logic.select(logic.tracks[0]!)],
    [/^Error: Another project is in front now/, (logic) => void (logic.front.title = 'Untitled 2 - Tracks')], // never saved, like ours
    [/^Error: Logic's window doesn't show these tracks: 1\./, (logic) => void (logic.tracks[0]!.noHeader = true)],
  ];
  for (const [message, happens] of cases) {
    const { logic, presses, write, notes } = await setUp({ tracks: ['Drums', ...Array.from({ length: 11 }, (_, i) => `Take ${i + 2}`)] });
    later(logic, () => happens(logic));
    const answer = String(await write(BASS));
    assert.match(answer, message);
    assert.match(answer, /The new track 2 "Inst 13" is there and empty; no note was played\.$/);
    assert.ok(notes().every((count) => count === 0));
    assert.ok(!presses.includes(0x5f)); // back to bar 1 at most, but no take
  }
});

test('a new track that arms itself is fine', async () => {
  const { logic, write, notes } = await setUp();
  const add = logic.addTrack.bind(logic);
  logic.addTrack = () => {
    add();
    logic.arm(logic.selected, true);
  };
  assert.match(String(await write('1 | C3 . . . |')), /^Played 1 note, C3, into bar 1 of/);
  assert.deepEqual(notes(), [0, 1, 0]);
});

/** New tracks are armed, and stay so. Whether the real Logic does that is not known yet. */
function armsNewTracks(logic: SimLogic): string[] {
  const add = logic.addTrack.bind(logic);
  logic.addTrack = () => {
    add();
    logic.arm(logic.selected, true);
  };
  const armed: string[] = [];
  const { send } = logic.wires.surface;
  logic.wires.surface.send = (message) => {
    const [status, button = 0, velocity = 0] = message;
    if (status === 0x90 && button < 0x08 && velocity > 0) armed.push(`${button + 1} while ${logic.state}`);
    send(message);
  };
  return armed;
}

test('if Logic leaves our track armed, we disarm it, or the next part would be refused', async () => {
  const { logic, write, notes } = await setUp();
  const pressed = armsNewTracks(logic);
  for (const part of ['1 | C3 . . . |', '1 | D3 . . . |', '1 | E3 . . . |']) assert.match(String(await write(part)), /^Played 1 note.* not chosen by us\.$/);
  assert.deepEqual(notes(), [0, 1, 1, 1, 0]);
  assert.deepEqual(logic.tracks.map((track) => track.armed), [false, false, false, false, false]);
  assert.deepEqual(pressed, ['2 while stopped', '3 while stopped', '4 while stopped']);
});

test('a track that is not armed gets no press', async () => {
  const { logic, write } = await setUp();
  const pressed = armsNewTracks(logic);
  const arm = logic.arm.bind(logic);
  logic.arm = (track) => arm(track, false);
  await write('1 | C3 . . . |');
  assert.deepEqual(pressed, []);
});

test('no press while the light is dark, and none once the client has gone', async () => {
  for (let wait = 0; wait <= 1400; wait += 50) {
    const { logic, surface, disarm } = await armedBass();
    const dark: boolean[] = [];
    const { send } = logic.wires.surface;
    logic.wires.surface.send = (message) => {
      if (message[0] === 0x90 && message[1]! < 8 && message[2]! > 0) dark.push(!surface.armLit(message[1]!));
      send(message);
    };
    await logic.clock.pass(wait);
    assert.equal((await disarm()).confirmed, true);
    assert.deepEqual(dark, [false], `${wait} ms`);
  }
  const { logic, disarm } = await armedBass();
  await assert.rejects(disarm(AbortSignal.abort()), /Cancelled/);
  assert.equal(logic.tracks[1]!.armed, true);
});

async function armedBass() {
  const logic = new SimLogic({ tracks: ['Drums', 'Bass'] });
  const { surface, desk } = atTheDesk(logic);
  const mixer = new Mixer(surface, desk, logic.wires.ui, logic.clock);
  logic.select(logic.tracks[1]!);
  logic.arm(logic.tracks[1]!, true);
  await logic.clock.pass(5000);
  return { logic, surface, disarm: (cancelled?: AbortSignal) => logic.clock.finish(mixer.disarm({ number: 2, name: 'Bass', cancelled })) };
}

test('if it can\'t be disarmed, nothing else is, and the answer says so', async () => {
  const cases: [RegExp, (logic: SimLogic) => void][] = [
    [/^Played 1 note, .* may still be armed, .* someone disarms it: The desk doesn't show that this track is selected, or not whether it is armed\.$/, (logic) => logic.select(logic.tracks[0]!)],
    [/^Played 1 note, .* may still be armed, .*: (Logic is showing a dialog|A dialog is open in Logic: "Save\?")\.$/, (logic) => logic.openDialog('Save?')],
    [/^Played 1 note, .* may still be armed, .*: While Logic plays/, (logic) => logic.play()],
  ];
  for (const [message, happens] of cases) {
    const { logic, desk, write } = await setUp();
    const pressed = armsNewTracks(logic);
    const end = desk.endOurTake.bind(desk);
    desk.endOurTake = async () => {
      const ended = await end();
      happens(logic);
      return ended;
    };
    assert.match(String(await write('1 | C3 . . . |')), message);
    assert.deepEqual([pressed, logic.tracks.map((track) => track.armed)], [[], [false, true, false]]);
  }
});

test('a refusal of the desk after the track was made is never called nothing', async () => {
  for (const step of ['toStart', 'record'] as const) {
    const { logic, desk, write } = await setUp();
    desk[step] = async () => { throw new Error("The desk can't tell yet. Nothing was done."); };
    assert.match(String(await write(BASS)), /^Error: The desk can't tell yet\. The new track 2 "Inst 2" is there and empty; no note was played\.$/);
    assert.equal(logic.state, 'stopped');
  }
});

test('if the last look fails, the answer still tells about the new track', async () => {
  const { logic, desk, write } = await setUp();
  const toStart = desk.toStart.bind(desk);
  desk.toStart = async () => {
    const done = await toStart();
    logic.front.typing = true;
    return done;
  };
  assert.match(String(await write(BASS)), /^Error: Someone is typing in Logic\. The new track 2 "Inst 2" is there and empty; no note was played\.$/);
});

test('nothing waits between the last look at the list and the press', async () => {
  const { logic, desk, write } = await setUp();
  const steps: string[] = [];
  const { tracks } = logic.wires.ui!;
  logic.wires.ui!.tracks = (seen) => (steps.push('list'), tracks(seen));
  for (const step of ['toStart', 'readyToRecord', 'record'] as const) {
    const call = (desk[step] as () => Promise<never>).bind(desk);
    desk[step] = () => (steps.push(step), call());
  }
  await write('1 | C3 . . . |');
  assert.deepEqual(steps.slice(0, steps.indexOf('record') + 1).slice(-4), ['toStart', 'readyToRecord', 'list', 'record']);
});

test('someone who stops our take and starts their own keeps it, without a note of ours', async () => {
  // One that draws at once can show the stop and take it back between two of our looks. What a slow one never shows, nobody can know.
  const [slow, fast] = [{}, { answerMs: 5, apartMs: 0 }];
  const answers: string[] = [];
  for (const [options, at, gap] of [[fast, 12_000, 10], [fast, 12_015, 10], [fast, 12_030, 15], [fast, 12_045, 20], [slow, 12_000, 100], [slow, 12_020, 400]] as const) {
    const { logic, write, notes } = await setUp({ countIn: 0, ...options });
    const drums = logic.tracks[0]!;
    logic.clock.after(at, () => {
      logic.stop();
      logic.select(drums);
      logic.clock.after(gap, () => logic.record());
    });
    answers.push(String(await write('3-8 hat | x x x x x x x x x x x x x x x x |')));
    await logic.clock.pass(1000);
    assert.equal(logic.state, 'recording', `${gap} ms`);
    assert.equal(notes()[0], 0, `${gap} ms`);
    assert.ok(notes()[1]! > 0);
  }
  for (const answer of answers) assert.match(answer, /^Error: The take was stopped, not by us\. The part is not complete: track 2 "Inst 2" holds what was played until then\./);
  assert.ok(answers.some((answer) => answer.endsWith(' Logic is recording, and was left alone: No take of ours is running.')));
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
  assert.match(String(await dialog.write(BASS)), /^Error: Logic no longer shows that it records\..* Logic may still be recording, and was left alone: Logic hasn't said what the transport is doing\.$/);
});

test('if every note was played but our take may go on, that is an error and comes first', async () => {
  const { logic, write, notes } = await setUp();
  const { surface } = logic.wires;
  const { send } = surface;
  surface.send = (message) => { if (logic.state !== 'recording' || message[1] !== 0x5d) send(message); }; // the STOP that ends the take gets lost
  assert.match(String(await write('1 | C3 D3 E3 F3 |')), /^Error: Logic is recording, and was left alone: it didn't show that it stopped\. Played 4 notes, C3 to F3, into bar 1 of the new track 2 "Inst 2"/);
  assert.deepEqual([notes(), logic.state], [[0, 4, 0], 'recording']);
});

test('and a bend that may still be there is told, not sent back into the take', async () => {
  const { logic, write } = await setUp();
  const { surface, keys } = logic.wires;
  const sent: string[] = [];
  const [press, play] = [surface.send, keys.send];
  surface.send = (message) => { if (logic.state !== 'recording' || message[1] !== 0x5d) press(message); };
  keys.send = (message) => { sent.push(String(message)); play(message); };
  assert.match(String(await write('1 | C3 |\n1 bend | 0 _ ~ 2 |\n1 pedal | down |')), /^Error: Logic is recording, and was left alone: it didn't show that it stopped\. The instrument's bend may still be where the part left off\. Played 1 note/);
  assert.deepEqual(sent.filter((message) => !message.startsWith('128')).slice(-2), ['224,127,127', '176,64,0']);
});

test('a tempo change is told, and another division than sixteenths is refused with nothing played', async () => {
  const change = await setUp();
  change.logic.clock.after(12_000, () => change.logic.changeTempo(112));
  assert.match(String(await change.write(BASS)), /^Played 40 notes, .* Logic's time didn't run evenly meanwhile, so notes may be off by up to [78]\d ticks \(a quarter has 960\)\. A tempo change in the song does that\./);

  const triplets = await setUp({ division: 12 });
  assert.match(String(await triplets.write(BASS)), /^Error: Logic's time display counts in 1\/12, and we can only follow 1\/16\. The division is set in Logic's LCD, below the time signature\. The new track 2 "Inst 2" is there and empty; no note was played\.$/);
  assert.deepEqual(triplets.notes(), [0, 0, 0]);
  assert.equal(triplets.logic.state, 'stopped');
});

test('a long wait is asked about first', async () => {
  const { write, notes, presses } = await setUp();
  assert.match(String(await write('33-40 | C2 _ G1 _ |')), /from bar 1 to the end of bar 40, about 80 s\. If that is fine, call again with canWait: true\. Nothing was done/);
  assert.deepEqual([notes(), presses], [[0, 0], []]);
  assert.match(String(await write('33-40 | C2 _ G1 _ |', { canWait: true })), /into bars 33-40/);
  assert.match(String(await write('1 | H3 |')), /"H3" is not a note/);
});
