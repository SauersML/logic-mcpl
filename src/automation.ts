/** Lines for what a track's strip does over time: the words they are written in, and the points that draw them. */
import { pointsOf, type Scale, type ShapeCell } from './curves.js';
import type { Point } from './logic.js';
import { cellsOf, meter, NotationError, type Cell } from './notes.js';
import { likeThese, read, unclear } from './readings.js';
import { decibels, panned, quoted } from './view.js';

export type Moving = 'volume' | 'pan';

/** What an agent reads before it writes a line. The tests check that its examples work. */
export const LINE_NOTATION = `Values: volume in dB, 6 at most, like 0 or -4.5, and -inf for silence; pan from L64 to R63, and C is the middle.

Write a line that moves slowly as places: bar, or bar.beat, and the value there. ~ is one straight slope to the next place, a comma stays until there and jumps. After the last place it stays to the end of the song, or goes back to what it was with "as before":

  13 0 ~ 17 -inf
  1 -3 ~ 20.2 -3.5 ~ 25.3 -0.5 ~ 28 -4, 31 -3
  16.3 0 ~ 16.4 -12, 17 as before

The first fades out over four bars and stays silent. The last ducks for a moment before a drop at bar 17. 20.2 is bar 20, beat 2, and not a fifth of a bar; 20.2.3 is its third sixteenth.

Write a pattern in bars. The cells in a bar share it equally, as in logic_write_part. It stays on a number for that cell, and on through _. It moves only in ~ cells, to the next number:

  9-12 | -12 ~ ~ ~ | ~ | ~ | ~ ~ ~ 0 |
  13-16 | -12 ~ 0 _ |
  17- | -6 |

The first line is one climb over four bars. One bar that is written for several comes again in each, so the second pumps four times. A ~ at the end of a line glides to what the next bar begins with, or if none follows, back to its own line's first number. "17-" is from bar 17 to the end of the song.

Bars you don't write stay as they are. If the song isn't in 4/4, begin with its time, on a line of its own: time 3/4.

To sound played: a value is a place, not a change, so look first where it stands and write around that. Jump only where something new begins, or in silence; elsewhere glide, if only for a beat. Move between phrases, and stay still during one.`;

const LAST_BAR = 9999;

const numberIn = (text: string) => (/^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN);

export interface LineScale extends Scale {
  /** As people write it, and as read() takes it again. */
  say(value: number): string;
  /** What may stand apart from its number, as in "-6 dB". */
  unit?: string;
}

export const SCALES: Record<Moving, LineScale> = {
  volume: {
    called: 'volume', unit: 'dB\\b',
    read(text) {
      const bare = text.replace(/\s*dB$/i, '');
      if (/^-(inf|oo|∞)$/i.test(bare)) return -Infinity;
      const db = numberIn(bare);
      if (Number.isNaN(db)) throw new Error(`"${text}" is not a volume. Write dB, like -6, or -inf for silence; ~ glides to the next number, and _ stays`);
      if (db > 6 || db < -60) throw new Error(`${text} is outside -60 to 6 dB${db < -60 ? '. For silence write -inf' : ", which is the top of Logic's fader"}`);
      return db;
    },
    say: (db) => `${decibels(db)} dB`,
  },
  pan: {
    called: 'pan',
    read(text) {
      const [, before, a, b, after] = /^(?:(l|left|r|right) *(\d+)|(\d+) *(l|left|r|right))$/i.exec(text) ?? [];
      const [side, far] = [before ?? after, a ?? b];
      const pan = /^(c|cent(er|re)|middle)$/i.test(text) ? 0 : side ? Number(far) * (/l/i.test(side) ? -1 : 1) : numberIn(text);
      if (!Number.isInteger(pan)) throw new Error(`"${text}" is not a pan. Write L30, R20 or C; ~ glides to the next one, and _ stays`);
      if (pan < -64 || pan > 63) throw new Error(`${text} is outside L64 to R63`);
      return pan;
    },
    say: panned,
  },
};

const UNIT = '[a-z%µ°]';
const notNumber = (text: string, like: string) => new Error(`"${text}" is not a number. Write ${like}; ~ glides to the next one, and _ stays`);

/** For a first look at what is written, before anybody knows what the knob shows. */
export const ANY_KNOB: LineScale = {
  called: 'knob', unit: UNIT, say: String,
  read(text) {
    const reading = read(text);
    if (!reading) throw notNumber(text, 'what the knob would show there, like 900 Hz or 45 %');
    return reading.value;
  },
};

