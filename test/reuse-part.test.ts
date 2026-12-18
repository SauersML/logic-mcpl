/** logic_reuse_part: a part that is there already, once more somewhere else. The song's file is what the pretended Logic has in it when it is read. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../src/logic.js';
import { again, changed } from '../src/reuse.js';
import type { SimLogic, SimOptions } from '../src/sim/logic.js';
import type { SavedRegion, SavedSong, SongFiles } from '../src/song-files.js';
import { tickOf } from '../src/timeline.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const BAR = 3840, FOUR = [{ at: 0, time: '4/4' }];
const PATH = '/Music/Logic/Porch.logicx';
const RIFF: [at: number, pitch: number, velocity: number, length: number][] = [[7, 60, 81, 400], [953, 64, 60, 300], [1930, 67, 99, 1500]];

type Tracks = NonNullable<SimOptions['tracks']>;
const keys = (regions = [{ name: 'Verse', bar: 5, bars: 2 }]): Tracks[number] => ({
  name: 'Keys', regions,
  notes: regions.flatMap(({ bar }) => RIFF.map(([at, pitch, velocity, length]) => ({ at: (bar - 1) * BAR + at, pitch, velocity, length }))),
});

/** What its file has of a pretended song, with these beside the notes. */
function savedOf(logic: SimLogic, more: Partial<SavedRegion> = {}): SavedSong {
  const tick = (words: string) => tickOf(FOUR, words.replace(/\D+/g, ' ').trim());
  return { file: 'x', savedBy: 'Logic', others: [], unknown: [], absent: [], wrong: null, tracks: logic.tracks.map(({ name, notes }, i) => ({
    track: i + 1, name, kind: 'instrument',
    regions: logic.regions.regions(i + 1).map((region): SavedRegion => {
      const [at, end] = [tick(region.start), tick(region.end)];
      return { kind: 'notes', at, ticks: end - at, name: region.name, notes: notes.filter((one) => one.at >= at && one.at < end).map((one) => [one.at - at, one.pitch, one.velocity, one.length]), ...more };
    }),
  })) };
}

async function studio(tracks: Tracks = [keys(), 'Strings'], { more = {}, prepare = () => {} }: { more?: Partial<SavedRegion>; prepare?: (logic: SimLogic) => void } = {}) {
  let song: SimLogic;
  const read: string[] = [];
  const files = { read: async (path: string) => { read.push(path); return savedOf(song, more); } } as unknown as SongFiles;
  const songs = { folder: '/Music/Logic', files, shelf: undefined as SimLogic['songs'] | undefined };
  const all = await together('mcp', { tempo: 120, tracks }, undefined, (logic) => { song = logic; songs.shelf = logic.songs; prepare(logic); }, { songs });
  const { logic, ask } = all, own = { tempo: 120, beats: 4, unit: 4, markers: [], tracks: tracks.length };
  logic.songs.put(PATH, { song: own });
  logic.front.project = PATH;
  logic.front.title = 'Porch - Tracks';
  logic.show();
  await logic.clock.pass(5000);
  logic.songs.edited = false;
  await logic.clock.pass(1000);
  return {
    ...all, own, read,
    again: (args: object = {}) => ask('logic_reuse_part', { track: 1, name: 'Keys', bars: '5-6', ...args }),
    lie: (track = 1) => logic.regions.regions(track).map(({ name, start, end }) => `${name}: ${start} to ${end}`).sort((a, b) => Number.parseInt(a.split(': ')[1]!, 10) - Number.parseInt(b.split(': ')[1]!, 10)),
    /** What sounds from this bar on, as in RIFF. */
    from: (bar: number, track = 1) => logic.tracks[track - 1]!.notes.filter(({ at }) => at >= (bar - 1) * BAR).map(({ at, pitch, velocity, length }) => [at - (bar - 1) * BAR, pitch, velocity, length]).sort((a, b) => a[0]! - b[0]!),
  };
}

