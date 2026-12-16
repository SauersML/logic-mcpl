/**
 * Hands on the desk. You say how things should be, never "toggle". One change
 * at a time: one press, then wait for Logic to show the result. If it doesn't,
 * the result is unknown and nothing is pressed again.
 */

import type { Change, Transport } from './logic.js';
import type { MackieSurface } from './mackie.js';
import type { Clock } from './wires.js';

/** Guess. In recordings of Logic 12.3 the first answer took about 0.3 s. */
const ANSWER_MS = 2000;
/** Guess. How long a result must last before we believe it: a dialog puts all lights out, and may say only after that that it is there. */
const LASTS_MS = 150;

type Button = 'play' | 'stop' | 'cycle' | 'click';
/** These undo each other, so while one is unanswered the other can't be trusted either. */
const MOVES: Button[] = ['play', 'stop'];

export class Desk {
  private last: Promise<unknown> = Promise.resolve();
  private readonly waiting = new Set<() => void>();
  /** Pressed, and Logic has not changed the button's light since. The press may still take effect. */
  private readonly unanswered = new Set<Button>();

  constructor(private readonly surface: MackieSurface, private readonly clock: Clock) {
    surface.onHeard(() => {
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
      // Asked first: "already stopped" is no comfort if a late Play then starts the music.
      const late = [...this.unanswered].find((other) => other === button || (MOVES.includes(other) && MOVES.includes(button)));
      if (late) throw refused(`Logic hasn't answered the last press of ${late} yet, and it may still act on it`);
      if (before === wanted) return { before, after: before, confirmed: true };

      const lit = this.surface.isLit(button);
      this.surface.press(button);
      const confirmed = await this.shown(() => read() === wanted);
      if (!confirmed) void this.awaitAnswer(button, lit);
      return { before, after: read(), confirmed };
    });
  }

  /** Bars the button until its light is no longer as it was at the press. The same light sent again is no answer. */
  private async awaitAnswer(button: Button, lit: boolean | undefined): Promise<void> {
    this.unanswered.add(button);
    let answered = false;
    while (!answered) answered = await this.shown(() => this.surface.isLit(button) === !lit, Infinity);
    this.unanswered.delete(button);
  }

  /** Tool calls can overlap; the desk has one pair of hands. */
  private alone<T>(job: () => Promise<T>): Promise<T> {
    const done = this.last.then(job);
    this.last = done.catch(() => {});
    return done;
  }

  /** Whether Logic shows it within `ms`, and still does a moment later. With all lights out it shows nothing. */
  private async shown(holds: () => boolean, ms = ANSWER_MS): Promise<boolean> {
    const known = () => this.state !== undefined && holds();
    return (await this.until(known, ms)) && !(await this.until(() => !known(), LASTS_MS));
  }

  private until(holds: () => boolean, ms: number): Promise<boolean> {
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
      const cancel = ms === Infinity ? () => {} : this.clock.after(ms, () => end(false));
      this.waiting.add(look);
    });
  }
}

function refused(why: string): Error {
  return new Error(`${why}. Nothing was done.`);
}