/** A knob's values in its plug-in's own words. If it shows "640 Hz" now, then "1.2 kHz" is fine, and "45 %" is a mistake. So is "20", which could be Hz or kHz, and "0.5" for a percent: it may be meant as half of it all. */
export function knobScale(name: string, shows: string): LineScale {
  const now = read(shows);
  if (!now) throw new Error(`${quoted(name, 60)} shows ${quoted(shows, 60)}, and only a knob that shows a number can move with this tool yet`);
  const like = `a value of ${quoted(name, 60)} as it shows them itself: now it shows ${quoted(shows, 60)}`;
  return {
    called: quoted(name, 60), unit: UNIT, say: likeThese(shows),
    read(text) {
      const reading = read(text);
      if (!reading) throw notNumber(text, like);
      const why = unclear(shows, text);
      if (why) throw new Error(why);
      if (!reading.unit && now.unit === '%' && (Math.abs(reading.value) === 1 || !Number.isInteger(reading.value))) throw new Error(`${quoted(name, 60)} shows percent, ${quoted(shows, 60)} now, so write the % too: 0.5 could be half a percent or 50 %`);
      if (reading.unit && reading.unit !== now.unit) throw new Error(`"${text}" has another unit. Write ${like}`);
      return reading.value;
    },
  };
}

/** Bars without a gap between them. Ticks count from bar 1. */
export interface Stretch {
  from: number;
  /** Where the old line goes on. Missing if ours goes to the end of the song. */
  until?: number;
  /** If the last one glides, it is to where the old line goes on. */
  points: Point[];
}

export interface Written {
  /** Ticks in a bar and in a beat. */
  bar: number;
  beat: number;
  stretches: Stretch[];
  /** What was written once and comes several times, in words. */
  again?: string[];
}

/** Reads a line, in either way of writing it. `time` is the song's, if the text doesn't say it. Throws a NotationError that names every mistake. */
export function parseLine(what: LineScale, text: string, time = '4/4'): Written {
  return text.includes('|') ? parseBars(what, text, time) : parsePlaces(what, text, time);
}

const TO_THE_END = 'stays there to the end of the song';

/** "9 -12 ~ 13 0, 17 as before". A new line is as good as a comma. It also reads what stretchText() has written. */
function parsePlaces(what: LineScale, text: string, time: string): Written {
  const wrong: string[] = [];
  let written = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [, setting] = /^time\s+(\S+)$/.exec(line) ?? [];
    if (setting && written) wrong.push(`"${line}" must come before the first place`);
    else if (setting) time = setting;
    else written += (/(^|[~,;])$/.test(written) || /^[~,;]/.test(line) ? '' : ',') + line;
  }
  const { bar, beats } = meter(time);
  const song = { bar, beat: bar / beats };

  const stretches: Stretch[] = [];
  let mine: Stretch | undefined; // the one that has no end yet
  let last = -1;
  let ended = false;
  for (const [, said, sign] of written.matchAll(/([^~,;]*)([~,;]|$)/g)) {
    const piece = said!.trim();
    if (!piece) {
      if (sign === '~') wrong.push(`a ~ needs a place before it`);
      continue;
    }
    const glides = sign === '~';
    try {
      if (ended) throw new Error(`"${piece}" comes after the line has gone to the end of the song`);
      if (mine && piece === `and ${TO_THE_END}`) {
        ended = true;
        continue;
      }
      const [, where, value] = /^(\d+(?:\.\d+){0,3})\s+(\S.*)$/.exec(piece) ?? [];
      if (!where || !value) throw new Error(`"${piece}" is not a place with a value. Write 13.2 -6 for bar 13, beat 2; or write whole bars, like 13 | -6 ~ 0 _ |`);
      const at = placed(where, song, time);
      if (at <= last) throw new Error(`"${piece}" is not after the place before it`);
      last = at;
      if (/^as before\b/.test(value)) {
        if (!mine) throw new Error(`"${piece}" ends a line, and none has begun`);
        if (glides) throw new Error(`"${piece}" can't glide on. Write the value it has there instead`);
        mine.until = at;
        mine = undefined;
        continue;
      }
      if (!mine) stretches.push(mine = { from: at, points: [] });
      mine.points.push({ at, value: what.read(value), glides });
    } catch (error) {
      wrong.push((error as Error).message);
    }
  }
  if (!wrong.length && mine?.points.at(-1)!.glides) wrong.push('the last ~ leads nowhere. Write a place after it');
  if (!wrong.length && !stretches.length) wrong.push('there is no place in it. Write one like 13.2 -6, or bars like 9 | -6 ~ 0 _ |');
  if (wrong.length) throw new NotationError([...new Set(wrong)].join('\n'));
  return { ...song, stretches };
}

