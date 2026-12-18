/**
 * Hands on the desk. You say how things should be, never "toggle". One change
 * at a time: one press, then wait for Logic to show the result. If it doesn't,
 * the result is unknown and nothing is pressed again.
 */

import { notAtRest, offFirst, unsaid } from './logic.js';
import type { Change, CycleOrClick, Transport } from './logic.js';
import { STRIPS, type MackieSurface } from './mackie.js';
import type { Clock } from './wires.js';

/** Guess. In recordings of Logic 12.3 the first answer took about 0.3 s. */
const ANSWER_MS = 2000;
/** Guess. How long a result must last before we believe it: a dialog puts all lights out, and may say only after that that it is there. */
const LASTS_MS = 150;

/** Guess. Logic can send the clock digit by digit; after this long without one, the place is whole. */
const DIGITS_MS = 5;

/** Guess. How long we wait for something that may clear up by itself, and how often we look. */
const PATIENCE_MS = 3000;
const LOOK_AGAIN_MS = 100;

/** Guess. After this long, what we pressed for may as well be somebody else's doing. */
const OURS_MS = 5000;

type Button = 'play' | 'stop' | 'record' | CycleOrClick;
/** These undo each other, so while one is unanswered the other can't be trusted either. */
const MOVES: Button[] = ['play', 'stop', 'record'];

const START = '1 1 1 1';

/** A place as the clock shows it, all counting from 1. During a count-in the bar can be 0 or less. */
export interface Time { bar: number; beat: number; sixteenth: number; tick: number }

type Field = keyof Transport;
const FIELDS: Field[] = ['state', 'position', 'cycle', 'click'];

export class Desk {
  private last: Promise<unknown> = Promise.resolve();
  private readonly waiting = new Set<() => void>();
  /** Pressed, and Logic has not changed the button's light since. The press may still take effect. */
  private readonly unanswered = new Set<Button>();

  private readonly listeners = new Set<(seen: Partial<Transport>, ours: boolean) => void>();
  private readonly timers = new Set<(shown: Time, at: number) => void>();
  private lastTime?: string;
  /** Logic has shown nothing but the take that `record` began, or a dialog over it. */
  private ourTake = false;
  /** Logic has played on since `play` began it, and nobody has recorded. */
  private ourPlay = false;
  /** Switched on by us, and lit ever since. In doubt it is the person's. */
  private readonly ourOn = new Set<CycleOrClick>();
  /** Where the person had the playhead before a step of ours moved it, and where our last one has left it. */
  private borrowed?: { theirs: string | undefined; ours: string | undefined; at: number };
  /** The selected strip and its letters, as `readyToRecord` last saw them. */
  private picked?: string;
  /** Stops the timer that waits for the clock's last digit. */
  private whole = () => {};
  private seen: Transport = {};
  private told: Transport = {};
  private readonly began: number;
  /** Stops the timer that waits for a field to be still. */
  private readonly settling = new Map<Field, () => void>();
  /** What we last pressed for. */
  private readonly asked = new Map<Field, { value: unknown; until: number }>();

  /**
   * For an edit that can't do without the playhead, once it knows all else: if something plays, it stands still from here on, and goes
   * on when the edit is over. Rejects in a take, because Logic has only one playhead. Whoever gives playback back again sets this;
   * without them nothing is stopped.
   */
  rest: () => Promise<void> = async () => {};
  /** After `rest`: playback must not go on when the edit is over, and why. */
  staysStill: (why: string) => void = () => {};
  /** Cut or Copy was chosen in Logic: whatever somebody had copied there is gone. Nobody can give that back, so the answer says it. */
  takesClipboard: () => void = () => {};

  /** `quiet`: as in Wires. */
  constructor(private readonly surface: MackieSurface, private readonly clock: Clock, private readonly quiet?: (most?: number) => Promise<boolean>) {
    this.began = clock.now();
    surface.onHeard((heard, _ours, at) => {
      if (heard.kind === 'digits') this.tellTime(at);
      if (this.state === 'stopped') this.ourTake = false;
      if (this.state === 'stopped' || this.state === 'recording') this.ourPlay = false;
      for (const one of this.ourOn) if (!surface.isLit(one)) this.ourOn.delete(one);
      for (const look of [...this.waiting]) look();
      this.follow();
    });
  }

  /**
   * Waits for Logic's first word, which comes 0.3 to 0.5 s after the start [measured]: a call that is faster would find nothing known,
   * and take that for something wrong. Later this never waits, because with no song open, or no control surface, no word comes at all.
   */
  async speaks(): Promise<void> {
    const left = this.began + PATIENCE_MS - this.clock.now();
    if (left > 0) await this.until(() => this.state !== undefined, left);
  }

