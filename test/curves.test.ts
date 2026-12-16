import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backToRest, messagesOf } from '../src/curves.js';
import type { Shape } from '../src/logic.js';
import { writeMidi } from '../src/midifile.js';
import { parsePart } from '../src/notes.js';

/** One shape's points as [tick, value], with "~" where it glides on. */
const points = (text: string, shape: Shape) =>
  parsePart(text).curves?.find((curve) => curve.shape === shape)?.points.map(({ at, value, glides }) => (glides ? [at, value, '~'] : [at, value]));
const values = (text: string) => messagesOf(parsePart(text)).map(({ at, bytes }) => [at, bytes[2]]);

test('it stays on a number for its cell, and moves only in ~ cells', () => {
  assert.deepEqual(points('1 expression | 30 ~ 110 _ |', 'expression'), [[0, 30], [960, 30, '~'], [1920, 110]]);
  assert.deepEqual(points('1 expression | 30 _ ~ 110 |', 'expression'), [[0, 30], [1920, 30, '~'], [2880, 110]]);
  assert.deepEqual(points('1 bend | 0 ~ ~ [2 ~ 1.7 ~] |', 'bend'), [[0, 0], [960, 0, '~'], [2880, 2], [3120, 2, '~'], [3360, 1.7], [3600, 1.7, '~'], [3840, 0]]);
});

test('a ~ at the end goes on into the next bar, or back to where its line began', () => {
  const swell = [[0, 30], [960, 30, '~'], [1920, 110], [2880, 110, '~'], [3840, 30], [4800, 30, '~'], [5760, 110], [6720, 110, '~'], [7680, 30]];
  assert.deepEqual(points('1-2 expression | 30 ~ 110 ~ |', 'expression'), swell);
  assert.deepEqual(points('1 mod | 0 ~ |\n2 mod | 80 _ |', 'mod'), [[0, 0], [1920, 0, '~'], [3840, 80]]);
  assert.deepEqual(points('2 mod | 80 _ |\n1 mod | 0 ~ |', 'mod'), [[0, 0], [1920, 0, '~'], [3840, 80]]); // in any order
  assert.deepEqual(points('1-3 mod | 0 ~ | ~ | ~ 80 |', 'mod'), [[0, 0], [1920, 0, '~'], [9600, 80]]); // one glide over the bar lines
});

test('a curve that begins later starts from rest, so that the song can be played again', () => {
  assert.deepEqual(points('5 | C3 |\n6 bend | 1 ~ 2 _ |', 'bend'), [[0, 0], [3840, 1], [4800, 1, '~'], [5760, 2]]);
  assert.deepEqual(points('5 | C3 |\n6 expression | 40 |', 'expression'), [[0, 127], [3840, 40]]);
});

test('a value ends with its line, as a note does, but not at the end of the part', () => {
  assert.deepEqual(points('1-16 | D3 |\n9 bend | 0 _ ~ 2 |', 'bend')?.slice(-2), [[8 * 3840 + 2880, 2], [9 * 3840, 0]]);
  assert.deepEqual(points('1-16 | D3 |\n1-4 expression | 30 ~ 110 ~ |', 'expression')?.slice(-2), [[4 * 3840, 30], [4 * 3840, 127]]);
  assert.deepEqual(values('1-4 | {C} |\n1 pedal | down |'), [[0, 127], [3840, 0]]);
  assert.deepEqual(points('1-3 | D3 |\n1 mod | 80 |\n3 mod | 20 |', 'mod'), [[0, 80], [3840, 0], [7680, 20]]); // and the last one stays
});

test('in a late part the curves are as late as the notes, and none comes before the part', () => {
  assert.deepEqual(points('late 40\n1-2 | D3 |\n1 bend | 0 ~ 2 _ |', 'bend'), [[0, 0], [40, 0], [1000, 0, '~'], [1960, 2], [3880, 0]]);
  assert.deepEqual(points('late -20\n1 | . D3 . . |\n1 mod | 0 ~ 80 _ |', 'mod'), [[0, 0], [940, 0, '~'], [1900, 80]]);
  assert.deepEqual(values('late 200\n1 | C3 |\n1 pedal | up _ _ [up _ _ _ _ _ _ down] |'), [[0, 0], [3920, 127], [3920, 0]]);
});

