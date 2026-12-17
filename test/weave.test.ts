import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lyingOn, notesOn } from '../src/event-list.js';
import type { Listed, Listing, Lying } from '../src/event-list.js';
import type { Note } from '../src/logic.js';
import { Mixer } from '../src/mixer.js';
import { readMidi } from '../src/midiread.js';
import type { Message } from '../src/midiread.js';
import { parsePart } from '../src/notes.js';
import { heardIn, home, textOf } from '../src/print.js';
import { SimLogic } from '../src/sim/logic.js';
import { takeOut } from '../src/take-out.js';
import type { Taking } from '../src/take-out.js';
import { placeRegion } from '../src/tools/place-part.js';
import type { Placing } from '../src/tools/place-part.js';
import { eventsIn, unlike, weave } from '../src/weave.js';
import type { Events } from '../src/weave.js';
import { atTheDesk } from './at-the-desk.js';

const BAR = 3840, TIME = '4/4';
const at = (bar: number, more = 0) => (bar - 1) * BAR + more;
const note = (start: number, pitch = 60, length = 400, velocity = 90): Note => ({ start, length, pitch, velocity });
const moves = (number: number) => (tick: number, value: number): Message => ({ at: tick, bytes: [0xb0, number, value] });
const pedal = moves(64), swell = moves(11), mod = moves(1);

/** What a region holds that goes from the first of these bars to the end of the last. */
function region(from: number, to: number, notes: Note[], messages: Message[] = [], more: Partial<Listed> = {}): Listed & { region: Lying } {
  return {
    region: { name: 'Piano', start: `${from} bars`, end: `${to + 1} bars`, track: 1, from: at(from), to: at(to + 1) },
    track: { notes, messages, channels: [1] }, left: [], others: {}, hidden: [], lost: [], untold: [], says: [], ...more,
  };
}
const put = (old: Listed & { region: Lying }, fresh: Events | string, from: number, bars: number) => weave(old, typeof fresh === 'string' ? eventsIn(parsePart(fresh)) : fresh, { from, bars, time: TIME, name: 'Piano 2' });
/** What one controller does in the woven region: the bar, the ticks in it, the value. */
const lane = ({ messages }: Events, number: number) => messages.filter(({ bytes }) => bytes[1] === number).map(({ at: tick, bytes }) => `${Math.floor(tick / BAR) + 1}+${tick % BAR}: ${bytes[2]}`);

/** The same numbers in every run. */
function dice(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * below);
  };
}

test('with nothing changed every note and every move is where it was, to the tick', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const roll = dice(seed);
    const notes = Array.from({ length: 60 }, () => note(roll(8 * BAR / 240) * 240 + (roll(3) ? roll(41) - 20 : 0), 40 + roll(40), 60 + roll(3000), 1 + roll(127)))
      .map((one) => ({ ...one, start: Math.max(0, one.start) })).filter((one) => one.start < 8 * BAR).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const messages = [pedal, swell, mod].flatMap((move) => {
      const ticks = [...new Set(Array.from({ length: roll(12) }, () => roll(8 * BAR - 1)))].sort((a, b) => a - b);
      return ticks.map((tick, i) => move(tick, (i * 37) % 128));
    }).sort((a, b) => a.at - b.at);
    const [from, bars] = [1 + roll(8), 1];
    const more = Math.min(bars + roll(4), 9 - from);
    const [start, end] = [at(from), at(from + more)];
    const old = region(1, 8, notes, messages);
    const same = { notes: notes.filter((one) => home(one.start) >= start && home(one.start) < end), messages: messages.filter((one) => one.at >= start && one.at < end) };
    const woven = put(old, same, from, more);
    const what = `seed ${seed}, bars ${from}-${from + more - 1}`;
    assert.deepEqual([woven.notes, woven.went, woven.stayed + woven.came], [notes, same.notes.length, notes.length], what);
    assert.equal(unlike(woven, old, TIME), undefined, what);
    // The same out of the file, which is what Logic gets.
    const [track] = readMidi(woven.bytes).tracks;
    const shift = at(woven.from);
    assert.equal(unlike({ notes: track!.notes.map((one) => ({ ...one, start: one.start + shift })), messages: track!.messages.filter(({ bytes }) => bytes[1] !== 110).map((one) => ({ ...one, at: one.at + shift })) }, old, TIME), undefined, what);
  }
});

