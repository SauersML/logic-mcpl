/**
 * A sign of life. A call can take minutes, and from outside nobody can tell a
 * slow one from one that hangs. So each call knows in a few words what it is
 * at, and since when, and the server passes that on to whoever waits.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { duration } from './view.js';

/** What a call is at. As a function, for what changes meanwhile. */
type Words = string | (() => string);
interface Step { words: Words; since: number; within?: Step }

/** One call, from when it arrives until it is answered. */
export class Call {
  readonly began: number;
  private step?: Step;

  /** `cancelled`: aborted once nobody waits for it any more. */
  constructor(readonly tool: string, private readonly now: () => number, readonly cancelled?: AbortSignal) {
    this.began = now();
  }

  get tookMs(): number {
    return this.now() - this.began;
  }

  /** `work` is a step of this call, or a step within the one it is at. */
  async during<T>(words: Words, work: () => Promise<T>): Promise<T> {
    const step: Step = { words, since: this.now(), within: this.step };
    this.step = step;
    try {
      return await work();
    } finally {
      if (this.step === step) this.step = step.within;
    }
  }

  /** `logic_open_song, 40 s so far. For 35 s now: loading "Short Ladder".` */
  says(): string {
    const soFar = `${this.tool}, ${duration(this.tookMs)} so far.`;
    if (!this.step) return soFar;
    const steps: string[] = [];
    for (let step: Step | undefined = this.step; step; step = step.within) steps.unshift(typeof step.words === 'string' ? step.words : step.words());
    return `${soFar} For ${duration(this.now() - this.step.since)} now: ${steps.join(': ')}.`;
  }
}

const calls = new AsyncLocalStorage<Call>();

/** Everything that `work` does belongs to this call, however deep it is. */
export const inCall = <T>(call: Call, work: () => T): T => calls.run(call, work);

/** The call that this is done for. Undefined outside of one. */
export const thisCall = (): Call | undefined => calls.getStore();

/** Does `work`. As long as it takes, whoever waits for the call hears that it is at this. */
export function doing<T>(words: Words, work: () => Promise<T>): Promise<T> {
  const call = thisCall();
  return call ? call.during(words, work) : work();
}
