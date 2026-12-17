/**
 * From a wish ("1.2 kHz", "-12 dB") to the place of a knob. Logic never says
 * how a knob's places and its words belong together, so we turn it and read,
 * as a person does: closer from both sides, until the words fit.
 */
import { fits, read, unclear } from './readings.js';
import { quoted } from './view.js';

/** How a knob stands: in Logic's words, and as a part of its way, 0 to 1. */
export interface Stand { shows: string; place: number }

/** A knob that can be turned. */
export interface Turning<S extends Stand> {
  now: S;
  /** One step, as a part of its way, if it seems to have steps. If the wish lies between two, it is tried whether that is so. */
  step?: number;
  /** Turns it, and says how it stands then: undefined if Logic didn't say. Rejects if nothing was moved. */
  turn(place: number): Promise<S | undefined>;
  /** What it shows now may be false, until it has been turned. So it is turned in any case, and is never put back, for nobody knows where it was. */
  doubtful?: boolean;
  /** Why it may not be moved now, asked before each turn. From then on it stays where it is, and isn't put back either. */
  halt?(): string | undefined;
}

export interface Fulfilled<S> {
  before: S;
  after?: S;
  /** Logic shows what was wished for. */
  done: boolean;
  /** It never did, so the knob was put back. */
  back?: true;
  /** Why it was put back at once: only on the way did it show what unit it has, and the wish has none. */
  unclear?: string;
  /** It never did, and is still at `after`, because nobody knows where it was before. */
  left?: true;
  /** Logic didn't answer a move, so where the knob is now is unknown. */
  unknown?: true;
  /** Why it was left on its way, at `after`. */
  halted?: string;
  /** Words that Logic showed on the way. */
  saw: string[];
}

/** Nothing was turned, and only because of this one knob or of what was wished for it. Others can go on. */
export class NotThisKnob extends Error {}

/** So that a list of words without end has one. */
const MOST_LOOKS = 60;
/** The smallest part of its way that a knob is turned by, in a list of words and in a row of numbers. */
const FINE = 2 ** -14, FINEST = 2 ** -22;
/** Between two places so many looks in a row have shown nothing new: then there is nothing between them. */
const DULL = 10;

/**
 * Turns the knob until Logic shows what was wished for. If it never does, the
 * knob goes to the closest number there is; for a wish in words, which has no
 * closest one, it goes back to where it was.
 */
