/**
 * Hands on the desk. You say how things should be, never "toggle". One change
 * at a time: one press, then wait for Logic to show the result. If it doesn't,
 * the result is unknown and nothing is pressed again.
 */

import type { Change, Transport } from './logic.js';
import { BUTTON, type MackieSurface } from './mackie.js';
import type { Clock } from './wires.js';

/** Guess. In recordings of Logic 12.3 the first answer took about 0.3 s. */
const ANSWER_MS = 2000;

type Button = 'play' | 'stop' | 'cycle' | 'click';

export class Desk {
  private last: Promise<unknown> = Promise.resolve();
  private readonly waiting = new Set<() => void>();
  /** Pressed, and Logic has not moved the button's light since. The press may still take effect. */
  private readonly unanswered = new Set<Button>();

  constructor(private readonly surface: MackieSurface, private readonly clock: Clock) {
    surface.onHeard((heard) => {
      if (heard.kind === 'light') {
        for (const button of this.unanswered) if (BUTTON[button] === heard.id) this.unanswered.delete(button);
      }
      for (const look of [...this.waiting]) look();
    });
  }

  get transport(): Transport {
    return {
      state: this.state,
      position: this.surface.position,
      cycle: this.surface.isLit('cycle'),
      click: this.surface.isLit('click'),
    };
  }

  /** Does nothing if it is playing: a second press would jump back to where playback started (seen in Logic 13). */
  play(): Promise<Change<Transport['state']>> {
    return this.change('play', () => this.state, 'playing');
  }

  /** Does nothing if it is stopped: a second press would jump to the beginning (seen in Logic 13). */
  stop(): Promise<Change<Transport['state']>> {
    return this.change('stop', () => this.state, 'stopped');
  }

  setCycle(on: boolean): Promise<Change<boolean>> {
    return this.change('cycle', () => this.surface.isLit('cycle'), on);
  }

  setClick(on: boolean): Promise<Change<boolean>> {
    return this.change('click', () => this.surface.isLit('click'), on);
  }

  private get state(): Transport['state'] {
    const recording = this.surface.isLit('record');
    if (recording !== false) return recording && 'recording';
    const playing = this.surface.isLit('play');
    if (playing !== false) return playing && 'playing';
    return this.surface.isLit('stop') ? 'stopped' : undefined;
  }

  /** Rejects if nothing was pressed. `confirmed: false` means pressed, but Logic never showed the result. */
  private change<T>(button: Button, read: () => T | undefined, wanted: T): Promise<Change<T>> {
    return this.alone(async () => {
      if (this.surface.alert !== undefined) throw refused('Logic is showing a dialog');
      const before = read();
      if (this.state === undefined || before === undefined) throw refused("Logic hasn't said what the transport is doing");
      if (this.state === 'recording') throw refused('A take is running');
      if (before === wanted) return { before, after: before, confirmed: true };
      if (this.unanswered.has(button)) throw refused(`Logic hasn't answered the last press of ${button} yet, and it may still act on it`);

      this.unanswered.add(button);
      this.surface.press(button);
      const confirmed = await this.until(() => read() === wanted);
      return { before, after: read(), confirmed };
    });
  }

  /** Tool calls can overlap; the desk has one pair of hands. */
  private alone<T>(job: () => Promise<T>): Promise<T> {
    const done = this.last.then(job);
    this.last = done.catch(() => {});
    return done;
  }

  private until(holds: () => boolean): Promise<boolean> {
    if (holds()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const end = (held: boolean) => {
        cancel();
        this.waiting.delete(look);
        resolve(held);
      };
      const look = () => {
        if (holds()) end(true);
      };
      const cancel = this.clock.after(ANSWER_MS, () => end(false));
      this.waiting.add(look);
    });
  }
}

function refused(why: string): Error {
  return new Error(`${why}. Nothing was done.`);
}
