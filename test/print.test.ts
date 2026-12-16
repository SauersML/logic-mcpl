import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messagesOf } from '../src/curves.js';
import type { Note, Part } from '../src/logic.js';
import { writeMidi } from '../src/midifile.js';
import { readMidi } from '../src/midiread.js';
import type { Message } from '../src/midiread.js';
import { parsePart } from '../src/notes.js';
import { curvesOf, heardIn, printPart, textOf, tidy } from '../src/print.js';

/** The same random numbers every time. */
function dice(seed = 7): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

/** Written into a MIDI file, read from it, and as text again. */
function around(text: string): ReturnType<typeof textOf> & { part: Part } {
  const part = parsePart(text);
  const [track] = readMidi(writeMidi(part, { name: 'x', pad: true })).tracks;
  return { part, ...textOf({ ...part, notes: track!.notes, messages: track!.messages }) };
}

const cc = (number: number, ...values: Array<[at: number, value: number]>): Message[] => values.map(([at, value]) => ({ at, bytes: [0xb0, number, value] }));

test('it is written back the way a person would write it', () => {
  const drums = '1-4 kick | x . . . x . . . |\n1-4 snare | . . x . . . x . |';
  assert.equal(printPart(parsePart(drums), { lanes: true }), drums);
  const bass = '9-16 | C2 G1 | C2 _ Bb1 G1 |';
  assert.equal(printPart(parsePart(bass), { flats: true }), bass);
});

test('swells, a pedal, a bend and swing come back word for word', () => {
  for (const text of [
    'time 3/4\nvel 58\n1 | (A2 C3 E3) |\n2 | F2 (A2 C3):64 (A2 C3) |\n1-2 pedal | down |',
    '1 | C3 |\n2 | E3 |\n1 expression | 30 ~ ~ ~ |\n2 expression | 110 |',
    '1-4 | C3 |\n1-4 expression | 30 ~ ~ ~ 110 ~ ~ ~ |',
    '9 | D3 |\n9 bend | 0 _ ~ 2 |',
    '9 | D3 |\n9 bend | 0 0.25 -1.5 _ |',
    '1 | C3 |\n2 | . |\n3 | C3 |\n1 mod | 0 ~ |\n2 mod | 70 |',
    '1-4 kick | x . . . x . . . |\n1-4 snare | . . x . . . x:110 . |',
    'swing 58 1/16\n1-2 | C3 D3 E3 F3 C3 D3 E3 F3 C3 D3 E3 F3 C3 D3 E3 F3 |',
    'time 6/8\n1-2 | C3 E3 G3 |\n1 pedal | down _ up |',
    'late 25\n1 | C3 E3 G3 E3 |',
  ]) {
    const { text: again, about, left } = around(text);
    assert.deepEqual([again, about, left], [text, [], []]);
  }
});

test('any notes come back from their text exactly', () => {
  const below = dice();
  for (const time of ['4/4', '3/4', '6/8', '7/8', '5/4', '2/2']) {
    const [beats, unit] = time.split('/').map(Number) as [number, number];
    for (const step of [960, 240, 160, 1]) {
      for (let k = 0; k < 8; k++) {
        const bars = 1 + below(6);
        const free: number[] = [];
        const all: Note[] = Array.from({ length: 1 + below(40) }, () => ({
          start: Math.floor(below((bars * beats * 3840) / unit) / step) * step,
          length: step * (1 + below(step === 1 ? 3000 : 12)),
          pitch: 36 + below(20),
          velocity: below(3) ? 90 : 1 + below(127),
        })).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
        // MIDI can't hold one pitch twice at once.
        const notes = all.filter((n) => {
          if ((free[n.pitch] ?? 0) > n.start) return false;
          free[n.pitch] = n.start + n.length;
          return true;
        });
        const part: Part = { from: 1 + below(50), bars, time, notes };
        for (const lanes of [false, true]) {
          const text = printPart(part, { lanes });
          assert.deepEqual(parsePart(text), part, text);
        }
        assert.deepEqual(parsePart(textOf({ ...part, messages: [] }).text), part);
      }
    }
  }
});

