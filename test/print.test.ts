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
    'time 3/4\nvel 58\n1 | {Am} |\n2 | F2 (A2 C3):64 (A2 C3) |\n1-2 pedal | down |',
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

test('a glide that was played in live comes back as it was written, however often', () => {
  const below = dice(4);
  for (const text of [
    '1 | A2 |\n1 bend | 0 _ ~ 2 0 _ _ _ |',
    '4 | A2 |\n4 bend | 0 _ ~ 2 0 _ _ _ |',
    '1 | A2 |\n1 bend | -1.5 _ ~ 2 _ ~ -2 _ |',
    '1-4 | C3 |\n1-4 expression | 40 ~ 110 ~ |',
  ]) {
    for (const lag of [3, 12]) {
      let again = text;
      for (let k = 0; k < 3; k++) {
        const part = parsePart(again);
        let last = 0;
        const messages = messagesOf(part).map(({ at, bytes }) => ({ at: last = Math.max(last, at + below(lag + 1)), bytes }));
        const { text: read, left } = textOf({ ...part, messages }, {}, 12);
        assert.deepEqual([read, left], [text, []]);
        again = read;
      }
    }
  }
});

test('chords have names, and black keys the ones of the key', () => {
  const back = (text: string) => printPart(parsePart(text));
  for (const text of [
    '1 | {Bbmaj7} {Eb/G} {Cm7} {F7} |', // B flat major
    '1 | {Em} {C} {D/F#} {B7} |', // E minor
    '1 | A2 G#2 {Am} {E}:100 |', // A minor, with its leading note
    '1 | E3 B3 D#3 G3 |\n2 | A3 C4 B3 D#4 |', // E minor, also without its F#
    '1 | (C2 G2) (C3 E3 G3) (C2 E2 G2 Bb4) . |', // two notes, an octave higher, one more on top
    '1 | {D} {A} {F#} {Bm} |\n2 | {Gm} {D} _ _ |', // D major: the same key is A# in one bar and Bb in the next
    '1 | {Em} (D#2 A2 G3) {C} (D#2 A2) |', // a B7 without its B
    '1 | {C} {G7} {Fm} {C} |\n2 | {C} {E} {Am} {Bb} |\n3 | {B7} {Em} {Ab} {C} |',
  ]) assert.equal(back(text), text);
  assert.equal(back('1 | (C2:80 E2 G2) |'), '1 | (C2:80 E2 G2) |');
  assert.equal(printPart(parsePart('1 | {Bbmaj7} |'), { flats: false }), '1 | {A#maj7} |');
});

test('a waltz comes back as its helper wrote it, all of it or only its end', () => {
  const guitar = `time 3/4
vel 38
14 | Bb1:52 G2 D3:41 G3:46 D3 G2:34 |
15 | A1:50 A2:37 D3:40 F#3:43 D3:37 A2:33 |
16 | B1:48 A2:35 D#3:39 F#3:42 D#3:36 A2:32 |
17 | {A}~22 (A2 C#3 F#3)~22 (A2 D3 F#3):34 |
18 | (D2 A2 D3 F#3)~90 |
14-16 pedal | down |
17 pedal | down _ down |
18 pedal | down |`;
  // The pedal is up before bar 14, or goes down with each bar before, too.
  for (const pedal of ['', '11-13 pedal | down |\n']) {
    const part = parsePart(`time 3/4\nvel 38\n11-13 | D2 A2 D3 F#3 D3 A2 |\n${pedal}${guitar.split('\n').slice(2).join('\n')}`), below = dice(5);
    // Played in live, each note a tick late or not, and the pedal a tick late.
    const track = { notes: part.notes.map((n) => ({ ...n, start: n.start + below(2) })), messages: messagesOf(part).map((m) => ({ ...m, at: m.at + 1 })) };
    const { text } = textOf(heardIn(track, 3 * 2880, { from: 14, bars: 5, time: '3/4' }), {}, 12);
    assert.equal(text.replace(/~2[1-3]/g, '~22').replace(/~(89|91)/g, '~90'), guitar);
  }
});

