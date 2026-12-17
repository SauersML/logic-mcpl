/**
 * Whether a person is at work in the song that Logic shows. Whoever is there keeps it: nobody closes it under their hands.
 * It is told by two things: Logic is in front and somebody touches this Mac, or Logic has shown something that no tool of ours
 * asked for. In doubt somebody is there.
 */
import { duration } from './view.js';
import type { Clock, UiWire } from './wires.js';

/** Guess. Whoever has done nothing in Logic for so long has gone to something else. */
const STAYS_S = 180;
/** Guess. So long after a tool of ours Logic may still show what came of it. The longest seen is two seconds, for a text over the names. */
const TRAILS_MS = 5000;

export class Somebody {
  private oursAt = -Infinity;
  private theirsAt = -Infinity;

  /** `busy`: whether a tool of ours is at work. */
  constructor(private readonly clock: Clock, private readonly busy: () => boolean, private readonly ui?: Pick<UiWire, 'person'>) {}

  /** Each message that Logic sends to the desk. */
  heard([status = 0, id = 0]: Uint8Array): void {
    if ((status & 0xf0) === 0xd0 || (status === 0x90 && id < 0x08)) return; // the meters, and the light of an armed track, which blinks by itself
    const now = this.clock.now();
    if (this.busy()) this.oursAt = now;
    else if (now - this.oursAt > TRAILS_MS) this.theirsAt = now;
  }

  /** Why the song has to stay open, or undefined if nobody is there. */
  async here(): Promise<string | undefined> {
    if (await this.ui?.person?.(STAYS_S).catch(() => true)) return 'somebody is at work in Logic';
    const ago = this.clock.now() - this.theirsAt;
    return ago < STAYS_S * 1000 ? `somebody did something in it ${duration(ago)} ago` : undefined;
  }
}
