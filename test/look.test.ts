import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eyesOn, mapOf, pictureOf } from '../src/picture.js';
import type { Region } from '../src/wires.js';
import { together } from './together.js';

const region = (track: number, name: string, start: number, end: number): Region => ({ name, track, start: start === 1 ? '1 bar' : `${start} bars`, end: `${end} bars` });
const WALTZ = [region(1, 'steel', 1, 46), region(2, 'nylon', 5, 13), region(2, 'nylon', 13, 46), region(3, 'cello', 17, 46)];

const THREE = "tempo changes, time signatures and markers. They stand in the song's file, and";

/** An agent and a simulated Logic with these regions. */
async function studio(regions: () => Region[]) {
  return together('mcpl', { tracks: ['steel', 'nylon', 'cello'], tempo: 78 }, undefined, (logic) => { logic.wires.ui!.regions = async (_, number) => regions().filter(({ track }) => number === undefined || track === number); });
}

test('the whole song is a map', async () => {
  const { ask, hangUp } = await studio(() => WALTZ);
  assert.equal(await ask('logic_look'), [
    '           1       9       17      25      33      41',
    '1 "steel"  [============================================',
    '2 "nylon"  ....[=======[================================',
    '3 "cello"  ................[============================',
    '',
    'One sign is a bar. A region begins at "[". What is scrolled out of Logic\'s window may be missing.',
    '',
    `Not known: ${THREE} this song has never been saved under a name of its own.`,
  ].join('\n'));
  await hangUp();
});

test('a new song shows where it slows down, and says that this is from its file', async () => {
  const { ask, hangUp, logic } = await together('mcpl', { tracks: ['Keys'] });
  const last = async () => (await ask('logic_look')).split('\n\n').at(-1)!.replace(/saved \d+ s ago/, 'saved N s ago');
  await ask('logic_new_song', { name: 'Quiet Waltz', tempo: 88, time: '3/4', tempoChanges: [{ bar: 15, tempo: 86 }, { bar: 17, tempo: 62 }], markers: [{ bar: 1, name: 'A' }, { bar: 17, name: 'Last chord' }] });
  assert.equal(await last(), [
    'Tempo: 88 bpm, bar 15 86, bar 17 62.',
    'Time signature: 3/4.',
    'Markers: bar 1 "A", bar 17 "Last chord".',
    "These three are from the song's file, saved N s ago. What was changed since then isn't in them.",
  ].join('\n'));
  assert.doesNotMatch(await ask('logic_look', { track: 1 }), /Tempo|Markers/);
  const { songs } = logic, { timeLine, times } = songs;
  songs.timeLine = async () => { throw new Error("it has several alternatives, and its file doesn't tell which one is open."); };
  assert.equal(await last(), `Not known: ${THREE} it has several alternatives, and its file doesn't tell which one is open.`);
  Object.assign(songs, { timeLine, times: async () => ({ born: 0, written: 0 }) });
  assert.equal(await last(), `Not known: ${THREE} nobody can tell when that was saved.`);
  songs.times = times;
  await hangUp();
});

test('one track is a picture of what could be seen of it', async () => {
  const { ask, hangUp } = await studio(() => WALTZ);
  assert.equal(await ask('logic_look', { track: 2, name: 'nylon' }), [
    'Track 2 "nylon": volume 0.0 dB, pan C',
    '  regions: "nylon" bars 5-12; "nylon" bars 13-45',
    '  not looked at: sound, effects, notes, lines',
  ].join('\n'));
  assert.match(await ask('logic_look', { track: 2, name: 'cello' }), /^Track 2 is "nylon", not "cello"\./);
  await hangUp();
});

