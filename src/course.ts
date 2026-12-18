/**
 * How a piece of music goes, from tenth to tenth of a second: for an agent that
 * can't hear whether the chorus is louder than the verse, or where the mud is.
 * Everything is kept as power, so any stretch of it can be asked for afterwards.
 */
import { meter } from './notes.js';
import { secondsAt } from './tempos.js';
import { barsIn, exactly } from './timeline.js';
import type { TimeLine } from './timeline.js';
import { quoted } from './view.js';

/** Where one range of tones ends and the next begins, in Hz: sub, bass, low mids, mids, high mids, and what is above them. */
const BORDERS = [60, 200, 500, 2000, 6000];
export const RANGES = 'under 60 Hz, 60-200, 200-500, 500-2000, 2000-6000, over 6000 Hz';

/** One entry for each tenth of a second. */
export interface Course {
  /** What counts for loudness, after the filters of BS.1770. */
  heard: number[];
  /** The power in each range, from the lowest. Only good for comparing them with each other. */
  ranges: number[][];
}

/** A stretch of a file, in seconds from its beginning, and what to call it. */
export interface Stretch { called: string; from: number; to: number }

/** A song without markers is told in steps of so many bars, or twice as many, and so on, until there are no more than this. */
const [STEP, MOST] = [8, 16];
/** More markers than this don't mark sections. */
const MOST_MARKERS = 40;

/** The song from `start` to `end`, in ticks from bar 1, cut at its markers, or every few bars where it has none. Undefined if its file doesn't tell tempo and time. */
export function stretchesOf({ tempos, times, markers = [] }: TimeLine, start: number, end: number): Stretch[] | undefined {
  if (!tempos?.length || !times?.length) return undefined;
  const seconds = (at: number) => secondsAt(tempos, at), place = exactly(times), barAt = barsIn(times);
  const inside = markers.filter(({ at }) => at > start && at < end).sort((a, b) => a.at - b.at);
  const named = inside.length > 0 && inside.length <= MOST_MARKERS;
  const cuts = named ? inside.map(({ at }) => at) : everyFewBars(times, start, end);
  const edges = [...new Set([start, ...cuts, end])];
  return edges.slice(0, -1).map((from, i) => {
    const to = edges[i + 1]!, [first, last] = [place(from), place(to)];
    const whole = !first.includes(' ') && !last.includes(' ');
    const bars = !whole ? `from ${first} to ${last}` : barAt(to).bar - 1 === barAt(from).bar ? `bar ${first}` : `bars ${first}-${barAt(to).bar - 1}`;
    const name = named ? markers.findLast(({ at }) => at === from)?.name : undefined;
    return { called: name === undefined ? bars : `${bars} ${quoted(name, 60)}`, from: seconds(from) - seconds(start), to: seconds(to) - seconds(start) };
  });
}

function everyFewBars(times: { at: number; time: string }[], start: number, end: number): number[] {
  const lines: number[] = [];
  for (const [i, { at, time }] of times.entries()) {
    const { bar } = meter(time), until = Math.min(end, times[i + 1]?.at ?? end);
    for (let line = i ? at : at + Math.floor((start - at) / bar) * bar; line < until; line += bar) if (line > start) lines.push(line);
  }
  let step = STEP;
  while (lines.length / step >= MOST) step *= 2;
  return lines.filter((_, i) => (i + 1) % step === 0);
}

/** One line for all of it, and one for each stretch. Undefined where there is nothing to hear. */
export function courseText(course: Course, stretches: Stretch[] = []): string | undefined {
  const all = lineOf(course);
  if (all === undefined) return undefined;
  return [
    `Loudness, and how many dB each range of tones is below all of them together (${RANGES}):`,
    `all of it: ${all}`,
    ...(stretches.length > 1 ? stretches.map(({ called, from, to }) => `${called}: ${lineOf(course, from, to) ?? 'silent'}`) : []),
  ].join('\n');
}

/** Its loudness and its balance between two seconds. Undefined if it is silent there. */
export function lineOf(course: Course, from = 0, to = Infinity): string | undefined {
  const found = balanceOf(course, from, to);
  if (!found) return undefined;
  const { lufs, ranges } = found;
  return `${lufs === undefined ? 'too short or too quiet for LUFS' : `${lufs.toFixed(1)} LUFS`}; ${ranges.map((db) => (db < -60 ? 'nothing' : String(Math.round(db) || 0))).join(', ')}`;
}

