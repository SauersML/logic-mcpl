/**
 * Between what happened and the agent. What the host doesn't take as an event
 * waits here for the next look, so nothing is lost to a client without push.
 */
import type { Listening, News } from './events.js';
import type { LogicEvent } from './server.js';
import { duration } from './view.js';
import type { Clock } from './wires.js';

/** Each hears what the ones before it hear. */
export const LEVELS: readonly Listening[] = ['quiet', 'companion', 'busy'];
/** Older news is counted, not kept. */
const KEPT = 20;

export class NewsStand {
  private waiting: { text: string; at: number }[] = [];
  private dropped = 0;
  private looking = false;

  /** `push` is true if the host took the event. */
  constructor(
    private readonly push: (event: LogicEvent) => Promise<boolean>,
    private readonly clock: Clock,
    public listening: Listening = 'companion',
  ) {}

  tell({ level, ...event }: News): void {
    const item = { text: event.text, at: this.clock.now() };
    this.waiting.push(item);
    if (this.waiting.length > KEPT) {
      this.waiting.shift();
      this.dropped++;
    }
    if (this.looking || LEVELS.indexOf(level) > LEVELS.indexOf(this.listening)) return;
    void this.push(event).then((taken) => {
      if (taken) this.waiting = this.waiting.filter((other) => other !== item);
    });
  }

  /** What the agent hasn't been told, and has been after this. `flush` brings in what is still being gathered. */
  collect(flush: () => void): string | undefined {
    this.looking = true; // it goes into this answer, not into an event as well
    try {
      flush();
    } finally {
      this.looking = false;
    }
    const { waiting, dropped } = this;
    this.waiting = [];
    this.dropped = 0;
    if (waiting.length === 0) return undefined;
    const lines = waiting.map(({ text, at }) => `- ${duration(this.clock.now() - at)} ago: ${text.replaceAll('\n', '\n  ')}`);
    return ['Since you last looked:', ...(dropped ? [`- ${dropped} older ones, not kept`] : []), ...lines].join('\n');
  }
}