test('a rolled chord comes back as one', () => {
  for (const text of [
    'time 3/4\n1 | (D2 A2 D3 F#3)~ |',
    'time 3/4\nvel 36\n1 | (D2:48 A2 D3 F#3:40)~50 |',
    '1 | {Am7}~ (E3 C3 A2)~40 _ . |',
    "1 | . {C}'~30+20 (C3 E3 G3)=500~-20 . |",
    '1 | (D2 D3 A2+90) (C3 G3)~45 _ (C2 G2+10) |',
    'late 25\n1 | {C}~ E3 {F}~ E3 |',
    'swing 67 1/8\n1 | C3 {C}~ D3 E3 {F}~30 D3 E3 D3 |',
  ]) {
    const { text: again, about, left } = around(text);
    assert.deepEqual([again, about, left], [text, [], []]);
  }
  // Four thirty-seconds that are held are the same as a slow roll. Two are two notes.
  assert.equal(printPart(parsePart('1 | (C3 E3 G3 C4)~120 |')), '1 | (C3 E3 G3 C4)~120 |');
  assert.doesNotMatch(printPart(parsePart('1 | (C3 G3)~120 |')), /~|\+/);
});

test('a chord that a person has rolled is one too', () => {
  const played = [[4, 3790, 50], [58, 3745, 57], [131, 3665, 62], [184, 3620, 66]].map(([start, length, pitch]) => ({ start: start!, length: length!, pitch: pitch!, velocity: 60 }));
  const read = (notes: Note[], near: number) => textOf({ from: 1, bars: 1, time: '4/4', notes, messages: [] }, {}, near);
  const { text, moved, off } = read(played, 12);
  assert.equal(text, 'vel 60\n1 | (D2 A2 D3 F#3)=3804~ |');
  assert.deepEqual([moved, off], [4, 11]);
  assert.equal(read(played, 150).text, 'vel 60\n1 | (D2 A2 D3 F#3)~ |');
  assert.deepEqual(parsePart(read(played, 0).text).notes, played); // every tick
  // A run up a scale that isn't held is none.
  const run = [0, 120, 240, 360].map((start, i) => ({ start, length: 120, pitch: 60 + i, velocity: 90 }));
  assert.doesNotMatch(read(run, 12).text, /~/);
});

test('what was played as one chord is one, though no two fingers are alike', () => {
  const hand = [[0, 3680, 52], [4, 3684, 59], [9, 3680, 62], [500, 460, 67], [506, 452, 71]].map(([start, length, pitch]) => ({ start: start!, length: length!, pitch: pitch!, velocity: 60 }));
  const read = (notes: Note[], near: number, lanes = false) => textOf({ from: 1, bars: 1, time: '4/4', notes, messages: [] }, { lanes }, near);
  const { text, off } = read(hand, 12);
  assert.equal(text, 'vel 60\n1 | (E2 B2 D3)=3680 |\n1 | . (G3 B3)=460+20 . . . . . . |');
  assert.equal(off, 9);
  assert.deepEqual(parsePart(read(hand, 0).text).notes, hand);
  // The same pitch twice in one chord would be one note too few.
  const flam = [hand[0]!, { ...hand[1]!, length: 6 }, { ...hand[1]!, start: 11, length: 3672 }];
  assert.equal(parsePart(read(flam, 12).text).notes.length, 3);
  // A flam stays where it was played, also beside a note that both of its hits could join.
  const beside = [[230, 720, 28], [232, 718, 48], [238, 712, 48]].map(([start, length, pitch]) => ({ start: start!, length: length!, pitch: pitch!, velocity: 90 }));
  assert.deepEqual(parsePart(read(beside, 12).text).notes.filter(({ pitch }) => pitch === 48).map(({ start }) => start), [232, 238]);
});

test('with swing, too, it says how far a note was moved at most', () => {
  const played = [[104, 390, 62], [763, 604, 67], [766, 591, 55], [778, 606, 65], [1472, 431, 49], [2189, 568, 61], [2865, 493, 49], [2866, 484, 66]].map(([start, length, pitch]) => ({ start: start!, length: length!, pitch: pitch!, velocity: 90 }));
  const { text, off } = textOf({ from: 1, bars: 1, time: '4/4', notes: played, messages: [] }, { lanes: false }, 40);
  assert.match(text, /^swing 60 1\/16$/m);
  const { notes } = parsePart(text);
  assert.equal(off, Math.max(...played.map((n) => Math.abs(n.start - notes.find((b) => b.pitch === n.pitch && Math.abs(b.start - n.start) < 100)!.start))));
});

