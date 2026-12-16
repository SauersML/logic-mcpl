import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Session, Track } from '../src/logic.js';
import { pitchTracksIn, Unreadable } from '../src/mac/pitch-data.js';
import { timeLineIn } from '../src/mac/project-data.js';
import { shelf } from '../src/mac/shelf.js';
import { pitchNotesTool } from '../src/tools/pitch-notes.js';
import type { PitchDisk } from '../src/tools/pitch-notes.js';
import { together } from './together.js';

// --- A saved song, byte by byte, with singers of our own. Nobody has ever sung this ---

const RATE = 48_000;
const u32 = (...all: number[]) => { const b = Buffer.alloc(all.length * 4); all.forEach((n, i) => b.writeUInt32LE(n >>> 0, i * 4)); return b; };
const END = u32(0xf1, 0x3fffffff, 0, 0);

function piece(tag: string, { kind = 0, number = 0, place = 0 }, ...inside: Buffer[]): Buffer {
  const head = Buffer.alloc(36), body = Buffer.concat(inside);
  head.write([...tag].reverse().join(''), 'latin1');
  head.writeUInt16LE(kind, 6);
  head.writeUInt32LE(number, 10);
  head.writeUInt32LE(place, 18);
  head.writeBigUInt64LE(BigInt(body.length), 28);
  return Buffer.concat([head, body]);
}

function named(size: number, at: number, name: string): Buffer {
  const text = Buffer.from(name), b = Buffer.alloc(size + text.length);
  b.writeUInt16LE(text.length, at);
  text.copy(b, at + 2);
  return b;
}

/** A region from this tick on, counted from bar 1. */
function region(track: number, at: number, recording: number, first = 0x24): Buffer {
  const b = Buffer.alloc(80);
  b[0] = first;
  b.writeUIntLE(34_560 + at, 4, 3);
  b.writeUIntLE(track, 20, 3);
  b[23] = 0x89;
  b.writeUInt32LE(recording, 44);
  return b;
}

/** Start and length in seconds of the recording. */
function note(start: number, length: number, sung: number, { shift = 0, at48 = 0, at64 = 0 } = {}): Buffer {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(start * RATE, 0);
  b[7] = 0xaa;
  b.writeUInt32LE(length * RATE, 16);
  [[shift, 32], [sung, 40], [at48, 48], [at64, 64]].forEach(([value, place]) => b.writeFloatLE(value!, place!));
  return b;
}

/** The region of a recording: from here, for so long, in seconds. */
function recording(number: number, name: string, begin: number, length: number): Buffer {
  const b = named(200, 74, name);
  b.writeBigUInt64LE(BigInt(begin * RATE), 14);
  b.writeBigUInt64LE(BigInt(length * RATE), 22);
  return piece('AuRg', { kind: 0x0b, number }, b);
}

const channel = (number: number, name: string) => piece('Envi', { kind: 0x14, number }, named(200, 158, name));
const track = (place: number, at: number, list = 4) => piece('Trak', { kind: 0x17, number: list, place }, u32(0, 0, at, ...Array<number>(11).fill(0)));
const arrangement = (number: number, ...rows: Buffer[]) => piece('EvSq', { kind: 0x17, number }, ...rows, END);
const tempo = (at: number, bpm: number) => u32(0x60, 38_400 + at, 0, 0, bpm * 10_000, 0, 0, 0);
const signature = (at: number, beats: number, power: number) => u32(0x30, at, power << 24, beats, 0, 0, 0, 0, 0, 0, 0, 0);
const TIME = piece('EvSq', { kind: 1 }, signature(0, 4, 2), signature(38_400 + 2 * 3840, 3, 2), END);
const TEMPO = piece('EvSq', { kind: 3 }, tempo(0, 120), tempo(3840, 60), END);
const song = (...pieces: Buffer[]) => Buffer.concat([Buffer.alloc(24), ...pieces]);

const DESK = [channel(80, 'Nobody'), channel(84, 'Heron'), channel(88, 'Kazoo'), track(0, 80), track(1, 84), track(2, 88)];
const TAKES = [recording(0, 'Heron at dusk', 0, 8), recording(4, 'Heron at dusk.2', 1, 2)];
const HERON = arrangement(4,
  region(1, 0, 0, 0x20),
  region(2, 0, 0), note(0, 0.5, 57), note(1.25, 0.5, 59.69, { shift: 0.31 }), note(3, 1, 64.12, { at48: 0.4 }),
  region(3, 0, 0),
  region(2, 2 * 3840, 4), note(0.25, 0.5, 40), note(1.5, 0.5, 61.8, { shift: -1.8, at64: 0.1 }), note(3.5, 1, 40));
const CHOIR = song(TIME, TEMPO, HERON, ...DESK, ...TAKES);

