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

function piece(tag: string, { kind = 0, number = 0, part = 0, place = 0 }, ...inside: Buffer[]): Buffer {
  const head = Buffer.alloc(36), body = Buffer.concat(inside);
  head.write([...tag].reverse().join(''), 'latin1');
  head.writeUInt16LE(kind, 6);
  head.writeUInt32LE(number, 10);
  head.writeUInt32LE(part, 14);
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

/** A region from this tick on, counted from bar 1. It plays this part of a recording. */
function region(track: number, at: number, recording: number, { part = 0, first = 0x24 } = {}): Buffer {
  const b = Buffer.alloc(80);
  b[0] = first;
  b.writeUIntLE(34_560 + at, 4, 3);
  b.writeUIntLE(track, 20, 3);
  b[23] = 0x89;
  b.writeUInt32LE(part, 40);
  b.writeUInt32LE(recording, 44);
  return b;
}

/** Start and length in seconds, counted from the start of the region. */
function note(start: number, length: number, sung: number, { shift = 0, ...others }: { shift?: number; [at: number]: number } = {}): Buffer {
  const b = Buffer.alloc(80);
  b.writeInt32LE(Math.round(start * RATE), 0);
  b[7] = 0xaa;
  b.writeUInt32LE(Math.round(length * RATE), 16);
  b.writeFloatLE(shift, 32);
  b.writeFloatLE(sung, 40);
  for (const [at, value] of Object.entries(others)) b.writeFloatLE(value, Number(at));
  return b;
}

/** One part of a recording, so many seconds long. */
function recording(number: number, part: number, name: string, length: number): Buffer {
  const b = named(200, 74, name);
  b.writeBigUInt64LE(BigInt(length * RATE), 22);
  return piece('AuRg', { kind: 0x0b, number, part }, b);
}

const channel = (number: number, name: string) => piece('Envi', { kind: 0x14, number }, named(200, 158, name));
const track = (place: number, at: number, list = 4) => piece('Trak', { kind: 0x17, number: list, place }, u32(0, 0, at, ...Array<number>(11).fill(0)));
const arrangement = (number: number, ...rows: Buffer[]) => piece('EvSq', { kind: 0x17, number }, ...rows, END);
const tempo = (at: number, bpm: number) => u32(0x60, 38_400 + at, 0, 0, bpm * 10_000, 0, 0, 0);
const signature = (at: number, beats: number, power: number) => u32(0x30, at, power << 24, beats, 0, 0, 0, 0, 0, 0, 0, 0);
const TIME = piece('EvSq', { kind: 1 }, signature(0, 4, 2), signature(38_400 + 2 * 3840, 3, 2), END);
const tempos = (...all: Buffer[]) => piece('EvSq', { kind: 3 }, ...all, END);
const STEADY = tempos(tempo(0, 120));
/** What says where bar 1 is: the end of the song and the length of its arrangement. It begins so many ticks before bar 1. */
function frame(before = 0): Buffer[] {
  const [whole, head, long] = [Buffer.alloc(400), named(100, 16, 'Choir'), 40 * 3840];
  whole.writeUInt32LE(38_400 + long, 384);
  head.writeUInt32LE(long + before, 78 + 6);
  return [piece('Song', {}, whole), piece('MSeq', { kind: 0x17, number: 4 }, head)];
}
const file = (...pieces: Buffer[]) => Buffer.concat([Buffer.alloc(24), ...pieces]);
const song = (...pieces: Buffer[]) => file(...frame(), ...pieces);

const DESK = [channel(80, 'Nobody'), channel(84, 'Heron'), channel(88, 'Kazoo'), track(0, 80), track(1, 84), track(2, 88)];
const TAKES = [recording(4, 0, 'Heron at dusk', 8), recording(4, 1, 'Heron at dusk.2', 2), recording(0, 1, 'Kazoo at noon', 5), recording(0, 0, 'Kazoo at noon', 5)];
const HERON = arrangement(4,
  region(1, 0, 0, { first: 0x20 }),
  region(2, 0, 4), note(0, 0.5, 57), note(1.25, 0.5, 59.69, { shift: 0.31 }), note(3, 1, 64.12, { 48: 0.4 }),
  region(3, 0, 0),
  region(2, 2 * 3840, 4, { part: 1 }), note(-0.75, 0.5, 40), note(-0.25, 0.5, 52, { 76: 1 }), note(0.5, 0.5, 61.8, { shift: -1.8, 64: 0.1 }), note(2.5, 1, 40));
const CHOIR = song(TIME, STEADY, HERON, ...DESK, ...TAKES);

test('the notes of each track are found, with the recording that they belong to', () => {
  const [nobody, heron, kazoo] = pitchTracksIn(CHOIR);
  assert.deepEqual(nobody, { name: 'Nobody', regions: [] });
  assert.equal(heron!.name, 'Heron');
  assert.deepEqual(heron!.regions.map(({ name, at, length, notes }) => [name, at, length, notes.map(({ start }) => start / RATE)]), [['Heron at dusk', 0, 8 * RATE, [0, 1.25, 3]], ['Heron at dusk.2', 7680, 2 * RATE, [-0.75, -0.25, 0.5, 2.5]]]);
  const { sung, shift, ...rest } = heron!.regions[0]!.notes[1]!;
  assert.deepEqual([rest, sung.toFixed(2), shift.toFixed(2)], [{ start: 1.25 * RATE, length: RATE / 2, other: false }, '59.69', '0.31']);
  assert.deepEqual([kazoo!.name, kazoo!.regions[0]!.notes], ['Kazoo', []], 'a mark behind another region is not its own');
  assert.deepEqual(pitchTracksIn(song(TIME, STEADY, ...DESK)), [], 'a song without any recording');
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
  no(with_(region(2, 0, 4, { part: 2 })), /the recording of one of its regions is missing/);
  no(song(...DESK, ...TAKES, recording(4, 1, 'Heron at dusk.2', 3), HERON), /two pieces of its recordings have the same number/);
  no(with_(region(9, 0, 0)), /a track that it doesn't have/);
  no(with_(region(2, 0, 0, { first: 0x20 }), note(0, 1, 60), region(2, 0, 0)), /belongs to no recording/);
  no(with_(region(2, 0, 0), note(0, 1, 200)), /a pitch that can't be/);
  no(with_(region(2, 0, 0), note(0, 1, NaN)), /a pitch that can't be/);
  no(with_(region(2, 0, 0), note(0, 1, 60, { shift: Infinity })), /a pitch that can't be/);
  no(song(...DESK, ...TAKES, HERON, arrangement(8, ...Array.from({ length: 11 }, () => region(2, 0, 0)))), /two arrangements of the same length/);
});

test('a track has no name if two channels share its number', () => {
  assert.equal(pitchTracksIn(song(HERON, ...DESK, channel(84, 'Egret'), ...TAKES))[1]!.name, undefined);
});

test('a note says whether something about it was changed besides its pitch', () => {
  const others = [28, 48, 64, 76, 44].map((at) => note(0, 1, 60, { [at]: 0.5 }));
  const [, heron] = pitchTracksIn(song(...DESK, ...TAKES, arrangement(4, region(2, 0, 0), ...others, note(0, 1, 60, { shift: 1 }))));
  assert.deepEqual(heron!.regions[0]!.notes.map(({ other }) => other), [true, true, true, true, false, false]);
});

test('a mark without a pitch is no note, and a name that is no text is none', () => {
  const [, heron] = pitchTracksIn(song(...DESK, piece('AuRg', { number: 0 }, named(200, 74, 'x').fill(0xff, 76)), arrangement(4, region(2, 0, 0), note(0, 0, 0))));
  assert.deepEqual(heron!.regions, [{ at: 0, length: 0, notes: [] }]);
});

// --- The tool ---

const CALLED = ['Heron', 'Kazoo'];
const seen = (names: string[], allTracksSeen = true): Session => ({ transport: {}, allTracksSeen, tracks: names.map((name, i): Track => ({ number: i + 1, name })) });

function reader(data: Buffer, { names = CALLED, all = true, rate = RATE as number | null, project = '/Music/Logic/Choir.logicx/' as string | null, written = (): number => 1000 } = {}) {
  const disk: PitchDisk = {
    times: async () => ({ born: 0, written: written() }), now: () => 61_000,
    pitchNotes: async () => ({ tracks: pitchTracksIn(data), line: timeLineIn(data, () => undefined), ...(rate && { rate }) }),
  };
  const tool = pitchNotesTool({ front: async () => ({ project, title: 'Choir - Tracks' }) }, () => seen(names, all), disk);
  return async (args: object) => String(await tool.run({ track: 1, name: 'Heron', ...args }, new AbortController().signal));
}
const SAVED = "From the song's file, saved 60 s ago. What was changed since then isn't in it.";
const REST = `2 outside their regions, where nobody hears them, aren't counted. ${SAVED}`;

test('an agent reads what was sung, where, and what somebody has moved', async () => {
  // 120 bpm; 4/4, and 3/4 from bar 3 on.
  assert.equal(await reader(CHOIR)({}), [
    'Track 1 "Heron": 5 notes that Flex Pitch has found, 4 of them changed. Bar | beat | what was sung, and what it was moved to.',
    '',
    'Region "Heron at dusk", from bar 1, beat 1.00:',
    '1 | 1.00 | A2',
    '1 | 3.50 | C3 -31 cents, moved up 0.31 to C3',
    '2 | 3.00 | E3 +12 cents, something else about it was changed',
    '',
    'Region "Heron at dusk.2", from bar 3, beat 1.00:',
    '2 | 4.50 | E2, something else about it was changed',
    '3 | 2.00 | D3 -20 cents, moved down 1.80 to C3, and something else about it was changed',
    '',
    REST,
  ].join('\n'));
});

test('bars count from bar 1, even if the song begins before it', async () => {
  const early = (...start: Buffer[]) => reader(file(...start, TIME, STEADY, ...DESK, ...TAKES, arrangement(4, region(2, 960 + 3840, 4), note(0.5, 1, 60))))({});
  assert.match(await early(...frame(960)), /\nRegion "Heron at dusk", from bar 2, beat 1\.00:\n2 \| 2\.00 \| C3\n/);
  assert.match(await early(...frame()), /, from bar 2, beat 2\.00:\n2 \| 3\.00 \| C3\n/);
  await assert.rejects(early(), /song's file, and it doesn't say where bar 1 is\. Nothing was done\.$/);
  await assert.rejects(early(...frame(-960)), /it says that bar 1 is before its beginning/);
});

test('bars choose, and a track without such notes says so', async () => {
  const ask = reader(CHOIR);
  assert.match(await ask({ bars: '1' }), /^Track 1 "Heron": 2 notes that Flex Pitch has found in bar 1, 1 of them changed\..*\n\nRegion "Heron at dusk", [^\n]*\n1 \| 1\.00 \| A2\n1 \| 3\.50 \| [^|]*\n\n2 outside/);
  assert.equal(await ask({ bars: '8-9' }), `Track 1 "Heron" has no Flex Pitch notes in bars 8-9. In the whole song it has 5. ${REST}`);
  assert.equal(await ask({ track: 2, name: 'Kazoo' }), `Track 2 "Kazoo" has no Flex Pitch notes. ${SAVED}`);
  await assert.rejects(ask({ track: 2, name: 'Heron' }), /Track 2 is "Kazoo", not "Heron"/);
  await assert.rejects(ask({ bars: 'the end' }), /can't be read\. Write it like "9-16"/);
});

test('in a song that changes its tempo no note gets a bar', async () => {
  const at = (...all: Buffer[]) => reader(song(TIME, tempos(...all), HERON, ...DESK, ...TAKES));
  const ask = at(tempo(0, 120), tempo(3840, 60));
  assert.equal(await ask({ bars: '3-4' }), [
    'Track 1 "Heron": 2 notes that Flex Pitch has found in regions that begin in bars 3-4, 2 of them changed. Their bars are unknown, because the song changes its tempo. '
      + 'Seconds from the start of the region | what was sung, and what it was moved to.',
    '',
    'Region "Heron at dusk.2", from bar 3, beat 1.00:',
    '-0.25 | E2, something else about it was changed',
    '0.50 | D3 -20 cents, moved down 1.80 to C3, and something else about it was changed',
    '',
    REST,
  ].join('\n'));
  assert.match(await ask({}), /: 5 notes .*\n0\.00 \| A2\n1\.25 \| C3 -31 cents/s);
  assert.match(await at(tempo(0, 120), tempo(3840, 120))({}), /\n2 \| 3\.00 \| E3/, 'the same tempo once more is no change');
});

test('a long song is counted, not told to its end', async () => {
  const many = Array.from({ length: 230 }, (_, i) => note(i / 100, 0.01, 60));
  const said = await reader(song(TIME, STEADY, ...DESK, ...TAKES, arrangement(4, region(2, 0, 0), ...many)))({});
  assert.match(said, /^Track 1 "Heron": 230 notes that Flex Pitch has found, none of them changed\./);
  assert.equal(said.match(/ \| C3$/gm)!.length, 200);
  assert.match(said, /\n\n30 more aren't shown\. Ask for them with bars\.\nFrom/);
});

test('two tracks with one name are told apart by their order, or not at all', async () => {
  const twins = song(TIME, STEADY, channel(84, 'Heron'), track(0, 84), track(1, 84), ...TAKES, arrangement(4, region(1, 0, 0), note(0, 1, 60), region(2, 0, 0), note(0, 1, 72)));
  const both = { names: ['Heron', 'Heron'] };
  assert.match(await reader(twins, both)({ track: 1 }), /\| C3\n\n2 tracks have this name; this is number 1 of them, counted from the top in Logic and in the file\. From/);
  assert.match(await reader(twins, both)({ track: 2 }), /\| C4\n\n2 tracks have this name; this is number 2 of them/);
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
  await assert.rejects(reader(CHOIR, { rate: null })({}), /^Error: Where the Flex Pitch notes are can't be told: the sample rate can't be read/);
  await assert.rejects(reader(song(HERON, ...DESK, ...TAKES))({}), /the tempo and time signature can't be read/);
});

test('the disk gives the notes of the only alternative', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-test-')), 'Choir.logicx'), inside = join(path, 'Alternatives', '000');
  await mkdir(inside, { recursive: true });
  await writeFile(join(inside, 'ProjectData'), CHOIR);
  const { tracks, line, rate } = await shelf.pitchNotes!(path);
  assert.deepEqual(tracks, pitchTracksIn(CHOIR));
  assert.deepEqual([line.times, line.tempos?.length, rate], [[{ at: 0, time: '4/4' }, { at: 7680, time: '3/4' }], 1, undefined]);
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
  await ask('logic_session');
  assert.match(await ask('logic_pitch_notes', { track: 1, name: 'Heron' }), /this song has never been saved under a name of its own/);
  await hangUp();
});
