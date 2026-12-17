import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, lineOf, lineThere, linesOf, notesThere, placesOf, soundFound } from '../src/all-there.js';
import type { Lane } from '../src/automation.js';
import { messagesOf } from '../src/curves.js';
import { canList } from '../src/event-list.js';
import type { Note } from '../src/logic.js';
import { takeTrack } from '../src/midi-in.js';
import { eventsOf, fileOf } from '../src/midifile.js';
import type { Message } from '../src/midiread.js';
import { onTheStrip, theKnob } from '../src/movers.js';
import { parsePart } from '../src/notes.js';
import { together } from './together.js';

const TIME = '7/4';
/** A bar of 7/4 is 6720 ticks. */
const riff = (): Note[] => [[0, 40], [960, 43], [2400, 40], [6720, 47], [7680, 40], [13440, 52]].map(([start, pitch]) => ({ start: start!, length: 480, pitch: pitch!, velocity: 90 }));
const cc = (number: number, ...values: [at: number, value: number][]): Message[] => values.map(([at, value]) => ({ at, bytes: [0xb0, number, value] }));
const bend = (at: number, value: number): Message => ({ at, bytes: [0xe0, (value + 8192) & 127, (value + 8192) >> 7] });
/** So a file says how far its pitch wheel goes, and then that nothing is set any more. */
const WHEEL_GOES_12 = [[101, 0], [100, 0], [6, 12], [38, 0], [101, 127], [100, 127]].flatMap(([number, value]) => cc(number!, [0, value!]));

interface Seen { messages?: Message[]; wanted?: Message[]; others?: Record<string, number>; hidden?: string[]; mute?: (Note | Message)[]; untold?: string[]; beyond?: number }
const against = (shown: Note[], meant: Note[] = riff(), { messages = [], wanted = [], others = {}, hidden = [], mute, untold = [], beyond }: Seen = {}) =>
  compare({ track: { notes: shown, messages, channels: [1] }, others, hidden, mute, untold, beyond }, { notes: meant, messages: wanted }, TIME);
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
  assert.equal(says((all) => [...all, { start: 6240, length: 9, pitch: 70, velocity: 1 }]), '1 difference in 6 notes: bar 1 beat 7.5 A#3 is too many', 'the last beat is not the next bar yet');
  assert.equal(says((all) => all.map((n) => ({ ...n, velocity: 1 }))), '6 differences in 6 notes: bar 1 E1 velocity 1, not 90, bar 1 beat 2 G1 velocity 1, not 90, bar 1 beat 3.5 E1 velocity 1, not 90, and 3 more');
  assert.equal(says((all) => all.map((n) => ({ ...n, start: n.start + 6720 }))), 'all 6720 ticks too late, otherwise right');
  assert.equal(says((all) => all.slice(1).map((n) => ({ ...n, start: n.start + 2 }))), 'all 2 ticks too late, 1 difference in 6 notes: bar 1 E1 is missing');
  assert.equal(says(() => []), '0 notes in Logic, 6 meant');
});

test('if a region was drawn shorter, that is said as the reason, and only if something is missing', () => {
  assert.deepEqual(against(riff().slice(0, -1), riff(), { beyond: 1 }), [
    { what: 'notes', is: 'different', says: '1 difference in 6 notes: bar 3 E2 is missing' },
    { what: 'region', is: 'different', says: "1 event lies beyond its borders, where Logic doesn't play it" },
  ]);
  assert.deepEqual(against(riff(), riff(), { beyond: 2 }), [{ what: 'notes', is: 'the same', says: '6, with their lengths and velocities' }]);
});

test('a pedal is the same if it is down and up at the same places, however often that is said', () => {
  const of = (messages: Message[], wanted: Message[]) => against(riff(), riff(), { messages, wanted })[1]!;
  assert.deepEqual(of(cc(64, [0, 0], [960, 127], [1200, 127], [1920, 0]), cc(64, [960, 127], [1920, 0])), { what: 'pedal', is: 'the same', says: '2' });
  assert.deepEqual(of(cc(64, [960, 127]), cc(64, [960, 127], [1920, 0], [2880, 127])), { what: 'pedal', is: 'different', says: 'in 1 place: bar 1 beat 3 127, not 0' });
  assert.deepEqual(of([], cc(64, [960, 127])), { what: 'pedal', is: 'different', says: 'in 1 place: bar 1 beat 2 0, not 127' });
  assert.deepEqual(of(cc(7, [0, 100]), []), { what: 'volume (controller 7)', is: 'different', says: 'in 1 place: bar 1 100, not anything' });
});

