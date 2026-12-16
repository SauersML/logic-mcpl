/**
 * From a wish ("1.2 kHz", "Square", "40 %") to the place of a knob. Logic
 * never says how a knob's places and its words belong together, so we turn it
 * and read, as a person does: closer from both sides, until the words fit.
 */
import type { Change } from './logic.js';
import { TOP } from './panel.js';
import type { LiveKnob, Panel, Panels } from './panel.js';

/** A value as Logic writes it, in the unit's own basic size: "1.2 kHz" is 1200 in "hz". */
export interface Reading {
  value: number;
  unit: string;
  /** Half of the last digit that is shown: nothing closer can be told from the words. */
  within: number;
}

const SIZES: Record<string, [unit: string, times: number]> = { khz: ['hz', 1000], ms: ['s', 0.001], sec: ['s', 1], msec: ['s', 0.001] };

/** Undefined if it isn't a number with perhaps a unit behind it: "Square", "1/8", "2:1 Soft". */
export function read(shows: string): Reading | undefined {
  const text = shows.trim().replace(/[−–]/g, '-');
  if (/^-\s*(oo|∞|inf)\b|^-∞/i.test(text)) return { value: -Infinity, unit: 'db', within: 0 };
  const [, number, rest] = /^([+-]?\s*\d+(?:[.,]\d+)?)\s*(%|[a-zµ°]*(?:\s?\/\s?[a-z]+)?)$/i.exec(text) ?? [];
  if (number === undefined || rest === undefined) return undefined;
  const digits = number.replace(/\s/g, '').replace(',', '.');
  const [unit, times] = SIZES[rest.toLowerCase()] ?? [rest.toLowerCase(), 1];
  const decimals = digits.split('.')[1]?.length ?? 0;
  return { value: Number(digits) * times, unit, within: 0.5 * 10 ** -decimals * times };
}

