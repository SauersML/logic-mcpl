import { BEND, LINES, pointsOf, swaying, type Line, type ShapeCell } from './curves.js';
import type { Curve, Note, Part, Point } from './logic.js';

export const DRUMS: Record<string, number> = {
  kick: 36, rim: 37, snare: 38, clap: 39, 'low-tom': 45, hat: 42, 'pedal-hat': 44, 'open-hat': 46, 'mid-tom': 47,
  crash: 49, 'high-tom': 50, ride: 51, tambourine: 54, cowbell: 56, shaker: 70,
};

/** What an agent reads before it writes a part. The tests check that its examples work. The numbers for pp to ff are Logic's own: its Step Input Keyboard has commands such as "Velocity 80 (mf)". */
export const NOTATION = `One line per bar, or per run of bars. Bars are the song's bar numbers.

  9 | A1 . A1 A1 . G1 . E1 |
  10 | F1 _ _ _ G1 _ _ _ |

The cells in a bar share it equally: 8 cells in 4/4 are eighths, 4 are quarters, 1 is the whole bar.
  .            silence
  _            hold the note before it in this line, also over a bar line
  A1  F#2  Bb0 a note. C3 is middle C, as Logic names it
  (A2 C3 E3)   notes together
  {Am7}        a chord by name, its root between C2 and B2. {C/E} puts E in the bass
  [A2 B2 C3]   notes one after another inside one cell, here a triplet. As the only cell of a bar they go evenly across all of it: | [C3 E3 G3 B3] | is four notes in 4/4, and four across the seven beats in 7/4
After a note or chord, in this order:
  :110         velocity (1 to 127); an accent is a higher one. In Logic 32 is pp, 48 p, 64 mp, 80 mf, 96 f, 112 ff
  '            short: half its length.  =470  exactly 470 ticks long (960 to a quarter)
  +80  -20     start and end 80 ticks later, or 20 earlier: x x+80 x x+80 swings. If that pushes a note into the next one of its pitch, the first ends as the second begins
  A1:110'+20   all three together
A chord can be rolled, as on a guitar, a harp or a piano. Its notes begin one after the other in the order you write them, and end together:
  (D2 A2 D3 F#3)~     upwards, 60 ticks from note to note. (F#3 D3 A2 D2)~ goes down
  {Am7}:70~40         40 ticks from note to note
  (D2 A2:36+90 D3)    only the A2 begins 90 ticks later, and is softer
Repeat bars by giving a range. Two bars written for 9-16 play four times; a range they don't fill evenly is an error:

  9-16 | C2 _ G1 _ | C2 _ Bb1 G1 |

Drums, or any single pitch (F#1), can have a line each. x is a hit:

  1-4 kick | x . . . x . . . |
  1-4 snare | . . x . . . x . |
  1-4 hat | x:70 x:50 x:70 x:50 x:70 x:50 x:70 x:50 |

The drum names: ${Object.keys(DRUMS).join(', ')}.

Shape the sound while it plays, with a line for each thing that moves. It stays on a number for that cell, and on through _. It moves only in ~ cells, in one straight glide to the next number:

  1-4 expression | 30 ~ ~ ~ 110 ~ ~ ~ |
  9 bend | 0 _ ~ 2 |
  9-10 mod | 0 _ ~ ~ | 70 |
  1-8 pedal | down |

  expression   loudness inside the part, 0 to 127: each bar above swells and fades
  bend         semitones, -2 to 2. It bends every note that sounds
  vibrato      how far the pitch sways to each side, in cents: 30 is a singer's, 100 the most. It is for long notes: it runs on from note to note, so under quick ones write 0, or they start off pitch. It counts as bend, and both together can't go past 2 semitones. So for a D3 that is bent up to E3 and then sways, write the upper note: 9 | E3 _ _ _ |, 9 bend | -2 ~ 0 _ |, 9 vibrato | 0 _ ~ 30 |
  mod          the modulation wheel, 0 to 127: what it does is up to the sound
  pedal        down or up. A down while it is down already lifts it on the beat and presses it again just after: here, a new pedal in each bar
A ~ at the end of a line glides to the number that the next bar's line begins with, or if none follows, back to its own line's first number: to end anywhere else, end on that number. Where its lines end, each goes back to rest: expression 127, bend, vibrato and mod 0, pedal up. Only at the end of the whole part that waits until the take is over, so that the last note can fade as it is.

Two lines for the same bar sound together. Before the bars you may put:

  time 6/8
  vel 80
  late 40
  swing 58 1/16
  vibrato 4

time is for counting the cells. If not given, they are counted in the song's own time if that is known, and otherwise in 4/4. It doesn't change the song: if the song is in another one, you get an error and no notes. vel is the velocity of notes without one, 90 if not given. late plays the whole part 40 ticks behind the beat (25 ms at 100 bpm), curves too; late -15 pushes ahead of it. For one line only it goes before the first |, as in 1-8 snare late 15 | . . x . . . x . |. All of it adds up, a note's own +10 too. swing moves every second sixteenth (with 1/8: every second eighth) to 58% of its pair. The note before lasts until then, and finer notes in between shift along: 50 is straight, 67 a triplet feel, 75 the most. Triplets and other groups in [ ] that aren't on that grid stay even. vibrato is how many waves a quarter note has, 3 if not given. Five to six a second sound natural: 4 at 80 bpm, 3 at 110, 2 at 160.`;

