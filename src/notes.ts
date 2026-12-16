import type { Note, Part } from './logic.js';

/** What an agent reads before it writes a part. The tests check that its examples work. */
export const NOTATION = `One line per bar, or per run of bars. Bars are the song's bar numbers.

  9 | A1 . A1 A1 . G1 . E1 |
  10 | F1 _ _ _ G1 _ _ _ |

The cells in a bar share it equally: 8 cells in 4/4 are eighths, 4 are quarters, 1 is the whole bar.
  .            silence
  _            hold the note before, also over a bar line
  A1  F#2  Bb0 a note. C3 is middle C, as Logic names it
  (A2 C3 E3)   notes together
  {Am7}        a chord by name, its root between C2 and B2. {C/E} puts E in the bass
  [A2 B2 C3]   notes one after another inside one cell, here a triplet
After a note or chord, in this order:
  :110         velocity (1 to 127)
  '            short: half its length.  =470  exactly 470 ticks long (960 to a quarter)
  +12  -12     12 ticks late or early
Repeat bars by giving a range. Two bars written for 9-16 play four times:

  9-16 | C2 _ G1 _ | C2 _ Bb1 G1 |

Drums, or any single pitch, can have a line each. x is a hit:

  1-4 kick | x . . . x . . . |
  1-4 snare | . . x . . . x . |
  1-4 hat | x:70 x:50 x:70 x:50 x:70 x:50 x:70 x:50 |

Two lines for the same bar sound together. Before the bars you may put:

  time 6/8
  vel 80

They set the time signature (4/4 if not given) and the velocity of notes without one (90 if not given).`;

const QUARTER = 960;
const VELOCITY = 90;
const LAST_BAR = 9999;