test('before the first note only what holds then counts, and not when it was said', () => {
  const late = riff().map((one) => ({ ...one, start: one.start + 6720 }));
  const of = (messages: Message[], wanted: Message[]) => against(late, late, { messages, wanted })[1]!;
  assert.deepEqual(of(cc(11, [6720, 40]), cc(11, [0, 90], [960, 40])), { what: 'expression', is: 'the same', says: '2' });
  assert.deepEqual(of(cc(11, [6720, 41]), cc(11, [0, 90], [960, 40])), { what: 'expression', is: 'different', says: 'in 1 place: bar 2 41, not 40' });
});

test('settings of the instrument count as a whole, and our silent marks mean nothing', () => {
  const of = (messages: Message[]) => against(riff(), riff(), { messages, wanted: WHEEL_GOES_12 })[1]!;
  assert.deepEqual(of([...WHEEL_GOES_12].reverse()), { what: 'settings of the instrument', is: 'the same', says: '6' });
  assert.deepEqual([of([]).says, of([...WHEEL_GOES_12.slice(0, 5), ...cc(100, [0, 1])]).says], ['0 in Logic, 6 meant', '6, but not those that were meant']);
  assert.equal(against(riff(), riff(), { messages: cc(110, [0, 0], [6719, 0]) }).length, 1);
});

test('what cannot be read is unknown, and never the same', () => {
  const wanted = [bend(0, 0), bend(960, 300)];
  assert.deepEqual(against(riff(), riff(), { wanted, others: { 'Pitch Bend': 2 } })[1], { what: 'pitch wheel', is: 'unknown', says: "Logic's list has 2 events that can't be read yet, 2 meant" });
  assert.deepEqual(against(riff(), riff(), { wanted })[1], { what: 'pitch wheel', is: 'different', says: 'none in Logic, 2 meant' });
  assert.equal(against(riff(), riff(), { others: { 'Pitch Bend': 2 } })[1]!.is, 'different');
  assert.deepEqual(against(riff(), riff(), { wanted: cc(64, [0, 127]), hidden: ['Controller'] })[1], { what: 'pedal', is: 'unknown', says: 'somebody has hidden "Controller" in Logic\'s Event List' });
  assert.equal(against(riff(), riff(), { wanted, messages: [bend(0, 0), bend(960, 300)] })[1]!.is, 'the same'); // once they can be read
});

test('hidden notes are unknown, whether some were meant or none', () => {
  const unknown = { what: 'notes', is: 'unknown', says: 'somebody has hidden "Notes" in Logic\'s Event List' };
  for (const [shown, meant] of [[[], riff()], [[], []], [riff(), riff()]] as const) assert.deepEqual(against([...shown], [...meant], { hidden: ['Notes'] }), [unknown]);
});

test('of bends that can be read only in part none is the same, and only one that can be read is wrong', () => {
  const wanted = [bend(0, 0), bend(960, 300), bend(1920, 0), bend(2880, 500)];
  const wheel = (messages: Message[], others: Record<string, number>) => against(riff(), riff(), { wanted, messages, others })[1]!;
  const three = wanted.slice(0, 3), left = "Logic's list has 1 event that can't be read yet, 4 meant";
  assert.deepEqual(wheel(wanted, { 'Pitch Bend': 1 }), { what: 'pitch wheel', is: 'unknown', says: left }, 'all four are right, and there is one more');
  assert.deepEqual(wheel(three, { 'Pitch Bend': 1 }), { what: 'pitch wheel', is: 'unknown', says: left }, 'the one that is missing may be the one that nobody can read');
  assert.deepEqual(wheel(three, { PitchBd: 1 }).is, 'unknown', 'a name that we do not know may be anything');
  assert.deepEqual(wheel([bend(0, 0), bend(960, 301), bend(1920, 0)], { 'Pitch Bend': 1 }), { what: 'pitch wheel', is: 'different', says: `in 1 place: bar 1 beat 2 301, not 300; ${left}` });
  assert.equal(wheel(wanted, { Aftertouch: 1 }).is, 'the same', 'that is something else');
});

