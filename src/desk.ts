/**
 * Hands on the desk. You say how things should be, never "toggle". One change
 * at a time: one press, then wait for Logic to show the result. If it doesn't,
 * the result is unknown and nothing is pressed again.
 */

import type { Change, Transport } from './logic.js';
import { ECHO_STEP, STRIPS, type MackieSurface } from './mackie.js';
import type { Clock } from './wires.js';

/** Guess. In recordings of Logic 12.3 the first answer took about 0.3 s. */
const ANSWER_MS = 2000;
/** Guess. How long a result must last before we believe it: a dialog puts all lights out, and may say only after that that it is there. */
const LASTS_MS = 150;

/** Guess. Logic can send the clock digit by digit; after this long without one, the place is whole. */
const DIGITS_MS = 5;

/** Guess. A fader that moved this recently may still be in somebody's hand. */
const RESTING_MS = 500;
/** Guess. After this long, what we pressed for may as well be somebody else's doing. */
const OURS_MS = 5000;

type Button = 'play' | 'stop' | 'record' | 'cycle' | 'click';
/** These undo each other, so while one is unanswered the other can't be trusted either. */
const MOVES: Button[] = ['play', 'stop', 'record'];

const barLine = (bar: number) => `${bar} 1 1 1`;
const START = barLine(1);
/** The clock has three digits for the bar. */
const LAST_BAR = 999;
/** Guess. So many clicks of the wheel at once, once the first has shown that a click is a bar. */
const CLICKS = 16;

/** A place as the clock shows it, all counting from 1. During a count-in the bar can be 0 or less. */
export interface Time { bar: number; beat: number; sixteenth: number; tick: number }

type Field = keyof Transport;
const FIELDS: Field[] = ['state', 'position', 'cycle', 'click'];

export class Desk {
  private last: Promise<unknown> = Promise.resolve();
  private readonly waiting = new Set<() => void>();
  /** Pressed, and Logic has not changed the button's light since. The press may still take effect. */
  private readonly unanswered = new Set<Button>();
  /** When a fader last moved without us, by strip. */
  private readonly moved = new Map<number, number>();

  private readonly listeners: ((seen: Partial<Transport>, ours: boolean) => void)[] = [];
  private readonly timers = new Set<(shown: Time, at: number) => void>();
  private lastTime?: string;
  /** Stops the timer that waits for the clock's last digit. */
  private whole = () => {};
  private seen: Transport = {};
  private told: Transport = {};
  /** Stops the timer that waits for a field to be still. */
  private readonly settling = new Map<Field, () => void>();
  /** What we last pressed for. */
  private readonly asked = new Map<Field, { value: unknown; until: number }>();

