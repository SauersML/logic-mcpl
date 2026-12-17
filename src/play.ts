/**
 * Plays a part to Logic while it records, in Logic's own time. Nothing tells
 * us the tempo, but the time display shows bars, beats and ticks. From a few
 * of those and when they came, we know where Logic is at any moment.
 */
import { messagesOf, PEDAL_UP } from './curves.js';
import type { Part } from './logic.js';
import { checkPart } from './notes.js';
import type { Wires } from './wires.js';

const QUARTER = 960;
const SIXTEENTH = QUARTER / 4;

/**
 * What the time display showed. Before bar 1, as in a count-in, `bar` is 0 or
 * less. `sixteenth` really counts in the division that is set in Logic, and
 * that is 1/16 only as long as nobody has changed it.
 */
export interface Shown {
  bar: number;
  beat: number;
  sixteenth: number;
  tick: number;
}

/**
 * Calls back once for each new place the time display shows, with when its last
 * digit came. The call may come a few milliseconds later. Returns how to end it.
 */
export type OnTime = (listener: (shown: Shown, at: number) => void) => () => void;

export interface Played {
  /** What Logic's clock ran at. */
  bpm: number;
  /** How late the latest message left, in ms: this computer may have been busy. */
  latestMs: number;
  /** How far Logic's time was from an even run while we played, in ticks. Notes may be as far off. */
  furthest: number;
}

interface Reading { shown: Shown; at: number }
interface Point { ticks: number; at: number }
interface Line extends Point { perMs: number }

/** What Logic offers, without 1/4: then the third number is not shown (guide, "General settings"). Which steps there are between 1/8 and 1/192 is a guess. */
const DIVISIONS = [8, 12, 16, 24, 32, 48, 64, 96, 128, 192];
/** Guess. Read in the right division, the display is this much closer to an even run than in any other, in ticks. */
const CLEARLY = 10;
/** Guess. Readings this close to a line on average, in ticks, can be from an even run. */
const EVEN = 40;

/** Guess, in ms. A note that comes a moment before bar 1 is still in the count-in, and Logic may lose it. So the first beat of the song is aimed at this much late. */
const NOT_EARLY = 5;

/** Tells when Logic will be at a tick, from where it was during the last few seconds. */
class Follower {
  private seen: Point[] = [];
  private strange = 0;
  /** How far a reading was from where the line had it, at most. */
  furthest = 0;

  /** False if this and the one before can't belong to the same steady run. A single stray reading is ignored. */
  saw(ticks: number, at: number): boolean {
    const line = lineThrough(this.seen);
    const off = line ? distance(line, { ticks, at }) : 0;
    if (off > SIXTEENTH) return ++this.strange < 2;
    this.strange = 0;
    this.furthest = Math.max(this.furthest, off);
    if (!line && ticks <= (this.seen.at(-1)?.ticks ?? -Infinity)) this.seen = []; // it has only just set off
    this.seen.push({ ticks, at });
    this.seen = this.seen.filter((one) => at - one.at <= 4000);
    return true;
  }

  get bpm(): number {
    return ((lineThrough(this.seen)?.perMs ?? 0) * 60_000) / QUARTER;
  }

  when(ticks: number): number | undefined {
    const line = lineThrough(this.seen);
    return line && line.at + (ticks - line.ticks) / line.perMs;
  }
}

/** The straight line that fits best, or undefined until there is enough to go by. */
function lineThrough(points: Point[]): Line | undefined {
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last || points.length < 5 || last.at - first.at < 200) return undefined;
  const at = mean(points.map((one) => one.at));
  const ticks = mean(points.map((one) => one.ticks));
  const perMs = mean(points.map((one) => (one.at - at) * (one.ticks - ticks))) / mean(points.map((one) => (one.at - at) ** 2));
  return perMs > 0 ? { ticks, at, perMs } : undefined;
}

const mean = (values: number[]) => values.reduce((sum, one) => sum + one, 0) / values.length;
const distance = (line: Line, { ticks, at }: Point) => Math.abs(line.ticks + (at - line.at) * line.perMs - ticks);

/** How far the readings are from an even run if the display counts in this division, on average and in ticks. A place it doesn't have is a sixteenth off. */
function misfit(readings: Reading[], division: number, beat: number, bar: number): number {
  const step = (QUARTER * 4) / division;
  const points = readings.flatMap(({ shown, at }) => {
    const inBeat = (shown.sixteenth - 1) * step + shown.tick - 1;
    return shown.tick <= step && inBeat < beat ? [{ ticks: (shown.bar - 1) * bar + (shown.beat - 1) * beat + inBeat, at }] : [];
  });
  const line = lineThrough(points);
  if (!line) return Infinity;
  return (points.reduce((sum, one) => sum + Math.min(SIXTEENTH, distance(line, one)), 0) + (readings.length - points.length) * SIXTEENTH) / readings.length;
}

/** Whether the display clearly counts in sixteenths, and if it clearly doesn't, in what: two divisions can look the same for a beat. */
function countsIn(readings: Reading[], beat: number, bar: number): { sixteenths: boolean; instead?: string } {
  const fits = DIVISIONS.map((division) => ({ division, off: misfit(readings, division, beat, bar) }));
  const best = Math.min(...fits.map(({ off }) => off));
  const near = fits.filter(({ off }) => off <= best + CLEARLY).map(({ division }) => division);
  if (near.includes(16) || best > EVEN) return { sixteenths: near.length === 1 && near[0] === 16 };
  return { sixteenths: false, instead: near.map((division) => `1/${division}`).join(' or ') };
}