test('what was not meant is not passed over because it is hidden or cannot be read', () => {
  assert.deepEqual(against(riff(), riff(), { others: { Aftertouch: 3 } }).slice(1), [{ what: '"Aftertouch"', is: 'different', says: '3 in Logic, none meant' }]);
  assert.deepEqual(against(riff(), riff(), { hidden: ['Controller'] }).slice(1), [{ what: '"Controller"', is: 'unknown', says: 'somebody has hidden "Controller" in Logic\'s Event List' }]);
  const pedal = cc(64, [0, 127], [960, 0]);
  assert.deepEqual(against(riff(), riff(), { wanted: pedal, messages: pedal, hidden: ['Aftertouch'] }).map(({ is }) => is), ['the same', 'the same', 'unknown'], 'a pedal that can be seen is not in doubt');
  assert.equal(against(riff(), riff(), { wanted: pedal, messages: pedal, hidden: ['Controller'] })[1]!.is, 'unknown', 'hidden while a later region was read');
});

test('a muted note is different, with its place, and a muted controller moves nothing', () => {
  const shown = riff();
  assert.deepEqual(against(shown, riff(), { mute: [shown[3]!] })[0], { what: 'notes', is: 'different', says: '1 difference in 6 notes: bar 2 B1 muted' });
  const pedal = cc(64, [960, 127], [1920, 0]);
  assert.deepEqual(against(riff(), riff(), { wanted: cc(64, [960, 127], [1920, 0]), messages: pedal, mute: [pedal[0]!] })[1], { what: 'pedal', is: 'different', says: 'in 1 place: bar 1 beat 2 0, not 127; 1 muted' });
  assert.equal(against(riff(), riff(), { messages: pedal, mute: pedal }).length, 1, 'muted and never meant: nobody hears it');
});

test("what Logic's list doesn't tell is said once, for one track and for a whole song", () => {
  const untold = ['whether notes in it are muted', 'whether notes in it have articulations'];
  const [sub, pad, rest] = [against(riff(), riff(), { untold }), against(riff(), riff(), { untold }), against([], [], { untold })];
  const right = 'notes the same (6, with their lengths and velocities).', end = "Logic's list doesn't tell whether notes in it are muted, or whether notes in it have articulations.";
  assert.equal(lineOf('sub', sub), `"sub": ${right} ${end}`);
  assert.equal(linesOf([['sub', sub], ['pad', pad], ['rest', rest]]), `"sub": ${right}\n"pad": ${right}\n"rest": notes the same (none).\n${end}`);
  assert.equal(lineOf('rest', rest), '"rest": notes the same (none).', 'where there are no notes, none is muted');
});

/** A knob as logic_automate finds it. */
const knob = (name: string, shows: string) => theKnob({ find: async (track, called) => ({ track, plugin: 'Patina', name: called, shows }), set: async () => ({ done: true, shows }) }, 'sub', name);