test('any curves come back so that they send the same messages again', () => {
  const below = dice(3);
  const ranges = { expression: [0, 128, 1], mod: [0, 128, 1], bend: [-8, 17, 0.25] } as const;
  for (let k = 0; k < 150; k++) {
    const lines = ['1 | C3 |'];
    for (const [shape, [low, many, unit]] of Object.entries(ranges)) {
      const number = () => (low + below(many)) * unit;
      const bars = 1 + below(3);
      const cells: string[] = [String(number())];
      const size = [4, 8, 12, 16][below(4)]!;
      while (cells.length < size * bars) {
        const last = cells.filter((cell) => cell !== '_' && cell !== '~').at(-1)!;
        const room = size * bars - cells.length;
        const other = String(number());
        const glide = below(3) === 0 && room > 1 && other !== last ? 1 + below(Math.min(room - 1, 9)) : 0;
        if (glide) cells.push(...Array<string>(glide).fill('~'), other);
        else cells.push(below(2) ? '_' : other);
      }
      for (let b = 0; b < bars; b++) lines.push(`${b + 1} ${shape} | ${cells.slice(b * size, (b + 1) * size).join(' ')} |`);
    }
    const text = lines.join('\n');
    const { part, text: again, about, left } = around(text);
    assert.deepEqual([about, left], [[], []], text);
    assert.deepEqual(messagesOf(parsePart(again)), messagesOf(part), `${text}\n--- came back as\n${again}`);
  }
});

test('written, read and written again is the same file, byte for byte', () => {
  for (const text of [
    'vel 80\n5 | . (C3:100 E3) [G3 A3 B3] C4\' |\n6 | C4 _ _ _ |\n5-6 expression | 40 ~ ~ 90 | _ |\n5 pedal | down _ down _ |',
    'late 30\n1-4 | A1 . A1 G1 |\n1-4 bend | 0 _ _ -0.5 |',
    '3-6 kick | x x+20 . x:30 |\n3-6 hat | x:70 x:50 x:70 x:50 x:70 x:50 x:70 x:50 |',
    'swing 58 1/16\n1 | C3 D3 E3 F3 C3 D3 E3 F3 C3 D3 E3 F3 C3 D3 E3 F3 |',
  ]) {
    const { part, text: again } = around(text);
    const file = (one: Part) => writeMidi(one, { name: 'x', pad: true });
    assert.deepEqual(file(parsePart(again)), file(part), again);
  }
});

test('notes played in live are put on the beat, and those that were meant to be late stay late', () => {
  const played = [[3, 236, 60], [243, 231, 62], [476, 484, 64], [1000, 100, 65], [1445, 470, 60]].map(([start, length, pitch]) => ({ start: start!, length: length!, pitch: pitch!, velocity: 90 }));
  const { notes, moved, cut } = tidy(played, 12);
  assert.deepEqual(notes.map(({ start, length }) => [start, length]), [[0, 240], [240, 240], [480, 480], [1000, 100], [1440, 480]]);
  assert.deepEqual([moved, cut], [4, 0]);
  const twice = [0, 300].map((start) => ({ start, length: 480, pitch: 60, velocity: 90 }));
  assert.deepEqual(tidy(twice, 12), { notes: [{ ...twice[0], length: 300 }, twice[1]], moved: 0, cut: 1 });
  assert.deepEqual(twice[0]!.length, 480); // what was read stays as it was
});

test('played by a person, it is read as one would write it', () => {
  const cell = (start: number, length: number, pitch: number) => ({ start, length, pitch, velocity: 90 });
  const waltz = { from: 1, bars: 2, time: '3/4', messages: [] };
  const chord = [cell(0, 2862, 50), cell(23, 2843, 64), cell(1456, 1410, 66), cell(2893, 2857, 57)];
  assert.equal(textOf({ ...waltz, notes: chord }).text, 'time 3/4\n1 | D2=2862 . . F#3=1410+16 . . |\n1 | E3=2843+23 |\n2 | A2=2857+13 |');
  assert.equal(textOf({ ...waltz, notes: chord }, {}, 150).text, 'time 3/4\n1 | (D2 E3) |\n1 | . . . F#3 _ _ |\n2 | A2 |');
  const behind = [0, 960, 1920, 2880].map((at, i) => cell(at + 38 + i, 900, 60 + i));
  assert.match(textOf({ ...waltz, notes: behind }, {}, 12).text, /^time 3\/4\nlate (39|40)\n/);
  const swings = [0, 279, 480, 757, 960, 1239].map((at, i) => cell(at, i % 2 ? 200 : 276, 60 + i));
  assert.equal(textOf({ ...waltz, notes: swings }, {}, 12).text.split('\n')[1], 'swing 58 1/16');
});