test('with swing, a curve moves with the notes', () => {
  assert.deepEqual(points('swing 60 1/8\n1 | . D3 _ _ . . . . |\n1 bend | 0 1 _ ~ 2 _ _ _ |', 'bend'), [[0, 0], [576, 1], [1536, 1, '~'], [1920, 2]]);
  assert.equal(parsePart('swing 60 1/8\n1 | . D3 _ _ . . . . |').notes[0]!.start, 576);
});

test('the pedal is pressed anew at a change of chord, and is never left down', () => {
  assert.deepEqual(values('1-2 | {C} |\n1-2 pedal | down |'), [[0, 127], [3840, 0], [3930, 127], [7680, 0]]);
  assert.deepEqual(values('1 pedal | down _ up _ |'), [[0, 127], [1920, 0]]);
});

test('a glide goes in steps too small to hear, and arrives', () => {
  const bend = messagesOf(parsePart('1 | D3 |\n1 bend | 0 ~ 2 _ |')).map(({ at, bytes: [status, low = 0, high = 0] }) => ({ at, status, wheel: low + high * 128 }));
  assert.deepEqual([bend[0], bend.at(-1)], [{ at: 0, status: 0xe0, wheel: 8192 }, { at: 1920, status: 0xe0, wheel: 16383 }]);
  for (const [i, { wheel }] of bend.slice(1).entries()) {
    const cents = ((wheel - bend[i]!.wheel) * 200) / 8192;
    assert.ok(cents > 0 && cents < 4, `${cents} cents`);
  }
  // Nothing is said twice.
  const swell = values('1 expression | 0 ~ 127 ~ |');
  assert.ok(swell.every(([, value], i) => value !== swell[i - 1]?.[1]));
});

test('mistakes are named with their line and bar, and say how to go on', () => {
  const mistakes: [string, RegExp][] = [
    ['1 bend | 0 ~ 3 _ |', /^line 1, bar 1: 3 is outside -2 to 2, which is what bend can do$/],
    ['1 expression | loud |', /"loud" is not a value for expression. Write a number, ~ to glide/],
    ['1 expression | . 30 |', /"\." is not a value for expression/],
    ['1-2 mod | 0 ~ | _ 80 |', /^line 1, bar 2: there is a _ after a ~/],
    ['1 mod | ~ 80 |', /the ~ has no number before it/],
    ['1 mod | _ 80 |', /the _ has nothing before it/],
    ['1 mod | 0 |\n1 mod | 20 |', /^line 2, bar 1: there is a second line for mod here/],
    ['1 pedal | down ~ |', /it can't glide/],
    ['1 pedal | 64 |', /Write down, up, or _/],
    ['1 bend | 0 1 2 |', /has 3 cells, which don't fit 4 beats/],
    ['1 swell | 0 |', /I don't know the line name "swell".*expression/],
    ['1 bend | 5 |\n1 mod | 200 |', /^line 1, bar 1: 5 is.*\nline 2, bar 1: 200 is/],
  ];
  for (const [text, message] of mistakes) assert.throws(() => parsePart(text), (error: Error) => message.test(error.message) || assert.fail(`${text}\n${error.message}`));
});

test('a part without curves has none, and rest puts back only what was moved', () => {
  assert.equal('curves' in parsePart('1 | C3 |'), false);
  assert.deepEqual(backToRest(parsePart('1 | C3 |')), []);
  assert.deepEqual(backToRest(parsePart('1 | C3 |\n1 bend | 0 ~ 2 _ |\n1 expression | 20 |')), [[0xe0, 0, 64], [0xb0, 11, 127]]);
});

test('a MIDI file has the curves too, each before the note that starts with it', () => {
  const hex = Buffer.from(writeMidi(parsePart('1 | C3 D3 . . |\n1 mod | 0 90 _ _ |'), { name: 'a', pad: false })).toString('hex');
  assert.ok(hex.includes('00b00100 00903c5a 8740803c00 00b0015a 00903e5a'.replaceAll(' ', '')), hex);
});