test('a line is looked at before it moves, at each point and in the middle of a ramp', async () => {
  const points: Lane['points'] = [[0, 640], [3840, 640], [13440, 2560], [13441, 500], [53760, 600]];
  const cutoff: Lane = { knob: 'Cutoff', unit: 'Hz', points }, thing = await knob('Cutoff', '640 Hz'), places = placesOf(points);
  assert.deepEqual(places.map(({ at, value, bent }) => [at, value, bent]), [[0, 640, undefined], [3840, 640, undefined], [8640, 1600, 1280], [13440, 2560, undefined], [13441, 500, undefined], [53760, 600, undefined]]);
  assert.deepEqual(placesOf([[3840, 640]]).map(({ at, value }) => [at, value]), [[0, 640], [3840, 640]]); // it stands there from the beginning
  const drawn = (middle: number, more: Record<number, number> = {}) => lineThere(cutoff, TIME, thing, async (at) => ({ value: more[at] ?? (at === 8640 ? middle : places.find((one) => one.at === at)!.value), within: 0.5 }));
  assert.deepEqual(await drawn(1600), { what: '"Cutoff"', is: 'the same', says: 'at 6 places, and straight between them' });
  assert.deepEqual(await drawn(1281), { what: '"Cutoff"', is: 'different', says: 'in 1 of 6 places: bar 2 beat 3 1.281 kHz, not 1.6 kHz: Logic bends the line between its points' });
  assert.deepEqual(await drawn(1600, { 0: 20, 53760: 700 }), { what: '"Cutoff"', is: 'different', says: 'in 2 of 6 places: bar 1 20 Hz, not 640 Hz, bar 9 700 Hz, not 600 Hz' });
  assert.deepEqual(await lineThere(cutoff, TIME, thing, async (at) => (at ? undefined : { value: 640, within: 0.5 })), { what: '"Cutoff"', is: 'unknown', says: "Logic doesn't show it at bar 1 beat 5" });
  assert.deepEqual(await lineThere(cutoff, TIME, thing, async () => { throw new Error('Someone is typing.'); }), { what: '"Cutoff"', is: 'unknown', says: 'Someone is typing' });
  // Too flat to tell a straight line from a bent one: then that isn't claimed.
  assert.equal((await lineThere({ knob: 'Mix', unit: '%', points: [[0, 50], [960, 51]] }, TIME, await knob('Mix', '50 %'), async (at) => ({ value: 50 + at / 960, within: 0.5 }))).says, 'at 3 places');
});

test('a jump is looked at on both sides, and the answer tells them apart', async () => {
  const points: Lane['points'] = [[0, 640], [3839, 640], [3840, 1200], [13440, 2560]]; // it stands at 640 until bar 1 beat 5
  assert.deepEqual(placesOf(points).map(({ at }) => at), [0, 3839, 3840, 8640, 13440]);
  // As if the point before the jump were missing.
  const glides = async (at: number) => ({ value: Math.round(at < 3840 ? 640 + (560 * at) / 3840 : 1200 + (1360 * (at - 3840)) / 9600), within: 0.5 });
  assert.deepEqual(await lineThere({ knob: 'Cutoff', unit: 'Hz', points }, TIME, await knob('Cutoff', '640 Hz'), glides), { what: '"Cutoff"', is: 'different', says: 'in 1 of 5 places: just before bar 1 beat 5 1.2 kHz, not 640 Hz' });
});

test("a line is compared in the knob's own unit, and a fader's only at its points", async () => {
  const attack: Lane = { knob: 'Attack', unit: 'ms', points: [[0, 120], [3840, 240]] }, thing = await knob('Attack', '120 ms');
  const seconds = (first: number) => async (at: number) => ({ value: at ? 0.12 + (0.12 * at) / 3840 : first, within: 0.0005 }); // as it is read out of "120 ms"
  assert.equal((await lineThere(attack, TIME, thing, seconds(0.12))).says, 'at 3 places, and straight between them');
  assert.equal((await lineThere(attack, TIME, thing, seconds(0.1))).says, 'in 1 of 3 places: bar 1 100 ms, not 120 ms');
  const other = await lineThere({ ...attack, unit: 'Hz' }, TIME, thing, seconds(0.12));
  assert.deepEqual([other.is, /"120 Hz" has another unit/.test(other.says)], ['unknown', true]);
  const fade: Lane = { knob: 'volume', on: 'strip', points: [[0, -80], [3840, -6]] };
  assert.deepEqual(await lineThere(fade, TIME, onTheStrip('volume', {} as never, {} as never), async (at) => ({ value: at ? -6 : -Infinity, within: 0.5 })), { what: '"volume"', is: 'the same', says: 'at 2 places' });
});

