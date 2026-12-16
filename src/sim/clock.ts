import type { Clock } from '../wires.js';

/** A clock that stands still until a test moves it. */
export class HandClock implements Clock {
  private time = 0;
  private waiting: { at: number; run: () => void }[] = [];

  now(): number {
    return this.time;
  }

  after(ms: number, run: () => void): () => void {
    const item = { at: this.time + Math.max(0, ms), run };
    this.waiting.push(item);
    return () => {
      this.waiting = this.waiting.filter((other) => other !== item);
    };
  }

  /** Let `ms` pass: everything that falls due runs, in order, at its own time. */
  async pass(ms: number): Promise<void> {
    const end = this.time + ms;
    do {
      await settle();
    } while (this.runNext(end));
    this.time = end;
  }

  /** Let time pass until `work` is done, and give back its result. */
  async finish<T>(work: Promise<T>, limitMs = 60_000): Promise<T> {
    const end = this.time + limitMs;
    let done = false;
    const mark = () => {
      done = true;
    };
    work.then(mark, mark);
    for (;;) {
      await settle();
      if (done) return work;
      if (!this.runNext(end)) throw new Error(`Not finished after ${limitMs} ms on the simulator's clock.`);
    }
  }

  private runNext(end: number): boolean {
    let next = this.waiting[0];
    for (const item of this.waiting) if (next && item.at < next.at) next = item;
    if (!next || next.at > end) return false;
    this.waiting = this.waiting.filter((item) => item !== next);
    this.time = next.at;
    next.run();
    return true;
  }
}

/** Lets promises that are ready go on. No time passes on the clock. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
