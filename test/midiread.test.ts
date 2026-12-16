import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messagesOf } from '../src/curves.js';
import { writeMidi } from '../src/midifile.js';
import { readMidi } from '../src/midiread.js';
import { parsePart } from '../src/notes.js';

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex.replace(/\s/g, ''), 'hex'));
/** Two tracks, and 480 ticks to a quarter note: half of ours. */
const HEADER = '4d546864 00000006 0001 0002 01e0';

test('it reads tempo, time signature, key, markers, running status and other units', () => {
  const song = readMidi(bytes(`${HEADER}
    4d54726b 0000001c 00ff510307a120 00ff580406031808 8360ff060456657273 00ff2f00
    4d54726b 00000020 00ff5902ff00 00e10040 00913c64 8170 3c00 00 4040 8170 4000 00d105 00ff2f00`));
  assert.deepEqual([song.tempos, song.times, song.markers, song.flats, song.exact], [[{ at: 0, bpm: 120 }], [{ at: 0, time: '6/8' }], [{ at: 960, name: 'Vers' }], true, true]);
  assert.deepEqual(song.tracks[1], {
    notes: [{ start: 0, length: 480, pitch: 60, velocity: 100 }, { start: 480, length: 480, pitch: 64, velocity: 64 }],
    messages: [{ at: 0, bytes: [0xe0, 0, 0x40] }, { at: 960, bytes: [0xd0, 5] }],
    channels: [2],
  });
});

test('what we write comes back to the tick, with its name and its curves', () => {
  const part = parsePart('time 3/4\n5 | . (C3:1 E3) [G3 A3 B3] |\n6 | C4 _ _ |\n5-6 expression | 30 ~ 90 | 60 |');
  const { tracks, times, exact } = readMidi(writeMidi(part, { name: 'Bässe', pad: false }));
  assert.deepEqual([tracks.length, tracks[0]!.name, tracks[0]!.channels, times, exact], [1, 'Bässe', [1], [], true]);
  assert.deepEqual(tracks[0]!.notes, part.notes);
  assert.deepEqual(tracks[0]!.messages, messagesOf(part));
});

test('notes of one pitch may overlap, as a person can play them', () => {
  const [track] = readMidi(bytes(`${HEADER.replace('0002', '0001')} 4d54726b 00000014 00903c64 60903c50 60803c00 60803c00 00ff2f00`)).tracks;
  assert.deepEqual(track!.notes, [{ start: 0, length: 384, pitch: 60, velocity: 100 }, { start: 192, length: 384, pitch: 60, velocity: 80 }]);
});

test('a file that counts finer than Logic is rounded, and says so', () => {
  const song = readMidi(bytes(`${HEADER.replace('01e0', '0780')} 4d54726b 0000000d 01903c64 8a00803c00 00ff2f00`));
  assert.deepEqual([song.exact, song.tracks[0]!.notes[0]!.start], [false, 1]);
});

test('damaged files are refused, never half read', () => {
  const good = writeMidi(parsePart('1 | C3 |'), { name: 'x', pad: false });
  assert.throws(() => readMidi(good.subarray(0, good.length - 6)), /cut short/);
  assert.throws(() => readMidi(bytes('00010203')), /not a MIDI file/);
  assert.throws(() => readMidi(bytes(`${HEADER} 4d54726b 00000008 00903c64 00ff2f00`)), /a note never ends/);
  assert.throws(() => readMidi(bytes(`${HEADER} 4d54726b 0000000c 00ff060141 003c64 00ff2f00`)), /an event has no kind/);
});
