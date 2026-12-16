import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMidi, writeMidi } from '../src/midifile.js';
import { parsePart } from '../src/notes.js';

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.replace(/\s/g, ''), 'hex'));
const HEADER = '4d546864 00000006 0001 0002 01e0';

test('a part goes into a file and comes back exactly', () => {
  const part = parsePart('5 | . (C3:1 E3) [G3 A3 B3] C4\' |\n6 | C4 _ _ _ |');
  const song = readMidi(writeMidi(part, 'Bässe'));
  assert.equal(song.exact, true);
  assert.equal(song.tracks.length, 1);
  assert.equal(song.tracks[0]!.name, 'Bässe');
  assert.deepEqual(song.tracks[0]!.notes, part.notes);
});

test('the file leaves the project\'s tempo, key and time signature alone', () => {
  const song = readMidi(writeMidi(parsePart('time 6/8\n1 | C3 |'), 'x'));
  assert.deepEqual([song.tempos, song.times, song.markers], [[], [], []]);
  assert.equal(song.tracks[0]!.others, 0);
});

test('a late first note gets something before it, so Logic keeps the silence', () => {
  assert.equal(readMidi(writeMidi(parsePart('1 | . C3 |'), 'x')).tracks[0]!.others, 1);
});

test('the bytes are the ones the MIDI file standard asks for', () => {
  assert.deepEqual(writeMidi(parsePart('1 | C3:100 |'), 'a'), bytes(`
    4d546864 00000006 0000 0001 03c0
    4d54726b 00000012 00ff030161 00903c64 9e00803c00 00ff2f00`));
});

test('it reads tempo, time signatures, markers, running status and other units', () => {
  const song = readMidi(bytes(`${HEADER}
    4d54726b 0000001c 00ff510307a120 00ff580406031808 8360ff060456657273 00ff2f00
    4d54726b 00000017 00e00040 00903c64 8170 3c00 00 4040 8170 4000 00ff2f00`));
  assert.deepEqual(song.tempos, [{ at: 0, bpm: 120 }]);
  assert.deepEqual(song.times, [{ at: 0, time: '6/8' }]);
  assert.deepEqual(song.markers, [{ at: 960, name: 'Vers' }]);
  assert.deepEqual(song.tracks[1], {
    notes: [{ start: 0, length: 480, pitch: 60, velocity: 100 }, { start: 480, length: 480, pitch: 64, velocity: 64 }],
    others: 1,
  });
});

test('damaged files are refused, never half read', () => {
  const good = writeMidi(parsePart('1 | C3 |'), 'x');
  assert.throws(() => readMidi(good.subarray(0, good.length - 6)), /cut short/);
  assert.throws(() => readMidi(bytes('00010203')), /not a MIDI file/);
  assert.throws(() => readMidi(bytes(`${HEADER} 4d54726b 00000008 00903c64 00ff2f00`)), /1 notes never end/);
});