/** Whether these words are what was wished for, as far as words can tell. A wish without a unit fits any. */
export function fits(shows: string, wish: string): boolean {
  if (plain(shows) === plain(wish)) return true;
  const [now, then] = [read(shows), read(wish)];
  if (!now || !then || (then.unit && now.unit && then.unit !== now.unit)) return false;
  // Without a unit the wish is in the size that Logic writes.
  const size = then.unit ? 1 : (SIZES[/[a-z%]+$/i.exec(shows.trim())?.[0].toLowerCase() ?? '']?.[1] ?? 1);
  return now.value === then.value * size || Math.abs(now.value - then.value * size) <= now.within * 1.001;
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

export interface Fulfilled {
  before: LiveKnob;
  after?: LiveKnob;
  /** Logic shows what was wished for. */
  done: boolean;
  /** It never did, so the knob was put back. */
  back?: true;
  /** Logic didn't answer a move, so where the knob is now is unknown. */
  unknown?: true;
  /** Words that Logic showed on the way, for a wish it doesn't have. */
  saw: string[];
}

/** More than enough to halve 16384 places down to one. */
const TRIES = 18;
/** So that a list without end has one. */
const MOST_LOOKS = 300;

/**
 * Turns a knob back to where it was. It can have stood between two of our
 * places, so what counts is that Logic writes the same as before.
 */
export async function putBack(panels: Panels, panel: Panel, { index, place, shows }: LiveKnob): Promise<Change<LiveKnob>> {
  let moved = await panels.turn(panel, index, place);
  for (const beside of [-1, 1]) {
    if (!moved.confirmed || moved.after?.shows === shows) break;
    moved = await panels.turn(panel, index, place + beside / TOP);
  }
  return moved;
}

/**
 * Moves the knob until Logic shows what was wished for. If it never does, the
 * knob goes to the closest number there is; for a wish in words, which has no
 * closest one, it goes back to where it was. The finger stays on all the
 * while, so that Logic takes it for one move.
 */
export async function fulfil(panels: Panels, panel: Panel, index: number, wish: string, cancelled?: AbortSignal): Promise<Fulfilled> {
  const before = panels.now(panel, index);
  const saw: string[] = [];
  if (fits(before.shows, wish)) return { before, after: before, done: true, saw };
  return panels.holding(panel, index, async () => {
    let after: LiveKnob | undefined = before;
    let begun = false;
    /** False: Logic said nothing, or the knob is out of reach by now, as when someone selects another track. */
    const move = async (how: () => Promise<Change<LiveKnob>>): Promise<boolean> => {
      try {
        const moved = await how();
        after = moved.after;
        begun = true;
        return moved.confirmed;
      } catch (error) {
        if (!begun) throw error; // nothing has moved yet, and it says so
        after = undefined;
        return false;
      }
    };
    const turn = async (place: number): Promise<boolean> => {
      const answered = await move(() => panels.turn(panel, index, place));
      if (after && !saw.includes(after.shows)) saw.push(after.shows);
      return answered;
    };
    const lost = (): Fulfilled => ({ before, after, done: false, unknown: true, saw });
    const done = () => after !== undefined && fits(after.shows, wish);
    const back = async (): Promise<Fulfilled> => {
      return await move(() => putBack(panels, panel, before)) ? { before, after, done: false, back: true, saw } : lost();
    };

    const percent = /^\s*(\d+(?:\.\d+)?)\s*%\s+of\s+(?:its|the)\s+(?:way|range)\s*$/i.exec(wish)?.[1];
    if (percent !== undefined) return await turn(Number(percent) / 100) ? { before, after, done: true, saw } : lost();

    const granted = (): Fulfilled => ({ before, after, done: true, saw });
    const goal = read(wish);
    let start = before;
    if (!read(before.shows)) {
      if (goal) { // perhaps "Off" at the end of a row of numbers: they begin right beside it
        if (!await turn(before.place > 0.5 ? before.place - 1 / 32 : before.place + 1 / 32)) return lost();
        if (done()) return granted();
        if (after && read(after.shows)) start = after;
      }
      if (start === before) return throughTheList();
    } else if (!goal) { // a word for a row of numbers, such as "Off": that is where it begins
      if (!await turn(0)) return lost();
      return done() ? granted() : back();
    }

    /** A switch or a list. Logic doesn't tell how many entries it has, so look between any two places that show different words. */
    async function throughTheList(): Promise<Fulfilled> {
      const seen: { place: number; shows: string }[] = [];
      const look = async (place: number): Promise<Fulfilled | undefined> => {
        if (!await turn(place)) return lost();
        if (done()) return granted();
        seen.push({ place, shows: after?.shows ?? '' });
        return undefined;
      };
      for (const end of [0, 1]) {
        const over = await look(end);
        if (over) return over;
      }
      const gaps = [[seen[0]!, seen[1]!] as const];
      for (const [low, high] of gaps) { // more are added on the way
        if (low.shows === high.shows || high.place - low.place < 1 / (4 * saw.length + 16) || seen.length > MOST_LOOKS) continue;
        if (cancelled?.aborted) break;
        const over = await look((low.place + high.place) / 2);
        if (over) return over;
        gaps.push([low, seen.at(-1)!], [seen.at(-1)!, high]);
      }
      saw.splice(0, Infinity, ...new Set(seen.sort((one, other) => one.place - other.place).map(({ shows }) => shows)));
      return back();
    }

    if (!goal) return back();
    const value = () => read(after?.shows ?? '')?.value;
    const size = goal.unit ? 1 : (SIZES[/[a-z%]+$/i.exec(start.shows.trim())?.[0].toLowerCase() ?? '']?.[1] ?? 1);
    const target = goal.value * size;

    // Out from where it is, in steps that double, until the goal lies between two places. Never straight to an end:
    // that could be very loud. The first step that changes the words also tells which way the numbers run.
    let [here, at] = [value()!, start.place];
    let closest = { place: at, off: Math.abs(here - target) };
    let way = at > 0.5 ? -1 : 1; // which way to go
    let sure = false;
    let other: number | undefined; // a place on the far side of the goal
    for (let step = 1 / 128; other === undefined; step *= 2) {
      if (cancelled?.aborted) return back();
      const next = Math.min(1, Math.max(0, at + way * step));
      if (next === at) return back(); // it doesn't go that far
      if (!await turn(next)) return lost();
      if (done()) return granted();
      const there = value();
      if (there === undefined) return back();
      if (!sure && there !== here) {
        sure = true;
        if (Math.abs(there - target) > Math.abs(here - target)) {
          way = -way;
          step = 1 / 256; // begins again, the other way
          if (there < target !== here < target) other = next;
          continue;
        }
      }
      if (there < target !== here < target) other = next;
      else [here, at] = [there, next];
      if (Math.abs(there - target) < closest.off) closest = { place: next, off: Math.abs(there - target) };
    }
    const rises = here < target === at < other;
    let [low, high] = [Math.min(at, other), Math.max(at, other)];
    for (let i = 0; i < TRIES && high - low > 1 / 16384; i++) {
      if (cancelled?.aborted) return back();
      const middle = (low + high) / 2;
      if (!await turn(middle)) return lost();
      if (done()) return granted();
      const now = value();
      if (now === undefined) return back();
      if (Math.abs(now - target) < closest.off) closest = { place: middle, off: Math.abs(now - target) };
      if (now < target === rises) low = middle;
      else high = middle;
    }
    return await turn(closest.place) ? { before, after, done: false, saw } : lost();
  });
}
