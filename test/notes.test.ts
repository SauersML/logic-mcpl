import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Part } from '../src/logic.js';
import { NOTATION, NotationError, parsePart } from '../src/notes.js';

const short = (part: Part): number[][] => part.notes.map((n) => [n.start, n.length, n.pitch, n.velocity]);

test('the examples in the notation text all work', () => {
  const examples = NOTATION.split('\n\n').filter((block) => /^ {2}\d/m.test(block) && block.includes('|'));
  assert.equal(examples.length, 4);
  for (const example of examples) assert.ok(parsePart(example).notes.length || parsePart(example).curves);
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

test('a range repeats what is written for it', () => {
  assert.deepEqual(parsePart('1-4 | C3 | D3 |').notes.map((n) => n.pitch), [60, 62, 60, 62]);
  assert.deepEqual(short(parsePart('1-2 kick | x . x:120 . |')), [[0, 960, 36, 90], [1920, 960, 36, 120], [3840, 960, 36, 90], [5760, 960, 36, 120]]);
});

test('a note moved early or late does not run into the next one of its pitch', () => {
  const times = (text: string) => parsePart(text).notes.map((n) => [n.start, n.length]);
  assert.deepEqual(times('1 hat | x x+80 x x+80 . . . . |'), [[0, 480], [560, 400], [960, 480], [1520, 480]]);
  assert.deepEqual(times('1 | A1 A1-20 A1 A1-20 |'), [[0, 940], [940, 960], [1920, 940], [2860, 960]]);
  assert.deepEqual(times('1 | {A5}+20 {A5} . . |'), [[20, 940], [20, 940], [960, 960], [960, 960]]);
  assert.deepEqual(times('1 | . . . C3 | C3-20 . . . |'), [[2880, 940], [3820, 960]]);
  assert.deepEqual(times('1 | (C3 E3) C3-20 . . |'), [[0, 940], [0, 960], [940, 960]]); // only the note that comes again
});

test('late moves a whole part, a line or a note, and it adds up', () => {
  const starts = (text: string) => parsePart(text).notes.map((n) => n.start);
  assert.deepEqual(short(parsePart('late 40\n1 | A1 _ C2 C2+10 |')), [[40, 1920, 45, 90], [1960, 960, 48, 90], [2930, 960, 48, 90]]);
  assert.deepEqual(starts('late 10\n1 kick | x . x . |\n1 snare late 15 | . x+5 . x |'), [10, 990, 1930, 2905]);
  assert.deepEqual(starts('1 late 15 | C3 . . . |'), [15]);
  assert.deepEqual(starts('late -20\n8 | . |\n9 | C3 E3 . . |'), [3820, 4780]);
  assert.deepEqual(starts('late -20\n1 | C3+20 E3 . . |'), [0, 940]);
  // The line before gives way only where the lateness differs.
  assert.deepEqual(short(parsePart('1 snare late 30 | x _ . . |\n1 snare | . . x . |')), [[30, 1890, 38, 90], [1920, 960, 38, 90]]);
});

test('the drum names are in the text an agent reads', () => {
  for (const name of ['kick', 'open-hat', 'low-tom']) assert.match(NOTATION, new RegExp(`drum names:.*\\b${name}\\b`));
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
    ['1-7 | C3 | D3 |', /line 1: 2 bars are written for bars 1-7, which is 7 bars/],
    ['1 | C3 |\nvel 80', /line 2: "vel 80" must come before the first bar/],
    ['1 | C3 |\n1 | . C3 |', /C3 at bar 1, beat 3 starts while the C3 from bar 1, beat 1 still sounds/],
    ['1 | C3=1500 C3 . . |', /starts while the C3 from bar 1, beat 1 still sounds/],
    ['1 | C3+1000 C3 . . |', /still sounds/],
    ['1 | C3-1 |', /1 ticks before the part begins\. Nothing can come before bar 1/],
    ['late soon\n1 | C3 |', /line 1: "soon" is not a number of ticks/],
    ['1 | C3 |\nlate 40\n2 | C3 |', /line 2: "late 40" must come before the first bar\. For one line only, write it there: 9 late 40 \|/],
    ['1 | C3 |\n1 bend late 20 | 0 |', /line 2: .*Write late 20 before the first bar/],
    ['late -20\n1 | C3 E3 G3 C4 |', /^C3 at bar 1, beat 1 is 20 ticks before the part begins\. Nothing can come before bar 1, so take the minus away, or give this note a plus$/],
    ['9 | C3-30 |', /30 ticks before the part begins\. Give it room with a silent bar: 8 \| \. \|/],
    ['', /There are no bars/],
  ];
  for (const [text, message] of mistakes) {
    assert.throws(() => parsePart(text), (e) => e instanceof NotationError && message.test(e.message), text);
  }
  assert.throws(() => parsePart('1 | H1 |\n2 | H2 |'), /line 1, bar 1.*\n.*line 2, bar 2/);
});
