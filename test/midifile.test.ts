import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeMidi } from '../src/midifile.js';
import { parsePart } from '../src/notes.js';

/** The part as a file in hex, and the file the standard asks for: one track with these events, written out by hand. */
const written = (text: string, pad = false, name = 'a'): string => Buffer.from(writeMidi(parsePart(text), { name, pad })).toString('hex');
const file = (events: string, name = '00 ff0301 61'): string => {
  const track = (name + events + '00 ff2f00').replace(/\s/g, '');
  return `4d546864000000060000000103c04d54726b${(track.length / 2).toString(16).padStart(8, '0')}${track}`;
};

test('notes become the bytes the MIDI file standard asks for', () => {
  assert.equal(written('1 | C3:100 |'), file('00 903c64  9e00 803c00'));
});

test('a repeated note ends before it starts again', () => {
  assert.equal(written('1 | C3 C3 |'), file('00 903c5a  8f00 803c00  00 903c5a  8f00 803c00'));
});

test('silence at either end is held only when asked', () => {
  assert.equal(written('1 | . C3 |', false), file('8f00 903c5a  8f00 803c00'));
  assert.equal(written('1 | . C3 |', true), file('00 b06e00  8f00 903c5a  8f00 803c00'));
  assert.equal(written('1 | C3 |', true), written('1 | C3 |', false));
  assert.equal(written('1 | C3 . |', true), file('00 903c5a  8f00 803c00  8e7f b06e00').replace(/00ff2f00$/, '01ff2f00'));
});

test('silence at the end counts, and the time signature stays out of the file', () => {
  assert.equal(written('time 6/8\n1 | C3 . |'), file('00 903c5a  8b20 803c00').replace(/00ff2f00$/, '8b20ff2f00').replace('4d54726b00000012', '4d54726b00000013'));
});

test('the name may be in any language', () => {
  assert.equal(written('1 | C3 |', false, 'Bä'), file('00 903c5a  9e00 803c00', '00 ff0303 42c3a4'));
});

test('notes a MIDI file can\'t hold are refused', () => {
  const note = { start: 0, length: 960, pitch: 60, velocity: 90 };
  assert.throws(() => writeMidi({ from: 1, bars: 1, time: '4/4', notes: [note, { ...note, start: 480 }] }, { name: 'a', pad: false }), /still sounds/);
});