test("a sound is the same if every knob says what it should, in the plug-in's own words", () => {
  const meant = { Cutoff: '640 Hz', Wave: 'Saw', Drive: '12 %' };
  const knobs = [{ name: 'Cutoff', shows: '640 Hz' }, { name: 'Wave', shows: 'Saw' }, { name: 'Drive', shows: '12 %' }, { name: 'Volume', shows: '0.0 dB' }];
  assert.deepEqual(soundFound({ knobs, missing: 0 }, meant), { what: 'sound', is: 'the same', says: '3 knobs' });
  assert.deepEqual(soundFound({ knobs, missing: 0 }, { ...meant, Wave: 'Square' }), { what: 'sound', is: 'different', says: '1 of 3 knobs: "Wave" shows "Saw", not "Square"' });
  assert.deepEqual(soundFound({ knobs: knobs.slice(0, 2), missing: 2 }, meant), { what: 'sound', is: 'unknown', says: '2 knobs are right; 1 of 3 knobs can\'t be read, first "Drive"' });
  const fewer = { what: 'sound', is: 'the same as far as this plug-in goes', says: '3 knobs; it doesn\'t have 2 that Patina names: "Tom Level", "Tom Decay"' };
  const more = { ...meant, 'Tom Level': '0 %', 'Tom Decay': '0.2 s' };
  assert.deepEqual(soundFound({ knobs, missing: 0 }, more), fewer);
  assert.match(soundFound({ knobs, missing: 0 }, { ...more, Wave: 'Square' }).says, /^1 of 5 knobs: "Wave" shows "Saw", not "Square"; it doesn't have 2 /);
  assert.equal(soundFound({ knobs, missing: 2 }, more).is, 'unknown', 'two knobs are in the list that nobody can read');
  for (const none of [[], [{ name: 'Gain', shows: '0 dB' }]]) assert.equal(soundFound({ knobs: none, missing: 0 }, meant).is, 'unknown', 'that is no comparison');
  assert.equal(soundFound({ knobs, missing: 0 }, undefined).is, 'unknown');
  assert.equal(soundFound('Its window stayed closed.', meant).says, 'Its window stayed closed');
});

const UNTOLD = "Logic's list doesn't tell whether notes in it are muted, or whether notes in it have articulations.";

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
  const pedal = 'pedal different (in 2 places: bar 1 0, not 127, bar 2 beat 1.09 0, not 127).'; // it is pressed anew in bar 2
  assert.equal(lineOf('sub', await pass(look(1))), `"sub": notes the same (5, with their lengths and velocities); ${pedal} ${UNTOLD}`);
  assert.equal(lineOf('pad', (await pass(look(2))).slice(0, 1)), '"pad": notes different (0 notes in Logic, 5 meant).');
  assert.match(lineOf('sub', await pass(look(1, '4/4'))), /^"sub": notes unknown \(.*4\/4.*\); pedal unknown\.$/);
  logic.regions.muted = [6720];
  assert.equal(lineOf('sub', await pass(look(1))), `"sub": notes different (1 difference in 5 notes: bar 2 E2 muted); ${pedal} Logic's list doesn't tell whether notes in it have articulations.`);
  logic.regions.hidden = ['Notes'];
  assert.match(lineOf('sub', await pass(look(1))), /^"sub": notes unknown \(Somebody has hidden the notes in Logic's Event List\. .*\); pedal unknown\.$/);
  assert.equal(logic.panes['List Editors'], false);
  await hangUp();
});

test('a part out of a MIDI file is the same in Logic, although it begins later there and its pedal is lifted', async () => {
  const notes: Note[] = [{ start: 3849, length: 480, pitch: 69, velocity: 101 }, { start: 4800, length: 960, pitch: 71, velocity: 80 }];
  const messages = [...WHEEL_GOES_12, bend(0, 0), ...cc(11, [0, 22], [4000, 50]), bend(4800, 2048), ...cc(64, [5000, 127]), bend(5280, 0)];
  const song = fileOf({ name: 'lead', events: eventsOf(notes, messages), end: 7680 });
  const { logic, files, ask, hangUp } = await together('mcpl', { tracks: ['pad', 'lead'] });
  logic.show();
  await logic.clock.pass(5000);
  files.set('/clocks/song.mid', song);
  assert.match(await ask('logic_write_part', { from: '/clocks/song.mid', part: 'lead', track: 2, name: 'lead' }), /^2 notes, .* are on track 2 "lead", bar 2: one region/);
  const { ui } = logic.wires;
  assert.ok(canList(ui));
  const found = await logic.clock.finish(notesThere({ ui, clock: logic.clock }, await ui.front(), 2, takeTrack(song, 'lead').track, '4/4', () => undefined, new AbortController().signal), 600_000);
  assert.equal(lineOf('lead', found), '"lead": notes the same (2, with their lengths and velocities); settings of the instrument the same (6); pitch wheel the same (3); expression the same (2); pedal the same (2). ' + UNTOLD);
  await hangUp();
});