  constructor(private readonly surface: MackieSurface, private readonly clock: Clock) {
    surface.onHeard((heard, ours) => {
      if (heard.kind === 'fader' && !ours) this.moved.set(heard.strip, clock.now());
      if (heard.kind === 'digits') this.tellTime();
      for (const look of [...this.waiting]) look();
      this.follow();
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

  /**
   * Called with each thing that changed in the transport, once it has been
   * still for a moment: Logic sends its lights one by one. `undefined` means
   * that we no longer know. The position is unknown while it moves; ask
   * `transport` for it then. `ours` means that this is what we pressed for. If
   * not, it need not be a person: a song also stops at its end.
   */
  onTransport(listener: (seen: Partial<Transport>, ours: boolean) => void): void {
    this.listeners.push(listener);
  }

  /**
   * Called once each time the clock shows another place in beats, with the
   * moment its last digit came. The call itself comes a little later, once no
   * more digits follow. Nothing is smoothed. Returns how to end it.
   */
  onTime(listener: (shown: Time, at: number) => void): () => void {
    this.timers.add(listener);
    return () => void this.timers.delete(listener);
  }

  /** Does nothing if it is playing: a second press would jump back to where playback started (seen in Logic 13). */
  play(): Promise<Change<Transport['state']>> {
    return this.change('play', () => this.state, 'playing');
  }

  /**
   * Does nothing if it is stopped: a second press would jump to the beginning
   * (seen in Logic 13). A take goes on unless `endTake` is given.
   */
  stop({ endTake = false } = {}): Promise<Change<Transport['state']>> {
    return this.change('stop', () => this.state, 'stopped', () => {
      if (this.state === 'recording' && !endTake) throw refused('A take is running. To end it, stop with endTake: true');
      this.ready(true);
    });
  }

  /**
   * From stopped into a take, onto the selected track. Refuses if another strip
   * is armed or may be, but the desk shows only eight: whoever calls this must
   * know that no other track is armed.
   */
  record(): Promise<Change<Transport['state']>> {
    return this.change('record', () => this.state, 'recording', () => {
      this.ready();
      if (this.state !== 'stopped') throw refused('A take starts only from stopped, and Logic is playing');
      if (this.surface.isLit('replace') !== false) throw refused('REPLACE may be on: then a take wipes what was there');
      const strips = Array.from({ length: STRIPS }, (_, strip) => this.surface.strip(strip));
      if (strips.filter((strip) => strip.selected).length !== 1) throw refused("The desk doesn't show the selected track");
      const others = strips.filter((strip) => !strip.selected).map((strip) => strip.armed);
      if (others.includes(true)) throw refused('Another track is armed');
      if (others.includes(undefined)) throw refused("The desk can't tell yet whether another track is armed. Ask again in a few seconds");
    });
  }

  /**
   * To bar 1, if stopped. A press of stop does that; with cycle on it goes to
   * and fro between bar 1 and the cycle (manual, "Stop"), hence at most two.
   */
  toStart(): Promise<Change<Transport['position']>> {
    return this.travel(START, () => this.rewind());
  }

  /**
   * To the beginning of a bar, if stopped, with the wheel: one click is one bar
   * (reported for older versions). Settings in Logic can make it less than that,
   * or a jump to the end of the song. So we turn a little, look, and leave the
   * wheel alone as soon as the clock isn't where the clicks should have brought
   * it. Then somebody else may be moving the playhead, too.
   */
  toBar(bar: number): Promise<Change<Transport['position']>> {
    return this.travel(barLine(bar), async () => {
      if (!Number.isInteger(bar) || bar < 1 || bar > LAST_BAR) throw new RangeError(`bar must be a whole number from 1 to ${LAST_BAR}, not ${bar}`);
      if (this.surface.isLit('scrub') !== false) throw refused('SCRUB may be on: then the wheel plays the sound under the playhead');
      const onBarLine = () => /^(\d+) 1 1 1$/.exec(this.surface.position ?? '')?.[1];
      if (onBarLine() === undefined && !(await this.rewind())) return;
      let here = Number(onBarLine());
      for (let most = 1; here !== bar; most = CLICKS) {
        const clicks = Math.max(-most, Math.min(most, bar - here));
        here += clicks;
        const there = barLine(here);
        this.asked.set('position', { value: there, until: this.clock.now() + OURS_MS });
        this.surface.wheel(clicks);
        if (!(await this.shown(() => this.state === 'stopped' && this.surface.position === there))) return;
      }
    });
  }

  setCycle(on: boolean): Promise<Change<boolean>> {
    return this.change('cycle', () => this.surface.isLit('cycle'), on);
  }

  setClick(on: boolean): Promise<Change<boolean>> {
    return this.change('click', () => this.surface.isLit('click'), on);
  }

  /**
   * Put the volume fader of a strip at `value`, 0 to FADER_TOP. `layout` is
   * the surface's, from the moment the strip was picked: if it has changed, the
   * strip may be another track. Refuses if a second strip in view has the same
   * letters. Twins out of view can't be seen from here, so whoever picks the
   * strip must know that there are none. We push once. If somebody else moves
   * the fader after that, it stays where they put it. A track whose automation
   * is on Read may still go back to its old volume at the next playback.
   */
  moveFader(strip: number, value: number, layout: number | undefined): Promise<Change<number>> {
    return this.alone(async () => {
      const before = this.surface.strip(strip).fader;
      this.ready();
      if (this.state === 'playing') {
        throw refused("While Logic plays, a moved fader can write over the track's automation, and we can't see whether that is on. "
          + 'It works once playback has stopped');
      }
      if (layout === undefined || this.surface.layout !== layout) throw refused('The strips may show other tracks by now');
      const labels = Array.from({ length: STRIPS }, (_, other) => this.surface.strip(other).label);
      const label = labels[strip];
      if (!label) throw refused("Logic hasn't shown a name for this strip");
      if (labels.indexOf(label) !== labels.lastIndexOf(label)) {
        throw refused('Two strips show the same letters, and tracks like that can change places without the desk noticing');
      }
      // On other pages, or with FLIP on, a fader can be a pan, a send or an EQ (manual, "Fader Behavior in Other Modes").
      if (this.surface.mode !== 'PN' || this.surface.isLit('flip') !== false) throw refused("The desk's faders may not be the volume now");
      if (before === undefined) throw refused("Logic hasn't shown where this fader is");
      const near = (fader: number | undefined) => fader !== undefined && Math.abs(fader - value) < ECHO_STEP;
      if (near(before)) return { before, after: before, confirmed: true };
      if (this.clock.now() - (this.moved.get(strip) ?? -Infinity) < RESTING_MS) throw refused('Somebody or something is moving this fader');

      const now = () => (this.surface.layout === layout ? this.surface.strip(strip).fader : undefined);
      // All in one breath, so that nothing can come between touching and letting go.
      try {
        this.surface.touch(strip, true);
        this.surface.moveFader(strip, value);
      } finally {
        this.surface.touch(strip, false);
      }
      const confirmed = await this.shown(() => near(now()));
      return { before, after: now(), confirmed };
    });
  }

  /** Moves the playhead, if stopped. */
  private travel(to: string, move: () => Promise<unknown>): Promise<Change<Transport['position']>> {
    return this.alone(async () => {
      this.ready();
      if (this.state !== 'stopped') throw refused('Logic is playing');
      this.refuseIfLate('stop');
      const before = this.surface.position;
      await move();
      const after = this.surface.position;
      return { before, after, confirmed: after === to };
    });
  }

  /** Whether it brought us to bar 1. */
  private async rewind(): Promise<boolean> {
    for (let presses = 0; presses < 2 && this.surface.position !== START; presses++) {
      const from = this.surface.position;
      this.asked.set('position', { value: START, until: this.clock.now() + OURS_MS });
      this.surface.press('stop');
      // Only while stopped: if somebody presses play now, a second stop would take that away.
      const moved = () => this.state === 'stopped' && this.surface.position !== undefined && this.surface.position !== from;
      if (!(await this.shown(moved))) break;
    }
    return this.surface.position === START;
  }

  private get state(): Transport['state'] {
    const recording = this.surface.isLit('record');
    if (recording !== false) return recording && 'recording';
    const playing = this.surface.isLit('play');
    if (playing !== false) return playing && 'playing';
    return this.surface.isLit('stop') ? 'stopped' : undefined;
  }

  /** Throws unless Logic has told us enough, no dialog is open and, normally, no take is running. */
  private ready(evenInTake = false): void {
    if (this.surface.alert !== undefined) throw refused('Logic is showing a dialog');
    if (this.state === undefined) throw refused("Logic hasn't said what the transport is doing");
    if (this.state === 'recording' && !evenInTake) throw refused('A take is running');
  }

  /** Rejects if nothing was pressed. `confirmed: false` means pressed, but Logic never showed the result. */
  private change<T>(button: Button, read: () => T | undefined, wanted: T, ready = () => this.ready()): Promise<Change<T>> {
    return this.alone(async () => {
      ready();
      const before = read();
      if (before === undefined) throw refused(`Logic hasn't said whether ${button} is on`);
      // Asked first: "already stopped" is no comfort if a late Play then starts the music.
      this.refuseIfLate(button);
      if (before === wanted) return { before, after: before, confirmed: true };

      const lit = this.surface.isLit(button);
      const field = button === 'cycle' || button === 'click' ? button : 'state';
      this.asked.set(field, { value: wanted, until: this.clock.now() + OURS_MS });
      this.surface.press(button);
      const confirmed = await this.shown(() => read() === wanted);
      if (!confirmed) void this.awaitAnswer(button, lit);
      // With all lights out, "off" is not what Logic shows, it shows nothing.
      return { before, after: this.state === undefined ? undefined : read(), confirmed };
    });
  }

  private refuseIfLate(button: Button): void {
    const late = [...this.unanswered].find((other) => other === button || (MOVES.includes(other) && MOVES.includes(button)));
    if (late) throw refused(`Logic hasn't answered the last press of ${late} yet, and it may still act on it`);
  }

  /** Bars the button until its light is no longer as it was at the press. The same light sent again is no answer. */
  private async awaitAnswer(button: Button, lit: boolean | undefined): Promise<void> {
    this.unanswered.add(button);
    let answered = false;
    while (!answered) answered = await this.shown(() => this.surface.isLit(button) === !lit, Infinity);
    this.unanswered.delete(button);
  }

  private tellTime(): void {
    this.whole();
    const at = this.clock.now();
    this.whole = this.clock.after(DIGITS_MS, () => {
      const shown = this.surface.position;
      const [bar, beat, sixteenth, tick] = shown?.split(' ').map(Number) ?? [];
      if (bar === undefined || beat === undefined || sixteenth === undefined || tick === undefined || shown === this.lastTime) return;
      this.lastTime = shown;
      for (const listener of [...this.timers]) listener({ bar, beat, sixteenth, tick }, at);
    });
  }

  private follow(): void {
    const now = this.transport;
    for (const field of FIELDS) {
      if (now[field] === this.seen[field]) continue;
      this.settling.get(field)?.();
      this.settling.set(field, this.clock.after(LASTS_MS, () => this.tell(field, now[field])));
      if (field === 'position') this.tell(field, undefined);
    }
    this.seen = now;
  }

  private tell(field: Field, value: Transport[Field]): void {
    if (this.told[field] === value) return;
    const asked = this.asked.get(field);
    // A take may end by way of "playing".
    const onTheWay = asked?.value === 'stopped' && this.told[field] === 'recording' && value === 'playing';
    const seen = { [field]: value } as Partial<Transport>;
    this.told = { ...this.told, ...seen };
    const ours = asked !== undefined && (asked.value === value || onTheWay) && this.clock.now() <= asked.until;
    if (value !== undefined && !onTheWay) this.asked.delete(field);
    for (const listener of this.listeners) listener(seen, ours);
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