test('any rolled chords come back exactly', () => {
  const below = dice(9);
  for (let k = 0; k < 200; k++) {
    const cells = Array.from({ length: 4 }, () => {
      const pitches = [...new Set(Array.from({ length: 2 + below(4) }, () => 48 + below(24)))];
      const one = (pitch: number) => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][pitch % 12]}${Math.floor(pitch / 12) - 2}${below(3) ? '' : `:${20 + below(90)}`}${below(4) ? '' : `+${below(150)}`}`;
      if (pitches.length < 2) return '.';
      return `(${pitches.map(one).join(' ')})${["", "'", '=700'][below(3)]}${below(2) ? '' : `~${1 + below(75)}`}${below(3) ? '' : `+${below(60)}`}`;
    });
    const text = `1 | ${cells.join(' ')} |`;
    const part = parsePart(text);
    const again = textOf({ ...part, messages: [] }).text;
    assert.deepEqual(parsePart(again).notes, part.notes, `${text}\n--- came back as\n${again}`);
  }
});

test('drums say only what is played, always in the same order, and no velocity for all that would surprise a new hit', () => {
  const beat = '1-4 kick | x . . . x . . . |\n1 snare | . . x . . . x . |\n3-4 snare | . . x . . . x . |\n1-4 hat | x:50 x:50 x:50 x:50 x:50 x:50 x:50 x:50 |';
  assert.equal(printPart(parsePart(beat), { lanes: true }), beat);
  const pause = 'vel 70\n1-4 kick | x . | x . | . | x . |\n1-2 snare | . x |\n4 snare | . x |';
  const text = printPart(parsePart(pause), { lanes: true });
  assert.equal(text, 'vel 70\n1-2 kick | x . |\n3 kick | . |\n4 kick | x . |\n1-2 snare | . x |\n4 snare | . x |');
  assert.deepEqual(parsePart(text), parsePart(pause));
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
  assert.deepEqual(tidy(twice, 12), { notes: [{ ...twice[0], length: 300 }, twice[1]], moved: 0, cut: 1, twice: 0, off: 0 });
  assert.deepEqual(twice[0]!.length, 480); // what was read stays as it was
});

test('a flam stays one, and a doubled note is written once', () => {
  const hit = (start: number, length: number, velocity: number) => ({ start, length, pitch: 38, velocity });
  const { text, left } = textOf({ from: 1, bars: 1, time: '4/4', messages: [], notes: [hit(955, 20, 40), hit(962, 240, 110), hit(2880, 200, 60), hit(2880, 240, 90)] }, { lanes: true }, 12);
  assert.deepEqual(left, ['one note that was there twice at the same moment: the louder one is in the text']);
  assert.deepEqual(parsePart(text).notes.map(({ start, length, velocity }) => [start, length, velocity]), [[955, 7, 40], [962, 238, 110], [2880, 240, 90]]);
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

test('what still sounds from before, or stands in a bar that is only there for an early note, is named', () => {
  const note = (start: number, length: number, pitch: number) => ({ start, length, pitch, velocity: 90 });
  const pad = [note(0, 7680, 48), note(0, 5280, 52), note(3000, 845, 72), note(3840, 960, 60)]; // the C5 is let go five ticks late
  const read = (notes: Note[], messages: Message[] = []) => textOf(heardIn({ notes, messages }, 3840, { from: 9, bars: 1, time: '4/4' }), {}, 12);
  assert.deepEqual(read(pad).left, ['E2 from before, still sounding until bar 9, beat 2.5', 'C2 from before, still sounding until bar 10']);
  assert.equal(read(pad).text, '9 | C3 . . . |');
  const early = [note(0, 960, 60), note(960, 960, 62), note(3830, 960, 64)];
  assert.deepEqual(read([note(0, 3845, 48), note(3830, 960, 64)]).left, ['one other note in bar 8, which is only here because a note comes early']); // let go just after the bar line
  assert.deepEqual([read(early).text, read(early).left], ['8 | . |\n9 | E3 . . . |', ['2 other notes in bar 8, which is only here because a note comes early']]);
  assert.deepEqual(read(pad.slice(3), cc(7, [0, 100])).left, ['controller 7 (volume): set before bar 9']);
  assert.deepEqual(read(pad.slice(3), cc(7, [0, 100], [4000, 90])).left, ['controller 7 (volume): once in bar 9, and before']);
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