export async function fulfil<S extends Stand>({ now: before, step: steps, turn, halt, doubtful }: Turning<S>, wish: string, cancelled?: AbortSignal): Promise<Fulfilled<S>> {
  const saw: string[] = [];
  const unsure = unclear(before.shows, wish);
  if (unsure) throw new NotThisKnob(`${unsure}. Nothing was turned.`);
  if (!doubtful && fits(before.shows, wish)) return { before, after: before, done: true, saw };
  let after: S | undefined = before;
  let begun = false;
  let halted: string | undefined;
  /** False: Logic said nothing, or the knob is out of reach by now, as when someone closes the window, or it may not be moved any more. */
  const move = async (place: number): Promise<boolean> => {
    halted = halt?.();
    if (halted && !begun) throw new Error(halted);
    if (halted) return false;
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
  const lost = (): Fulfilled<S> => ({ before, after, done: false, ...halted ? { halted } : { unknown: true }, saw });
  const granted = (): Fulfilled<S> => ({ before, after, done: true, saw });
  const back = async (): Promise<Fulfilled<S>> => (doubtful ? { before, after, done: false, ...begun ? { left: true } : { back: true }, saw } : await move(before.place) && after?.shows === before.shows ? { before, after, done: false, back: true, saw } : lost());
  const done = () => after !== undefined && fits(after.shows, wish);
  /** After a word such as "Off", the first number shows what unit there is. Then the wish may turn out to mean two things, and the knob goes back. */
  const orUnclear = async (): Promise<Fulfilled<S> | undefined> => {
    const why = after && unclear(after.shows, wish);
    if (!why) return undefined;
    const ended = await back();
    return ended.back ? { ...ended, unclear: why } : ended;
  };

  const percent = /^\s*(\d+(?:\.\d+)?)\s*%\s+of\s+(?:its|the)\s+(?:way|range)\s*$/i.exec(wish)?.[1];
  if (percent !== undefined) return await move(Math.min(1, Number(percent) / 100)) ? granted() : lost();

  const goal = read(wish), unit = read(before.shows)?.unit;
  if (goal?.unit && unit && goal.unit !== unit) throw new NotThisKnob(`It shows ${quoted(before.shows, 40)}, and ${quoted(wish, 40)} has another unit. Nothing was turned.`);
  if (fits(before.shows, wish)) { // only a doubtful one gets here: what it shows belongs to this place, but only once it is turned there
    if (!await move(before.place)) return lost();
    if (done()) return granted();
  }
  let start = before;
  if (!read(before.shows)) {
    if (goal) { // perhaps "Off" at the end of a row of numbers: they begin right beside it
      const beside = Math.max(steps ?? 0, 1 / 32);
      if (!await move(before.place > 0.5 ? before.place - beside : before.place + beside)) return lost();
      if (done()) return granted();
      const ended = await orUnclear();
      if (ended) return ended;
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
      return orUnclear();
    };
    for (const end of [0, 1]) {
      const over = await look(end);
      if (over) return over;
    }
    const gaps = [[seen[0]!, seen[1]!] as const];
    for (const [low, high] of gaps) { // more are added on the way
      if (low.shows === high.shows || high.place - low.place < 1.5 * (steps ?? FINE) || seen.length > MOST_LOOKS) continue;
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
  const target = goal.value;

  /** Of a knob that counts logarithmically the logarithms are even, and so a guess is right at once. */
  const even = (number: number) => (doubtful && number > 0 && target > 0 ? Math.log(number) : number);

  // Out from where it is, until the goal lies between two places. The first step that changes the words tells which way
  // the numbers run and how fast, and from then on the next place is a guess: many knobs are nearly even. No jump is
  // longer than half the rest of the way or twice the last one, for an end could be very loud.
  const least = steps ?? FINEST, first = Math.max(least, 1 / 128);
  const onAStep = (place: number) => Math.min(1, Math.max(0, steps ? Math.round(place / steps) * steps : place));
  let [here, at] = [value()!, start.place];
  let closest = { place: at, off: Math.abs(here - target) };
  let way = at > 0.5 ? -1 : 1; // which way to go
  let turned = false;
  let speed: number | undefined; // how much the number changes over the whole way, if it went on like this
  let idle = 1; // the same number again and again: twice as far each time
  let beyond: { value: number; place: number } | undefined; // on the far side of the goal
  for (let step = first; !beyond; step *= 2) {
    if (cancelled?.aborted) return back();
    const guess = speed === undefined ? step : Math.max(least, Math.abs((even(target) - even(here)) / speed)) * idle;
    const next = onAStep(at + way * Math.min(guess, Math.max(step, (way > 0 ? 1 - at : at) / 2)));
    if (next === at) {
      if (speed !== undefined || turned) return back(); // it doesn't go that far
      [way, step, at, turned] = [-way, first / 2, start.place, true]; // the words were the same all the way, so nothing is known yet
      continue;
    }
    if (!await move(next)) return lost();
    if (done()) return granted();
    const there = value();
    if (there === undefined) return back();
    if (Math.abs(there - target) < closest.off) closest = { place: next, off: Math.abs(there - target) };
    const turnsBack = speed === undefined && there !== here && there > here !== target > here;
    if (there !== here && Number.isFinite(there - here)) speed = (even(there) - even(here)) / (next - at);
    idle = there === here ? idle * 2 : 1;
    if (there < target !== here < target) beyond = { value: there, place: next };
    else if (turnsBack) [way, step] = [-way, first / 2]; // begins again, the other way
    else [here, at] = [there, next];
  }
  // Now between the two, guessing where the line from one to the other meets the goal. If the last guess fell on the same
  // side as the one before, or showed nothing new, the middle is better. Two steps side by side get one look between them:
  // if that shows something new, they were no steps. And if the middle takes the knob to one of the two, nothing is between them.
  let near = { value: here, place: at }, side: boolean | undefined, stuck = false, dull = 0, stepwise = steps !== undefined;
  while (dull < DULL) {
    if (cancelled?.aborted) return back();
    const [low, high] = [Math.min(near.place, beyond.place), Math.max(near.place, beyond.place)];
    if (stepwise && high - low < 1.5 * least) [stepwise, dull] = [false, DULL - 1];
    if (high - low <= FINEST) break;
    const part = (even(target) - even(near.value)) / (even(beyond.value) - even(near.value)), guessed = !stuck && !dull && part > 0 && part < 1;
    const guess = guessed ? near.place + part * (beyond.place - near.place) : (low + high) / 2;
    const next: number = stepwise ? onAStep(Math.min(high - least, Math.max(low + least, guess))) : guess;
    if (!await move(next)) return lost();
    if (done()) return granted();
    const now = value();
    if (now === undefined) return back();
    if (Math.abs(now - target) < closest.off) closest = { place: next, off: Math.abs(now - target) };
    const stands = after!.place;
    if (!guessed && [near, beyond].some(({ place }) => Math.abs(place - stands) < FINEST)) break;
    dull = now === near.value || now === beyond.value ? dull + 1 : 0;
    const nearer = now < target === near.value < target;
    if (nearer) near = { value: now, place: stands };
    else beyond = { value: now, place: stands };
    [stuck, side] = [!stuck && side === nearer, nearer];
  }
  return await move(closest.place) ? { before, after, done: false, saw } : lost();
}