  get transport(): Transport {
    const { state } = this;
    return {
      state,
      ...(state === 'playing' && this.ourPlay && { ours: true as const }),
      position: this.surface.position,
      // With no project open Logic puts all lights out, STOP too (seen in Logic 13). Then a dark one says nothing.
      cycle: state && this.surface.isLit('cycle'),
      click: state && this.surface.isLit('click'),
    };
  }

  /**
   * Called with each thing that changed in the transport, once it has been
   * still for a moment: Logic sends its lights one by one. `undefined` means
   * that we no longer know. The position is unknown while it moves; ask
   * `transport` for it then. `ours` means that this is what we pressed for. If
   * not, it need not be a person: a song also stops at its end. Returns how to end it.
   */
  onTransport(listener: (seen: Partial<Transport>, ours: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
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

  /** Does nothing if it is playing: a second press would jump back to where playback started (seen in Logic 13). `ours: false`: it goes on for the person, who had it on before. */
  async play(ours = true): Promise<Change<Transport['state']>> {
    if (ours) this.refuseIfSlow();
    const change = await this.change('play', () => this.state, 'playing');
    if (change.before !== 'playing') this.ourPlay = ours && change.confirmed;
    return change;
  }

  /**
   * Does nothing if it is stopped: a second press would jump to the beginning
   * (seen in Logic 13). A take goes on unless `endTake` is given.
   */
  stop({ endTake = false } = {}): Promise<Change<Transport['state']>> {
    return this.change('stop', () => this.state, 'stopped', () => {
      if (this.state === 'recording' && !endTake) throw refused('A take is running. If it is yours, or the person wants it ended, stop with endTake: true');
      this.ready(true);
    });
  }

  /**
   * Ends the take that `record` began, and no other: not one that somebody
   * started after stopping ours. A dialog in between doesn't make it theirs.
   */
  endOurTake(): Promise<Change<Transport['state']>> {
    return this.change('stop', () => this.state, 'stopped', () => {
      this.ready(true);
      if (!this.ourTake) throw refused('No take of ours is running');
    });
  }

  /** From our confirmed `record` until Logic shows that it stopped or only plays, whoever did that. A take after it isn't ours. */
  get takeIsOurs(): boolean {
    return this.ourTake;
  }

  /**
   * Waits until the desk can tell what is armed in view, and presses nothing.
   * Rejects if a take can't start now. Call this first, then read the list of
   * tracks, then call `record`: the desk shows only eight tracks, and one that
   * is armed out of view after the list was read would be recorded too.
   */
  readyToRecord(): Promise<void> {
    return this.alone(async () => {
      this.refuseIfSlow();
      const patience = this.clock.now() + PATIENCE_MS;
      let look = this.lookBeforeTake();
      while (look.unclear) {
        if (this.clock.now() >= patience) throw refused(look.unclear);
        await this.until(() => false, LOOK_AGAIN_MS);
        look = this.lookBeforeTake();
      }
      this.picked = look.picked;
    });
  }

  /**
   * From stopped into a take, onto the selected track. Refuses if another strip
   * in view is armed or may be, and if the selected strip isn't as `readyToRecord`
   * saw it. What the desk can't see, the caller must know: that no track out of
   * view is armed, and that the selected one is empty where the take will go.
   */
  async record(): Promise<Change<Transport['state']>> {
    const change = await this.change('record', () => this.state, 'recording', () => {
      const { unclear, picked } = this.lookBeforeTake();
      if (unclear) throw refused(unclear);
      if (this.picked !== undefined && picked !== this.picked) throw refused("The selected strip isn't the same any more, or shows another name");
    });
    this.picked = undefined;
    this.ourTake = change.confirmed;
    return change;
  }

  /**
   * For a step of ours that moves the playhead. Once the tool is done, the person gets it back, unless they have moved it since.
   * `to`: where the step puts it. Without that, it is ours where it is when the step ends.
   */
  async moves<T>(step: () => Promise<T>, to?: string): Promise<T> {
    const at = this.surface.position;
    if (!this.borrowed || this.borrowed.ours !== at) this.borrowed = { theirs: at, ours: at, at: this.clock.now() }; // the person has moved it between two of our steps
    try {
      const done = await step();
      this.leaves(to);
      return done;
    } catch (error) {
      this.leaves();
      throw error;
    }
  }

  /** It is something of ours that has brought the playhead to where it is now, such as a stop at the end of our playback. */
  leaves(at = this.surface.position): void {
    if (this.borrowed) this.borrowed.ours = at;
  }

  /** Since when a step of ours has the playhead. Undefined if none has. */
  get borrowedAt(): number | undefined {
    return this.borrowed?.at;
  }

  /** The same once more, and it is forgotten with that. Undefined if no step of ours has moved it. */
  takesBack(): { theirs: string | undefined; ours: string | undefined } | undefined {
    const { borrowed } = this;
    this.borrowed = undefined;
    return borrowed;
  }

  /** To bar 1, if stopped: a press of stop does that. With cycle on it could lead to the cycle instead (manual, "Stop"). */
  toStart(): Promise<Change<Transport['position']>> {
    const job = async (): Promise<Change<Transport['position']>> => {
      this.ready();
      this.refuseUnlessAtRest();
      const cycle = this.surface.isLit('cycle');
      if (cycle !== false) throw refused(cycle ? `Cycle is on, and then stop doesn't lead to bar 1; ${offFirst(this.isOurs('cycle'))}` : unsaid('cycle is on'));
      if (this.surface.isLit('smpte')) throw refused("The desk's clock shows time, not bars, so it couldn't tell when it is at bar 1");
      this.refuseIfLate('stop');
      if (this.surface.position !== START && await this.waited()) return job();
      return this.moves(async () => {
        const before = this.surface.position;
        if (before === START) return { before, after: before, confirmed: true };
        this.asked.set('position', { value: START, until: this.clock.now() + OURS_MS });
        this.surface.press('stop');
        // The stop light was on before, so only the clock can answer.
        void this.bar('stop', this.until(() => this.surface.position === START, Infinity));
        const confirmed = await this.shown(() => this.state === 'stopped' && this.surface.position === START);
        return { before, after: this.surface.position, confirmed };
      }, START);
    };
    return this.alone(job);
  }

  setCycle(on: boolean): Promise<Change<boolean>> {
    return this.turn('cycle', on);
  }

  /** `ours: false`: it is switched on again for the person, who had it on before. */
  async turn(which: CycleOrClick, on: boolean, ours = on): Promise<Change<boolean>> {
    const change = await this.change(which, () => this.surface.isLit(which), on, () => this.ready(true));
    if (ours && change.before === false && change.confirmed) this.ourOn.add(which);
    return change;
  }

  /** Whether it is on because we switched it on. */
  isOurs(which: CycleOrClick): boolean {
    return this.ourOn.has(which);
  }

  /**
   * Puts one end of the cycle area to where the playhead is: CYCLE is held, and REWIND or FAST FWD pressed. That switches cycle
   * on, too [both manual]. Says whether cycle is on then. Where the end is, the desk doesn't show.
   */
  setLocator(end: 'left' | 'right'): Promise<boolean> {
    const job = async (): Promise<boolean> => {
      this.ready();
      this.refuseUnlessAtRest(); // the playhead would be somewhere else by then
      this.refuseIfLate('cycle');
      if (await this.waited()) return job();
      this.asked.set('cycle', { value: true, until: this.clock.now() + OURS_MS });
      this.surface.hold('cycle', end === 'left' ? 'rewind' : 'forward');
      return this.shown(() => this.surface.isLit('cycle') === true);
    };
    return this.alone(job);
  }

  setClick(on: boolean): Promise<Change<boolean>> {
    return this.turn('click', on);
  }

  private get state(): Transport['state'] {
    const recording = this.surface.isLit('record');
    if (recording !== false) return recording && 'recording';
    const playing = this.surface.isLit('play');
    if (playing !== false) return playing && 'playing';
    return this.surface.isLit('stop') ? 'stopped' : undefined;
  }

  /** Throws unless Logic has told us enough, no dialog is open and, normally, no take is running. */
  ready(evenInTake = false): void {
    if (this.surface.alert !== undefined) throw refused('Logic is showing a dialog');
    if (this.state === undefined) throw refused("Logic hasn't said what the transport is doing");
    if (this.state === 'recording' && !evenInTake) throw refused('A take is running');
  }

  private refuseUnlessAtRest(reason = ''): void {
    const running = notAtRest(this.transport);
    if (running) throw refused(reason + running);
  }

  /** Throws if no take can start now. `unclear` is what may still clear up by itself, `picked` the selected strip and its letters. */
  private lookBeforeTake(): { unclear: string | undefined; picked: string } {
    this.ready();
    this.refuseUnlessAtRest('A take starts only from stopped. ');
    this.refuseIfLate('record');
    if (this.surface.isLit('replace') !== false) throw refused('REPLACE may be on: then a take wipes what was there');
    const strips = Array.from({ length: STRIPS }, (_, strip) => this.surface.strip(strip));
    const at = strips.findIndex((strip) => strip.selected);
    if (strips.filter((strip) => strip.selected).length !== 1) throw refused("The desk doesn't show the selected track");
    const others = strips.filter((_, strip) => strip !== at).map((strip) => strip.armed);
    if (others.includes(true)) throw refused('Another track is armed');
    const unclear = others.includes(undefined) ? "The desk can't tell whether another track is armed" : undefined;
    return { unclear, picked: `${at} ${strips[at]?.label}` };
  }

  /** Rejects if nothing was pressed. `confirmed: false` means pressed, but Logic never showed the result. */
  private change<T>(button: Button, read: () => T | undefined, wanted: T, ready = () => this.ready()): Promise<Change<T>> {
    const job = async (): Promise<Change<T>> => {
      ready();
      const before = read();
      if (before === undefined) throw refused(`Logic hasn't said whether ${button} is on`);
      // Asked first: "already stopped" is no comfort if a late Play then starts the music.
      this.refuseIfLate(button);
      if (before === wanted) return { before, after: before, confirmed: true };
      if (await this.waited()) return job();

      const lit = this.surface.isLit(button);
      const field = button === 'cycle' || button === 'click' ? button : 'state';
      this.asked.set(field, { value: wanted, until: this.clock.now() + OURS_MS });
      this.surface.press(button);
      const confirmed = await this.shown(() => read() === wanted);
      if (!confirmed) void this.bar(button, this.otherLight(button, lit));
      // With all lights out, "off" is not what Logic shows, it shows nothing.
      return { before, after: this.state === undefined ? undefined : read(), confirmed };
    };
    return this.alone(job);
  }

  /** The last thing before a button. True if it had to wait until nobody touched this Mac any more: then all that was looked at before has to be looked at again. Rejects after `most` seconds. */
  async waited(most?: number): Promise<boolean> {
    return await this.quiet?.(most).catch(({ message }: Error) => { throw refused(message); }) ?? false;
  }

  /** Before something of ours that only another press can end. */
  private refuseIfSlow(): void {
    if (this.quiet) throw refused("Each press waits until nobody has touched this Mac for a while, and so playback or a take couldn't be stopped in time");
  }

  private refuseIfLate(button: Button): void {
    const late = [...this.unanswered].find((other) => other === button || (MOVES.includes(other) && MOVES.includes(button)));
    if (late) throw refused(`Logic hasn't answered the last press of ${late} yet, and it may still act on it`);
  }

  /** Nothing that this button undoes, or that undoes it, is pressed until Logic has answered. */
  private async bar(button: Button, answer: Promise<unknown>): Promise<void> {
    this.unanswered.add(button);
    await answer;
    this.unanswered.delete(button);
  }

  /** When the button's light is no longer as it was at the press. The same light sent again is no answer. */
  private async otherLight(button: Button, lit: boolean | undefined): Promise<void> {
    let changed = false;
    while (!changed) changed = await this.shown(() => this.surface.isLit(button) === !lit, Infinity);
  }

  private tellTime(at: number): void {
    this.whole();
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
    // Only once it is still: after a dialog, Logic may light PLAY before RECORD.
    if (field === 'state' && value === 'playing') this.ourTake = false;
    const asked = this.asked.get(field);
    // A take may end by way of "playing".
    const onTheWay = asked?.value === 'stopped' && this.told[field] === 'recording' && value === 'playing';
    const seen = { [field]: value } as Partial<Transport>;
    this.told = { ...this.told, ...seen };
    const ours = asked !== undefined && (asked.value === value || onTheWay) && this.clock.now() <= asked.until;
    if (value !== undefined && !onTheWay) this.asked.delete(field);
    for (const listener of [...this.listeners]) listener(seen, ours);
  }

  /** Tool calls can overlap; the desk has one pair of hands. */
  alone<T>(job: () => Promise<T>): Promise<T> {
    const done = this.last.then(job);
    this.last = done.catch(() => {});
    return done;
  }

  /** Whether Logic shows it within `ms`, and still does a moment later. With all lights out it shows nothing. */
  async shown(holds: () => boolean, ms = ANSWER_MS): Promise<boolean> {
    const known = () => this.state !== undefined && holds();
    return (await this.until(known, ms)) && !(await this.until(() => !known(), LASTS_MS));
  }

  /** Whether it holds at some time within `ms`. Looks after each message from Logic. */
  until(holds: () => boolean, ms: number): Promise<boolean> {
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

export function refused(why: string): Error {
  return new Error(`${why}. Nothing was done.`);
}