function wrongDivision(what: string): Error {
  return new Error(`Logic's time display ${what}, and we can only follow 1/16. The division is set in Logic's LCD, below the time signature`);
}

/**
 * Call it when Logic has set off. It waits for the part's first bar, plays,
 * and returns when the part's last bar is over. It throws, with every key let
 * go, when Logic's time stops, jumps, doesn't fit the part's time signature or
 * doesn't count in sixteenths, or when `over` gives a reason to stop. That is
 * asked before every note.
 */
export async function playPart(part: Part, { keys, clock }: Pick<Wires, 'keys' | 'clock'>, onTime: OnTime, over: () => string | undefined): Promise<Played> {
  checkPart(part);
  const [beats = 4, unit = 4] = part.time.split('/').map(Number);
  const beat = (QUARTER * 4) / unit;
  const bar = beats * beat;
  const origin = (part.from - 1) * bar;
  // At the same tick: first what ends, then what bends, then what begins.
  const events = [
    ...messagesOf(part).map(({ at, bytes }) => ({ at: origin + at, order: 1, bytes })),
    ...part.notes.flatMap(({ start, length, pitch, velocity }) => [
      { at: origin + start, order: 2, bytes: [0x90, pitch, velocity] },
      { at: origin + start + length, order: 0, bytes: [0x80, pitch, 0] },
    ]),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  const end = Math.max(origin + part.bars * bar, events.at(-1)?.at ?? 0);

  const follower = new Follower();
  const held = new Set<number>();
  let pedal = false;
  const began = clock.now();
  let heardAt = began;
  let jumped: Shown | undefined;
  let readings: Reading[] | undefined = []; // the last seconds, until the first note
  const deaf = onTime((shown, at) => {
    heardAt = at;
    readings = readings?.filter((one) => at - one.at <= 4000).concat({ shown, at });
    const ticks = (shown.bar - 1) * bar + (shown.beat - 1) * beat + (shown.sixteenth - 1) * SIXTEENTH + shown.tick - 1;
    if (shown.beat > beats || !follower.saw(ticks, at)) jumped ??= shown;
  });

  /** Waits until Logic is at `ticks`, and `more` ms after that. Returns when that was: it may be a little while ago. */
  const until = async (ticks: number, more = 0): Promise<number> => {
    for (;;) {
      const reason = over();
      if (reason) throw new Error(reason);
      if (jumped && readings) {
        const { instead } = countsIn(readings, beat, bar);
        if (instead) throw wrongDivision(`counts in ${instead}`); // read in sixteenths, it only seems to jump
      }
      if (jumped) throw new Error(`Logic's time jumped to bar ${jumped.bar}, beat ${jumped.beat}: the playhead was moved, cycle is on, the tempo changes there, or the song isn't in ${part.time}`);
      // Nobody has measured yet how often the display moves, so this is generous.
      if (clock.now() - heardAt > 1500) {
        throw new Error(readings?.length === 0 ? "Logic's time display shows no bars, beats and sixteenths that we can read" : "Logic's time display has stopped moving");
      }
      const when = follower.when(ticks);
      if (when === undefined && clock.now() - began > 3000) throw new Error("Logic's time display can't be followed");
      const meant = (when ?? Infinity) + more;
      const left = meant - clock.now();
      if (left <= 0) return meant;
      // In short steps, because the line gets better on the way and something may happen.
      await new Promise<void>((resolve) => clock.after(left > 40 ? Math.min(left - 20, 50) : left, resolve));
    }
  };

  let latestMs = 0;
  try {
    for (const { at, bytes } of events) {
      const meant = await until(at, at === 0 ? NOT_EARLY : 0);
      const late = clock.now() - meant;
      if (readings) { // before the first note: in another division, every one would be in the wrong place
        const { sixteenths, instead } = countsIn(readings, beat, bar);
        if (instead) throw wrongDivision(`counts in ${instead}`);
        if (late > 50) throw new Error(`Logic was already past the first note. A part in bar ${part.from} needs a count-in`);
        if (!sixteenths) throw wrongDivision("doesn't show clearly in which division it counts");
        readings = undefined;
        follower.furthest = 0; // the line has only just been found
      }
      latestMs = Math.max(latestMs, late);
      keys.send(Uint8Array.from(bytes), meant); // if we are late, Logic can still know where it belongs
      if (bytes[0] === 0x90) held.add(bytes[1]!);
      else if (bytes[0] === 0x80) held.delete(bytes[1]!);
      else if (bytes[0] === PEDAL_UP[0] && bytes[1] === PEDAL_UP[1]) pedal = bytes[2]! > 0;
    }
    await until(end);
    return { bpm: Math.round(follower.bpm * 10) / 10, latestMs, furthest: Math.round(follower.furthest) };
  } finally {
    deaf();
    for (const pitch of held) keys.send(Uint8Array.of(0x80, pitch, 0));
    if (pedal) keys.send(Uint8Array.from(PEDAL_UP));
  }
}