test('a note belongs to the bar where one would write it, and brings its controllers along', () => {
  const track = {
    notes: [[0, 60], [3830, 62], [7000, 64], [7670, 65]].map(([start, pitch]) => ({ start: start!, length: 480, pitch: pitch!, velocity: 90 })),
    messages: cc(1, [100, 40], [3900, 50], [7690, 60]),
  };
  const { from, bars, notes, messages } = heardIn(track, 3840, { from: 2, bars: 1, time: '4/4' });
  assert.deepEqual([from, bars, notes.map(({ start, pitch }) => [start, pitch])], [1, 2, [[3830, 62], [7000, 64]]]);
  assert.deepEqual(messages.map(({ at, bytes }) => [at, bytes[2]]), [[100, 40], [3900, 50]]);
  const later = heardIn(track, 7680, { from: 3, bars: 1, time: '4/4' });
  assert.deepEqual([later.from, later.notes.map(({ start }) => start), later.messages.map(({ at, bytes }) => [at, bytes[2]])], [2, [3830], [[0, 40], [60, 50], [3850, 60]]]);
  assert.deepEqual(parsePart(textOf(later).text).notes, later.notes);
});

test('a bend too small to hear, and one that sways, both leave text that can be read', () => {
  const below = dice(8);
  for (let k = 0; k < 60; k++) {
    const wide = below(40) + 1;
    const bend = Array.from({ length: 60 }, (_, i) => ({ at: i * 45 + below(9), bytes: [0xe0, below(128), 64 + Math.round((below(3) - 1) * (wide / 40))] }));
    const { curves } = curvesOf(bend, { from: 1, bars: 1, time: '3/4' });
    const text = printPart({ from: 1, bars: 1, time: '3/4', notes: [{ start: 0, length: 2880, pitch: 60, velocity: 90 }], curves });
    assert.doesNotThrow(() => parsePart(text), text);
  }
});

test('a curve drawn by hand comes back nearly so, and says so', () => {
  const below = dice(5);
  const swell = Array.from({ length: 100 }, (_, i): [number, number] => [i * 19, Math.round(20 + 80 * Math.sin((i / 100) * Math.PI) + below(2))]);
  const { curves, about, left } = curvesOf(cc(11, ...swell), { from: 1, bars: 1, time: '4/4' });
  assert.deepEqual([about, left, curves.length], [['expression'], [], 1]);
  assert.ok(curves[0]!.points.length <= 16, `${curves[0]!.points.length} points`);
  const text = printPart({ from: 1, bars: 1, time: '4/4', notes: [{ start: 0, length: 3840, pitch: 60, velocity: 90 }], curves });
  const again = messagesOf(parsePart(text));
  const at = (tick: number) => again.filter((one) => one.at <= tick).at(-1)?.bytes[2] ?? 127;
  const off = swell.map(([tick, value]) => Math.abs(at(tick) - value)).reduce((a, b) => a + b) / swell.length;
  assert.ok(off <= 7, `${off} beside it on average: ${text}`);
});

test('what the text can\'t say is named', () => {
  const part = { from: 9, bars: 4, time: '4/4' };
  const others: Message[] = [...cc(7, [0, 100], [4000, 90]), ...cc(110, [0, 0]), { at: 0, bytes: [0xc0, 5] }, { at: 10, bytes: [0xd0, 5] }, ...cc(74, [3840, 1])];
  assert.deepEqual(curvesOf(others, part).left, ['controller 7 (volume): 2 times in bars 9 to 10', 'program change: once in bar 9', 'aftertouch: once in bar 9', 'controller 74 (brightness): once in bar 10']);

  const { left, text } = around('9 | D3 |\n9 vibrato | 30 |');
  assert.match(left.join(), /^bend, which moves too finely for text: \d+ steps between -0\.\d+ and 0\.\d+ in bar 9$/);
  assert.equal(text, '9 | D3 |');

  const half = curvesOf(cc(64, [0, 80], [960, 20]), part);
  assert.deepEqual([half.about, half.curves[0]!.points.map(({ at, value }) => [at, value])], [['pedal'], [[0, 127], [960, 0]]]);
});
