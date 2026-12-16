import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, lineOf, lineThere, notesThere, placesOf, soundFound, type Line } from '../src/all-there.js';
import { messagesOf } from '../src/curves.js';
import { canList } from '../src/event-list.js';
import type { Note } from '../src/logic.js';
import type { Message } from '../src/midiread.js';
import { parsePart } from '../src/notes.js';
import { together } from './together.js';

const TIME = '7/4';
/** A bar of 7/4 is 6720 ticks. */
const riff = (): Note[] => [[0, 40], [960, 43], [2400, 40], [6720, 47], [7680, 40], [13440, 52]].map(([start, pitch]) => ({ start: start!, length: 480, pitch: pitch!, velocity: 90 }));
const cc = (number: number, ...values: [at: number, value: number][]): Message[] => values.map(([at, value]) => ({ at, bytes: [0xb0, number, value] }));
const bend = (at: number, value: number): Message => ({ at, bytes: [0xe0, (value + 8192) & 127, (value + 8192) >> 7] });

const against = (shown: Note[], meant: Note[] = riff(), { messages = [], wanted = [], others = {}, hidden = [] }: { messages?: Message[]; wanted?: Message[]; others?: Record<string, number>; hidden?: string[] } = {}) => compare({ track: { notes: shown, messages, channels: [1] }, others, hidden }, { notes: meant, messages: wanted }, TIME);
const notes = (shown: Note[], meant?: Note[]) => against(shown, meant)[0]!;

test('the same notes are the same, in whatever order they come', () => {
  assert.deepEqual(notes(riff().reverse()), { what: 'notes', is: 'the same', says: '6, with their lengths and velocities' });
  assert.deepEqual(notes([], []), { what: 'notes', is: 'the same', says: 'none' });
});

test('what is different is named with its place, and only the first few', () => {
  const says = (change: (all: Note[]) => Note[] | void) => {
    const all = riff();
    const found = notes(change(all) ?? all);
    assert.equal(found.is, 'different');
    return found.says;
  };
  assert.equal(says((all) => all.slice(0, -1)), '1 difference in 6 notes: bar 3 E2 is missing');
  assert.equal(says((all) => { all[3]!.pitch = 46; }), '1 difference in 6 notes: bar 2 A#1 instead of B1');
  assert.equal(says((all) => { all[1]!.start += 3; }), '1 difference in 6 notes: bar 1 beat 2 G1 3 ticks too late');
  assert.equal(says((all) => { all[2]!.length = 479; all[2]!.velocity = 64; }), '1 difference in 6 notes: bar 1 beat 3.5 E1 479 ticks long, not 480 and velocity 64, not 90');
  assert.equal(says((all) => [...all, { start: 3840, length: 9, pitch: 70, velocity: 1 }]), '1 difference in 6 notes: bar 1 beat 5 A#3 is too many');
  assert.equal(says((all) => all.map((n) => ({ ...n, velocity: 1 }))), '6 differences in 6 notes: bar 1 E1 velocity 1, not 90, bar 1 beat 2 G1 velocity 1, not 90, bar 1 beat 3.5 E1 velocity 1, not 90, and 3 more');
  assert.equal(says((all) => all.map((n) => ({ ...n, start: n.start + 6720 }))), 'all 6720 ticks too late, otherwise right');
  assert.equal(says((all) => all.slice(1).map((n) => ({ ...n, start: n.start + 2 }))), 'all 2 ticks too late, 1 difference in 6 notes: bar 1 E1 is missing');
  assert.equal(says(() => []), '0 notes in Logic, 6 meant');
});

test('a pedal is the same if it is down and up at the same places, however often that is said', () => {
  const of = (messages: Message[], wanted: Message[]) => against(riff(), riff(), { messages, wanted })[1]!;
  assert.deepEqual(of(cc(64, [0, 0], [960, 127], [1200, 127], [1920, 0]), cc(64, [960, 127], [1920, 0])), { what: 'pedal', is: 'the same', says: '2' });
  assert.deepEqual(of(cc(64, [960, 127]), cc(64, [960, 127], [1920, 0], [2880, 127])), { what: 'pedal', is: 'different', says: 'in 1 place: bar 1 beat 3 127, not 0' });
  assert.deepEqual(of([], cc(64, [960, 127])), { what: 'pedal', is: 'different', says: 'in 1 place: bar 1 beat 2 0, not 127' });
  assert.deepEqual(of(cc(7, [0, 100]), []), { what: 'volume (controller 7)', is: 'different', says: 'in 1 place: bar 1 100, not anything' });
});

test('what cannot be read is unknown, and never the same', () => {
  const wanted = [bend(0, 0), bend(960, 300)];
  assert.deepEqual(against(riff(), riff(), { wanted, others: { 'Pitch Bend': 2 } })[1], { what: 'pitch wheel', is: 'unknown', says: "Logic's list has 2 events that can't be read yet, 2 meant" });
  assert.deepEqual(against(riff(), riff(), { wanted })[1], { what: 'pitch wheel', is: 'different', says: 'none in Logic, 2 meant' });
  assert.equal(against(riff(), riff(), { others: { 'Pitch Bend': 2 } })[1]!.is, 'different');
  assert.deepEqual(against(riff(), riff(), { wanted: cc(64, [0, 127]), hidden: ['Controller'] })[1], { what: 'pedal', is: 'unknown', says: 'somebody has hidden "Controller" in Logic\'s Event List' });
  assert.equal(against(riff(), riff(), { wanted, messages: [bend(0, 0), bend(960, 300)] })[1]!.is, 'the same'); // once they can be read
});

