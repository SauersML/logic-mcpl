import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canCompare, songComparer } from '../src/compare-song.js';
import type { Seated } from '../src/compare-song.js';
import type { Note } from '../src/logic.js';
import { eventsOf, fileOf } from '../src/midifile.js';
import type { Message } from '../src/midiread.js';
import type { PatinaSong } from '../src/patina-folder.js';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const BAR = 3840, BARS = 8;
const PATH = '/Music/Logic/Clocks.logicx';

interface Part { notes: Note[]; messages: Message[] }
const notes = (count: number, pitch: number): Note[] => Array.from({ length: count }, (_, i) => ({ start: (i * BAR * BARS) / count, length: 960, pitch: pitch + (i % 7), velocity: 80 + i }));
/** The pad has a few notes and hundreds of bends, the others the other way round. All have a note in the last bar, because a region here ends with its last note. */
const PARTS = (): Record<string, Part> => ({
  pad: { notes: notes(8, 48), messages: Array.from({ length: 300 }, (_, i) => ({ at: i * 100, bytes: [0xe0, (i * 7) % 128, 60 + (i % 9)] })) },
  sub: { notes: notes(8, 36), messages: [{ at: 0, bytes: [0xb0, 64, 127] }, { at: BAR * 2, bytes: [0xb0, 64, 0] }] },
  lead: { notes: notes(16, 72), messages: [] },
});

/** One file with a track for each of them. */
function midiOf(parts: Record<string, Part>): Uint8Array {
  const tracks = Object.entries(parts).map(([name, { notes, messages }]) => fileOf({ name, events: eventsOf(notes, messages), end: BAR * BARS }).slice(14));
  return Uint8Array.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length, 960 >> 8, 960 & 255, ...tracks.flatMap((one) => [...one])]);
}

const SOUND = '"cut": its sound file begins at bar 1 and ends at bar 9, as Patina\'s song does.';
const UNTOLD = "Logic's list doesn't tell whether notes in it are muted, or whether notes in it have articulations.";
const END = '\n\nNot compared: what is in the sound files, how knobs, faders and pans stand and move, and the sounds of the plug-ins. Nothing in the song was changed; another region may be selected now. Nobody has listened.';

/** The whole song as it stands in Logic once it is finished. `read`: which regions were read, one after the other. */
async function finished(parts = PARTS()) {
  const meant = { ...parts };
  const all = await together('mcpl', {
    tracks: [
      ...Object.entries(parts).map(([name, part]) => ({ name: `Clocks ${name}`, notes: part.notes.map(({ start: at, ...rest }) => ({ at, ...rest })), controls: part.messages.map(({ at, bytes }) => ({ at, bytes: [...bytes] })) })),
      { name: 'Audio 1', kind: 'audio', regions: [{ name: 'Clocks cut', bar: 1, bars: BARS }] },
    ],
  });
  const { logic } = all, ui = logic.wires.ui;
  logic.front.project = PATH;
  logic.show();
  await logic.clock.pass(5000);
  assert.ok(canCompare(ui));
  const read: string[] = [], meanwhile: { do?: (region: string, from: number) => void } = {}, { events } = ui;
  ui.events = async (seen, piece) => {
    const list = await events(seen, piece);
    if (piece?.most && list) {
      if (piece.from === 0) read.push(list.region.replace('Clocks ', ''));
      meanwhile.do?.(list.region.replace('Clocks ', ''), piece.from);
    }
    return list;
  };
  const common = { volumeDb: 0, pan: 0, leftOut: [] }, plugIn = { type: 'aumu', subtype: 'Ptst', maker: 'Saur', makerName: 'Sauers', name: 'Patina Test' };
  const tracks: PatinaSong['tracks'] = [
    ...Object.keys(parts).map((name) => ({ ...common, name, notes: parts[name]!.notes.length, plugIn, sound: `/clocks/sounds/Clocks ${name}.aupreset`, lanes: [] })),
    { ...common, name: 'cut', audio: '/clocks/audio/cut.wav', title: 'Clocks cut', why: 'sliced' },
  ];
  const song: PatinaSong = { name: 'Clocks', bars: BARS, midi: '/clocks/song.mid', frame: { tempos: [{ at: 0, bpm: 120 }], time: '4/4', markers: [] }, tracks, leftOut: [] };
  const seats = tracks.map((track, i): Seated => ({ track, number: i + 1, name: logic.tracks[i]!.name }));
  const comparing = songComparer({ ui, clock: logic.clock, midi: async () => midiOf(meant) });
  let playing: string | undefined;
  return {
    ...all, comparing, song, seats, meant, meanwhile, read,
    plays: () => { playing = 'Logic is playing'; },
    look: async (canWait = false, cancelled = new AbortController().signal) => logic.clock.finish(comparing.compare(await ui.front(), seats, song, () => playing, cancelled, canWait), 7_200_000),
  };
}