test('the notes of each track are found, with the recording that they belong to', () => {
  const [nobody, heron, kazoo] = pitchTracksIn(CHOIR);
  assert.deepEqual(nobody, { name: 'Nobody', regions: [] });
  assert.equal(heron!.name, 'Heron');
  assert.deepEqual(heron!.regions.map(({ name, at, begin, length, notes }) => [name, at, begin, length, notes.length]), [['Heron at dusk', 0, 0, 8 * RATE, 3], ['Heron at dusk.2', 7680, RATE, 2 * RATE, 3]]);
  const { sung, shift, ...rest } = heron!.regions[0]!.notes[1]!;
  assert.deepEqual([rest, sung.toFixed(2), shift.toFixed(2)], [{ start: 1.25 * RATE, length: RATE / 2, other: false }, '59.69', '0.31']);
  assert.deepEqual([kazoo!.name, kazoo!.regions[0]!.notes], ['Kazoo', []], 'a mark behind another region is not its own');
  assert.deepEqual(pitchTracksIn(song(TIME, TEMPO, ...DESK)), [], 'a song without any recording');
});

test('a file that looks different is not believed', () => {
  const no = (data: Buffer, why: RegExp) => assert.throws(() => pitchTracksIn(data), (error) => error instanceof Unreadable && why.test(error.message));
  const with_ = (...rows: Buffer[]) => song(...DESK, ...TAKES, arrangement(4, ...rows));
  no(CHOIR.subarray(0, -1), /isn't built the way we know/);
  no(Buffer.concat([CHOIR, Buffer.alloc(40)]), /isn't built/);
  no(Buffer.alloc(24), /isn't built/);
  no(with_(region(2, 0, 0), Buffer.alloc(80, 1)), /something in its arrangement is new/);
  no(with_(region(2, 0, 0), Buffer.alloc(16)), /something in its arrangement is new/);
  no(song(...DESK, ...TAKES, piece('EvSq', { kind: 0x17, number: 4 }, region(2, 0, 0))), /something in its arrangement is new/);
  no(with_(region(2, 0, 8)), /the recording of one of its regions is missing/);
  no(with_(region(9, 0, 0)), /a track that it doesn't have/);
  no(with_(region(2, 0, 0, 0x20), note(0, 1, 60), region(2, 0, 0)), /belongs to no recording/);
  no(with_(region(2, 0, 0), note(0, 1, 200)), /a pitch that can't be/);
  no(with_(region(2, 0, 0), note(0, 1, NaN)), /a pitch that can't be/);
  no(with_(region(2, 0, 0), note(0, 1, 60, { shift: Infinity })), /a pitch that can't be/);
  no(song(...DESK, ...TAKES, HERON, arrangement(8, ...Array.from({ length: 10 }, () => region(2, 0, 0)))), /two arrangements of the same length/);
});

test('a mark without a pitch is no note, and a name that is no text is none', () => {
  const [, heron] = pitchTracksIn(song(...DESK, piece('AuRg', { number: 0 }, named(200, 74, 'x').fill(0xff, 76)), arrangement(4, region(2, 0, 0), note(0, 0, 0))));
  assert.deepEqual(heron!.regions, [{ at: 0, begin: 0, length: 0, notes: [] }]);
});

// --- The tool ---

const CALLED = ['Heron', 'Kazoo'];
const seen = (names: string[], allTracksSeen = true): Session => ({ transport: {}, allTracksSeen, tracks: names.map((name, i): Track => ({ number: i + 1, name })) });

function reader(data: Buffer, { names = CALLED, all = true, rate = RATE as number | undefined, project = '/Music/Logic/Choir.logicx/' as string | null, written = () => 1000 } = {}) {
  const disk: PitchDisk = {
    times: async () => ({ born: 0, written: written() }), now: () => 61_000,
    pitchNotes: async () => ({ tracks: pitchTracksIn(data), line: timeLineIn(data, () => undefined), ...(rate && { rate }) }),
  };
  const tool = pitchNotesTool({ front: async () => ({ project, title: 'Choir - Tracks' }) }, () => seen(names, all), disk);
  return async (args: object) => String(await tool.run({ track: 1, name: 'Heron', ...args }, new AbortController().signal));
}
const SAVED = "From the song's file, saved 60 s ago. What was changed since then isn't in it.";

test('an agent reads what was sung, where, and what somebody has moved', async () => {
  // 120 bpm in bar 1 and 60 from bar 2 on; 4/4, and 3/4 from bar 3 on. The second region begins one second into its recording.
  assert.equal(await reader(CHOIR)({}), [
    'Track 1 "Heron": 4 notes that Flex Pitch has found, 3 of them changed. Bar | beat | what was sung, and what it was moved to.',
    '',
    'Region "Heron at dusk":',
    '1 | 1.00 | A2',
    '1 | 3.50 | C3 -31 cents, moved up 0.31 to C3',
    '2 | 2.00 | E3 +12 cents, something else about it was changed',
    '',
    'Region "Heron at dusk.2":',
    '3 | 1.50 | D3 -20 cents, moved down 1.80 to C3, and something else about it was changed',
    '',
    SAVED,
  ].join('\n'));
});

test('bars choose, and a track without such notes says so', async () => {
  const ask = reader(CHOIR);
  assert.match(await ask({ bars: '2' }), /^Track 1 "Heron": 1 note that Flex Pitch has found in bar 2, 1 of them changed\..*\n\nRegion "Heron at dusk":\n2 \| 2\.00 \| E3 \+12 cents, [^|]*\n\nFrom/);
  assert.equal(await ask({ bars: '8-9' }), `Track 1 "Heron" has no Flex Pitch notes in bars 8-9. In the whole song it has 4. ${SAVED}`);
  assert.equal(await ask({ track: 2, name: 'Kazoo' }), `Track 2 "Kazoo" has no Flex Pitch notes. ${SAVED}`);
  await assert.rejects(ask({ track: 2, name: 'Heron' }), /Track 2 is "Kazoo", not "Heron"/);
  await assert.rejects(ask({ bars: 'the end' }), /can't be read\. Write it like "9-16"/);
});

test('a long song is counted, not told to its end', async () => {
  const many = Array.from({ length: 230 }, (_, i) => note(i / 100, 0.01, 60));
  const said = await reader(song(TIME, TEMPO, ...DESK, ...TAKES, arrangement(4, region(2, 0, 0), ...many)))({});
  assert.match(said, /^Track 1 "Heron": 230 notes that Flex Pitch has found, none of them changed\./);
  assert.equal(said.match(/ \| C3$/gm)!.length, 200);
  assert.match(said, /\n\n30 more aren't shown\. Ask for them with bars\.\nFrom/);
});

test('two tracks with one name are told apart by their order, or not at all', async () => {
  const twins = song(TIME, TEMPO, channel(84, 'Heron'), track(0, 84), track(1, 84), ...TAKES, arrangement(4, region(1, 0, 0), note(0, 1, 60), region(2, 0, 0), note(0, 1, 72)));
  const both = { names: ['Heron', 'Heron'] };
  assert.match(await reader(twins, both)({ track: 1 }), /\| C3\n/);
  assert.match(await reader(twins, both)({ track: 2 }), /\| C4\n/);
  await assert.rejects(reader(twins)({}), /^Error: "Heron" can't be told apart in the song's file: 2 tracks in it have this name, and 1 in Logic\. Nothing was done\.$/);
  await assert.rejects(reader(twins, { ...both, all: false })({}), /not all tracks in Logic have been seen/);
  await assert.rejects(reader(CHOIR, { names: ['Egret'] })({ name: 'Egret' }), /^Error: The song's file has no track called "Egret"\. If it is new or was renamed since the last save, the song has to be saved first\./);
});

test("what isn't known for certain is no answer", async () => {
  await assert.rejects(reader(CHOIR, { project: null })({}), /^Error: The Flex Pitch notes stand in the song's file, and this song has never been saved under a name of its own\. Nothing was done\.$/);
  await assert.rejects(reader(CHOIR.subarray(0, -1))({}), /song's file, and it isn't built the way we know it\. Nothing was done\.$/);
  await assert.rejects(reader(CHOIR, { written: () => 0 })({}), /nobody can tell when that was saved/);
  let writes = 0;
  await assert.rejects(reader(CHOIR, { written: () => ++writes })({}), /Logic was just writing it\. Ask again/);
  await assert.rejects(reader(CHOIR, { rate: undefined })({}), /^Error: Where the Flex Pitch notes are can't be told: the sample rate can't be read/);
  await assert.rejects(reader(song(HERON, ...DESK, ...TAKES))({}), /the tempo and time signature can't be read/);
});

test('the disk gives the notes of the only alternative', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-test-')), 'Choir.logicx'), inside = join(path, 'Alternatives', '000');
  await mkdir(inside, { recursive: true });
  await writeFile(join(inside, 'ProjectData'), CHOIR);
  const { tracks, line, rate } = await shelf.pitchNotes!(path);
  assert.deepEqual(tracks, pitchTracksIn(CHOIR));
  assert.deepEqual([line.times, line.tempos?.length, rate], [[{ at: 0, time: '4/4' }, { at: 7680, time: '3/4' }], 2, undefined]);
  await mkdir(join(path, 'Alternatives', '001'));
  await assert.rejects(shelf.pitchNotes!(path), /several alternatives/);
});

test('it is offered where songs can be read, and only there', async () => {
  const without = await together('mcp');
  assert.ok(!(await without.offered()).includes('logic_pitch_notes'));
  await without.hangUp();
  const { ask, offered, hangUp } = await together('mcp', { tracks: CALLED }, undefined, ({ songs }) => {
    Object.assign(songs, { pitchNotes: async () => ({ tracks: pitchTracksIn(CHOIR), line: timeLineIn(CHOIR, () => undefined), rate: RATE }) });
  });
  assert.ok((await offered()).includes('logic_pitch_notes'));
  assert.match(await ask('logic_pitch_notes', { track: 1, name: 'Heron' }), /this song has never been saved under a name of its own/);
  await hangUp();
});