test('the same through the text that logic_read_part gives', () => {
  const chords = [1, 2, 3, 4].flatMap((bar) => [note(at(bar), 48, 3840), note(at(bar, 955), 64, 480), note(at(bar, 1920 + 7), 67, 930)]);
  const down = [1, 2, 3, 4].flatMap((bar) => [pedal(at(bar), 127), pedal(at(bar, 3600), 0)]);
  const old = region(1, 4, [...chords, note(at(5) - 6, 72, 900)], down);
  const { text } = textOf(heardIn(old.track, at(2), { from: 2, bars: 2, time: TIME }), {}, 0);
  const woven = put(old, text, 2, 2);
  assert.equal(unlike(woven, old, TIME), undefined, text);
});

test('a note belongs to the bar where a person would write it; what rings in from before stays', () => {
  const old = region(1, 4, [note(at(1), 48, 2 * BAR + 960), note(at(2) - 10, 60), note(at(2, 960), 62, 3 * BAR), note(at(3) - 10, 64), note(at(3, 960), 65)]);
  const woven = put(old, '2 | C5 _ _ _ |', 2, 1);
  assert.deepEqual(woven.notes.map(({ start, pitch }) => [start, pitch]), [[0, 48], [at(2), 84], [at(3) - 10, 64], [at(3, 960), 65]]);
  assert.deepEqual([woven.went, woven.stayed, woven.ringing, woven.came], [2, 3, 1, 1]);
  assert.deepEqual([woven.from, woven.bars, woven.name], [1, 4, 'Piano 2']);
});

test('a controller that the new bars move is afterwards as it was, and all others stay', () => {
  const tones = [note(at(1)), note(at(4))];
  const still = [mod(at(1, 100), 30), mod(at(2, 500), 60)];
  // Down since bar 1, up only in bar 4: the new bar 2 lets it go.
  const held = put(region(1, 4, tones, [pedal(at(1), 127), ...still, pedal(at(4, 960), 0)]), '2 | C4 D4 E4 F4 |\n2 pedal | down _ up _ |', 2, 1);
  assert.deepEqual(lane(held, 64), ['1+0: 127', '2+1920: 0', '3+0: 127', '4+960: 0']);
  assert.deepEqual(lane(held, 1), ['1+100: 30', '2+500: 60']);
  // What moved in the bars that go is what counts after them.
  const moved = put(region(1, 4, tones, [swell(at(1), 40), swell(at(2, 960), 90)]), '2 | C4 D4 E4 F4 |\n2 expression | 20 _ _ _ |', 2, 1);
  assert.deepEqual(lane(moved, 11), ['1+0: 40', '2+0: 20', '3+0: 90']);
  // Nobody had ever moved it: back to where it stands by itself.
  const fresh = put(region(1, 4, tones), '2 | C4 D4 E4 F4 |\n2 expression | 20 _ _ _ |', 2, 1);
  assert.deepEqual(lane(fresh, 11), ['2+0: 20', '3+0: 127']);
  // There is a move right on the next bar line: that is enough.
  const next = put(region(1, 4, tones, [pedal(at(1), 127), pedal(at(3), 0)]), '2 | C4 D4 E4 F4 |\n2 pedal | down _ up _ |', 2, 1);
  assert.deepEqual(lane(next, 64), ['1+0: 127', '2+1920: 0', '3+0: 0']);
  // Pressed a little early for bar 3: it stays there.
  const early = put(region(1, 4, tones, [pedal(at(1), 127), pedal(at(2, 3000), 0), pedal(at(3) - 12, 127)]), '2 | C4 D4 E4 F4 |\n2 pedal | up _ _ _ |', 2, 1);
  assert.deepEqual(lane(early, 64), ['1+0: 127', '2+0: 0', `2+${BAR - 12}: 127`]);
});

