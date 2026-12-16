/**
 * Plays a part to Logic while it records, in Logic's own time. Nothing tells
 * us the tempo, but the time display shows bars, beats and ticks. From a few
 * of those and when they came, we know where Logic is at any moment.
 */
import type { Part } from './logic.js';
import { checkPart } from './notes.js';
import type { Wires } from './wires.js';

const QUARTER = 960;
const SIXTEENTH = QUARTER / 4;

/** What the time display showed. Before bar 1, as in a count-in, `bar` is 0 or less. */
export interface Shown {
  bar: number;
  beat: number;
  sixteenth: number;
  tick: number;
}

/**
 * Calls back whenever the time display moves, with when that message came.
 * Returns how to stop it. Logic sends digit by digit, so on the way to a new
 * place there may be some that never were.
 */
export type OnTime = (listener: (shown: Shown, at: number) => void) => () => void;

export interface Played {
  /** What Logic's clock ran at. */
  bpm: number;
  /** How late the latest message left, in ms: this computer may have been busy. */
  latestMs: number;
}

/** A run of digits is over when none has come for this long, in ms. A guess; the simulator sends them all at once. */
const BURST = 5;

/** Tells when Logic will be at a tick, from where it was during the last few seconds. */
class Follower {
  private seen: { ticks: number; at: number }[] = [];
  private strange = 0;

  /** False if this and the one before can't belong to the same steady run. A single stray reading is ignored. */
  saw(ticks: number, at: number): boolean {
    const line = this.line();
    if (line && Math.abs(line.ticks + (at - line.at) * line.perMs - ticks) > SIXTEENTH) return ++this.strange < 2;
    this.strange = 0;
    if (!line && ticks <= (this.seen.at(-1)?.ticks ?? -Infinity)) this.seen = []; // it has only just set off
    this.seen.push({ ticks, at });
    this.seen = this.seen.filter((one) => at - one.at <= 4000);
    return true;
  }

  get bpm(): number {
    return ((this.line()?.perMs ?? 0) * 60_000) / QUARTER;
  }

  when(ticks: number): number | undefined {
    const line = this.line();
    return line && line.at + (ticks - line.ticks) / line.perMs;
  }

  /** The straight line that fits best, or undefined until there is enough to go by. */
  private line(): { ticks: number; at: number; perMs: number } | undefined {
    const { seen } = this;
    const [first, last] = [seen[0], seen.at(-1)];
    if (!first || !last || seen.length < 5 || last.at - first.at < 200) return undefined;
    const mean = (of: (one: { ticks: number; at: number }) => number) => seen.reduce((sum, one) => sum + of(one), 0) / seen.length;
    const at = mean((one) => one.at);
    const ticks = mean((one) => one.ticks);
    const perMs = mean((one) => (one.at - at) * (one.ticks - ticks)) / mean((one) => (one.at - at) ** 2);
    return perMs > 0 ? { ticks, at, perMs } : undefined;
  }
}

/**
 * Call it when Logic has set off. It waits for the part's first bar, plays,
 * and returns when the part's last bar is over. It throws, with every key let
 * go, when Logic's time stops, jumps or doesn't fit the part's time signature,
 * or when `over` gives a reason to stop. That is asked before every note.
 */
export async function playPart(part: Part, { keys, clock }: Pick<Wires, 'keys' | 'clock'>, onTime: OnTime, over: () => string | undefined): Promise<Played> {
  checkPart(part);
  const [beats = 4, unit = 4] = part.time.split('/').map(Number);
  const beat = (QUARTER * 4) / unit;
  const bar = beats * beat;
  const origin = (part.from - 1) * bar;
  const events = part.notes.flatMap(({ start, length, pitch, velocity }) => [
    { at: origin + start, on: 1, bytes: [0x90, pitch, velocity] },
    { at: origin + start + length, on: 0, bytes: [0x80, pitch, 0] }, // at the same tick, an end goes before a beginning
  ]).sort((a, b) => a.at - b.at || a.on - b.on);
  const end = Math.max(origin + part.bars * bar, events.at(-1)?.at ?? 0);

  const follower = new Follower();
  const held = new Set<number>();
  const began = clock.now();
  let heardAt = began;
  let jumped: Shown | undefined;
  let forget = () => {};
  const read = (shown: Shown, at: number) => {
    const ticks = (shown.bar - 1) * bar + (shown.beat - 1) * beat + (shown.sixteenth - 1) * SIXTEENTH + shown.tick - 1;
    if (shown.beat > beats || !follower.saw(ticks, at)) jumped ??= shown;
  };
  const deaf = onTime((shown, at) => {
    heardAt = at;
    forget(); // the one before was only on the way here
    forget = clock.after(BURST, () => read(shown, at));
  });

  /** Waits until Logic is at `ticks`, and returns how late we are. */
  const until = async (ticks: number): Promise<number> => {
    for (;;) {
      const reason = over();
      if (reason) throw new Error(reason);
      if (jumped) throw new Error(`Logic's time jumped to bar ${jumped.bar}, beat ${jumped.beat}: the playhead was moved, cycle is on, the tempo changes there, or the song isn't in ${part.time}`);
      // Nobody has measured yet how often the display moves, so this is generous.
      if (clock.now() - heardAt > 1500) throw new Error("Logic's time display has stopped moving");
      const when = follower.when(ticks);
      if (when === undefined && clock.now() - began > 3000) throw new Error("Logic's time display can't be followed");
      const left = (when ?? Infinity) - clock.now();
      if (left <= 0) return -left;
      // In short steps, because the line gets better on the way and something may happen.
      await new Promise<void>((resolve) => clock.after(left > 40 ? Math.min(left - 20, 50) : left, resolve));
    }
  };

  let latestMs = 0;
  try {
    for (const [i, { at, on, bytes }] of events.entries()) {
      const late = await until(at);
      if (i === 0 && late > 50) throw new Error(`Logic was already past the first note. A part in bar ${part.from} needs a count-in`);
      latestMs = Math.max(latestMs, late);
      keys.send(Uint8Array.from(bytes));
      if (on) held.add(bytes[1]!);
      else held.delete(bytes[1]!);
    }
    await until(end);
    return { bpm: Math.round(follower.bpm * 10) / 10, latestMs };
  } finally {
    deaf();
    forget();
    for (const pitch of held) keys.send(Uint8Array.of(0x80, pitch, 0));
  }
}
