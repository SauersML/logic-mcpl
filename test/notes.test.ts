import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note, Part } from '../src/logic.js';
import { NOTATION, NotationError, parsePart, printPart } from '../src/notes.js';

const short = (part: Part): number[][] => part.notes.map((n) => [n.start, n.length, n.pitch, n.velocity]);

test('the examples in the notation text all work', () => {
  const examples = NOTATION.split('\n\n').filter((block) => /^ {2}\d/m.test(block) && block.includes('|'));
  assert.equal(examples.length, 3);
  for (const example of examples) assert.ok(parsePart(example).notes.length);
});

test('cells share the bar, _ holds over the bar line, and bars are the song\'s', () => {
  const part = parsePart('9 | A1 . . C2 | _ . [D2 E2 F2] G2:110\' |');
  assert.equal(part.from, 9);
  assert.equal(part.bars, 2);
  assert.deepEqual(short(part), [
    [0, 960, 45, 90],
    [2880, 1920, 48, 90],
    [5760, 320, 50, 90],
    [6080, 320, 52, 90],
    [6400, 320, 53, 90],
    [6720, 480, 55, 110],
  ]);
});

test('C3 is middle C, chords have names, and settings apply', () => {
  assert.deepEqual(parsePart('1 | {Am7/G} |').notes.map((n) => n.pitch), [43, 57, 60, 64, 67]);
  assert.deepEqual(short(parsePart('time 6/8\nvel 70\n1 | (C3:20 E3) _ _ Bb2=100+7 . . |')), [
    [0, 1440, 60, 20],
    [0, 1440, 64, 70],
    [1447, 100, 58, 70],
  ]);
});

test('every mistake is named, with its line and bar', () => {
  const mistakes: Array<[string, RegExp]> = [
    ['1 | C3 C3 C3 |', /line 1, bar 1: has 3 cells, which don't fit 4 beats/],
    ['1 | C3 | H3 . |', /line 1, bar 2: "H3" is not a note/],
    ['1 | _ C3 |', /bar 1: the _ on beat 1 has no note before it/],
    ['1 | C3\':90 |', /after C3. The order is velocity, length, timing/],
    ['1 | C9 |', /outside MIDI's range/],
    ['1 | C3:0 |', /velocity 0 is outside 1 to 127/],
    ['1 | {Cwow} |', /I don't know the chord {Cwow}/],
    ['1 | [C3 D3 |', /a \[ without a \]/],
    ['1 | |', /is empty. For a silent bar write \./],
    ['1 | x |', /x needs a line with a name/],
    ['1 kik | x |', /I don't know the line name "kik"/],
    ['1-3 | C3 | D3 |', /2 bars are written for bars 1-3/],
    ['1 | C3 |\nvel 80', /line 2: "vel 80" must come before the first bar/],
    ['1 | C3 |\n1 | . C3 |', /C3 at bar 1, beat 3 starts while the C3 from bar 1, beat 1 still sounds/],
    ['1 | C3-1 |', /1 ticks before the part begins/],
    ['', /There are no bars/],
  ];
  for (const [text, message] of mistakes) {
    assert.throws(() => parsePart(text), (e) => e instanceof NotationError && message.test(e.message), text);
  }
  assert.throws(() => parsePart('1 | H1 |\n2 | H2 |'), /line 1, bar 1.*\n.*line 2, bar 2/);
});

test('it is written back the way a person would write it', () => {
  const drums = '1-4 kick | x . . . x . . . |\n1-4 snare | . . x . . . x . |';
  assert.equal(printPart(parsePart(drums), { lanes: true }), drums);
  const bass = '9-16 | C2 G1 | C2 _ Bb1 G1 |';
  assert.equal(printPart(parsePart(bass), { flats: true }), bass);
});

test('any part comes back from its text exactly', () => {
  let seed = 7;
  const below = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor(seed / 2147483648 * n);
  };
  for (const time of ['4/4', '3/4', '6/8', '7/8', '5/4', '2/2']) {
    const [beats, unit] = time.split('/').map(Number) as [number, number];
    for (const step of [960, 240, 160, 1]) {
      for (let k = 0; k < 20; k++) {
        const bars = 1 + below(6);
        const free: number[] = [];
        const all: Note[] = Array.from({ length: 1 + below(40) }, () => ({
          start: Math.floor(below(bars * beats * 3840 / unit) / step) * step,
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
      }
    }
  }
});
