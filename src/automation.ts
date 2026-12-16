/** Lines for what a track's strip does over time: the words they are written in, and the points that draw them. */
import { pointsOf, type Scale, type ShapeCell } from './curves.js';
import type { Point } from './logic.js';
import { cellsOf, meter, NotationError, type Cell } from './notes.js';
import { decibels, panned } from './view.js';

export type Moving = 'volume' | 'pan';

/** What an agent reads before it writes a line. The tests check that its examples work. */
export const LINE_NOTATION = `One line per bar, or per run of bars. The cells in a bar share it equally, as in logic_write_part. It stays on a number for that cell, and on through _. It moves only in ~ cells, in one straight glide to the next number:

  9-12 | -12 ~ ~ ~ | ~ | ~ | ~ ~ ~ 0 |
  13 | 0 _ _ -inf |
  17- | -6 |

  volume   in dB, 6 at most: 0, -4.5, or -inf for silence. "-6 dB" is fine too
  pan      L64 to R63, and C is the middle

The first line is one climb over four bars. One bar that is written for several comes again in each: 1-8 | -12 ~ 0 _ | pumps eight times. A ~ at the end of a line glides to what the next bar begins with, or if none follows, back to its own line's first number. "17-" is from bar 17 to the end of the song. Bars you don't write stay as they are: here, in bars 14 to 16 it is where it was before. A song that isn't in 4/4 needs its time first, on a line of its own: time 3/4.`;

const LAST_BAR = 9999;

const numberIn = (text: string) => (/^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN);

export const SCALES: Record<Moving, Scale & { /** As people write it. */ say(value: number): string }> = {
  volume: {
    called: 'volume',
    read(text) {
      if (/^-(inf|oo|∞)$/i.test(text)) return -Infinity;
      const db = numberIn(text.replace(/dB$/i, ''));
      if (Number.isNaN(db)) throw new Error(`"${text}" is not a volume. Write dB, like -6, or -inf for silence; ~ glides to the next number, and _ stays`);
      if (db > 6 || db < -60) throw new Error(`${text} is outside -60 to 6 dB${db < -60 ? '. For silence write -inf' : ", which is the top of Logic's fader"}`);
      return db;
    },
    say: (db) => `${decibels(db)} dB`,
  },
  pan: {
    called: 'pan',
    read(text) {
      const [, side, far] = /^([LR])(\d+)$/i.exec(text) ?? [];
      const pan = /^c$/i.test(text) ? 0 : side ? Number(far) * (/l/i.test(side) ? -1 : 1) : numberIn(text);
      if (!Number.isInteger(pan)) throw new Error(`"${text}" is not a pan. Write L30, R20 or C; ~ glides to the next one, and _ stays`);
      if (pan < -64 || pan > 63) throw new Error(`${text} is outside L64 to R63`);
      return pan;
    },
    say: panned,
  },
};

/** Bars without a gap between them. Ticks count from bar 1. */
export interface Stretch {
  from: number;
  /** Where the old line goes on. Missing if ours goes to the end of the song. */
  until?: number;
  points: Point[];
}

export interface Written {
  /** Ticks in a bar and in a beat. */
  bar: number;
  beat: number;
  stretches: Stretch[];
}

/** Reads a line. Throws a NotationError that names every mistake. */
export function parseLine(what: Moving, text: string): Written {
  const wrong: string[] = [];
  const cells: ShapeCell[] = [];
  let time = '4/4';
  let open: number | undefined; // the bar from which on it goes to the end of the song

  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim().replace(/(\d)\s+dB\b/gi, '$1dB');
    if (!line || line.startsWith('#')) continue;
    let at = `line ${i + 1}`;
    try {
      const [, setting] = /^time\s+(\S+)$/.exec(line) ?? [];
      if (setting) {
        if (cells.length) throw new Error(`"${line}" must come before the first bar`);
        meter(setting);
        time = setting;
        continue;
      }
      const m = /^(\d+)\s*(-\s*(\d+)?)?\s*\|(.*)$/.exec(line);
      if (!m) throw new Error(`"${line}" is not a bar. Start with its number: 9 | -6 ~ 0 _ |`);
      const written = m[4]!.replace(/\|\s*$/, '').split('|');
      const from = Number(m[1]);
      const endless = m[2] !== undefined && m[3] === undefined;
      const to = m[3] === undefined ? from + written.length - 1 : Number(m[3]);
      if (from < 1 || to < from || to > LAST_BAR) throw new Error(`bars ${from}-${to} make no sense; the first bar is 1, the last I take is ${LAST_BAR}`);
      if ((to - from + 1) % written.length) throw new Error(`${written.length} bars are written for bars ${from}-${to}, which is ${to - from + 1} bars: they don't fit a whole number of times. Change the range, or write the odd bar on its own line`);
      if (endless) {
        if (open !== undefined) throw new Error(`bar ${open} goes to the end of the song already`);
        open = to;
      }
      const { beats, bar: ticks } = meter(time);
      for (let bar = from; bar <= to; bar++) {
        at = `line ${i + 1}, bar ${bar}`;
        const row = cellsOf(written[(bar - from) % written.length]!);
        if (!row.length) throw new Error('is empty. To leave it as it is, leave the bar out');
        if (beats % row.length && row.length % beats) throw new Error(`has ${row.length} cells, which don't fit ${beats} beats. Count again, or put uneven groups in [ ]`);
        const fill = (group: Cell[], start: number, length: number): void => {
          for (const [k, cell] of group.entries()) {
            const [a, b] = [start + (length * k) / group.length, start + (length * (k + 1)) / group.length];
            if (typeof cell === 'string') cells.push({ text: cell, start: Math.round(a), end: Math.round(b), line: i, at });
            else fill(cell, a, b - a);
          }
        };
        fill(row, (bar - 1) * ticks, ticks);
      }
    } catch (error) {
      wrong.push(`${at}: ${(error as Error).message}`);
    }
  }
  const { bar, beats } = meter(time);
  cells.sort((a, b) => a.start - b.start);
  if (!cells.length && !wrong.length) wrong.push('there are no bars in it. Write one like: 9 | -6 ~ 0 _ |');
  if (open !== undefined && (cells.at(-1)?.start ?? 0) >= open * bar) wrong.push(`bar ${open} goes to the end of the song, so no later bar can be written`);

  const stretches: Stretch[] = [];
  for (const run of runs(cells)) {
    const [from, until] = [run[0]!.start, run.at(-1)!.end];
    try {
      stretches.push({ from, until: open !== undefined && until === open * bar ? undefined : until, points: pointsOf(SCALES[what], run, 0, until) });
    } catch (error) {
      wrong.push((error as Error).message);
    }
  }
  if (wrong.length) throw new NotationError(wrong.join('\n'));
  return { bar, beat: bar / beats, stretches };
}