/** Everything that somebody would miss. */
const inside = (logic: SimLogic) => structuredClone([logic.tracks.map(({ name, notes, controls, regions, volumeDb, pan }) => ({ name, notes, controls, regions, volumeDb, pan })), logic.panes, logic.front]);

test('a finished song is as Patina meant it, with a line for each track, and stays as it is', async () => {
  const { logic, look, read, hangUp } = await finished();
  const before = inside(logic);
  assert.equal(await look(), [
    '"Clocks" in Logic, compared with what Patina meant: 4 of 4 tracks as meant.', '',
    '"pad": notes the same (8, with their lengths and velocities); pitch wheel the same (300).',
    '"sub": notes the same (8, with their lengths and velocities); pedal the same (2).',
    '"lead": notes the same (16, with their lengths and velocities).', UNTOLD, SOUND,
  ].join('\n') + END);
  assert.deepEqual(read, ['sub', 'lead', 'pad'], 'the one with hundreds of bends comes last');
  assert.deepEqual(inside(logic), before);
  await hangUp();
});

test('what is different is named, and left as it is', async () => {
  const { logic, look, hangUp } = await finished();
  const [pad, sub, lead, cut] = logic.tracks;
  pad!.controls.splice(150, 1);
  sub!.notes[3]!.at += 20;
  logic.regions.muted = [lead!.notes[7]!.at]; // nothing on the other tracks begins there
  cut!.regions![0]!.bar = 2;
  const before = inside(logic), said = await look();
  assert.match(said, /^"Clocks" in Logic, compared with what Patina meant: 0 of 4 tracks as meant; different: "pad", "sub", "lead", "cut"\.\n/);
  assert.match(said, /\n"pad": notes the same \([^)]*\); pitch wheel different \(in 1 place: bar 4 [^)]*\)\.\n/);
  assert.match(said, /\n"sub": notes different \(1 difference in 8 notes: bar 4 [^)]* 20 ticks too late\); pedal the same \(2\)\.\n/);
  assert.match(said, /\n"lead": notes different \(1 difference in 16 notes: [^)]* muted\)\.\n/);
  assert.match(said, /\n"cut": its sound file begins at bar 2, not at bar 1, and ends at bar 10, and Patina's song at bar 9\.\n/);
  assert.deepEqual(inside(logic), before);
  cut!.regions = [];
  assert.match(await look(), /\n"cut": its sound file isn't on track 4\.\n/);
  await hangUp();
});

test('a region that was drawn shorter is the reason why its end is missing', async () => {
  const { logic, look, hangUp } = await finished();
  logic.tracks[0]!.regions = [{ name: 'Clocks pad', bar: 1, bars: 7 }];
  assert.match(await look(), /\n"pad": notes different \(1 difference in 8 notes: bar 8 C2 is missing\); pitch wheel different \(in \d+ places: [^)]*\); region different \(32 events lie beyond its borders, where Logic doesn't play them\)\.\n/);
  await hangUp();
});

test('a sound file that a person has brought in has only its own name, and counts', async () => {
  const { logic, look, hangUp } = await finished();
  logic.tracks[3]!.regions![0]!.name = 'cut';
  assert.match(await look(), /: 4 of 4 tracks as meant\.\n/);
  await hangUp();
});

test('cancelled in the middle of the pad, it tells the rest, and the next call goes on there', async () => {
  const { look, meanwhile, read, hangUp } = await finished();
  const no = new AbortController();
  meanwhile.do = (region, from) => { if (region === 'pad' && from > 0) no.abort(); };
  const said = await look(false, no.signal);
  assert.match(said, /: 2 of 4 tracks as meant; not compared yet: "pad", "cut"\.\nIt stopped there: the call was cancelled\. The tracks with the fewest events come first\. Call this again, and it goes on from there\.\n\n"sub": notes the same /);
  assert.doesNotMatch(said, /\n"pad"|\n"cut"/);
  assert.deepEqual(read.splice(0), ['sub', 'lead', 'pad']);
  const rest = await look();
  assert.match(rest, /: 4 of 4 tracks as meant\.\n/);
  assert.match(rest, /\nFrom an earlier call: "sub" \([^)]* ago\), "lead" \([^)]* ago\)\. They were not looked at again\.\n/);
  assert.deepEqual(read.splice(0), ['pad']);
  assert.doesNotMatch(await look(), /earlier call/);
  assert.deepEqual(read, ['sub', 'lead', 'pad'], 'once all are compared, it begins anew');
  await hangUp();
});