/** "13.2.1.20" in ticks. */
function placed(where: string, { bar, beat }: Pick<Written, 'bar' | 'beat'>, time: string): number {
  const [bars = 1, beats = 1, sixteenths = 1, ticks = 1] = where.split('.').map(Number);
  const most = [LAST_BAR, bar / beat, Math.ceil(beat / 240), 240];
  for (const [i, n] of [bars, beats, sixteenths, ticks].entries()) {
    if (n < 1 || n > most[i]!) throw new Error(`there is no place ${where}: ${['bars', 'beats in a bar', 'sixteenths in a beat', 'ticks in a sixteenth'][i]} go from 1 to ${most[i]}${i === 1 ? ` in ${time}. If the song is in another time, begin with a line like: time ${time === '3/4' ? '4/4' : '3/4'}` : ''}`);
  }
  return (bars - 1) * bar + (beats - 1) * beat + (sixteenths - 1) * 240 + ticks - 1;
}

function parseBars(what: LineScale, text: string, time: string): Written {
  const wrong: string[] = [];
  const cells: ShapeCell[] = [];
  const again: string[] = [];
  let open: number | undefined; // the bar from which on it goes to the end of the song

  const apart = what.unit && new RegExp(`(\\d) +(?=${what.unit})`, 'gi');
  for (const [i, raw] of text.split('\n').entries()) {
    const line = apart ? raw.trim().replace(apart, '$1') : raw.trim();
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
      const times = (to - from + 1) / written.length;
      if (times > 1 && new Set(m[4]!.split(/[\s|[\]]+/).filter((cell) => cell && cell !== '_')).size > 1) {
        again.push(`The pattern of ${written.length === 1 ? 'one bar' : `${written.length} bars`} comes ${times} times in bars ${from}-${to}${m[4]!.includes('~') ? '; one slope over all of them is written as places' : ''}`);
      }
      for (let bar = from; bar <= to; bar++) {
        at = `line ${i + 1}, bar ${bar}`;
        const row = cellsOf(written[(bar - from) % written.length]!);
        if (!row.length) throw new Error('is empty. To leave it as it is, leave the bar out');
        if (beats % row.length && row.length % beats) throw new Error(`has ${row.length} cells, which don't fit ${beats} beats. Count again, or put uneven groups in [ ]. Between | | there are only values; places, like 13 0 ~ 17 -inf, are written without any |`);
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
      stretches.push({ from, until: open !== undefined && until === open * bar ? undefined : until, points: pointsOf(what, run, 0, until) });
    } catch (error) {
      wrong.push((error as Error).message);
    }
  }
  if (wrong.length) throw new NotationError([...new Set(wrong)].join('\n'));
  return { bar, beat: bar / beats, stretches, again };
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

/** A point in Logic's own line, which runs straight from each to the next. `added`: nobody has asked for it, see through(). */
export interface Mark { at: number; value: number; added?: true }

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
    if (!points.at(-1)!.glides) add(until - 1, points.at(-1)!.value);
    add(until, old(until));
  }
  // Between two of the same height, a third says nothing. Nor does the last one if nothing comes after it.
  return marks.filter(({ value }, i) => {
    const [before, after] = [marks[i - 1], marks[i + 1]];
    return !before || value !== before.value || (after ? value !== after.value : until !== undefined);
  });
}

/**
 * The same line with a point at each of these places, too. A new point takes
 * the place of an old one, so where the old points are known, none of them is
 * left in the new line. `between`: where a straight line is, on the way.
 */
export function through(marks: Mark[], places: number[], between: (one: number, other: number, part: number) => number): Mark[] {
  const added = places.filter((place) => !marks.some(({ at }) => at === place)).map((at): Mark => {
    const [a, b] = [marks.findLast((mark) => mark.at < at)!, marks.find((mark) => mark.at > at)];
    return { at, value: !b || a.value === b.value ? a.value : between(a.value, b.value, (at - a.at) / (b.at - a.at)), added: true };
  });
  return [...marks, ...added].sort((one, other) => one.at - other.at);
}