const DRUMS: Record<string, number> = {
  kick: 36, rim: 37, snare: 38, clap: 39, 'low-tom': 45, hat: 42, 'pedal-hat': 44, 'open-hat': 46, 'mid-tom': 47,
  crash: 49, 'high-tom': 50, ride: 51, tambourine: 54, cowbell: 56, shaker: 70,
};
const CHORDS: Record<string, number[]> = {
  '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10],
  add9: [0, 4, 7, 14], 9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
};
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const HEAD = /^(?:\([^()]*\)|\{[^{}]*\}|x|[A-G][#b]?-?\d)/;
const MARKS = /^(?::(\d+))?(?:(')|=(\d+))?([+-]\d+)?$/;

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

function velocityOf(text: string | undefined, otherwise: number): number {
  const v = text === undefined ? otherwise : Number(text);
  if (v < 1 || v > 127) throw new Error(`velocity ${v} is outside 1 to 127`);
  return v;
}

/** Ticks in a bar, and how many beats it has. */
function meter(time: string): { beats: number; bar: number } {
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
  for (const n of [...part.notes].sort((a, b) => a.start - b.start)) {
    const name = `${pitchName(n.pitch)} at ${place(Math.max(0, n.start), part.from, part.time)}`;
    if (n.start < 0) throw new Error(`${name} is ${-n.start} ticks before the part begins`);
    if (n.length < 1) throw new Error(`${name} has no length`);
    const before = last.get(n.pitch);
    if (before && before.start + before.length > n.start) {
      throw new Error(`${name} starts while the ${pitchName(n.pitch)} from ${place(before.start, part.from, part.time)} still sounds. Shorten that one or leave one out`);
    }
    last.set(n.pitch, n);
  }
}

type Cell = string | Cell[];

function cellsOf(text: string): Cell[] {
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

/** A note or chord as written; `end` moves when it is held. */
interface Event {
  text: string;
  pitches: Array<{ pitch: number; velocity: number }>;
  start: number;
  end: number;
  late: number;
  short: boolean;
  exact?: number;
}

function eventOf(token: string, start: number, end: number, velocity: number, lane?: number): Event {
  const what = HEAD.exec(token)?.[0];
  if (what === undefined) {
    pitchOf(token);
    throw new Error(`I can't read "${token}"`);
  }
  const m = MARKS.exec(token.slice(what.length));
  if (!m) throw new Error(`I can't read "${token.slice(what.length)}" after ${what}. The order is velocity, length, timing: ${what}:110=470+12`);
  const [, vel, short, exact, late] = m;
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
      const [name, v, ...rest] = n.split(':');
      if (rest.length || v === '' || (v && !/^\d+$/.test(v))) throw new Error(`I can't read "${n}" in ${what}. Inside ( ) a note can only have a velocity`);
      return { pitch: pitchOf(name!), velocity: velocityOf(v, own) };
    });
  } else if (what.startsWith('{')) {
    pitches = chordOf(what.slice(1, -1).trim()).map((pitch) => ({ pitch, velocity: own }));
  } else {
    pitches = [{ pitch: pitchOf(what), velocity: own }];
  }
  if (exact !== undefined && Number(exact) < 1) throw new Error(`"${token}" has no length`);
  return { text: token, pitches, start, end, late: Number(late ?? 0), short: short !== undefined, exact: exact === undefined ? undefined : Number(exact) };
}

export function parsePart(text: string): Part {
  const wrong: string[] = [];
  const events: Event[] = [];
  /** The last event of each voice, so `_` can hold it. A voice is a line's name, and its place among the lines with that name in a bar. */
  const held = new Map<string, Event | undefined>();
  const linesIn = new Map<string, number>();
  let time = '4/4';
  let velocity = VELOCITY;
  let first = Infinity;
  let last = 0;

  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let at = `line ${i + 1}`;
    try {
      const setting = /^(time|vel)\s+(\S+)$/.exec(line);
      if (setting) {
        if (last) throw new Error(`"${line}" must come before the first bar`);
        if (setting[1] === 'time') {
          meter(setting[2]!);
          time = setting[2]!;
        } else {
          if (!/^\d+$/.test(setting[2]!)) throw new Error(`"${setting[2]}" is not a velocity`);
          velocity = velocityOf(setting[2], VELOCITY);
        }
        continue;
      }
      const m = /^(\d+)(?:\s*-\s*(\d+))?\s*([^|]*?)\s*\|(.*)$/.exec(line);
      if (!m) throw new Error(`"${line}" is not a bar. Start with its number: 9 | A1 . A1 . |`);
      const name = m[3]!.toLowerCase();
      const lane = name === '' ? undefined : Object.hasOwn(DRUMS, name) ? DRUMS[name] : laneOf(m[3]!);
      const written = m[4]!.replace(/\|\s*$/, '').split('|');
      const from = Number(m[1]);
      const to = m[2] === undefined ? from + written.length - 1 : Number(m[2]);
      if (from < 1 || to < from || to > LAST_BAR) throw new Error(`bars ${from}-${to} make no sense; the first bar is 1, the last I take is ${LAST_BAR}`);
      if ((to - from + 1) % written.length) throw new Error(`${written.length} bars are written for bars ${from}-${to}, which don't fill them evenly`);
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
          throw new Error(`has ${cells.length} cells, which don't fit ${beats} beats. Count again, or put uneven groups in [ ]`);
        }
        const fill = (row: Cell[], start: number, length: number): void => {
          for (const [k, cell] of row.entries()) {
            const a = start + length * k / row.length;
            const b = start + length * (k + 1) / row.length;
            if (typeof cell !== 'string') fill(cell, a, b - a);
            else if (cell === '.') held.set(voice, undefined);
            else if (cell === '_') {
              const e = held.get(voice);
              if (!e || e.end !== Math.round(a)) throw new Error(`the _ on beat ${beatOf(Math.round(a), time)} has no note before it to hold`);
              if (e.exact !== undefined) throw new Error(`${e.text} has an exact length, so _ can't hold it`);
              e.end = Math.round(b);
            } else {
              if (Math.round(b) <= Math.round(a)) throw new Error('has more cells than there are ticks');
              const e = eventOf(cell, Math.round(a), Math.round(b), velocity, lane);
              held.set(voice, e);
              events.push(e);
            }
          }
        };
        fill(cells, bar * ticks, ticks);
      }
    } catch (e) {
      wrong.push(`${at}: ${(e as Error).message}`);
    }
  }
  if (!wrong.length && !last) wrong.push('There are no bars. Write at least one: 9 | A1 . A1 . |');
  if (wrong.length) throw new NotationError(wrong.join('\n'));

  const origin = first * meter(time).bar;
  const notes = events.flatMap((e) => e.pitches.map(({ pitch, velocity }) => ({
    start: e.start - origin + e.late,
    length: e.exact ?? (e.short ? Math.max(1, Math.floor((e.end - e.start) / 2)) : e.end - e.start),
    pitch,
    velocity,
  })));
  const part: Part = { from: first, bars: last - first + 1, time, notes: notes.sort(byTime) };
  try {
    checkPart(part);
  } catch (e) {
    throw new NotationError((e as Error).message);
  }
  return part;
}