test('regions that cannot be seen are never called none', async () => {
  const { ask, hangUp, logic } = await studio(() => { throw new Error('someone began to type.'); });
  assert.match(await ask('logic_look'), /^The regions can't be seen: someone began to type\. Nothing was done\.$/);
  assert.match(await ask('logic_look', { track: 1 }), /not looked at: sound, effects, regions \(someone began to type\), notes, lines$/);
  logic.wires.ui!.regions = async () => [];
  assert.match(await ask('logic_look', { track: 1 }), /regions: none\n/);
  assert.match(await ask('logic_look'), /\n\nNo regions in sight\. What is scrolled out of Logic's window may be missing\.\n\nNot known: tempo changes/);
  await hangUp();
});

test('the notes are told if the piano roll shows them, and otherwise why not', async () => {
  const { ask, hangUp, logic } = await studio(() => WALTZ);
  const roll = { region: 'nylon', track: 'nylon', notes: [{ at: '5 bars 3 ticks', pitch: 40 }, { at: '12 bars 2 beats', pitch: 64 }, { at: '6 bars', pitch: 47 }] };
  const ui = logic.wires.ui!;
  ui.roll = async () => roll;
  await ask('logic_session');
  await ask('logic_set_track', { track: 2, name: 'nylon', select: true });
  assert.equal(await ask('logic_look', { track: 2 }), [
    'Track 2 "nylon": volume 0.0 dB, pan C',
    '  regions: "nylon" bars 5-12; "nylon" bars 13-45',
    '  notes: 3 in bars 5-12, E1 to E3 in "nylon", as far as the piano roll shows them',
    '  not looked at: sound, effects, lines',
  ].join('\n'));
  assert.match(await ask('logic_look', { track: 3 }), /not looked at: sound, effects, notes \(the piano roll shows "nylon" on track "nylon"\), lines$/);
  const cases: [typeof ui.roll, string][] = [
    [async () => null, "the piano roll isn't open"],
    [async () => ({ ...roll, region: 'old take' }), 'the piano roll shows "old take" on track "nylon"'],
    [async () => ({ ...roll, notes: [] }), 'the piano roll shows none'],
    [async () => ({ ...roll, notes: [...roll.notes, { at: 'somewhere', pitch: 60 }] }), "the piano roll says their place in a way we don't know"],
    [async () => { throw new Error('someone began to type.'); }, 'someone began to type'],
  ];
  for (const [seen, why] of cases) {
    ui.roll = seen;
    assert.ok((await ask('logic_look', { track: 2 })).endsWith(`not looked at: sound, effects, notes (${why}), lines`), why);
  }
  await hangUp();
});

test('what a tool has just confirmed is said in the same words, and a failed look spoils nothing', async () => {
  const known = {
    sound: { instrument: 'Sculpture', setting: 'Bowed Cello' }, effects: [],
    notes: [{ from: 5, to: 12, count: 24, low: 'A2', high: 'E3' }, { from: 13, to: 13, count: 1, low: 'D3', high: 'D3' }],
    lines: [{ what: 'volume', from: 5, to: 12, low: '-20.0 dB', high: '-8.0 dB' }],
  };
  assert.equal(pictureOf({ number: 3, name: 'cello', volumeDb: -8, pan: 8, mute: true }, known, [region(3, 'cello', 5, 13)]), [
    'Track 3 "cello": volume -8.0 dB, pan R8, muted',
    '  sound: "Sculpture" with "Bowed Cello"',
    '  effects: none',
    '  regions: "cello" bars 5-12',
    '  notes: 24 in bars 5-12, A2 to E3; 1 in bar 13, all D3',
    '  lines: volume in bars 5-12, -20.0 dB to -8.0 dB',
  ].join('\n'));
  const blind = eyesOn({ front: async () => { throw new Error('The screen is locked'); }, regions: async () => [] } as never, () => ({ transport: {}, tracks: [] }));
  assert.equal(await blind({ number: 3, name: 'cello' }), 'Track 3 "cello"\n  not looked at: sound, effects, regions (The screen is locked), notes, lines');
});

test('a picture comes with the words, and the words without it if there is none', async () => {
  let photo = async (): Promise<Uint8Array> => Uint8Array.of(255, 216, 255);
  const { ask, hangUp, raw } = await together('mcpl', { tracks: ['steel'] }, undefined, (logic) => Object.assign(logic.wires.ui!, { regions: async () => WALTZ.slice(0, 1), photo: () => photo() }));
  assert.match(await ask('logic_look', { picture: true }), /^ {11}1 [^]*\n\nThe picture shows Logic's window in front, as it is now\.$/);
  assert.deepEqual((await raw('logic_look', { picture: true })).content[1], { type: 'image', data: '/9j/', mimeType: 'image/jpeg' });
  photo = async () => { throw new Error("macOS doesn't allow this program to take pictures of windows."); };
  assert.match(await ask('logic_look', { track: 1, picture: true }), /^Track 1 "steel": [^]*\n\nNo picture: macOS doesn't allow this program to take pictures of windows\.$/);
  assert.equal((await raw('logic_look', { track: 1 })).content.length, 1);
  await hangUp();
});

test('a long song gets fewer signs, and a place that we cannot read is said', () => {
  const tracks = [{ number: 1, name: 'A' }, { number: 12, name: 'B' }];
  const map = mapOf(tracks, [region(1, 'a', -1, 131), region(12, 'b', 9, 10), { name: 'odd', track: 12, start: '3 bars 2 beats', end: '5 bars' }]);
  assert.deepEqual(map.split('\n'), [
    '        -1      31      63      95      127',
    `1 "A"   [${'='.repeat(32)}`,
    `12 "B"  ..[${'.'.repeat(30)}`,
    '',
    'One sign is 4 bars. A region begins at "[". What is scrolled out of Logic\'s window may be missing.',
    "One region is not in the map, because Logic says their place in a way we don't know.",
  ]);
  const many = Array.from({ length: 9 }, (_, i) => region(1, `r${i}`, i + 1, i + 2));
  assert.match(pictureOf({ number: 1, name: 'A' }, {}, many), /"r5" bar 6; and 3 more/);
});

test('in the simulated Logic, what was written and what was brought in is on the map', async () => {
  const listen = async (files: string[]) => ({ each: files.map(() => ({ seconds: 24, rate: 48000, channels: 2 })), peakDb: -1 }) as never;
  const { ask, hangUp, logic } = await together('mcpl', { tracks: ['Keys'], tempo: 120 }, undefined, undefined, { listen });
  assert.match(await ask('logic_write_part', { part: '3-4 | A1 . A1 A1 . G1 . E1 |' }), /^10 notes are on track 2/);
  Object.assign(logic.imports, { folder: '/Stems', bars: 12, disk: { '/Stems': ['1 Drums.wav'] } });
  assert.match(await ask('logic_import_audio', { files: ['/Stems/1 Drums.wav'], tempo: 120 }), /^Added the file: "1 Drums" on track 3, from bar 1\./);
  assert.match(await ask('logic_look'), /\n1 "Keys" +\.{12}\n2 "Inst 2" +\.\.\[=\.{8}\n3 "Audio 1" +\[={11}\n/);
  assert.match(await ask('logic_look', { track: 2 }), /regions: "Inst 2" bars 3-4\n/);
  await hangUp();
});
