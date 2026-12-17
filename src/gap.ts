/**
 * An edit can wait until the person pauses, if the agent wants it to: for a few seconds nobody has touched a key or the mouse in
 * Logic, and nothing has played or been recorded for them. Nobody has to leave Logic for that. The waiting ends after a while, so
 * that the call is answered in time.
 */
import { GAP_S } from './beside.js';
import type { Desk } from './desk.js';
import { doing } from './doing.js';
import { duration } from './view.js';
import type { Clock, UiWire } from './wires.js';

/** Guess. Some clients give up after 30 s, and the step itself has to fit in, too. */
const PATIENCE_MS = 20_000;
const LOOK_AGAIN_MS = 500;

export class Gap {
  private playing = false;
  /** When something last stopped that had played for the person. */
  private stoppedAt = -Infinity;

  constructor(private readonly clock: Clock, private readonly desk: Desk, private readonly ui: Pick<UiWire, 'person'> | undefined) {
    desk.onTransport(() => {
      const playing = this.playsForThem();
      if (this.playing && !playing) this.stoppedAt = clock.now();
      this.playing = playing;
    });
  }

  /** Waits for a gap, and says meanwhile what for. Rejects if none has come: whoever asked for a gap doesn't want it done without one. */
  async comes(cancelled: AbortSignal): Promise<void> {
    await this.desk.speaks();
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
    throw new Error(`No gap has come in ${duration(this.clock.now() - began)}: ${why}. Nothing was done. With when: "now" it is done at once.`);
  }

  private playsForThem(): boolean {
    const { state, ours } = this.desk.transport;
    return state === 'recording' || (state === 'playing' && !ours);
  }

  /** Why this is no gap. Undefined if it is one. */
  private async against(): Promise<string | undefined> {
    if (this.playsForThem()) return `the person is ${this.desk.transport.state}`;
    if (this.clock.now() - this.stoppedAt < GAP_S * 1000) return 'the person has only just stopped';
    return await this.ui?.person?.(GAP_S).catch(() => false) ? 'somebody is at work in Logic' : undefined; // if nobody can tell, each step still looks for itself
  }
}
