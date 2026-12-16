import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPlayed, readPatina } from '../src/patina-folder.js';

/** Four bars of 7/4, made by hand: a pad whose cutoff moves, a sub, and rain as sound. */
const FOLDER = fileURLToPath(new URL('./pad-and-sub', import.meta.url));

type Json = Record<string, any>;
/** What the reader says to the same folder with something changed in song.json. */
async function withChange(change: (song: Json) => void, midi?: (bytes: Buffer) => Buffer): Promise<string> {
  const folder = join(mkdtempSync(join(tmpdir(), 'pad-and-sub-')), 'song');
  cpSync(FOLDER, folder, { recursive: true });
  const song = JSON.parse(readFileSync(join(folder, 'song.json'), 'utf8')) as Json;
  change(song);
  writeFileSync(join(folder, 'song.json'), JSON.stringify(song));
  if (midi) writeFileSync(join(folder, 'song.mid'), midi(readFileSync(join(folder, 'song.mid'))));
  return readPatina(folder).then((read) => JSON.stringify(read), (error: Error) => `ERROR ${error.message}`);
}

test('it reads the whole song, with the paths that the other tools need', async () => {
  const { tracks, ...song } = await readPatina(FOLDER);
  const bar = 7 * 960;
  assert.deepEqual({ ...song, frame: { ...song.frame, tempos: song.frame.tempos.map(({ at, bpm }) => [at, Math.round(bpm)]) } }, {
    name: 'Pad and Sub', bars: 4, midi: join(FOLDER, 'song.mid'), leftOut: ['reverb', 'tape', "the song's room"],
    frame: { time: '7/4', tempos: [[0, 156], [3 * bar, 150], [3 * bar + 4 * 960, 144]], markers: [{ at: 0, name: 'ROOM' }, { at: 2 * bar, name: 'SMALL' }], rings: 4 * bar - 1 },
  });
  const [pad, sub, rain] = tracks;
  assert.deepEqual(pad, {
    name: 'pad', volumeDb: -4.2, pan: -8, leftOut: ['reverb_send 0.3', 'stereo 1.5'], notes: 12,
    plugIn: { type: 'aumu', subtype: 'Ptst', maker: 'Saur', makerName: 'Sauers', name: 'Patina Test' }, sound: join(FOLDER, 'sounds/Pad and Sub pad.aupreset'),
    lanes: [{ knob: 'Filter Cutoff', id: 'cutoff', unit: 'Hz', points: [[0, 640], [13440, 900], [26880, 480]] }],
  });
  assert.ok(isPlayed(sub!) && sub.notes === 8);
  assert.deepEqual(sub.lanes, [{ on: 'strip', knob: 'volume', id: 'vol', unit: 'dB', points: [[13440, -6], [20160, -12.5]] }]);
  assert.deepEqual(rain, { name: 'rain (audio)', volumeDb: -12, pan: 20, leftOut: [], audio: join(FOLDER, 'audio/rain.wav'), title: 'Pad and Sub rain', why: 'no plug-in plays rain' });
});

test('what nobody here knows is not lost in silence', async () => {
  const read = JSON.parse(await withChange((song) => {
    song.swing = 0.6;
    song.tracks[0].sends = [];
    song.tracks[0].lanes[0].shape = 'curved';
  })) as Json;
  assert.deepEqual(read.leftOut, ['reverb', 'tape', '"swing" (song.json: nobody here knows it yet)', "the song's room"]);
  assert.deepEqual(read.tracks[0].leftOut.slice(2), ['"sends" (song.json, track "pad": nobody here knows it yet)', '"shape" (song.json, track "pad", lane 1: nobody here knows it yet)']);
});

test('a knob without a unit, the reach of the wheel and the list of all knobs are nothing to complain about', async () => {
  const read = JSON.parse(await withChange((song) => {
    Object.assign(song.tracks[0], { wheel: 2, knobs: { 'Filter Cutoff': '640 Hz', Waveform: 'Sine' } });
    song.tracks[0].lanes[0].unit = '';
  })) as Json;
  assert.deepEqual(read.tracks[0].leftOut, ['reverb_send 0.3', 'stereo 1.5']);
  assert.deepEqual(read.tracks[0].lanes, [{ knob: 'Filter Cutoff', id: 'cutoff', points: [[0, 640], [13440, 900], [26880, 480]] }]);
});

test('a line with too many points is left out, and the rest of the song is not', async () => {
  const steps = (length: number) => ({ knob: 'Drive', id: 'drive', points: Array.from({ length }, (_, i) => [i, i]) });
  const [pad] = (JSON.parse(await withChange((song) => { song.tracks[0].lanes.push(steps(201), steps(200)); })) as Json).tracks;
  assert.deepEqual(pad.lanes.map(({ knob, points }: Json) => [knob, points.length]), [['Filter Cutoff', 3], ['Drive', 200]]);
  assert.deepEqual(pad.leftOut, ['reverb_send 0.3', 'stereo 1.5', 'how "Drive" moves (201 corners, and a line here has at most 200)']);
});

