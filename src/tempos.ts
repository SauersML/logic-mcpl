/** A song's time: ticks on one side, seconds on the other, over all its tempos. */
const QUARTER = 960;

/** From this tick on. The first one counts for everything before it, too: a count-in begins before bar 1. */
export interface Tempo { at: number; bpm: number }

export const tempoAt = (tempos: Tempo[], tick: number): number => (tempos.findLast(({ at }) => at <= tick) ?? tempos[0]!).bpm;

/** From bar 1 to this tick; less than 0 before that. */
export function secondsAt(tempos: Tempo[], tick: number): number {
  return tempos.reduce((sum, { at, bpm }, i) => {
    const [from, until] = [i ? at : 0, Math.min(tick, tempos[i + 1]?.at ?? Infinity)];
    return i && until <= from ? sum : sum + ((until - from) * 60) / (bpm * QUARTER);
  }, 0);
}

/** Where the playhead is, so many ms after it was at `tick`. */
export function onwards(tempos: Tempo[], tick: number, ms: number): number {
  for (;;) {
    const bpm = tempoAt(tempos, tick);
    const next = tempos.find(({ at }, i) => i > 0 && at > tick)?.at ?? Infinity;
    const needs = ((next - tick) * 60_000) / (bpm * QUARTER);
    if (ms < needs) return tick + (ms * bpm * QUARTER) / 60_000;
    [tick, ms] = [next, ms - needs];
  }
}
