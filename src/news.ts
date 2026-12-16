/**
 * Between what happened and the agent. What the host doesn't take as an event
 * waits here for the next look, so nothing is lost to a client without push.
 */
import type { Listening, News } from './events.js';
import type { LogicEvent } from './server.js';
import type { LogicTag } from './tags.js';
import { duration } from './view.js';
import type { Clock } from './wires.js';

/** Each hears what the ones before it hear. */
export const LEVELS: readonly Listening[] = ['quiet', 'companion', 'busy'];
/** Older news is counted, not kept. */
const KEPT = 20;
/** Guess. A host that hasn't answered by then may never do so. */
const ANSWER_MS = 5000;
/** We see these as they happen. The rest is gathered, or read only on looking. */
const SEEN_LIVE: LogicTag[] = ['logic:take', 'logic:bounce', 'logic:stopped', 'logic:clip', 'logic:transport', 'logic:trouble'];

/** `sentAt`: when it went to the host, which hasn't refused it. */
interface Item { text: string; at: number; live: boolean; sentAt?: number }

export class NewsStand {
  private waiting: Item[] = [];
  private dropped = 0;
  private looking = false;
  private looked = false;

  /** `push` is true if the host took the event. */
  constructor(
    private readonly push: (event: LogicEvent) => Promise<boolean>,
    private readonly clock: Clock,
    public listening: Listening = 'companion',
  ) {}

  tell({ level, ...event }: News): void {
    const item: Item = { text: event.text, at: this.clock.now(), live: event.tags.some((tag) => SEEN_LIVE.includes(tag)) };
    this.waiting.push(item);
    const send = !this.looking && LEVELS.indexOf(level) <= LEVELS.indexOf(this.listening);
    if (send) {
      item.sentAt = item.at;
      void this.push(event).then((taken) => {
        item.sentAt = undefined;
        if (taken) this.waiting = this.waiting.filter((other) => other !== item);
        this.dropOld();
      });
    }
    this.dropOld();
  }

  /** What the agent hasn't been told, and has been after this. `flush` brings in what is still being gathered. */
  collect(flush: () => void): string | undefined {
    this.looking = true; // it goes into this answer, not into an event as well
    try {
      flush();
    } finally {
      this.looking = false;
    }
    const { untold, dropped, looked } = this;
    const now = this.clock.now();
    this.waiting = this.waiting.filter((item) => !untold.includes(item));
    this.dropped = 0;
    this.looked = true;
    if (untold.length === 0 && !dropped) return undefined;
    const when = ({ at, live }: Item) => (live ? `${duration(now - at)} ago` : now === at ? 'seen just now' : `seen ${duration(now - at)} ago`);
    const lines = untold.map((item) => `- ${when(item)}: ${item.text.replaceAll('\n', '\n  ')}`);
    return [looked ? 'Since you last looked:' : 'Since you connected:', ...(dropped ? [`- ${dropped} older ones, not kept`] : []), ...lines].join('\n');
  }

  /** All but what is on its way: the host may just be waking the agent with that. If it refuses, the next look tells it. */
  private get untold(): Item[] {
    const now = this.clock.now();
    return this.waiting.filter(({ sentAt }) => sentAt === undefined || now - sentAt >= ANSWER_MS);
  }

  private dropOld(): void {
    const old = this.untold.slice(0, -KEPT);
    this.waiting = this.waiting.filter((item) => !old.includes(item));
    this.dropped += old.length;
  }
}
