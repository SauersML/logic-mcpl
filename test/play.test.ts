import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messagesOf } from '../src/curves.js';
import { parsePart } from '../src/notes.js';
import { playPart, type OnTime } from '../src/play.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';
import type { Clock, MidiWire } from '../src/wires.js';
import { atTheDesk } from './at-the-desk.js';

async function record(text: string, options: SimOptions = {}, meanwhile: (logic: SimLogic, cancel: AbortController) => void = () => {}) {
  const logic = new SimLogic({ tracks: ['Ours'], ...options });
  const { desk } = atTheDesk(logic);
  await logic.clock.pass(300);
  const cancel = new AbortController();
  const part = parsePart(text);
  logic.record();
  meanwhile(logic, cancel);
  const played = playPart(part, logic.wires, (listener) => desk.onTime(listener), () => (cancel.signal.aborted ? 'Cancelled' : undefined));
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
    const late = (5 * tempo * 960) / 60_000; // the first beat of the song, on purpose
    part.notes.forEach((want, i) => {
      const more = want.start === 0 ? late : 0;
      const got = byPlace.filter((note) => note.pitch === want.pitch && Math.abs(note.at - want.start - more) <= 4)[0];
      assert.ok(got, `note ${i} at ${want.start}`);
      assert.ok(Math.abs(got.length - want.length + more) <= 6, `length of note ${i}`);
      assert.equal(got.velocity, want.velocity);
    });
  });
}

test('swells, bends and the pedal land where they are written, each before its note', async () => {
  const logic = new SimLogic({ tracks: ['Ours'] });
  const { desk } = atTheDesk(logic);
  await logic.clock.pass(300);
  const part = parsePart('2-3 | D3 E3 _ _ |\n2-3 bend | 0 _ ~ 2 |\n2-3 expression | 40 ~ 100 ~ |\n2-3 pedal | down |');
  logic.record();
  await logic.clock.finish(playPart(part, logic.wires, (listener) => desk.onTime(listener), () => undefined), 60_000);
  const { controls, notes } = logic.tracks[0]!;
  const want = messagesOf(part);
  assert.equal(controls.length, want.length);
  for (const [i, { at, bytes }] of controls.entries()) {
    assert.deepEqual(bytes, want[i]!.bytes);
    assert.ok(Math.abs(at - 3840 - want[i]!.at) <= 4, `${bytes} at ${at}`);
  }
  assert.equal(notes.length, 4);
});

test('a pedal that is down when something happens comes up again', async () => {
  const sent: string[] = [];
  await record('1-4 | C3 |\n1-4 pedal | down |', {}, (logic, cancel) => {
    const { send } = logic.wires.keys;
    logic.wires.keys.send = (message) => { sent.push(String(message)); send(message); };
    logic.clock.after(3000, () => cancel.abort());
  });
  assert.deepEqual(sent, ['176,64,127', '144,60,90', '128,60,0', '176,64,0']);
});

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
  const played = playPart(parsePart('1 | C3 |'), logic.wires, nonsense, () => undefined);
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
      const [, named = ''] = /^Error: Logic's time display counts in (.*), and we can only follow 1\/16\. The division is set in Logic's LCD/.exec(String(result)) ?? [];
      assert.ok(named.split(' or ').includes(`1/${division}`), `${what}: ${result}`);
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
  const played = playPart(parsePart('1 | C3 |'), logic.wires, () => () => {}, () => undefined);
  assert.match(String(await logic.clock.finish(played.catch((error: Error) => error))), /shows no bars, beats and sixteenths that we can read/);
});

test('a display that comes up to 15 ms early or late is still followed, and that is told', async () => {
  for (const tempo of [75, 120, 174]) {
    const logic = new SimLogic({ tracks: ['Ours'], tempo });
    const { desk } = atTheDesk(logic);
    await logic.clock.pass(300);
    logic.record();
    let i = 0;
    const trembling: OnTime = (listener) => desk.onTime((shown, at) => listener(shown, at + 15 * Math.sin(7 * i++)));
    const part = parsePart('1-4 | C3 D3 E3 F3 |');
    const played = await logic.clock.finish(playPart(part, logic.wires, trembling, () => undefined));
    const { notes } = logic.tracks[0]!;
    assert.equal(notes.length, 16); // not one lost in the count-in
    const off = Math.max(...notes.map((note, n) => Math.abs(note.at - part.notes[n]!.start)));
    assert.ok(off <= played.furthest, `${tempo} bpm: ${off} ticks off, ${played.furthest} told`);
  }
});

test('when this computer is busy, each message still says when it was meant to come', async () => {
  const logic = new SimLogic({ tracks: ['Ours'] });
  const { desk } = atTheDesk(logic);
  await logic.clock.pass(300);
  logic.record();
  const barOne = logic.clock.now() + 2000; // after a bar of count-in at 120 bpm
  let i = 0;
  const busy: Clock = { now: () => logic.clock.now(), after: (ms, run) => logic.clock.after(ms + (i++ % 3) * 20, run) };
  const sent: { at: number; meant?: number }[] = [];
  const keys: MidiWire = { ...logic.wires.keys, send: (_, meant) => sent.push({ at: logic.clock.now(), meant }) };
  const part = parsePart('1-2 | C3 C3 C3 C3 C3 C3 C3 C3 |\n1-2 pedal | down |'); // each ends where the next begins
  const trembling: OnTime = (listener) => desk.onTime((shown, at) => listener(shown, at + Math.sin(7 * i++)));
  const { latestMs } = await logic.clock.finish(playPart(part, { keys, clock: busy }, trembling, () => undefined));
  assert.ok(latestMs > 15, `${latestMs}`);
  const all = [...part.notes.flatMap(({ start, length }) => [start, start + length]), ...messagesOf(part).map(({ at }) => at)];
  const times = all.map((at) => at || 10).sort((a, b) => a - b); // the first beat is 5 ms late on purpose
  assert.equal(sent.length, times.length);
  sent.forEach(({ at, meant }, n) => {
    assert.ok(Math.abs(meant! - barOne - times[n]! / 1.92) < 4, `message ${n}: meant for ${meant! - barOne} ms`);
    assert.ok(meant! <= at, 'never a time in the future');
    assert.ok(n === 0 || meant! >= sent[n - 1]!.meant!, `message ${n} is meant for before the last one`);
  });
});