function laneOf(name: string): number {
  try {
    return pitchOf(name);
  } catch {
    throw new Error(`I don't know the line name "${name}". Use a note like F#1, or one of: ${Object.keys(DRUMS).join(' ')}`);
  }
}

function byTime(a: Note, b: Note): number {
  return a.start - b.start || a.pitch - b.pitch;
}

/** A chord or note on its way to text. Positions here are in the finest cells, 24 to a beat. */
interface Shown {
  notes: Note[];
  start: number;
  length: number;
  cell: number;
  /** The cell where it ends, if that is a place `_` can reach. */
  until?: number;
}

/**
 * The part as text; parsePart gives back exactly the same notes.
 * `lanes` writes one line per pitch, for drums. `flats` writes Bb instead of A#.
 */
export function printPart(part: Part, style: { lanes?: boolean; flats?: boolean } = {}): string {
  const { beats, bar } = meter(part.time);
  const fine = bar / beats / 24;
  const usual = mostCommon(part.notes.map((n) => n.velocity)) ?? VELOCITY;
  const grids = [1, 2, 3, 4, 5, 6, 7].filter((n) => n < beats && beats % n === 0).concat([1, 2, 3, 4, 6, 8, 12, 24].map((k) => k * beats));

  const groups = new Map<string, Shown>();
  for (const n of [...part.notes].sort(byTime)) {
    const key = `${n.start} ${n.length} ${style.lanes ? n.pitch : ''}`;
    const group = groups.get(key);
    if (group) {
      group.notes.push(n);
      continue;
    }
    const cell = Math.min(Math.round(n.start / fine), part.bars * 24 * beats - 1);
    const end = cell + n.length / fine;
    const reachable = (end % 3 === 0 || end % 4 === 0) && end <= part.bars * 24 * beats;
    groups.set(key, { notes: [n], start: n.start, length: n.length, cell, until: reachable ? end : undefined });
  }

  // Notes that sound at different times over each other go on separate lines.
  const voices = new Map<string, Array<{ end: number; bars: Map<number, Shown[]> }>>();
  for (const g of groups.values()) {
    const name = style.lanes ? laneName(g.notes[0]!.pitch, style.flats) : '';
    const lines = voices.get(name) ?? [];
    voices.set(name, lines);
    let line = lines.find((l) => l.end <= g.cell);
    if (!line) lines.push(line = { end: 0, bars: new Map() });
    line.end = g.until ?? g.cell + 1;
    for (let b = Math.floor(g.cell / (24 * beats)); b * 24 * beats < line.end; b++) {
      line.bars.set(b, [...(line.bars.get(b) ?? []), g]);
    }
  }

  const word = (g: Shown): string => {
    const same = g.notes.every((n) => n.velocity === g.notes[0]!.velocity);
    const vel = (v: number): string => (v === usual ? '' : `:${v}`);
    if (style.lanes) return `x${vel(g.notes[0]!.velocity)}`;
    const names = g.notes.map((n) => pitchName(n.pitch, style.flats) + (same ? '' : vel(n.velocity)));
    return (names.length > 1 ? `(${names.join(' ')})` : names[0]!) + (same ? vel(g.notes[0]!.velocity) : '');
  };

  /** One bar of one line on a grid of n cells, or nothing if it can't be written on that grid. */
  const draw = (b: number, shown: Shown[], n: number): { text: string; cost: number } | undefined => {
    const size = bar / n;
    const cells: Array<string | undefined> = Array(n).fill(undefined);
    let cost = 0;
    for (const g of shown) {
      const home = Math.floor(g.cell / (24 * beats)) === b;
      const over = g.until !== undefined && g.until > (b + 1) * 24 * beats;
      const k = home ? Math.min(n - 1, Math.round((g.start - b * bar) / size)) : 0;
      let to = k + 1;
      if (home) {
        const late = g.start - b * bar - k * size;
        const end = k + g.length / size;
        let mark = '';
        if (over) {
          if (k * size !== g.cell * fine - b * bar) return undefined;
          to = n;
        } else if (g.until !== undefined && Number.isInteger(end)) to = end;
        else if (g.length === Math.floor(size / 2)) mark = "'";
        else mark = `=${g.length}`;
        if (cells[k] !== undefined) return undefined;
        cells[k] = `${word(g)}${mark}${late > 0 ? '+' : ''}${late || ''}`;
        cost += (late ? 8 : 0) + (mark ? 5 : 0);
      } else {
        to = over ? n : (g.until! - b * 24 * beats) * fine / size;
        if (!Number.isInteger(to)) return undefined;
      }
      for (let c = home ? k + 1 : 0; c < to; c++) {
        if (cells[c] !== undefined) return undefined;
        cells[c] = '_';
      }
    }
    const text = cells.map((c) => c ?? '.').join(' ');
    return { text, cost: cost + text.length };
  };

  const out: string[] = [];
  if (part.time !== '4/4') out.push(`time ${part.time}`);
  if (usual !== VELOCITY) out.push(`vel ${usual}`);
  if (!voices.size) voices.set('', []);
  for (const [name, lines] of voices) {
    // For each bar, its lines from the first to the last that has something in it.
    const drawn = Array.from({ length: part.bars }, (_, b) => {
      const used = lines.map((l) => l.bars.has(b)).lastIndexOf(true);
      return lines.slice(0, Math.max(1, used + 1)).map((l) => {
        const ways = grids.flatMap((n) => draw(b, l.bars.get(b) ?? [], n) ?? []);
        return ways.reduce((x, y) => (y.cost < x.cost ? y : x)).text;
      });
    }).map((texts) => (texts.length ? texts : ['.']));
    const same = drawn.map((texts) => texts.join('|'));
    for (let b = 0; b < part.bars;) {
      // A pattern of 1, 2 or 4 bars that repeats is written once.
      let [span, times] = [1, 1];
      for (const p of [1, 2, 4]) {
        let t = 1;
        while (b + (t + 1) * p <= part.bars && same.slice(b, b + p).every((x, i) => x === same[b + t * p + i])) t++;
        if (t > 1 && t * p > span * times) [span, times] = [p, t];
      }
      const pattern = drawn.slice(b, b + span);
      const range = `${part.from + b}${span * times > 1 ? `-${part.from + b + span * times - 1}` : ''}${name && ` ${name}`}`;
      for (let i = 0; i < Math.max(...pattern.map((texts) => texts.length)); i++) {
        out.push(`${range} | ${pattern.map((texts) => texts[i] ?? '.').join(' | ')} |`);
      }
      b += span * times;
    }
  }
  return out.join('\n');
}

function laneName(pitch: number, flats?: boolean): string {
  return Object.keys(DRUMS).find((name) => DRUMS[name] === pitch) ?? pitchName(pitch, flats);
}

function mostCommon(values: number[]): number | undefined {
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}