test('a line is looked at before it moves, at each point and in the middle of a ramp', async () => {
  const cutoff: Line = { knob: 'Cutoff', unit: 'Hz', start: 640, points: [[3840, 640], [13440, 2560], [13441, 500], [53760, 600]] };
  assert.deepEqual(placesOf(cutoff).map(({ at, value, bent }) => [at, value, bent]), [[0, 640, undefined], [3840, 640, undefined], [8640, 1600, 1280], [13440, 2560, undefined], [13441, 500, undefined], [53760, 600, undefined]]);
  const drawn = (middle: number, more: Record<number, number> = {}) => lineThere(cutoff, TIME, async (at) => ({ value: more[at] ?? (at === 8640 ? middle : placesOf(cutoff).find((one) => one.at === at)!.value), within: 0.5 }));
  assert.deepEqual(await drawn(1600), { what: '"Cutoff"', is: 'the same', says: 'at 6 places, and straight between them' });
  assert.deepEqual(await drawn(1281), { what: '"Cutoff"', is: 'different', says: 'in 1 of 6 places: bar 2 beat 3 1281 Hz, not 1600 Hz: Logic bends the line between its points' });
  assert.deepEqual(await drawn(1600, { 0: 20, 53760: 700 }), { what: '"Cutoff"', is: 'different', says: 'in 2 of 6 places: bar 1 20 Hz, not 640 Hz, bar 9 700 Hz, not 600 Hz' });
  assert.deepEqual(await lineThere(cutoff, TIME, async (at) => (at ? undefined : { value: 640, within: 0.5 })), { what: '"Cutoff"', is: 'unknown', says: "Logic doesn't show it at bar 1 beat 5" });
  assert.deepEqual(await lineThere(cutoff, TIME, async () => { throw new Error('Someone is typing.'); }), { what: '"Cutoff"', is: 'unknown', says: 'Someone is typing' });
  // Too flat to tell a straight line from a bent one: then that isn't claimed.
  assert.equal((await lineThere({ knob: 'Mix', points: [[0, 50], [960, 51]] }, TIME, async (at) => ({ value: 50 + at / 960, within: 0.5 }))).says, 'at 3 places');
});

test("a sound is the same if every knob says what it should, in the plug-in's own words", () => {
  const meant = { Cutoff: '640 Hz', Wave: 'Saw', Drive: '12 %' };
  const knobs = [{ name: 'Cutoff', shows: '640 Hz' }, { name: 'Wave', shows: 'Saw' }, { name: 'Drive', shows: '12 %' }, { name: 'Volume', shows: '0.0 dB' }];
  assert.deepEqual(soundFound({ knobs, missing: 0 }, meant), { what: 'sound', is: 'the same', says: '3 knobs' });
  assert.deepEqual(soundFound({ knobs, missing: 0 }, { ...meant, Wave: 'Square' }), { what: 'sound', is: 'different', says: '1 of 3 knobs: "Wave" shows "Saw", not "Square"' });
  assert.deepEqual(soundFound({ knobs: knobs.slice(0, 2), missing: 2 }, meant), { what: 'sound', is: 'unknown', says: '2 knobs are right, but 1 of 3 knobs can\'t be read, first "Drive"' });
  assert.equal(soundFound({ knobs, missing: 0 }, undefined).is, 'unknown');
  assert.equal(soundFound('Its window stayed closed.', meant).says, 'Its window stayed closed');
});

test('read out of the pretended Logic, one line for a track', async () => {
  const text = 'time 7/4\n1 | E1 . G1 . E1 . B1 |\n2 | E2 _ _ _ _ _ _ |\n1-2 pedal | down |';
  const part = parsePart(text);
  const track = { notes: part.notes, messages: messagesOf(part) };
  const { logic, hangUp } = await together('mcpl', { tracks: [{ name: 'sub', notes: part.notes.map(({ start, ...rest }) => ({ at: start, ...rest })) }, 'pad'], beatsPerBar: 7 });
  const { ui } = logic.wires;
  assert.ok(canList(ui));
  const look = async (number: number, time = TIME) => notesThere({ ui, clock: logic.clock }, await ui.front(), number, track, time, () => undefined, new AbortController().signal);
  const pass = async <T>(work: Promise<T>) => {
    let over = false;
    void work.finally(() => { over = true; });
    while (!over) await logic.clock.pass(100);
    return work;
  };
  assert.equal(lineOf('sub', await pass(look(1))), '"sub": notes the same (5, with their lengths and velocities); pedal different (in 2 places: bar 1 0, not 127, bar 2 beat 1.09 0, not 127).'); // it is pressed anew in bar 2
  assert.equal(lineOf('pad', (await pass(look(2))).slice(0, 1)), '"pad": notes different (0 notes in Logic, 5 meant).');
  assert.match(lineOf('sub', await pass(look(1, '4/4'))), /^"sub": notes unknown \(.*4\/4.*\); pedal unknown\.$/);
  assert.equal(logic.panes['List Editors'], false);
  await hangUp();
});