test('the verse comes again in later bars, to the tick, and the first one stays', async () => {
  const { again, lie, from, read, hangUp } = await studio();
  const said = await again({ to: 9 });
  assert.match(said, /^3 notes are on track 1 "Keys", bars 9-10: one region, "Verse", which opens in the Piano Roll\. They were not played\. Taken from bars 5-6 of track 1 "Keys", as it was saved \d+ s ago\. Whether Logic transposes, loops or mutes that region can't be seen in the file\./);
  assert.deepEqual([lie(), from(9), read], [['Verse: 5 bars to 7 bars', 'Verse: 9 bars to 11 bars'], RIFF, [PATH]]);
  await hangUp();
});

test('several times in a row it is one region, and on another track it can be an octave higher and softer', async () => {
  const { again, lie, from, hangUp } = await studio();
  assert.match(await again({ to: 9, times: 3, toTrack: 2, toName: 'Strings', transpose: 12, louder: -20 }), /^9 notes are on track 2 "Strings", bars 9-14: one region, "Verse", /);
  assert.deepEqual(lie(2), ['Verse: 9 bars to 15 bars']);
  assert.deepEqual(from(9, 2), [0, 2, 4].flatMap((bar) => RIFF.map(([at, pitch, velocity, length]) => [bar * BAR + at, pitch + 12, velocity - 20, length])));
  assert.deepEqual(from(1).length, 3);
  // Without a bar it doubles the part where it is.
  assert.match(await again({ toTrack: 2, toName: 'Strings', bars: '5', asSaved: true }), /^3 notes are on track 2 "Strings", bar 5: /);
  assert.deepEqual(from(5, 2).slice(0, 3), RIFF);
  await hangUp();
});

test('what isn\'t saved can\'t be taken, and that is said before anything is pressed', async () => {
  const { again, ask, logic, lie, hangUp } = await studio();
  const nothing = async (args: object, why: RegExp) => {
    const before = [lie(), lie(2)];
    assert.match(await again(args), why);
    assert.deepEqual([lie(), lie(2)], before);
  };
  logic.songs.edited = true; logic.show(); await logic.clock.pass(1000);
  await nothing({ to: 9 }, /^A part is taken from the song's file, and something in the song isn't saved yet\. Save it first, .* asSaved: true, .*\. Nothing was done\.$/);
  assert.match(await again({ to: 9, asSaved: true }), /^3 notes are on track 1 "Keys", bars 9-10/);
  await ask('logic_save', { name: 'Porch' });
  await logic.clock.pass(3000);
  await nothing({ to: 9 }, /has something in bars 9-10 already: .* Nothing was done\. To add the notes on top of it, call again with onTop: true\.$/);
  await nothing({}, /^Say where bars 5-6 should come again: .* Nothing was done\.$/);
  await nothing({ to: 9, toTrack: 2 }, /^toTrack and toName go together: /);
  await nothing({ to: 9, name: 'Piano' }, /^In the song's file, track 1 is called "Keys", not "Piano"\. Nothing was done\.$/);
  await nothing({ to: 9, track: 7 }, /^In the song's file, track 7 isn't there, not "Keys"\. Nothing was done\.$/);
  await nothing({ to: 20, bars: '1-4' }, /^No notes begin on track 1 "Keys" in bars 1-4\. Nothing was done\.$/);
  await nothing({ to: 20, strength: 50 }, /^strength says how far tighten goes, so it needs tighten\. Nothing was done\.$/);
  await nothing({ to: 20, times: 200 }, /times/);
  await nothing({ to: 20, bars: '5-12', times: 64, song: 'Other' }, /^For a part out of another song, say with toTrack and toName where /);
  await hangUp();
});

test('out of another song, onto a track of this one', async () => {
  const { again, from, read, logic, own, hangUp } = await studio();
  logic.songs.put('/Music/Logic/Old.logicx', { song: { ...own } });
  assert.match(await again({ song: 'Old', to: 1, toTrack: 2, toName: 'Strings' }), /^3 notes are on track 2 "Strings", bars 1-2: .* Taken from bars 5-6 of track 1 "Keys" in "Old", as it was saved /);
  assert.deepEqual([from(1, 2), read], [RIFF, ['/Music/Logic/Old.logicx']]);
  logic.songs.put('/Music/Logic/Waltz.logicx', { song: { ...own, beats: 3 } });
  assert.match(await again({ song: 'Waltz', to: 5, toTrack: 2, toName: 'Strings', asSaved: true }), /^The time signature isn't the same everywhere: bars 5-6 are in 3\/4, and where it should go it is 4\/4\. Nothing was done\.$/);
  await hangUp();
});

test('what nobody can take along is named', async () => {
  const { again, hangUp } = await studio([keys(), 'Strings'], { more: { quantised: true, others: { articulation: 2 }, messages: [[0, 0xb0, 7, 90]] } });
  const said = await again({ to: 9 });
  assert.match(said, / Logic quantizes that region while it plays, and here the notes are as they were played\. tighten puts them on the grid\. Left behind, because nobody can read it yet: 2 x articulation\. It brings its own volume: while Logic plays it, that moves the track's fader\./);
  assert.doesNotMatch(await again({ to: 13, tighten: '1/16' }), /quantizes/);
  await hangUp();
});

test('with nothing but what is open on the Mac today, it goes to a later bar of the same track', async () => {
  const { again, from, lie, offered, hangUp } = await studio([keys(), 'Strings'], { prepare: await onTheMac('') });
  assert.ok(!(await offered()).includes('logic_read_part'), 'it needs no way to read notes in Logic');
  assert.match(await again({ transpose: 12 }), / are another track\. Notes can't be changed where they are from here yet\. Nothing was done\.$/);
  assert.match(await again({ to: 9, times: 2 }), /^6 notes are on track 1 "Keys", bars 9-12: one region, "Verse", /);
  assert.deepEqual([from(9), lie()], [[...RIFF, ...RIFF.map(([at, ...more]) => [at + 2 * BAR, ...more])], ['Verse: 5 bars to 7 bars', 'Verse: 9 bars to 13 bars']]);
  await hangUp();
});

test('an octave higher and softer right where it is: only those bars change, and the pedal stays', async () => {
  const { ask, again, logic, lie, from, hangUp } = await studio(['Keys', 'Strings']);
  await ask('logic_write_part', { track: 1, name: 'Keys', part: '5-7 | C3 E3 G3 E3 | F3 A3 C4+20 _ | C3 |\n5-6 pedal | down |' });
  const before = from(5), pedal = JSON.stringify(logic.tracks[0]!.controls), [old] = lie();
  assert.match(await again({ bars: '6', transpose: 12, louder: -30 }), /^Bar 6 of "Keys" on track 1 "Keys" is written anew: 3 notes went, 3 came, and the other 5 are where they were\. .* As before in this bar, because the part has no line for it: pedal\. /);
  assert.deepEqual(from(5), before.map(([at, pitch, velocity, length]) => (at! >= BAR && at! < 2 * BAR ? [at, pitch! + 12, velocity! - 30, length] : [at, pitch, velocity, length])));
  assert.deepEqual([JSON.stringify(logic.tracks[0]!.controls), lie()], [pedal, [old!.replace('Keys', 'Keys 2')]]);
  assert.match(await again({ bars: '6', tighten: '1/16' }), /^Bar 6 of "Keys 2" /);
  assert.deepEqual(from(6).map(([at]) => at).slice(0, 3), [0, 960, 1920]);
  assert.match(await again({ bars: '6', tighten: '1/16' }), /^Bar 6 on track 1 "Keys" is like that already, to the tick\. Nothing was changed\.$/);
  await hangUp();
});

test('a part of the person\'s is changed where it is only with a yes of its own', async () => {
  const { again, from, lie, hangUp } = await studio();
  assert.match(await again({ transpose: -12 }), /call again with theirs: true\. Nothing was changed\.$/);
  assert.deepEqual([from(5), lie()], [RIFF, ['Verse: 5 bars to 7 bars']]);
  assert.match(await again({ transpose: -12, theirs: true }), /^Bars 5-6 of "Verse" on track 1 "Keys" are written anew: /);
  assert.deepEqual(from(5), RIFF.map(([at, pitch, ...more]) => [at, pitch - 12, ...more]));
  assert.match(await again({ transpose: -12, times: 2 }), /^Without to or toTrack the part is changed where it is, .* Nothing was done\.$/);
  assert.match(await again({ to: 9, theirs: true }), /^theirs is for a part that is changed where it is\. Nothing was done\.$/);
  await hangUp();
});

// --- The notes alone ---

const note = (start: number, pitch = 60, length = 200, velocity = 80): Note => ({ start, pitch, length, velocity });

test('each turn begins with the pedal and the bend as they were at its beginning, and the end lets go', () => {
  const pedal = (at: number, value: number) => ({ at, bytes: [0xb0, 64, value] }), bend = (at: number, high: number) => ({ at, bytes: [0xe0, 0, high] });
  const events = { notes: [note(BAR)], messages: [pedal(100, 127), { at: 200, bytes: [0xc0, 5] }, { at: 300, bytes: [0xb0, 11, 90] }, pedal(BAR + 960, 0), pedal(BAR + 1920, 127), bend(BAR + 2000, 80), pedal(3 * BAR, 0)] };
  assert.deepEqual(again(events, BAR, 2 * BAR, 2).messages, [
    pedal(0, 127), { at: 0, bytes: [0xb0, 11, 90] }, bend(0, 64), pedal(960, 0), pedal(1920, 127), bend(2000, 80),
    pedal(BAR, 127), bend(BAR, 64), pedal(BAR + 960, 0), pedal(BAR + 1920, 127), bend(BAR + 2000, 80),
    pedal(2 * BAR, 0), bend(2 * BAR, 64),
  ]);
});

test('a note just before the bar line is the next bar\'s, and one that rings over the end stops there', () => {
  const events = { notes: [note(BAR - 20, 60), note(BAR + 960, 62, 9000), note(2 * BAR - 15, 64)], messages: [] };
  const once = again(events, BAR, 2 * BAR);
  assert.deepEqual([once.notes, once.early, once.cut], [[note(0, 60), note(960, 62, BAR - 960)], 1, 1]);
  // In the second turn there is room for it before the line.
  assert.deepEqual(again(events, BAR, 2 * BAR, 2).notes.map(({ start }) => start), [0, 960, BAR - 20, BAR + 960]);
});

test('tighter goes to the grid, all of the way or part of it, and never into the bar after the last', () => {
  const at = (notes: Note[], wish: object) => changed(notes, BAR, wish).notes.map(({ start }) => start);
  const played = [note(10), note(468), note(1000), note(3835, 62)];
  assert.deepEqual(at(played, { tighten: '1/16' }), [0, 480, 960, 3600]);
  assert.deepEqual(at(played.slice(0, 3), { tighten: '1/16', strength: 50 }), [5, 474, 980]);
  assert.deepEqual(at([note(330), note(610)], { tighten: '1/8T' }), [320, 640]);
});

test('among other notes one may come early and ring on, and none slips into the next bar', () => {
  const notes = [note(-15), note(1000, 62, 5000), note(3700, 64)];
  assert.deepEqual(changed(notes, BAR, { louder: 1 }, true).notes, notes.map((one) => ({ ...one, velocity: 81 })));
  for (let loosen = 1; loosen <= 120; loosen++) assert.ok(changed(Array(16).fill(note(3700, 64)).map((one, i) => ({ ...one, pitch: i })), BAR, { loosen }, true).notes.every(({ start }) => start <= 3780), `${loosen}`);
});

test('looser is never far off, not twice the same, and for a second call just as before', () => {
  const straight = Array.from({ length: 16 }, (_, i) => note(i * 240)), loose = changed(straight, BAR, { loosen: 12 }).notes;
  const off = loose.map(({ start }, i) => start - i * 240);
  assert.ok(off.every((one) => Math.abs(one) <= 12) && new Set(off).size > 8, off.join());
  assert.deepEqual(changed(straight, BAR, { loosen: 12 }).notes, loose);
});

test('two notes of one pitch never sound at once, and no pitch or velocity leaves MIDI\'s range', () => {
  assert.deepEqual(changed([note(0, 60, 900), note(470, 60, 100, 50), note(480, 60, 300, 90)], BAR, { tighten: '1/8' }).notes, [note(0, 60, 480), note(480, 60, 300, 90)]);
  assert.deepEqual(changed([note(0, 60, 100, 120), note(500, 60, 100, 5)], BAR, { louder: 20 }).notes.map(({ velocity }) => velocity), [127, 25]);
  assert.throws(() => changed([note(0, 120)], BAR, { transpose: 12 }), /^Error: C8 can't go 12 semitones up: MIDI goes from C-2 to G8$/);
});
