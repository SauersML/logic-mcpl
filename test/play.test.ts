import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePart } from '../src/notes.js';
import { playPart, type OnTime } from '../src/play.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';

/** The time display, read as the manual describes it: a place is whole when no more digits come. */
function display(logic: SimLogic): OnTime {
  const digits = Array<number>(10).fill(0);
  const listeners = new Set<Parameters<OnTime>[0]>();
  let forget = () => {};
  logic.wires.surface.onMessage(([status = 0, a = 0, b = 0]) => {
    if (status !== 0xb0 || a < 0x40 || a > 0x49) return;
    digits[a - 0x40] = b & 0x3f;
    const at = logic.clock.now();
    forget();
    forget = logic.clock.after(5, () => tell(at));
  });
  const tell = (at: number) => {
    const text = digits.map((digit) => String.fromCharCode(digit)).reverse().join('');
    const [bar, beat, sixteenth, tick] = [text.slice(0, 3), text.slice(3, 5), text.slice(5, 7), text.slice(7)].map(Number) as [number, number, number, number];
    if (Number.isNaN(bar + beat + sixteenth + tick)) return; // a dialog's kind, not a time
    for (const listener of listeners) listener({ bar, beat, sixteenth, tick }, at);
  };
  return (listener) => (listeners.add(listener), () => void listeners.delete(listener));
}

async function record(text: string, options: SimOptions = {}, meanwhile: (logic: SimLogic, cancel: AbortController) => void = () => {}) {
  const logic = new SimLogic({ tracks: ['Ours'], ...options });
  const onTime = display(logic);
  await logic.clock.pass(300);
  const cancel = new AbortController();
  const part = parsePart(text);
  logic.record();
  meanwhile(logic, cancel);
  const played = playPart(part, logic.wires, onTime, cancel.signal);
  const result = await logic.clock.finish(played.catch((error: Error) => error), 300_000);
  if (logic.state !== 'stopped') logic.stop();
  return { result, part, notes: logic.tracks[0]!.notes };
}

for (const tempo of [61.3, 120, 174]) {
  test(`eight bars land where they are written, at ${tempo} bpm`, async () => {
    const { result, part, notes } = await record('1-8 | A1 A1 [C2 D2 E2] A1-20 . {Am7}:60 _ G1\' |', { tempo });
    assert.ok(!(result instanceof Error), String(result));
    assert.ok(Math.abs(result.bpm - tempo) < 0.2, String(result.bpm));
    const byPlace = [...notes].sort((a, b) => a.at - b.at || a.pitch - b.pitch);
    assert.equal(byPlace.length, part.notes.length);
    // In each chord the order of notes is free.
    part.notes.forEach((want, i) => {
      const got = byPlace.filter((note) => note.pitch === want.pitch && Math.abs(note.at - want.start) <= 4)[0];
      assert.ok(got, `note ${i} at ${want.start}`);
      assert.ok(Math.abs(got.length - want.length) <= 6, `length of note ${i}`);
      assert.equal(got.velocity, want.velocity);
    });
  });
}

test('a part further on waits for its bar', async () => {
  const { result, notes } = await record('5 | C3 . . D3 |');
  assert.ok(!(result instanceof Error), String(result));
  assert.ok(Math.abs(notes[0]!.at - 4 * 3840) <= 4);
});

