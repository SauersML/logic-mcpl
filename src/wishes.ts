/**
 * From a wish ("1.2 kHz", "-12 dB") to the place of a knob. Logic never says
 * how a knob's places and its words belong together, so we turn it and read,
 * as a person does: closer from both sides, until the words fit.
 */
import { fits, likeThese, read } from './readings.js';
import { quoted } from './view.js';

/** How a knob stands: in Logic's words, and as a part of its way, 0 to 1. */
export interface Stand { shows: string; place: number }

/** A knob that can be turned. */
export interface Turning<S extends Stand> {
  now: S;
  /** Its smallest step, as a part of its way. */
  step: number;
  /** Turns it, and says how it stands then: undefined if Logic didn't say. Rejects if nothing was moved. */
  turn(place: number): Promise<S | undefined>;
}

export interface Fulfilled<S> {
  before: S;
  after?: S;
  /** Logic shows what was wished for. */
  done: boolean;
  /** It never did, so the knob was put back. */
  back?: true;
  /** Logic didn't answer a move, so where the knob is now is unknown. */
  unknown?: true;
  /** Words that Logic showed on the way. */
  saw: string[];
}

/** So that a list of words without end has one. */
const MOST_LOOKS = 60;

/**
 * Turns the knob until Logic shows what was wished for. If it never does, the
 * knob goes to the closest number there is; for a wish in words, which has no
 * closest one, it goes back to where it was.
 */
export async function fulfil<S extends Stand>({ now: before, step: least, turn }: Turning<S>, wish: string, cancelled?: AbortSignal): Promise<Fulfilled<S>> {
  const saw: string[] = [];
  if (fits(before.shows, wish)) return { before, after: before, done: true, saw };
  let after: S | undefined = before;
  let begun = false;
  /** False: Logic said nothing, or the knob is out of reach by now, as when someone closes the window. */
  const move = async (place: number): Promise<boolean> => {
    try {
      after = await turn(place);
      begun = true;
    } catch (error) {
      if (!begun) throw error; // nothing has moved yet, and it says so
      after = undefined;
    }
    if (after && !saw.includes(after.shows)) saw.push(after.shows);
    return after !== undefined;
  };
  const lost = (): Fulfilled<S> => ({ before, after, done: false, unknown: true, saw });
  const granted = (): Fulfilled<S> => ({ before, after, done: true, saw });
  const back = async (): Promise<Fulfilled<S>> => (await move(before.place) && after?.shows === before.shows ? { before, after, done: false, back: true, saw } : lost());
  const done = () => after !== undefined && fits(after.shows, wish);

  const percent = /^\s*(\d+(?:\.\d+)?)\s*%\s+of\s+(?:its|the)\s+(?:way|range)\s*$/i.exec(wish)?.[1];
  if (percent !== undefined) return await move(Math.min(1, Number(percent) / 100)) ? granted() : lost();

  const goal = read(wish), unit = read(before.shows)?.unit;
  if (goal?.unit && unit && goal.unit !== unit) throw new Error(`It shows ${quoted(before.shows, 40)}, and ${quoted(wish, 40)} has another unit. Nothing was turned.`);
  let start = before;
  if (!read(before.shows)) {
    if (goal) { // perhaps "Off" at the end of a row of numbers: they begin right beside it
      const beside = Math.max(least, 1 / 32);
      if (!await move(before.place > 0.5 ? before.place - beside : before.place + beside)) return lost();
      if (done()) return granted();
      if (after && read(after.shows)) start = after;
    }
    if (start === before) return throughTheList();
  } else if (!goal) { // a word for a row of numbers, such as "Off": that is where it begins
    if (!await move(0)) return lost();
    return done() ? granted() : back();
  }

  /** A row of words, such as "1/16". Look between any two places that show different ones. */
  async function throughTheList(): Promise<Fulfilled<S>> {
    const seen: { place: number; shows: string }[] = [];
    const look = async (place: number): Promise<Fulfilled<S> | undefined> => {
      if (!await move(place)) return lost();
      if (done()) return granted();
      seen.push({ place, shows: after!.shows });
      return undefined;
    };
    for (const end of [0, 1]) {
      const over = await look(end);
      if (over) return over;
    }
    const gaps = [[seen[0]!, seen[1]!] as const];
    for (const [low, high] of gaps) { // more are added on the way
      if (low.shows === high.shows || high.place - low.place < 1.5 * least || seen.length > MOST_LOOKS) continue;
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
  const target = goal.value * (goal.unit ? 1 : likeThese(start.shows).size);

  // Out from where it is, in steps that double, until the goal lies between two places. Never straight to an end:
  // that could be very loud. The first step that changes the words also tells which way the numbers run.
  const first = Math.max(least, 1 / 128);
  let [here, at] = [value()!, start.place];
  let closest = { place: at, off: Math.abs(here - target) };
  let way = at > 0.5 ? -1 : 1; // which way to go
  let sure = false;
  let other: number | undefined; // a place on the far side of the goal
  for (let step = first; other === undefined; step *= 2) {
    if (cancelled?.aborted) return back();
    const next = Math.min(1, Math.max(0, at + way * step));
    if (next === at) return back(); // it doesn't go that far
    if (!await move(next)) return lost();
    if (done()) return granted();
    const there = value();
    if (there === undefined) return back();
    if (!sure && there !== here) {
      sure = true;
      if (Math.abs(there - target) > Math.abs(here - target)) {
        way = -way;
        step = first / 2; // begins again, the other way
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
  while (high - low > 1.01 * least) {
    if (cancelled?.aborted) return back();
    const middle = (low + high) / 2;
    if (!await move(middle)) return lost();
    if (done()) return granted();
    const now = value();
    if (now === undefined) return back();
    if (Math.abs(now - target) < closest.off) closest = { place: middle, off: Math.abs(now - target) };
    if (now < target === rises) low = middle;
    else high = middle;
  }
  return await move(closest.place) ? { before, after, done: false, saw } : lost();
}
