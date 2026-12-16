/**
 * Logic can stand still: while macOS makes a window for it, such as the one for
 * a file's name, it answers nothing at all. Once that window didn't come for
 * more than a minute [measured in 13.0.1, on macOS 26.6]. Whoever has pressed
 * something then waits, says so, and never presses again.
 */
import { doing } from './doing.js';
import { duration } from './view.js';
import type { Clock, UiWire } from './wires.js';

/** So long we wait for Logic to answer again. Clients give up on a call after a minute or so. */
const PATIENCE_MS = 40_000;

/** Fits into a sentence, and is one. windows.py says the same. */
export const STILL = "Logic doesn't answer: it is busy, or it waits for a window of macOS";

/** The reason for `lookFor`, if macOS is to make the window. */
export const macOsOwes = (window: string) => `macOS doesn't show its ${window}, and Logic waits for it`;

export class StandsStill extends Error {}

export async function standsStill(ui: Pick<UiWire, 'front'>): Promise<boolean> {
  try {
    return (await ui.front()).silent === true;
  } catch {
    return false;
  }
}

/**
 * Looks for what our one press has to bring, at each of these moments, in ms
 * after the one before. While Logic stands still that says nothing, so then all
 * of them begin again. If it goes on for too long, this rejects with `why`.
 */
export function lookFor<T>({ ui, clock, cancelled }: { ui: Pick<UiWire, 'front'>; clock: Clock; cancelled?: AbortSignal }, moments: readonly number[], why: string, look: () => Promise<T | undefined>): Promise<T | undefined> {
  let still = false;
  return doing(() => (still ? `${why}, and Logic doesn't answer` : "waiting for Logic's window"), async () => {
    const began = clock.now(), left = [...moments];
    for (let wait = left.shift(); wait !== undefined; wait = left.shift()) {
      const ms = wait;
      await new Promise<void>((resolve) => clock.after(ms, resolve));
      if (cancelled?.aborted) return undefined;
      const found = await look().catch(() => undefined);
      if (found !== undefined) return found;
      still = await standsStill(ui);
      if (!still) continue;
      const since = clock.now() - began;
      if (since >= PATIENCE_MS) throw new StandsStill(`${why}: Logic hasn't answered for ${duration(since)}`);
      left.splice(0, left.length, ...moments);
    }
    return undefined;
  });
}
