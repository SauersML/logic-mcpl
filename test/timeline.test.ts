import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timeLineIn } from '../src/mac/project-data.js';
import { frameOf } from '../src/midifile.js';
import { timeLineText } from '../src/timeline.js';

const BAR = 3840;
const four = [{ at: 0, time: '4/4' }];
const steady = [{ at: 0, bpm: 120 }];

test('a song that slows down says so, and many small steps are one move', () => {
  const { tempos, markers } = frameOf({
    tempo: 88, time: '3/4', markers: [{ bar: 1, name: 'A' }, { bar: 17, name: 'Last "chord"' }],
    changes: [{ bar: 8, tempo: 80, glide: true }, { bar: 9, tempo: 88 }, { bar: 13, tempo: 76 }, { bar: 17, tempo: 62, glide: true }],
  });
  assert.ok(tempos.length > 30);
  assert.equal(timeLineText({ tempos, times: [{ at: 0, time: '3/4' }], markers }), [
    'Tempo: 88 bpm, bar 1.2 to bar 8 gradually down to 80, bar 9 88, bar 13 76, bar 13 to bar 17 gradually down to 62.',
    'Time signature: 3/4.',
    'Markers: bar 1 "A", bar 17 "Last \'chord\'".',
  ].join('\n'));
});

test('bars are counted by the time signature that holds there', () => {
  const times = [{ at: 0, time: '4/4' }, { at: 2 * BAR, time: '7/8' }, { at: 2 * BAR + 4 * 3360, time: '3/4' }];
  const markers = [{ at: -960, name: 'before' }, { at: 2 * BAR + 3360, name: 'four' }, { at: 2 * BAR + 3360 + 480, name: 'and' }, { at: 2 * BAR + 4 * 3360 + 2880 }];
  assert.equal(timeLineText({ tempos: steady, times, markers }),
    'Tempo: 120 bpm.\nTime signature: 4/4, bar 3 7/8, bar 7 3/4.\nMarkers: bar 0.4 "before", bar 4 "four", bar 4.2 "and", bar 8 (a name that can\'t be read).');
});

test('what is not known is said, and never taken for nothing', () => {
  assert.equal(timeLineText({}), "Tempo: can't be read from its file.\nTime signature: can't be read from its file.\nMarkers: can't be read from its file.");
  assert.equal(timeLineText({ tempos: steady, times: four, markers: [] }), 'Tempo: 120 bpm.\nTime signature: 4/4.\nMarkers: none.');
  assert.match(timeLineText({ tempos: [...steady, { at: BAR, bpm: 90 }], markers: [{ at: 0, name: 'A' }] }),
    /^Tempo: changes, but where can't be told by bars, because .*\.\nTime signature: can't .*\nMarkers: can't be told by bars, because .*\.$/);
});

test('a very lively song is counted, not told to its end', () => {
  const tempos = Array.from({ length: 40 }, (_, i) => ({ at: i * BAR, bpm: i % 2 ? 90 : 120.004 }));
  const markers = Array.from({ length: 70 }, (_, i) => ({ at: i * BAR, name: `M${i}` }));
  const said = timeLineText({ tempos, times: four, markers });
  assert.match(said, /^Tempo: 120 bpm, bar 2 90, bar 3 120, .* bar 17 120, and 23 more changes, all of them between 90 and 120\.\n/);
  assert.match(said, /bar 60 "M59", and 10 more\.$/);
});

// --- ProjectData. The bytes are laid as Logic 13.0.1 lays them, with words of our own ---

const u32 = (...all: number[]) => { const b = Buffer.alloc(all.length * 4); all.forEach((n, i) => b.writeUInt32LE(n >>> 0, i * 4)); return b; };
const END = u32(0xf1, 0x3fffffff, 0, 0);
const START = 38_400;

function piece(tag: string, kind: number, number: number, ...inside: Buffer[]): Buffer {
  const head = Buffer.alloc(36), body = Buffer.concat(inside);
  head.write(tag, 'latin1');
  head.writeUInt16LE(1, 4);
  head.writeUInt16LE(kind, 6);
  head.writeUInt32LE(number, 10);
  head.writeUInt32LE(body.length, 28);
  return Buffer.concat([head, body]);
}
const tempo = (at: number, bpm: number) => u32(0x60, START + at, 0, 0x8000007f, bpm * 10_000, 0x88400000, 0, 0);
const signature = (at: number, beats: number, power: number) => u32(0x30, at, power << 24, beats, 0x30, 0x88000000, 0xfff6, START, 0, 0x88000000, 0, 0);
const KEY = u32(0x32, 0, 0, 0x13, 0, 0x88000000, 0, 0);
const marker = (at: number, text: number) => u32(0x12, START + at, 0, 0, text, 0x88000000, 0, 1, 0, 0x88000000, 0, 0);
const read = (...parts: Buffer[]) => timeLineIn(Buffer.concat([Buffer.from('gnoS'), ...parts]), (text) => (text.length ? text.toString('latin1') : undefined));

test('tempos, time signatures and markers are found in a saved song', () => {
  assert.deepEqual(read(
    piece('qSvE', 1, 0, KEY, signature(960, 3, 2), signature(START + 5760, 6, 3), END), piece('qSvE', 3, 0, tempo(0, 70), tempo(480, 70.44), END),
    piece('qSvE', 0x16, 0, u32(0x11, 0xa500, 0, 0), END), piece('qSvE', 0x16, 4, marker(0, 4), marker(5760, 8), marker(8640, 12), END),
    piece('qSxT', 0x20, 0, Buffer.from('nobody')), piece('qSxT', 0x20, 4, Buffer.from('Intro')), piece('qSxT', 0x20, 8, Buffer.from('A1')),
  ), {
    tempos: [{ at: 0, bpm: 70 }, { at: 480, bpm: 70.44 }],
    times: [{ at: 0, time: '3/4' }, { at: 5760, time: '6/8' }],
    markers: [{ at: 0, name: 'Intro' }, { at: 5760, name: 'A1' }, { at: 8640, name: undefined }],
  });
});

test('a list that is not whole, or not the only one, is not believed', () => {
  const [times, tempos, none] = [piece('qSvE', 1, 0, signature(0, 4, 2), KEY, END), piece('qSvE', 3, 0, tempo(0, 118), END), piece('qSvE', 0x16, 4, END)];
  const all = { tempos: [{ at: 0, bpm: 118 }], times: four, markers: [] };
  assert.deepEqual(read(times, tempos, none), all);
  assert.deepEqual(read(times, tempos, tempos, none, tempos), all); // seen in one of ours: three times the same
  const without = (key: keyof typeof all) => { const { [key]: _, ...rest } = all; return rest; };
  assert.deepEqual(read(times, tempos, piece('qSvE', 3, 0, tempo(0, 90), END), none), without('tempos'));
  assert.deepEqual(read(times, piece('qSvE', 3, 0, tempo(0, 118)), none), without('tempos'));
  assert.deepEqual(read(times, tempos, piece('qSvE', 0x16, 4, marker(0, 4), u32(0x77, 0, 0, 0), END)), without('markers'));
  assert.deepEqual(read(piece('qSvE', 1, 0, signature(0, 4, 9), END), tempos, none), without('times'));
  assert.deepEqual(read(times, tempos, none.subarray(0, -8)), without('markers'));
  assert.deepEqual(read(Buffer.from('qSvE')), {});
});