const QUARTER = 960;
/** Of notes without one of their own. */
export const VELOCITY = 90;
/** From note to note in a rolled chord, in ticks, if nobody says how many. */
export const ROLL = 60;
/** Nobody means to be later than this, in ticks. More is a slip of the finger. */
const LATEST = QUARTER;
/** Waves of a vibrato in a quarter note. */
const WAVES = 3;
const LAST_BAR = 9999;

const CHORDS: Record<string, number[]> = {
  '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10],
  add9: [0, 4, 7, 14], 9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
};
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const HEAD = /^(?:\([^()]*\)|\{[^{}]*\}|x|[A-G][#b]?-?\d)/;
const MARKS = /^(?::(\d+))?(?:(')|=(\d+))?(~\d*)?([+-]\d+)?$/;
/** A note inside ( ). */
const INSIDE = /^([A-G][#b]?-?\d)(?::(\d+))?([+-]\d+)?$/;

/** The text has mistakes. The message names each one: line, bar, cell, and what to write instead. */
export class NotationError extends Error {}

export function pitchName(pitch: number, flats = false): string {
  return `${(flats ? FLATS : SHARPS)[pitch % 12]}${Math.floor(pitch / 12) - 2}`;
}

function step(letter: string, sign = ''): number {
  return STEPS[letter]! + (sign === '#' ? 1 : sign === 'b' ? -1 : 0);
}

function pitchOf(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`"${name}" is not a note. Write a letter A to G, # or b if needed, and an octave: F#2`);
  const pitch = step(m[1]!, m[2]) + (Number(m[3]) + 2) * 12;
  if (pitch < 0 || pitch > 127) throw new Error(`${name} is outside MIDI's range, C-2 to G8`);
  return pitch;
}

function chordOf(name: string): number[] {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(name);
  const shape = m && Object.hasOwn(CHORDS, m[3]!) ? CHORDS[m[3]!] : undefined;
  if (!m || !shape) throw new Error(`I don't know the chord {${name}}. After the root I know: ${Object.keys(CHORDS).filter(Boolean).join(' ')}. Or write its notes: (A2 C3 E3)`);
  const root = 48 + (step(m[1]!, m[2]) + 12) % 12;
  const notes = shape.map((s) => root + s);
  if (!m[4]) return notes;
  const bass = 36 + (step(m[4], m[5]) + 12) % 12;
  return [bass, ...notes];
}

/** The name of a chord of three notes or more, from the lowest, if {…} makes exactly these of it. `flat`: which black keys are written with a b. */
export function chordName(pitches: number[], flat: (pitch: number) => boolean): string | undefined {
  const called = (pitch: number) => (flat(pitch) ? FLATS : SHARPS)[pitch % 12]!;
  const plain = (notes: number[]) => {
    const root = notes[0]!;
    const kind = notes.length > 2 && root >= 48 && root < 60 ? Object.keys(CHORDS).find((name) => CHORDS[name]!.join() === notes.map((pitch) => pitch - root).join()) : undefined;
    return kind === undefined ? undefined : called(root) + kind;
  };
  const [bass = 0, ...upper] = pitches;
  const over = bass >= 36 && bass < 48 ? plain(upper) : undefined;
  return plain(pitches) ?? (over && `${over}/${called(bass)}`);
}

function velocityOf(text: string | undefined, otherwise: number): number {
  const v = text === undefined ? otherwise : Number(text);
  if (v < 1 || v > 127) throw new Error(`velocity ${v} is outside 1 to 127`);
  return v;
}

/** Ticks in a bar, and how many beats it has. */
export function meter(time: string): { beats: number; bar: number } {
  const m = /^(\d{1,2})\/(1|2|4|8|16|32)$/.exec(time);
  if (!m || Number(m[1]) < 1) throw new Error(`"${time}" is not a time signature. Write it like 4/4 or 6/8`);
  return { beats: Number(m[1]), bar: Number(m[1]) * (QUARTER * 4 / Number(m[2])) };
}

function beatOf(tick: number, time: string): number {
  const { beats, bar } = meter(time);
  return Number((1 + (tick % bar) * beats / bar).toFixed(2));
}

/** Where a tick is, in words. */
function place(tick: number, from: number, time: string): string {
  return `bar ${from + Math.floor(tick / meter(time).bar)}, beat ${beatOf(tick, time)}`;
}

/** Throws if the notes can't be a MIDI part. The same pitch twice at once can't: nobody knows which one a note-off ends. */
export function checkPart(part: Part): void {
  const last = new Map<number, Note>();
  const over = part.bars * meter(part.time).bar;
  for (const n of [...part.notes].sort((a, b) => a.start - b.start)) {
    const name = `${pitchName(n.pitch)} at ${place(Math.max(0, n.start), part.from, part.time)}`;
    if (n.start < 0) throw new Error(`${name} is ${-n.start} ticks before the part begins. ${part.from > 1 ? `Give it room with a silent bar: ${part.from - 1} | . |` : 'Nothing can come before bar 1, so take the minus away, or give this note a plus'}`);
    if (n.start >= over) throw new Error(`${name} starts after the part's last bar. Make it less late, or write another bar`);
    if (n.length < 1) throw new Error(`${name} has no length`);
    const before = last.get(n.pitch);
    if (before && before.start + before.length > n.start) {
      throw new Error(`${name} starts while the ${pitchName(n.pitch)} from ${place(before.start, part.from, part.time)} still sounds. Shorten that one or leave one out`);
    }
    last.set(n.pitch, n);
  }
}

export type Cell = string | Cell[];

export function cellsOf(text: string): Cell[] {
  const top: Cell[] = [];
  const open: Cell[][] = [top];
  for (const token of text.match(/\([^()]*\)[^\s\]]*|\{[^{}]*\}[^\s\]]*|\[|\]|[^\s[\]]+/g) ?? []) {
    const here = open.at(-1)!;
    if (token === '[') {
      const inner: Cell[] = [];
      here.push(inner);
      open.push(inner);
    } else if (token === ']') {
      if (open.length === 1) throw new Error('there is a ] without a [');
      if (here.length === 0) throw new Error('[ ] is empty');
      open.pop();
    } else here.push(token);
  }
  if (open.length > 1) throw new Error('there is a [ without a ]');
  return top;
}

/** Off-beats that come later than written: `step` is the note that swings, in ticks, and `share` where it comes in its pair. */
interface Swing { text: string; step: number; share: number }

function swingOf(text: string): Swing {
  const m = /^(\d+(?:\.\d+)?)%?\s+1\/(8|16)$/.exec(text);
  if (!m) throw new Error(`"swing ${text}" doesn't say how much and which notes. Write it like swing 58 1/16, or swing 67 1/8`);
  const share = Number(m[1]);
  if (share < 50 || share > 75) throw new Error(`swing ${m[1]} is outside 50 (straight) to 75`);
  return { text, step: (QUARTER * 4) / Number(m[2]), share: share / 100 };
}

/** Where a place in a bar comes with swing. Before and after the late note, finer ones share the room there is, so nothing overlaps. */
function swung(tick: number, bar: number, { step, share }: Swing): number {
  const inPair = (tick % bar) % (2 * step);
  return tick - inPair + 2 * (inPair <= step ? inPair * share : step * share + (inPair - step) * (1 - share));
}

/** Whether cells of this length can swing: they are as long as the note that swings, some of them long, or halves or quarters of it. Triplets aren't. */
function onGrid(length: number, cells: number, { step }: Swing): boolean {
  return Number.isInteger(length / (step * cells)) || Number.isInteger(Math.log2((step * cells) / length));
}

function wavesOf(text: string): number {
  const waves = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!(waves >= 1 && waves <= 8)) throw new Error(`"vibrato ${text}" doesn't say how fast. Write how many waves a quarter note has, 1 to 8, like vibrato 4`);
  return waves;
}

/** A note or chord as written; `end` moves when it is held. `on` and `off` are where that comes with swing. */
interface Event {
  text: string;
  on: number;
  off: number;
  /** `after`: so much later than the chord it begins. `until` is where the same pitch comes again. */
  pitches: Array<{ pitch: number; velocity: number; after?: number; until?: number }>;
  start: number;
  end: number;
  late: number;
  short: boolean;
  exact?: number;
}

function eventOf(token: string, start: number, end: number, velocity: number, lane?: number): Omit<Event, 'on' | 'off'> {
  const what = HEAD.exec(token)?.[0];
  if (what === undefined) {
    if (token.startsWith('~')) throw new Error('a ~ among notes stands right behind the chord that it rolls, without a space: (C3 E3 G3)~');
    pitchOf(token);
    throw new Error(`I can't read "${token}"`);
  }
  const m = MARKS.exec(token.slice(what.length));
  if (!m) throw new Error(`I can't read "${token.slice(what.length)}" after ${what}. The order is velocity, length, ${/^[({]/.test(what) ? 'roll, ' : ''}timing: ${what}:110=470${/^[({]/.test(what) ? '~40' : ''}+12`);
  const [, vel, short, exact, roll, late] = m;
  const own = velocityOf(vel, velocity);
  let pitches: Event['pitches'];
  if (lane !== undefined) {
    if (what !== 'x') throw new Error(`"${what}" can't be on a line with a name; there, write x for a hit`);
    pitches = [{ pitch: lane, velocity: own }];
  } else if (what === 'x') {
    throw new Error('x needs a line with a name, like: 9 kick | x . x . |');
  } else if (what.startsWith('(')) {
    const names = what.slice(1, -1).trim().split(/\s+/);
    pitches = names.map((n) => {
      const one = INSIDE.exec(n);
      if (!one) {
        pitchOf(n.replace(/[:+'=~].*$/, ''));
        throw new Error(`I can't read "${n}" in ${what}. Inside ( ) a note can have a velocity and a timing: A2:36+60. Its length is the chord's`);
      }
      return { pitch: pitchOf(one[1]!), velocity: velocityOf(one[2], own), after: Number(one[3] ?? 0) };
    });
  } else if (what.startsWith('{')) {
    pitches = chordOf(what.slice(1, -1).trim()).map((pitch) => ({ pitch, velocity: own }));
  } else {
    pitches = [{ pitch: pitchOf(what), velocity: own }];
  }
  if (roll !== undefined) {
    const step = roll === '~' ? ROLL : Number(roll.slice(1));
    if (pitches.length < 2) throw new Error(`~ rolls the notes of a chord, and ${what} is only one`);
    if (step < 1) throw new Error(`${roll} has no time between the notes. Leave it out, or write how many ticks: ~${ROLL}`);
    pitches = pitches.map((p, i) => ({ ...p, after: (p.after ?? 0) + i * step }));
  }
  if (exact !== undefined && Number(exact) < 1) throw new Error(`"${token}" has no length`);
  return { text: token, pitches, start, end, late: Number(late ?? 0), short: short !== undefined, exact: exact === undefined ? undefined : Number(exact) };
}

/** `song`: the song's time signature, for a part that doesn't name one. */
export function parsePart(text: string, song = '4/4'): Part {
  const wrong: string[] = [];
  const events: Event[] = [];
  /** The last event of each voice, so `_` can hold it. A voice is a line's name, and its place among the lines with that name in a bar. */
  const held = new Map<string, Event | undefined>();
  const linesIn = new Map<string, number>();
  const shapes = new Map<Line, ShapeCell[]>();
  let time = song;
  let [named, odd] = [false, false];
  let velocity = VELOCITY;
  let late = 0;
  let swing: Swing | undefined;
  let waves: number | undefined;
  let first = Infinity;
  let last = 0;

  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let at = `line ${i + 1}`;
    try {
      const setting = /^(time|vel|late|swing|vibrato)\s+([^|]+)$/.exec(line);
      if (setting) {
        if (last) throw new Error(`"${line}" must come before the first bar${setting[1] === 'late' ? `. For one line only, write it there: 9 ${line} | A1 . A1 . |` : ''}`);
        if (setting[1] === 'late') {
          late = latenessOf(setting[2]!);
        } else if (setting[1] === 'swing') {
          swing = swingOf(setting[2]!);
        } else if (setting[1] === 'vibrato') {
          waves = wavesOf(setting[2]!);
        } else if (setting[1] === 'time') {
          meter(setting[2]!);
          time = setting[2]!;
          named = true;
        } else {
          if (!/^\d+$/.test(setting[2]!)) throw new Error(`"${setting[2]}" is not a velocity`);
          velocity = velocityOf(setting[2], VELOCITY);
        }
        continue;
      }
      const m = /^(\d+)(?:\s*-\s*(\d+))?\s*([^|]*?)\s*\|(.*)$/.exec(line);
      if (!m) throw new Error(`"${line}" is not a bar. Start with its number: 9 | A1 . A1 . |`);
      const lazy = /^(.*?)\s*\blate\s+([+-]?\d+)$/i.exec(m[3]!);
      const called = lazy ? lazy[1]! : m[3]!;
      const name = called.toLowerCase();
      const shape = LINES.find((one) => one === name);
      if (/^vibrato\s/.test(name)) throw new Error('how fast a vibrato is goes before the first bar, for the whole part: vibrato 4. Its line only says how far: 9 vibrato | 0 _ ~ 30 |');
      const lineLate = lazy ? latenessOf(lazy[2]!) : 0;
      const lane = name === '' || shape ? undefined : Object.hasOwn(DRUMS, name) ? DRUMS[name] : laneOf(called);
      if (shape && lazy) throw new Error(`${shape} can't be late by itself, it goes with the whole part. Write late ${lazy[2]} before the first bar`);
      const written = m[4]!.replace(/\|\s*$/, '').split('|');
      const from = Number(m[1]);
      const to = m[2] === undefined ? from + written.length - 1 : Number(m[2]);
      if (from < 1 || to < from || to > LAST_BAR) throw new Error(`bars ${from}-${to} make no sense; the first bar is 1, the last I take is ${LAST_BAR}`);
      if ((to - from + 1) % written.length) throw new Error(`${written.length} bars are written for bars ${from}-${to}, which is ${to - from + 1} bars: they don't fit a whole number of times. Change the range, or write the odd bar on its own line`);
      first = Math.min(first, from);
      last = Math.max(last, to);

      const { beats, bar: ticks } = meter(time);
      for (let bar = from; bar <= to; bar++) {
        at = `line ${i + 1}, bar ${bar}`;
        const nth = (linesIn.get(`${bar} ${name}`) ?? 0) + 1;
        linesIn.set(`${bar} ${name}`, nth);
        const voice = `${name} ${nth}`;
        const cells = cellsOf(written[(bar - from) % written.length]!);
        if (!cells.length) throw new Error('is empty. For a silent bar write .');
        // A miscounted bar is the likeliest slip, and would shift everything in it.
        if (beats % cells.length && cells.length % beats) {
          odd = true;
          throw new Error(`has ${cells.length} cells, which don't fit ${beats} beats. Count again, or put uneven groups in [ ]${shape ? '' : ', the whole bar too: | [C3 E3 G3 B3] | is four notes evenly across it'}`);
        }
        /** `on` and `off` are where `start` and the end of the row come with swing. What isn't on its grid is spread evenly between them, and so is all that is inside it: `grid` is missing there. */
        const fill = (row: Cell[], start: number, length: number, on: number, off: number, grid: Swing | undefined): void => {
          const swings = grid && onGrid(length, row.length, grid) ? grid : undefined;
          const comes = (k: number, tick: number) => (k > 0 && k < row.length && swings ? swung(tick, ticks, swings) : on + (off - on) * k / row.length);
          for (const [k, cell] of row.entries()) {
            const a = start + length * k / row.length;
            const b = start + length * (k + 1) / row.length;
            const [begins, ends] = [comes(k, a), comes(k + 1, b)];
            if (typeof cell !== 'string') fill(cell, a, b - a, begins, ends, swings);
            else if (shape) shapes.set(shape, [...shapes.get(shape) ?? [], { text: cell, start: Math.round(begins), end: Math.round(ends), line: i, at }]);
            else if (cell === '.') held.set(voice, undefined);
            else if (cell === '_') {
              const e = held.get(voice);
              if (!e || e.end !== Math.round(a)) throw new Error(`the _ on beat ${beatOf(Math.round(a), time)} has no note before it to hold`);
              if (e.exact !== undefined) throw new Error(`${e.text} has an exact length, so _ can't hold it`);
              e.end = Math.round(b);
              e.off = Math.round(ends);
            } else {
              if (Math.round(b) <= Math.round(a)) throw new Error('has more cells than there are ticks');
              const e = { ...eventOf(cell, Math.round(a), Math.round(b), velocity, lane), on: Math.round(begins), off: Math.round(ends) };
              e.late += late + lineLate;
              held.set(voice, e);
              events.push(e);
            }
          }
        };
        fill(cells, bar * ticks, ticks, bar * ticks, (bar + 1) * ticks, swing);
      }
    } catch (e) {
      wrong.push(`${at}: ${(e as Error).message}`);
    }
  }
  if (odd && !named) wrong.push(`The part doesn't name its time, so it was counted in ${time}. If it is meant in another, write that above the first bar, like: time ${time === '3/4' ? '4/4' : '3/4'}`);
  if (!wrong.length && !last) wrong.push('There are no bars. Write at least one: 9 | A1 . A1 . |');
  const beat = meter(time).bar / meter(time).beats;
  if (swing && swing.step >= beat) wrong.push(`swing ${swing.text} doesn't fit ${time}: what swings has to be shorter than a beat there${beat > QUARTER / 4 ? ', like 1/16' : ''}`);
  // Said before anything is played: a take without the swing that was asked for would be one track too many.
  if (swing && swing.share > 0.5 && events.length && !wrong.length && events.every((e) => Math.abs(e.on - e.start) < 1)) {
    const eighths = swing.step === QUARTER / 4 && beat > QUARTER / 2 && events.some((e) => ((e.start % meter(time).bar) / (QUARTER / 2)) % 2 === 1);
    wrong.push(`swing ${swing.text} moves nothing: no note begins on a second ${swing.step === QUARTER / 4 ? 'sixteenth' : 'eighth'}. `
      + (eighths ? `Your offbeats are eighths, so write swing ${Number((swing.share * 100).toFixed(2))} 1/8, or take the line out` : 'Take the line out'));
  }

  const origin = first * meter(time).bar;
  const over = (last + 1) * meter(time).bar;
  const moves = new Map<Line, Point[]>();
  for (const [shape, cells] of shapes) {
    try {
      moves.set(shape, pointsOf(shape, cells, origin - late, over));
    } catch (e) {
      wrong.push((e as Error).message);
    }
  }
  if (waves !== undefined && !shapes.has('vibrato')) wrong.push(`vibrato ${waves} says how fast, but nothing says how far. Add a line for it, in cents: ${Number.isFinite(first) ? first : 9} vibrato | 30 |`);
  if (wrong.length) throw new NotationError(wrong.join('\n'));

  const [bend, depth] = [moves.get('bend'), moves.get('vibrato')];
  if (depth) {
    const both = swaying(bend ?? [{ at: 0, value: 0, glides: false }], depth, waves ?? WAVES, over - origin + late);
    const far = both.find(({ value }) => Math.abs(value) > BEND + 1e-9);
    if (far) {
      throw new NotationError(`bend and vibrato together go past ${BEND} semitones at ${place(far.at, first, time)}, and a bend can't. `
        + 'Make one of them smaller, or write the note the bend goes to and come from the other side: for D3 up to E3, write E3 with bend | -2 ~ 0 _ |');
    }
    moves.set('bend', both);
  }
  const called = bend ? 'bend and vibrato' : 'vibrato';
  const curves = [...moves].flatMap(([shape, points]): Curve[] => (shape === 'vibrato' ? [] : [{ shape, ...(shape === 'bend' && depth && { called }), points }]));

  // Cells that don't overlap as written must not do so because one was moved early or late: the note before gives way.
  const next = new Map<number, { e: Event; begins: number }>();
  for (const e of [...events].sort((a, b) => b.start - a.start)) {
    for (const p of e.pitches) {
      const begins = e.on + e.late + (p.after ?? 0);
      const then = next.get(p.pitch);
      if (then && e.end <= then.e.start && begins < then.begins) p.until = then.begins;
      next.set(p.pitch, { e, begins });
    }
  }

  const notes = events.flatMap((e) => {
    const begins = e.on - origin + e.late;
    const whole = e.exact ?? (e.short ? Math.max(1, Math.floor((e.off - e.on) / 2)) : e.off - e.on);
    return e.pitches.map(({ pitch, velocity, after = 0, until = Infinity }) => {
      if (after > 0 && after >= whole) {
        throw new NotationError(`${e.text} at ${place(begins, first, time)} is over after ${whole} ticks, and its ${pitchName(pitch)} would only begin ${after} ticks after the first. Roll it faster, or hold it longer`);
      }
      return { start: begins + after, length: Math.min(whole - after, e.exact === undefined ? until - origin - begins - after : Infinity), pitch, velocity };
    });
  });
  const part: Part = { from: first, bars: last - first + 1, time, notes: notes.sort(byTime), ...(curves.length && { curves }) };
  try {
    checkPart(part);
  } catch (e) {
    throw new NotationError((e as Error).message);
  }
  return part;
}

function latenessOf(text: string): number {
  if (!/^[+-]?\d+$/.test(text)) throw new Error(`"${text}" is not a number of ticks. Write it like late 40, or late -15 for early`);
  if (Math.abs(Number(text)) > LATEST) throw new Error(`late ${text} is more than a quarter note, which is ${QUARTER} ticks`);
  return Number(text);
}

function laneOf(name: string): number {
  try {
    return pitchOf(name);
  } catch {
    throw new Error(`I don't know the line name "${name}". Use a note like F#1, or one of: ${[...Object.keys(DRUMS), ...LINES].join(' ')}`);
  }
}

export function byTime(a: Note, b: Note): number {
  return a.start - b.start || a.pitch - b.pitch;
}
