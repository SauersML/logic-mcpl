/**
 * A person can be at work in the same Logic. Most steps of ours open a window or a menu there, or need the selection or the
 * playhead for a moment. So they come in a gap: for a few seconds nobody has touched a key or the mouse in Logic, and nothing has
 * played for the person. Nobody has to leave Logic for that. The waiting ends after a while, so that the call is answered in time.
 */
import type { Desk } from './desk.js';
import { doing } from './doing.js';
import { notAtRest } from './logic.js';
import { duration } from './view.js';
import type { Clock, UiWire } from './wires.js';

/** Guess. Whoever has done nothing in Logic for so long isn't in the middle of something. */
const GAP_S = 3;
/** Guess. Some clients give up after 30 s, and the step itself has to fit in, too. */
const PATIENCE_MS = 20_000;
const LOOK_AGAIN_MS = 500;

/** What an agent can do right now, if no gap comes: while somebody is at work there, and while they play. Empty if there is nothing. */
export interface Instead { hands: string; playing: string }

export class Gap {
  private playing = false;
  /** When something last stopped that had played for the person. */
  private stoppedAt = -Infinity;

  constructor(private readonly clock: Clock, private readonly desk: Desk, private readonly ui: Pick<UiWire, 'person'> | undefined, private readonly instead: () => Instead) {
    desk.onTransport(() => {
      const playing = this.playsForThem();
      if (this.playing && !playing) this.stoppedAt = clock.now();
      this.playing = playing;
    });
  }

  /**
   * Waits for a gap, and says meanwhile what for. Rejects if none has come: having waited for long is no reason to do it all the same.
   */
  async comes(cancelled: AbortSignal): Promise<void> {
    let why = await this.against();
    if (!why) return;
    const began = this.clock.now();
    await doing(() => `waiting for a gap of ${GAP_S} s, because ${why}`, async () => {
      while (why && !cancelled.aborted && this.clock.now() - began < PATIENCE_MS) {
        await new Promise<void>((resolve) => { this.clock.after(LOOK_AGAIN_MS, resolve); });
        why = await this.against();
      }
    });
    if (!why || cancelled.aborted) return;
    const { hands, playing } = this.instead();
    if (this.playsForThem()) throw new Error([`${notAtRest(this.desk.transport)}. Nothing was done.`, playing].filter(Boolean).join(' '));
    throw new Error([`The person is at work in Logic, and this would get in their way. It waits for ${GAP_S} s without playback, a key or the mouse, and in ${duration(this.clock.now() - began)} there were none. `
      + 'They need not leave Logic for this: try it again later. Nothing was done.', hands].filter(Boolean).join(' '));
  }

  /** Not a take: the server and the tools refuse by themselves while one runs. */
  private playsForThem(): boolean {
    const { state, ours } = this.desk.transport;
    return state === 'playing' && !ours;
  }

  /** Why this is no gap. Undefined if it is one. */
  private async against(): Promise<string | undefined> {
    if (this.playsForThem()) return 'the person is playing';
    if (this.clock.now() - this.stoppedAt < GAP_S * 1000) return 'the person has only just stopped';
    return await this.ui?.person?.(GAP_S).catch(() => false) ? 'somebody is at work in Logic' : undefined; // if nobody can tell, each step still looks for itself
  }
}