test('whoever comes while it reads gets Logic back, and hears what was compared so far', async () => {
  for (const [comes, says] of [
    [({ logic }) => { logic.front.typing = true; }, 'Someone is typing in Logic'],
    [({ plays }) => plays(), 'Logic is playing'],
    [({ logic }) => { logic.front.project = '/Music/Logic/Other.logicx'; }, 'another project is in front now'],
  ] as [(song: Awaited<ReturnType<typeof finished>>) => void, string][]) {
    const song = await finished();
    song.meanwhile.do = (region, from) => { if (region === 'lead' && from === 0) comes(song); };
    const said = await song.look();
    assert.match(said, new RegExp(`: \\d of 4 tracks as meant; not compared yet: [^\\n]*"pad", [^\\n]*"cut"\\.\\nIt stopped there: ${says}\\. `), says);
    assert.match(said, /\n"sub": notes the same /);
    assert.ok(!song.read.includes('pad'), says);
    await song.hangUp();
  }
});

test('what was laid out again, or written anew by Patina, is compared again', async () => {
  const { look, comparing, meant, meanwhile, read, hangUp } = await finished();
  const upTo = async (last: string) => {
    const no = new AbortController();
    meanwhile.do = (region) => { if (region === last) no.abort(); };
    await look(false, no.signal);
    meanwhile.do = undefined;
    return read.splice(0);
  };
  assert.deepEqual(await upTo('pad'), ['sub', 'lead', 'pad']);
  comparing.forget(`${PATH}/`, 'sub');
  assert.deepEqual(await upTo('pad'), ['sub', 'pad']);
  meant.lead = { ...meant.lead!, notes: meant.lead!.notes.slice(1) };
  const said = await look();
  assert.deepEqual(read.splice(0), ['lead', 'pad']);
  assert.match(said, /; different: "lead"\.\n/);
  assert.deepEqual(await upTo('pad'), ['sub', 'lead', 'pad']);
  comparing.forget(PATH);
  assert.deepEqual(await upTo('pad'), ['sub', 'lead', 'pad']);
  await hangUp();
});

test('it says first if it takes long, learns how long that is, and ends a call before the host does', async () => {
  const parts = PARTS();
  parts.lead!.messages = Array.from({ length: 250 }, (_, i) => ({ at: i * 100, bytes: [0xb0, 11, i % 128] }));
  const { logic, look, read, hangUp } = await finished(parts);
  logic.regions.rowMs = 3000; // sixty times as long as we think
  const said = await look();
  assert.match(said, /not compared yet: "pad", "cut"\.\nIt stopped there: one call shouldn't take longer than about 13 minutes\. /);
  assert.deepEqual(read.splice(0), ['sub', 'lead']);
  assert.match(await look(), /^"Clocks" wasn't compared yet: that takes about 1\d minutes, and nobody can use Logic all that time\. .* call again with canWait: true\. Nothing was changed\.$/);
  assert.deepEqual(read, []);
  assert.match(await look(true), /: 4 of 4 tracks as meant\.\n/);
  await hangUp();
});

test('what cannot be told is never as meant, and is looked at again', async () => {
  const { logic, look, read, meant, hangUp } = await finished();
  logic.regions.hidden = ['Notes'];
  assert.match(await look(), /: 1 of 4 tracks as meant; can't be told: "pad", "sub", "lead"\.\n/);
  read.length = 0;
  logic.regions.hidden = [];
  delete meant.sub;
  const said = await look();
  assert.match(said, /: 3 of 4 tracks as meant; can't be told: "sub"\.\n/);
  assert.match(said, /\n"sub": notes unknown \(The file has no track with notes called "sub"\. With notes it has: "pad", "lead"\)\.\n/);
  assert.deepEqual(read, ['lead', 'pad']);
  await hangUp();
});