/** How it was in these bars, so that it can be written again. `corners`: the old points in them, and `old`: the old value at a tick. */
export function stretchBefore({ say }: LineScale, { from, until }: Stretch, corners: Mark[], old: (at: number) => number): Stretch {
  const all = [{ at: from, value: old(from) }, ...corners.filter(({ at }) => at > from)];
  const end = until === undefined ? [] : [{ at: until, value: old(until) }];
  return { from, until, points: all.map(({ at, value }, i) => {
    const next = [...all, ...end][i + 1];
    return { at, value, glides: next !== undefined && next.at > at + 1 && say(next.value) !== say(value) };
  }) };
}

/** The most places that are told one by one. */
const TOLD = 16;

/** A stretch as places, in the notation above: "13.1 0.0 dB ~ 16.4 -∞ dB, 17.1 as before (0.0 dB)". So it can be written on another track as it is. `most`: a line that has to come back needs all its places. */
export function stretchText({ say }: LineScale, { points, until }: Stretch, old: (at: number) => number, written: Pick<Written, 'bar' | 'beat'>, most = TOLD): string {
  const told = points.filter(({ value, glides }, i) => glides || value !== points[i - 1]?.value || points[i - 1]!.glides);
  const text = told.slice(0, most).map(({ at, value }, i) => `${i === 0 ? '' : told[i - 1]!.glides ? ' ~ ' : ', '}${placeText(at, written)} ${say(value)}`).join('');
  const more = told.length > most ? `, and so on, ${told.length} places in all` : '';
  return `${text}${more}${points.at(-1)!.glides ? ' ~ ' : ', '}${until === undefined ? `and ${TO_THE_END}` : `${placeText(until, written)} as before (${say(old(until))})`}`;
}

/**
 * What to say about a line on the strip that the whole song goes through. Undefined on other tracks, and if nothing moves.
 * [measured in bounces: sometimes, and not in every song. Why isn't known.]
 */
export function mayComeEarly(names: (string | undefined)[], values: number[]): string | undefined {
  if (!names.some((name) => /^stereo out$/i.test(name?.trim() ?? '')) || new Set(values).size < 2) return undefined;
  return 'In our tests, lines on other tracks sometimes came up to 170 ms early in bounces when something moved on Stereo Out. Compare the bounce, or draw it on the tracks.';
}

/** A line from elsewhere, as a song of Patina's has it. */
export interface Lane {
  /** The knob, as its plug-in calls it. On the track's own strip: volume in dB, or pan from -64 to 63. */
  knob: string;
  on?: string;
  unit?: string;
  /** [tick from bar 1, value]. Between two of them it goes straight, so a jump is two that are one tick apart. */
  points: readonly (readonly [at: number, value: number])[];
}

/** The same line in the notation above. */
export function lineText(lane: Lane, time: string): string {
  const { bar, beats } = meter(time);
  return `time ${time}\n${pointsText(lane.points, wordsOf(lane), (at) => placeText(at, { bar, beat: bar / beats }))}`;
}

export function pointsText(points: Lane['points'], say: (value: number) => string, place: (at: number) => string): string {
  let text = '';
  for (const [i, [at, value]] of points.entries()) {
    const [before, after] = [points[i - 1], points[i + 1]];
    if (before?.[1] === value && after?.[0] === at + 1) continue; // it stays until just before a jump: the comma says that
    const jumps = i > 1 && at === points[i - 1]![0] + 1 && points[i - 1]![1] === points[i - 2]![1];
    text += `${i === 0 ? '' : jumps ? ', ' : ' ~ '}${place(at)} ${say(value)}`;
  }
  return text;
}

/** How one of its values is written. */
export function wordsOf({ knob, on, unit }: Pick<Lane, 'knob' | 'on' | 'unit'>): (value: number) => string {
  return on === 'strip' ? onStrip(knob) : (value) => `${Number(value.toFixed(4))}${unit ? ` ${unit}` : ''}`;
}

/** Below what a fader shows is silence, and a pan has whole numbers only. */
function onStrip(knob: string): (value: number) => string {
  if (knob === 'volume') return (db) => SCALES.volume.say(db < -60 ? -Infinity : db);
  if (knob === 'pan') return (pan) => SCALES.pan.say(Math.round(pan));
  throw new Error(`On a track's strip volume and pan can move, not ${quoted(knob)}`);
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