test('where a knob stands before its first point is part of its line', async () => {
  const points = async (start: number | undefined, first: number) => (JSON.parse(await withChange((song) => {
    song.tracks[0].lanes = [{ knob: 'Cutoff', id: 'cutoff', start, points: [[first, 640], [960, 900]] }];
  })) as Json).tracks[0].lanes[0].points;
  assert.deepEqual(await points(500, 480), [[0, 500], [479, 500], [480, 640], [960, 900]]);
  assert.deepEqual(await points(500, 1), [[0, 500], [1, 640], [960, 900]]);
  for (const [start, first] of [[640, 480], [undefined, 480], [500, 0]] as const) assert.deepEqual(await points(start, first), [[first, 640], [960, 900]]);
});

test('whatever is missing or not as agreed is said at once, with its place', async () => {
  const cases: [string, (song: Json) => void][] = [
    ['song.json is written in version 2, and only version 1 is known here', (song) => { song.version = 2; }],
    ['song.json: bars is missing', (song) => { delete song.bars; }],
    ['song.json: midi should be the path of a file in the same folder', (song) => { song.midi = '../song.mid'; }],
    ['song.json: midi should be the path of a file in the same folder', (song) => { song.midi = '/etc/hosts'; }],
    ['song.json has two tracks called "pad", and nobody could tell them apart later', (song) => { song.tracks[1].name = 'pad'; }],
    ['song.json, track 2: name is missing', (song) => { delete song.tracks[1].name; }],
    ['song.json, track "pads": song.mid has no notes for it', (song) => { song.tracks[0].name = 'pads'; }],
    ['song.mid has notes for "sub", and song.json has no such track with notes', (song) => { song.tracks.splice(1, 1); }],
    ['song.json, track "pad": pan should be a whole number from -64 to 63', (song) => { song.tracks[0].pan = -0.5; }],
    ['song.json, track "pad": volumeDb is missing', (song) => { delete song.tracks[0].volumeDb; }],
    ['song.json, track "pad": there is no file "sounds/pat.aupreset"', (song) => { song.tracks[0].sound = 'sounds/pat.aupreset'; }],
    ['song.json, track "pad", plugIn: this should be an object', (song) => { delete song.tracks[0].plugIn; }],
    ['song.json, track "pad", plugIn: subtype should be four letters', (song) => { song.tracks[0].plugIn.subtype = 'Patina'; }],
    ['song.json, track "pad", lane 1: points should be ticks from 0 to 26880 that go up, which point 3 doesn\'t', (song) => { song.tracks[0].lanes[0].points[2][0] = 13440; }],
    ['song.json, track "pad", lane 1: points should be ticks from 0 to 26880 that go up, which point 3 doesn\'t', (song) => { song.tracks[0].lanes[0].points[2][0] = 26881; }],
    ['song.json, track "pad", lane 1: points should be [tick, value] each time', (song) => { song.tracks[0].lanes[0].points[1] = [5]; }],
    ['song.json, track "pad", lane 1: points should be at least one', (song) => { song.tracks[0].lanes[0].points = []; }],
    ['song.json, track "pad", lane 1: start should be a number', (song) => { song.tracks[0].lanes[0].start = '640'; }],
    ['song.json, track "sub", lane 1: on should be "strip", or left out', (song) => { song.tracks[1].lanes[0].on = 'bus'; }],
    ['song.json, track "sub", lane 1: knob should be "volume" or "pan" on the strip', (song) => { song.tracks[1].lanes[0].knob = 'mute'; }],
    ['song.json: room should be an object', (song) => { song.room = 'large'; }],
    ['song.json, track "rain (audio)": why is missing', (song) => { delete song.tracks[2].why; }],
    ['song.json has no tracks', (song) => { song.tracks = []; }],
  ];
  for (const [said, change] of cases) assert.equal(await withChange(change), `ERROR ${said}`);
});

test('a MIDI file that moves the fader, or is broken, is refused', async () => {
  const pedal = Buffer.from([0xb0, 0x40, 0x7f]);
  assert.equal(await withChange(() => {}, (bytes) => { bytes[bytes.indexOf(pedal) + 1] = 7; return bytes; }), 'ERROR song.mid moves the volume or pan of "pad" with a controller. That belongs into volumeDb and pan');
  assert.equal(await withChange(() => {}, (bytes) => bytes.subarray(0, 200)), "ERROR song.mid can't be used: This MIDI file is cut short");
  await assert.rejects(readPatina('pad-and-sub'), /^Error: Its path has to begin with "\/"$/);
  await assert.rejects(readPatina(join(FOLDER, 'sounds')), /^Error: song\.json can't be read: there is no such file/);
});