test('a value that is said twice stays there twice', () => {
  const twice = [swell(at(1), 80), swell(at(2), 80), swell(at(3), 80)];
  const old = region(1, 4, [note(at(1))], twice);
  assert.deepEqual(put(old, { notes: [], messages: twice.slice(1, 2) }, 2, 1).messages, twice);
});

test('bends stay where they are, and a new one goes only where the wheel goes as far as the text thinks', () => {
  const bend = (tick: number, value: number): Message => ({ at: tick, bytes: [0xe0, 0, value] });
  const [tones, bends] = [[note(at(1)), note(at(2))], [bend(at(1, 960), 96), bend(at(2), 64)]];
  const setsWheel = (semitones: number): Message[] => [[101, 0], [100, 0], [6, semitones], [38, 0], [101, 127], [100, 127]].map(([number, value]) => ({ at: 0, bytes: [0xb0, number!, value!] }));
  // How far the wheel goes is set by several messages at one tick, and only counts in this order.
  const old = region(1, 2, tones, [...setsWheel(12), ...bends]), woven = put(old, '2 | C4 D4 E4 F4 |', 2, 1);
  assert.deepEqual(woven.messages, [...setsWheel(12), ...bends]);
  assert.deepEqual(readMidi(woven.bytes).tracks[0]!.messages.slice(0, 6), setsWheel(12));
  assert.equal(unlike(old.track, old, TIME), undefined);
  const [first, second, ...others] = old.track.messages as [Message, Message, ...Message[]];
  const jumbled = { ...old, track: { ...old.track, messages: [second, ...others.slice(0, 4), first, ...others.slice(4)] } };
  assert.match(unlike(old.track, jumbled, TIME)!, /^its pitch wheel should go 12 and Logic's list says nothing clear about that$/);
  assert.throws(() => put(jumbled, '2 | C4 D4 E4 F4 |', 2, 1), /sets how its instrument works, and Logic's list doesn't show in a clear order how/);
  const slide = '2 | C4 D4 E4 F4 |\n2 bend | 0 ~ 2 0 |';
  assert.throws(() => put(region(1, 2, tones, [...setsWheel(12), ...bends]), slide, 2, 1), /^Error: The region sets its pitch wheel to go 12 semitones each way, and a bend in the text is for one that goes 2\. It would go 6 times as far as it says there$/);
  const { messages } = put(region(1, 2, tones, [...setsWheel(2), ...bends]), slide, 2, 1);
  assert.deepEqual(messages.filter(({ bytes, at: tick }) => bytes[0] === 0xe0 && tick < at(2)), bends.slice(0, 1));
  assert.ok(messages.some(({ bytes }) => bytes[0] === 0xe0 && bytes[2] === 127), 'and it gets to the top');
});

test('until a new line begins, the controller stays as it was', () => {
  const old = region(1, 4, [note(at(1))], [swell(at(1), 80)]);
  const woven = put(old, '2-3 | C4 D4 E4 F4 | C4 D4 E4 F4 |\n3 expression | 20 _ _ _ |', 2, 2);
  assert.deepEqual(lane(woven, 11), ['1+0: 80', '3+0: 20', '4+0: 80']);
  // Nobody had moved it before, and nobody does so now.
  const fresh = put(region(1, 4, [note(at(1))]), '2-3 | C4 D4 E4 F4 | C4 D4 E4 F4 |\n3 expression | 20 _ _ _ |', 2, 2);
  assert.deepEqual(lane(fresh, 11), ['3+0: 20', '4+0: 127']);
});

test('at the end of the region the pedal goes up, and nothing is put back', () => {
  const old = region(1, 2, [note(at(1)), note(at(2))], [pedal(at(1), 127), swell(at(1), 80)]);
  const woven = put(old, '2 | C4 D4 E4 F4 |\n2 pedal | down _ _ _ |\n2 expression | 20 _ _ _ |', 2, 1);
  assert.deepEqual(lane(woven, 64), ['1+0: 127', `2+${BAR - 1}: 0`]);
  assert.deepEqual(lane(woven, 11), ['1+0: 80', '2+0: 20']);
});

test('the region grows as far as the new bars and the last ring go, and no further', () => {
  const longer = put(region(3, 4, [note(at(3))]), '5-6 | C4 D4 E4 F4 | C4 D4 E4 F4 |', 5, 2);
  assert.deepEqual([longer.from, longer.bars], [3, 4]);
  const earlier = put(region(3, 4, [note(at(3))]), '2 | C4 D4 E4 F4 |', 2, 1);
  assert.deepEqual([earlier.from, earlier.bars], [2, 3]);
  const rings = put(region(3, 4, [note(at(3)), note(at(4, 3000), 60, 2000)]), '3 | C4 D4 E4 F4 |', 3, 1);
  assert.deepEqual([rings.from, rings.bars], [3, 3]);
});

test('the silent marks at both ends are put there anew, and not kept in the middle', () => {
  const mark = (tick: number): Message => ({ at: tick, bytes: [0xb0, 110, 0] });
  const woven = put(region(1, 2, [note(at(1, 960))], [mark(0), mark(2 * BAR - 1)]), '3 | C4 D4 E4 . |', 3, 1);
  assert.deepEqual(woven.messages, []);
  const { messages } = readMidi(woven.bytes).tracks[0]!;
  assert.deepEqual(messages.map((one) => [one.at, one.bytes[1]]), [[0, 110], [3 * BAR - 1, 110]]);
});

test('if anything would be lost, nothing is woven, and it says what', () => {
  const tones = [note(at(1)), note(at(2))];
  const cases: [Partial<Listed>, string, RegExp][] = [
    [{ left: ['12 events of the kind "Pitch Bend"'] }, '2 | C4 |', /^Error: The region "Piano" can't be written anew without losing something: there are 12 events of the kind "Pitch Bend" in it, and those can't be read yet$/],
    [{ hidden: ['Controller'] }, '2 | C4 |', /somebody has hidden "Controller" in Logic's Event List/],
    [{ lost: ['1 muted event (bar 1)'] }, '2 | C4 |', /there is 1 muted event \(bar 1\) in it, and a MIDI file can't mute anything$/],
    [{ track: { notes: tones, messages: [], channels: [1, 2] } }, '2 | C4 |', /its notes are on 2 MIDI channels/],
    [{ beyond: 2 }, '2 | C4 |', /: 2 events lie beyond its borders, silent, and those would be gone$/],
    [{}, '2-3 | C4 | D4 |', /^Error: Only bar 2 should change, and the new part has a note in bar 3$/],
  ];
  for (const [more, text, why] of cases) assert.throws(() => put(region(1, 4, tones, [], more), text, 2, 1), why);
  assert.throws(() => put(region(1, 4, tones), { notes: [], messages: [{ at: at(2), bytes: [0xb0, 101, 0] }] }, 2, 1), /how the instrument itself works/);
});

test('what is different is named with its bar', () => {
  const old = region(1, 4, [note(at(1)), note(at(3)), note(at(3))], [pedal(at(2), 127)]);
  const { notes, messages } = old.track;
  assert.equal(unlike({ notes, messages }, old, TIME), undefined);
  assert.equal(unlike({ notes: [...notes.slice(0, 2), note(at(3), 60, 401)], messages }, old, TIME), "1 of 3 ends of notes aren't there as they were written, and 1 are there that weren't, the first in bar 3");
  assert.equal(unlike({ notes: notes.slice(0, 2), messages }, old, TIME), "0 of 2 notes aren't there as they were written, and 1 are there that weren't, the first in bar 3");
  assert.equal(unlike({ notes, messages: [pedal(at(2), 126)] }, old, TIME), "1 of 1 moves of a controller aren't there as they were written, and 1 are there that weren't, the first in bar 2");
  assert.match(unlike({ notes, messages }, { ...old, left: ['1 event of the kind "Pitch Bend"'] }, TIME)!, /can't be compared, because 1 event of the kind "Pitch Bend" can't be read yet/);
});

test('in Logic: read, woven, laid down, read back, compared, and only then the old one goes', async () => {
  const logic = new SimLogic({ tracks: ['Drums', 'Piano'], tempo: 90 });
  logic.imports.folder = '/Music/Logic';
  const { desk } = atTheDesk(logic);
  await logic.clock.pass(1000);
  const { clock } = logic, ui = logic.wires.ui! as Listing & Taking & Placing['ui'];
  const never = new AbortController().signal, busy = () => undefined;
  const mixer = { minds: () => {}, select: async ({ number, name }: { number: number; name?: string }) => { logic.select(logic.tracks[number - 1]!); await new Promise<void>((resolve) => clock.after(300, resolve)); return { after: { number, name }, confirmed: true }; } } as unknown as Pick<Mixer, 'select'>;
  const placing = { ui, desk, mixer, clock, keep: logic.imports.keep, read: async () => new Uint8Array(), lookAt: async () => '' } as unknown as Placing;

  const work = async () => {
    const goal = { number: 2, name: 'Piano' };
    const first = eventsIn(parsePart('1-4 | C3 E3 G3 E3 | F3 A3 C4 A3 | G3 B3 D4 B3 | C3 _ _ _ |\n1-4 pedal | down _ _ up | down _ _ up | down _ _ up | down _ _ _ |'));
    const all = weave(region(1, 4, []), first, { from: 1, bars: 4, time: TIME, name: 'Piano' });
    await placeRegion(all, goal, placing, never);
    const front = await ui.front();
    const [old, ...others] = await lyingOn(ui, front, 2, TIME);
    assert.equal(others.length, 0);
    const listed = await notesOn({ ui, clock }, front, [old!], TIME, busy, never);
    assert.deepEqual([listed.lost, listed.untold], [[], ['whether notes in it are muted', 'whether notes in it have articulations']]); // for a person's region somebody has to say so
    assert.equal(unlike(all, listed, TIME), undefined);

    const woven = weave({ ...listed, region: old! }, eventsIn(parsePart('3 | D4:110 B3 G3 D3 |')), { from: 3, bars: 1, time: TIME, name: 'Piano 2' });
    const { region: laid, under } = await placeRegion(woven, { ...goal, onTop: true }, placing, never);
    assert.deepEqual(under.map(({ name }) => name), ['Piano']);
    const anew = (await lyingOn(ui, await ui.front(), 2, TIME)).find(({ name }) => name === laid.name)!;
    const back = await notesOn({ ui, clock }, front, [anew], TIME, busy, never);
    assert.equal(unlike(woven, back, TIME), undefined);
    await takeOut(old!, { ui, clock }, front, busy, never);
    return back;
  };
  await clock.finish(work(), 600_000);
  assert.deepEqual(logic.regions.regions(2).map(({ name, start, end }) => [name, start, end]), [['Piano 2', '1 bar', '5 bars']]);
  assert.deepEqual(logic.tracks[1]!.notes.map(({ pitch }) => pitch).sort((a, b) => a - b), [60, 60, 62, 64, 64, 65, 67, 67, 69, 69, 71, 72, 74]);
  assert.equal(logic.tracks.length, 2);
});