test('it lets go of everything when something happens', async () => {
  const chord = '1-4 | (C3 E3 G3) _ _ _ |';
  const stopped = await record(chord, {}, (logic) => logic.clock.after(4000, () => logic.stop()));
  assert.match(String(stopped.result), /time display has stopped moving/);

  const waltz = await record(chord, { beatsPerBar: 3 });
  assert.match(String(waltz.result), /the song isn't in 4\/4/);
  const jig = await record('time 6/8\n5 | C3 . . D3 . . |', { beatsPerBar: 3 }); // as long a bar, but the display counts to 3
  assert.match(String(jig.result), /the song isn't in 6\/8/);
  assert.equal(jig.notes.length, 0);

  const cancelled = await record(chord, {}, (logic, cancel) => logic.clock.after(3000, () => cancel.abort()));
  assert.match(String(cancelled.result), /Cancelled/);
  assert.equal(cancelled.notes.length, 3); // all three were let go

  const dialog = await record(chord, {}, (logic) => logic.clock.after(3000, () => logic.openDialog('The disk is full')));
  assert.match(String(dialog.result), /time display has stopped moving/);
});

test('a display that makes no sense is given up on', async () => {
  const logic = new SimLogic({ tracks: ['Ours'] });
  let calls = 0;
  const nonsense: OnTime = (listener) => {
    const again = () => {
      listener({ bar: 1, beat: 1 + (calls++ % 3), sixteenth: 1, tick: 1 }, logic.clock.now());
      logic.clock.after(50, again);
    };
    again();
    return () => {};
  };
  const played = playPart(parsePart('1 | C3 |'), logic.wires, nonsense, new AbortController().signal);
  assert.match(String(await logic.clock.finish(played.catch((error: Error) => error))), /can't be followed|jumped/);
});

test('without a count-in, a part in bar 1 is refused before its first note', async () => {
  const { result, notes } = await record('1 | C3 D3 E3 F3 |', { countIn: 0 });
  assert.match(String(result), /needs a count-in/);
  assert.equal(notes.length, 0);
});

test('in another division than sixteenths it refuses before the first note, and names the setting', async () => {
  for (const division of [8, 12, 24, 32, 48, 64, 96, 128, 192]) {
    for (const time of ['4/4', '3/4']) for (const tempo of [61.3, 100, 120, 150, 174]) {
      const { result, notes } = await record(`time ${time}\n1-2 | C3 |`, { division, tempo, beatsPerBar: Number(time[0]) });
      const what = `1/${division}, ${time} at ${tempo} bpm`;
      // At some tempos two divisions look the same for a beat. 1/16 is never one of them.
      const [, named] = /^Error: Logic's time display counts in (.*), and we can only follow 1\/16\. The division is set in Logic's LCD/.exec(String(result)) ?? [];
      assert.ok(named?.split(' or ').includes(`1/${division}`), `${what}: ${result}`);
      assert.doesNotMatch(named, /1\/16\b/, what);
      assert.equal(notes.length, 0, what);
    }
  }
});

test('in sixteenths it plays at any tempo, also where the display moves in step with them', async () => {
  for (const tempo of [40, 75, 100, 150, 187.5, 240, 300]) for (const time of ['4/4', '3/4']) {
    const { result, notes } = await record(`time ${time}\n1-2 | C3 |`, { tempo, beatsPerBar: Number(time[0]) });
    assert.ok(!(result instanceof Error), `${time} at ${tempo} bpm: ${result}`);
    assert.equal(notes.length, 2);
  }
});

test('a playhead moved during the count-in is not taken for another division', async () => {
  for (const after of [700, 1100, 1500, 1900]) {
    const { result, notes } = await record('1 | C3 D3 E3 F3 |', {}, (logic) => logic.clock.after(after, () => logic.locate(20 * 3840)));
    assert.match(String(result), /^Error: Logic's time jumped to bar 21/, `${after} ms`);
    assert.equal(notes.length, 0);
  }
});

test('a tempo change on the way is told', async () => {
  for (const [to, off] of [[120, 0], [115, 47], [110, 94], [100, 192]] as const) {
    const { result } = await record('1-8 | C3 C3 C3 C3 C3 C3 C3 C3 |', {}, (logic) => logic.clock.after(10_000, () => logic.changeTempo(to)));
    assert.ok(!(result instanceof Error), String(result));
    assert.ok(Math.abs(result.furthest - off) <= 8, `${to} bpm: ${result.furthest}`); // measured from outside, by fader-ferret
  }
});

test('a display without bars and beats is said to be one', async () => {
  const logic = new SimLogic({ tracks: ['Ours'] });
  const played = playPart(parsePart('1 | C3 |'), logic.wires, () => () => {}, new AbortController().signal);
  assert.match(String(await logic.clock.finish(played.catch((error: Error) => error))), /shows no bars, beats and sixteenths that we can read/);
});

test('a display that comes up to 15 ms early or late is still followed, and that is told', async () => {
  for (const tempo of [75, 120, 174]) {
    const logic = new SimLogic({ tracks: ['Ours'], tempo });
    const onTime = display(logic);
    await logic.clock.pass(300);
    logic.record();
    let i = 0;
    const trembling: OnTime = (listener) => onTime((shown, at) => listener(shown, at + 15 * Math.sin(7 * i++)));
    const part = parsePart('1-4 | C3 D3 E3 F3 |');
    const played = await logic.clock.finish(playPart(part, logic.wires, trembling, new AbortController().signal));
    const { notes } = logic.tracks[0]!;
    const off = Math.max(...notes.map((note, n) => Math.abs(note.at - part.notes[n]!.start)));
    assert.ok(notes.length === 16 && off <= played.furthest, `${tempo} bpm: ${off} ticks off, ${played.furthest} told`);
  }
});