/** The cells of bars that follow each other. Two lines for the same bar stay together, so that this is noticed. */
function runs(cells: ShapeCell[]): ShapeCell[][] {
  const all: ShapeCell[][] = [];
  let end = -1;
  for (const cell of cells) {
    if (cell.start > end) all.push([]);
    all.at(-1)!.push(cell);
    end = Math.max(end, cell.end);
  }
  return all;
}

/** A point in Logic's own line, which runs straight from each to the next. */
export interface Mark { at: number; value: number }

/**
 * The fewest points that draw it. Logic joins two points with a slope, so a jump takes one point right before it.
 * `old`: where the line was before we came, at a tick. At its ends the new line meets it.
 */
export function marksOf({ from, until, points }: Stretch, old: (at: number) => number): Mark[] {
  const marks: Mark[] = [];
  const add = (at: number, value: number) => {
    if (marks.at(-1)?.at === at) marks.pop();
    marks.push({ at, value });
  };
  if (from > 0) add(from - 1, old(from - 1));
  for (const [i, { at, value }] of points.entries()) {
    const before = points[i - 1];
    if (before && !before.glides && at - 1 > before.at) add(at - 1, before.value);
    if (until === undefined || at < until) add(at, value); // a ~ at the very end arrives just before the old line, below
  }
  if (until !== undefined) {
    add(until - 1, points.at(-1)!.value);
    add(until, old(until));
  }
  // Between two of the same height, a third says nothing. Nor does the last one if nothing comes after it.
  return marks.filter(({ value }, i) => {
    const [before, after] = [marks[i - 1], marks[i + 1]];
    return !before || value !== before.value || (after ? value !== after.value : until !== undefined);
  });
}

/** The most places that are told one by one. */
const TOLD = 16;

/** A stretch in words: "13.1 0.0 dB ~ 16.4 -∞ dB, 17.1 0.0 dB as before". A ~ is a slope, a comma a jump. */
export function stretchText(what: Moving, { points, until }: Stretch, old: (at: number) => number, written: Pick<Written, 'bar' | 'beat'>): string {
  const { say } = SCALES[what];
  const told = points.filter(({ value, glides }, i) => glides || value !== points[i - 1]?.value || points[i - 1]!.glides);
  const text = told.slice(0, TOLD).map(({ at, value }, i) => `${i === 0 ? '' : told[i - 1]!.glides ? ' ~ ' : ', '}${placeText(at, written)} ${say(value)}`).join('');
  const more = told.length > TOLD ? `, and so on, ${told.length} places in all` : '';
  return `${text}${more}, ${until === undefined ? 'and stays there to the end of the song' : `${placeText(until, written)} ${say(old(until))} as before`}`;
}

/** "13.1" for a beat; "13.1.3" and "13.1.3.20" where that isn't enough. */
export function placeText(at: number, written: Pick<Written, 'bar' | 'beat'>): string {
  return placeOf(at, written).join('.').replace(/(\.1){1,2}$/, '');
}

/** Bar, beat, sixteenth and tick, each from 1, as Logic counts them. */
export function placeOf(at: number, { bar, beat }: Pick<Written, 'bar' | 'beat'>): [number, number, number, number] {
  const [inBar, inBeat] = [at % bar, (at % bar) % beat];
  return [Math.floor(at / bar) + 1, Math.floor(inBar / beat) + 1, Math.floor(inBeat / 240) + 1, (inBeat % 240) + 1];
}