/** The same as numbers. `ranges`: from the lowest, in dB below all of them together. */
export function balanceOf(course: Course, from = 0, to = Infinity): { lufs?: number; ranges: number[] } | undefined {
  const [first, last] = [Math.round(from * 10), Math.round(to * 10)];
  const lufs = loudness(course.heard.slice(first, last)), ranges = balance(course, first, last);
  return ranges && { ...(lufs !== undefined && { lufs }), ranges };
}

/** LUFS out of the power in each tenth of a second. Blocks of 0.4 s, a new one every 0.1 s; quiet ones don't count, first by a fixed limit, then by one relative to the rest. */
export function loudness(heard: number[]): number | undefined {
  const blocks: number[] = [];
  for (let i = 3; i < heard.length; i++) blocks.push(mean(heard.slice(i - 3, i + 1)));
  const lufs = (power: number): number => -0.691 + 10 * Math.log10(power);
  const loud = blocks.filter((p) => lufs(p) > -70);
  if (!loud.length) return undefined;
  const limit = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter((p) => lufs(p) > limit)));
}

export function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Each range from the lowest, in dB below all of them together, for these tenths of a second. */
function balance({ ranges }: Course, first: number, last: number): number[] | undefined {
  const sums = BORDERS.concat(Infinity).map((_, i) => ranges.slice(first, last).reduce((sum, powers) => sum + powers[i]!, 0));
  const all = sums.reduce((a, b) => a + b, 0);
  return all > 0 ? sums.map((sum) => 10 * Math.log10(sum / all)) : undefined;
}

/** Takes samples one by one, channel after channel, and tells how much of them is in which range. */
export class Ranges {
  readonly each: number[][] = [];
  private readonly size: number;
  private readonly window: Float64Array;
  private readonly held: Float64Array;
  /** Half a turn, in as many steps as the last stage of the transform needs. */
  private readonly turn: [cos: number, sin: number][];
  /** To which range each bin belongs. */
  private readonly rangeOf: number[];
  private filled = 0;
  /** How many frames went before those in `held`. */
  private before = 0;

  constructor(private readonly channels: number, private readonly sampleRate: number) {
    this.size = 2 ** Math.round(Math.log2(sampleRate * 0.085)); // 12 Hz from bin to bin, or a little less
    // Half of each block is in the next one, too, and the squares of the two windows add up to 1. So a short hit counts the same wherever it falls.
    this.window = Float64Array.from({ length: this.size }, (_, i) => Math.sin(Math.PI * (i + 0.5) / this.size));
    this.held = new Float64Array(this.size * channels);
    this.turn = Array.from({ length: this.size / 2 }, (_, i) => [Math.cos(2 * Math.PI * i / this.size), -Math.sin(2 * Math.PI * i / this.size)]);
    this.rangeOf = Array.from({ length: this.size / 2 + 1 }, (_, bin) => {
      const range = BORDERS.findIndex((border) => bin * sampleRate / this.size < border);
      return range < 0 ? BORDERS.length : range;
    });
  }

  add(x: number): void {
    this.held[this.filled++] = x;
    if (this.filled < this.held.length) return;
    this.take();
    this.held.copyWithin(0, this.held.length / 2);
    this.filled /= 2;
    this.before += this.size / 2;
  }

  private take(): void {
    const { size, channels } = this;
    const tenth = Math.floor((this.before + size / 2) / this.sampleRate * 10);
    while (this.each.length <= tenth) this.each.push(new Array<number>(BORDERS.length + 1).fill(0));
    const powers = this.each[tenth]!;
    // Two channels go into one transform, as its real and its imaginary half: the powers of both together come out of it.
    for (let channel = 0; channel < channels; channel += 2) {
      const half = (which: number) => (which < channels ? this.window.map((weight, i) => weight * this.held[i * channels + which]!) : new Float64Array(size));
      const [re, im] = [half(channel), half(channel + 1)];
      transform(re, im, this.turn);
      for (let bin = 1; bin <= size / 2; bin++) {
        const other = size - bin;
        powers[this.rangeOf[bin]!]! += re[bin]! ** 2 + im[bin]! ** 2 + re[other]! ** 2 + im[other]! ** 2;
      }
    }
  }
}

/** The fast Fourier transform, in place. Their length is a power of 2. */
function transform(re: Float64Array, im: Float64Array, turn: [cos: number, sin: number][]): void {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k++) {
      const [cos, sin] = turn[k * turn.length / half]!;
      for (let i = k; i < size; i += 2 * half) {
        const j = i + half;
        const x = re[j]! * cos - im[j]! * sin, y = re[j]! * sin + im[j]! * cos;
        re[j] = re[i]! - x;
        im[j] = im[i]! - y;
        re[i]! += x;
        im[i]! += y;
      }
    }
  }
}
