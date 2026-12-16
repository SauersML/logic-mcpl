import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Part } from '../src/logic.js';
import { NOTATION, NotationError, parsePart } from '../src/notes.js';

const short = (part: Part): number[][] => part.notes.map((n) => [n.start, n.length, n.pitch, n.velocity]);

test('the examples in the notation text all work', () => {
  const examples = NOTATION.split('\n\n').filter((block) => /^ {2}\d/m.test(block) && block.includes('|'));
  assert.equal(examples.length, 4);
  for (const chord of NOTATION.match(/^ {2}[({].*?(?= {2})|\((?:[A-G]\S* ?)+\)~/gm)!) assert.ok(parsePart(`1 | ${chord} |`).notes.length > 1, chord);
  for (const example of examples) assert.ok(parsePart(example).notes.length || parsePart(example).curves);
});

test('any number of notes go evenly across a bar, as the text says, and whoever counts wrong hears how', () => {
  assert.ok(NOTATION.includes('| [C3 E3 G3 B3] |'));
  for (const [time, each] of [['4/4', 960], ['7/4', 1680]] as const) {
    assert.deepEqual(short(parsePart(`time ${time}\n5 | [C3 E3 G3 B3] |`)), [60, 64, 67, 71].map((pitch, i) => [i * each, each, pitch, 90]));
  }
  assert.throws(() => parsePart('time 7/4\n5 | C3 E3 G3 B3 |'), /has 4 cells, which don't fit 7 beats\. Count again, or put uneven groups in \[ \], the whole bar too: \| \[C3 E3 G3 B3\] \| is four notes evenly across it/);
});

test('a part that names no time is counted in the song\'s, and hears so if its cells don\'t fit', () => {
  const seven = '1 | C3 . . . . . . D3 . . . . . . |';
  assert.deepEqual(short(parsePart(seven, '7/4')), [[0, 480, 60, 90], [3360, 480, 62, 90]]);
  assert.equal(parsePart(seven, '7/4').time, '7/4');
  assert.equal(parsePart('time 4/4\n1 | C3 |', '7/4').time, '4/4', 'what the part says itself comes first');
  assert.throws(() => parsePart(`${seven}\n2 | C3 C3 C3 |`), (error: Error) => {
    const told = "The part doesn't name its time, so it was counted in 4/4. If it is meant in another, write that above the first bar, like: time 3/4";
    assert.equal(error.message.split(told).length, 2, 'once, however many bars are wrong');
    return /^line 1, bar 1: has 14 cells, which don't fit 4 beats\. .*\nline 2, bar 2: has 3 cells, which don't fit 4 beats\. /.test(error.message);
  });
  assert.throws(() => parsePart('1 | C3 C3 C3 C3 |', '3/4'), /so it was counted in 3\/4\. .* like: time 4\/4$/);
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

test('a rolled chord begins note by note, in the order it is written, and ends together', () => {
  const times = (text: string) => parsePart(text).notes.map((n) => [n.pitch, n.start, n.start + n.length]);
  assert.deepEqual(times('1 | (D2 A2 D3 F#3)~ _ . . |'), [[50, 0, 1920], [57, 60, 1920], [62, 120, 1920], [66, 180, 1920]]);
  assert.deepEqual(times('1 | (F#3 D3 A2 D2)~40 . . . |'), [[66, 0, 960], [62, 40, 960], [57, 80, 960], [50, 120, 960]]);
  assert.deepEqual(times("1 | . {C}'~30+20 . . |"), [[48, 980, 1460], [52, 1010, 1460], [55, 1040, 1460]]);
  assert.deepEqual(times('1 | . {C5}=500~-20 . . |'), [[48, 940, 1440], [55, 1000, 1440]]);
  // What a newcomer wrote before there was a sign for it.
  assert.deepEqual(short(parsePart('1 | (D2:48 A2:36+60 D3:36+120 F#3:40+180) |')), [[0, 3840, 50, 48], [60, 3780, 57, 36], [120, 3720, 62, 36], [180, 3660, 66, 40]]);
  assert.deepEqual(times('1 | . (C3 E3-20)~50+5 . . |'), [[60, 965, 1925], [64, 995, 1925]]);
  // It begins with the swing, and a pitch that comes again ends the one before.
  assert.deepEqual(times('swing 67 1/8\n1 | [C3 (D3 A3)~] . . . |').slice(1), [[62, 643, 960], [69, 703, 960]]);
  assert.deepEqual(times('1 | (C3 E3)~ (C3 E3)~-20 . . |'), [[60, 0, 940], [64, 60, 960], [60, 940, 1900], [64, 1000, 1900]]);
});

test('swing moves every second note of its kind, and the note before lasts until then', () => {
  const times = (text: string) => parsePart(text).notes.map((n) => [n.start, n.start + n.length]);
  assert.deepEqual(times('swing 58 1/16\n1 | [C3 D3 E3 F3] . . . |'), [[0, 278], [278, 480], [480, 758], [758, 960]]);
  assert.deepEqual(times('swing 67% 1/8\n1 | C3 D3 E3 _ _ F3 . . |'), [[0, 643], [643, 960], [960, 2563], [2563, 2880]]);
  assert.deepEqual(times('swing 67 1/8\nlate 10\n1 | . D3\' . D3+5 . . . . |'), [[653, 811], [1618, 1935]]);
  assert.deepEqual(times('time 6/8\nswing 60 1/16\n1 | [C3 D3] E3 . . . . |'), [[0, 288], [288, 480], [480, 960]]);
});

/** One more bar, so that the swing has something to move. */
const withSwing = (text: string, beats = 4) => parsePart(`${text}\n9 | [. C-1 . .] [. C-1]${' .'.repeat(beats - 2)} |`).notes.filter(({ pitch }) => pitch > 12);

test('with swing, triplets and other groups off its grid stay even', () => {
  const starts = (text: string) => withSwing(text).map((n) => n.start);
  assert.deepEqual(starts('swing 60 1/16\n1 | [C3 D3 E3] . [C3 D3 E3 F3 G3 A3] . |'), [0, 320, 640, 1920, 2080, 2240, 2400, 2560, 2720]);
  assert.deepEqual(starts('swing 60 1/8\n1 | [C3 D3 E3 F3 G3 A3] . . . |'), [0, 160, 320, 480, 640, 800]);
  assert.deepEqual(starts('swing 60 1/8\n1 | . [C3 D3 E3] . . . . . . |'), [576, 704, 832]); // a triplet that begins on the late eighth has less room
  assert.deepEqual(starts('swing 60 1/8\n1 | [C3 D3 E3 F3] . . . |'), [0, 288, 576, 768]); // finer notes share the room
});

test('a group inside an even group is even too, also where it would meet the grid again', () => {
  const times = (text: string) => withSwing(text, 3).map((n) => [n.start, n.length]);
  assert.deepEqual(times('time 3/4\nswing 67 1/8\n1 | [B3 [C4 [C3 D3 E3]] F3 G3] |'), times('time 3/4\n1 | [B3 [C4 [C3 D3 E3]] F3 G3] |'));
  assert.deepEqual(times('time 3/4\nswing 67 1/8\n1 | [[C3 D3 E3] F3 G3 A3] |'), times('time 3/4\n1 | [[C3 D3 E3] F3 G3 A3] |'));
});

test('with any swing, a full line has no gap and no overlap', () => {
  for (const share of [50, 54.5, 58, 66.67, 75]) for (const step of ['1/8', '1/16']) {
    const { notes } = parsePart(`swing ${share} ${step}\n1-2 | C3 [D3 E3] [C3 D3 E3 F3] [G3 A3 B3] | [C3 D3 E3 F3 G3 A3 B3 C4] [D3 E3 F3] C3 [D3 [E3 F3]] |`);
    assert.equal(notes.at(-1)!.start + notes.at(-1)!.length, 7680);
    notes.slice(1).forEach((n, i) => assert.equal(notes[i]!.start + notes[i]!.length, n.start, `${share} ${step}, note ${i}`));
    if (share === 50) assert.deepEqual(notes, parsePart('1-2 | C3 [D3 E3] [C3 D3 E3 F3] [G3 A3 B3] | [C3 D3 E3 F3 G3 A3 B3 C4] [D3 E3 F3] C3 [D3 [E3 F3]] |').notes);
  }
});

test('the drum names are in the text an agent reads', () => {
  for (const name of ['kick', 'open-hat', 'low-tom']) assert.match(NOTATION, new RegExp(`drum names:.*\\b${name}\\b`));
});

test('every mistake is named, with its line and bar', () => {
  const mistakes: Array<[string, RegExp]> = [
    ['1 | C3 C3 C3 |', /line 1, bar 1: has 3 cells, which don't fit 4 beats/],
    ['1 | C3 | H3 . |', /line 1, bar 2: "H3" is not a note/],
    ['1 | _ C3 |', /bar 1: the _ on beat 1 has no note before it/],
    ['1 | C3\':90 |', /after C3. The order is velocity, length, timing: C3:110=470\+12/],
    ['1 | (C3 E3)~:90 |', /after \(C3 E3\). The order is velocity, length, roll, timing: \(C3 E3\):110=470~40\+12/],
    ['1 | C3~ |', /~ rolls the notes of a chord, and C3 is only one/],
    ['1 kick | x~ . |', /~ rolls the notes of a chord, and x is only one/],
    ['1 | (C3 E3) ~ |', /a ~ among notes stands right behind the chord that it rolls, without a space: \(C3 E3 G3\)~/],
    ['1 | (C3 E3)~0 |', /~0 has no time between the notes\. Leave it out, or write how many ticks: ~60/],
    ['1 | (C3 E3\') |', /I can't read "E3'" in \(C3 E3'\)\. Inside \( \) a note can have a velocity and a timing: A2:36\+60\. Its length is the chord's/],
    ['1 | (C3 H3:90) |', /"H3" is not a note/],
    ['1 | [(C3 E3 G3 C4 E4)~ . . .] . . . |', /^\(C3 E3 G3 C4 E4\)~ at bar 1, beat 1 is over after 240 ticks, and its E4 would only begin 240 ticks after the first\. Roll it faster, or hold it longer$/],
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
    ['late 5000\n1 | C3 |', /line 1: late 5000 is more than a quarter note, which is 960 ticks/],
    ['1 snare late -961 | x |', /late -961 is more than a quarter note/],
    ['1 | C3+9999999 |', /^C3 at bar 2605, .* starts after the part's last bar\. Make it less late, or write another bar$/],
    ['swing 58\n1 | C3 |', /line 1: "swing 58" doesn't say how much and which notes\. Write it like swing 58 1\/16/],
    ['swing 80 1/8\n1 | C3 |', /swing 80 is outside 50 \(straight\) to 75/],
    ['swing 60 1/8\ntime 6/8\n1 | C3 |', /^swing 60 1\/8 doesn't fit 6\/8: what swings has to be shorter than a beat there, like 1\/16$/],
    ['swing 56 1/16\n1 | A1 _ _ . A1 . C2 _ |\n2 | A1 _ _ . . G1 E1 _ |', /^swing 56 1\/16 moves nothing: no note begins on a second sixteenth\. Your offbeats are eighths, so write swing 56 1\/8, or take the line out$/],
    ['swing 56 1/16\n1 | C3 D3 . . |', /^swing 56 1\/16 moves nothing: no note begins on a second sixteenth\. Take the line out$/],
    ['swing 67 1/8\n1 | [C3 D3 E3] . . . |', /^swing 67 1\/8 moves nothing: no note begins on a second eighth\. Take the line out$/],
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
