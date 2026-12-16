/**
 * The knobs of the selected track's instrument and effects, by name. A small
 * script of ours (src/mac/knobs/config.lua) runs inside Logic: it writes down
 * what Logic tells it about each knob, and turns our bytes into moves.
 *
 * This file knows knobs, not music: a place from 0 to 1, and the words Logic
 * shows for it. What a wish like "1.2 kHz" means is worked out in wishes.ts.
 */
import type { Change } from './logic.js';
import type { Clock, MidiWire } from './wires.js';

/** F0, "not a product", "LM". What follows is text. */
const HEADER = [0xf0, 0x7d, 0x4c, 0x4d];
/** On channel 16: what the knobs are now. As in config.lua. */
const CHOOSE = 0xbf;
const LOOK = { strip: 1, instrument: 2, effect: 3, nothing: 4 } as const;
const SLOT = 5;
const AUTOMATION = 6;
/** How many the script watches. A plug-in can have more, and then the rest is out of reach. */
export const MOST_KNOBS = 256;
export const TOP = 0x3fff;

/** Guesses: how long Logic may take to answer, how long it must be quiet to be done, and how long after a move. */
const ANSWER_MS = 3000;
const QUIET_MS = 250;
const MOVED_MS = 60;
/** Guess. If a knob that was turned hasn't said anything by now, it may not have moved, and we look. */
const STILL_MS = 400;

/** By the numbers that Logic gives them. */
export const MODES = ['off', 'read', 'touch', 'latch', 'write'] as const;
export type AutomationMode = typeof MODES[number];
/** Never Write: it goes over whatever is there, for as long as the song plays. */
export type OurMode = Exclude<AutomationMode, 'write'>;

/** One line from the script. */
export type Told =
  | { kind: 'hello'; missing: string }
  | { kind: 'bye' }
  | { kind: 'name' | 'text'; control: string; text: string }
  | { kind: 'value'; control: string; value: number; low: number; high: number };

export function decodeTold(message: Uint8Array): Told | undefined {
  if (!HEADER.every((byte, i) => message[i] === byte)) return undefined;
  const parts = Buffer.from(message.subarray(HEADER.length, -1)).toString('latin1').split('|').map(unescaped);
  const [kind, control = '', a = '', b = '', c = ''] = parts;
  switch (kind) {
    case 'hello': return { kind, missing: b };
    case 'bye': return { kind };
    case 'name':
    case 'text': return { kind, control, text: a.trim() };
    case 'value': return { kind, control, value: Number(a), low: Number(b), high: Number(c) };
  }
  return undefined;
}

const unescaped = (text: string) => Buffer.from(text.replace(/\\x([0-9A-F]{2})/g, (_, code) => String.fromCharCode(parseInt(code, 16))), 'latin1').toString('utf8');

/** What we may say. */
export const say = {
  look: (what: keyof typeof LOOK) => Uint8Array.of(CHOOSE, LOOK[what], 1),
  slot: (slot: number) => Uint8Array.of(CHOOSE, SLOT, slot),
  automation: (mode: OurMode) => Uint8Array.of(CHOOSE, AUTOMATION, MODES.indexOf(mode)),
  /** Both halves of a place from 0 to TOP, the coarse one first. */
  turn: (knob: number, place: number) => {
    const [channel, at] = [0xb0 + (knob >> 5), knob & 31];
    return [Uint8Array.of(channel, at, place >> 7), Uint8Array.of(channel, 0x20 + at, place & 0x7f)];
  },
  touch: (knob: number, down: boolean) => Uint8Array.of(0xb0 + (knob >> 5), 0x40 + (knob & 31), down ? 0x7f : 0),
};

/** A knob as it stands now. What Apple's files call it is in knobs.ts. */
export interface LiveKnob {
  /** Its place in the plug-in's own order, from 0. */
  index: number;
  /** In full, as Logic has it. Two can share one. */
  name: string;
  /** What Logic shows for it: "-6.2 dB", "Square". */
  shows: string;
  /** From 0 to 1. */
  place: number;
}

export interface Whose { number: number; name: string }

/** What was open when it was looked at. It counts only while the same track is selected. */
export interface Panel {
  track: Whose;
  /** The instrument or effect, as Logic writes it. */
  plugin: string;
  /** Undefined for the instrument, else the effect's place from the top, from 0. */
  slot?: number;
  knobs: LiveKnob[];
  /** How many there are, if that is more than `knobs` has: out of reach, or Logic didn't tell. */
  outOf?: number;
}

/** The selected channel strip. */
export interface StripPlugins {
  track: Whose;
  instrument?: string;
  /** By slot, from the top. Undefined: empty. */
  effects: (string | undefined)[];
  automation?: AutomationMode;
}

/** `moves` counts the values that came, `at` is when the last word about it came. */
interface Seen { name?: string; text?: string; value?: number; low?: number; high?: number; moves: number; at: number }

/** Nothing was sent that changes anything. */
const refused = (why: string) => new Error(`${why}. Nothing was changed.`);

export class Panels {
  private readonly seen = new Map<string, Seen>();
  private readonly waiting = new Set<() => void>();
  private readonly fingers = new Set<number>();
  private lastHeard = -Infinity;
  /** What we last asked to see, and whether anything has changed under it since. */
  private open?: Panel;
  /** What the plug-in's own line said then. It can be written in another way than in the list of slots. */
  private openAs?: string;
  private missing = '';
  private alive = false;

  constructor(private readonly wire: MidiWire, private readonly clock: Clock) {
    wire.onMessage((message) => this.hear(message));
  }

  /** Whether the script in Logic has said anything since we are here. */
  get isThere(): boolean {
    return this.alive;
  }

  /** The names in the script that this Logic doesn't know. */
  get unknownHere(): string {
    return this.missing;
  }

  /** Which plug-ins the selected track has. */
  async strip(): Promise<StripPlugins> {
    await this.show('strip', () => this.whose !== undefined, () => ['instrument', ...range(15).map((i) => `slot ${i}`)].every((control) => this.seen.has(control)));
    const track = this.whose!;
    const last = Math.max(-1, ...range(15).filter((i) => this.plugin(`slot ${i}`)));
    const mode = this.seen.get('automation')?.value;
    return {
      track,
      instrument: this.plugin('instrument'),
      effects: Array.from({ length: last + 1 }, (_, i) => this.plugin(`slot ${i}`)),
      ...(mode !== undefined && MODES[mode] && { automation: MODES[mode] }),
    };
  }

  /** All knobs of the instrument, or of the effect in this slot, as they are now. */
  async panel(slot?: number): Promise<Panel> {
    const { track } = await this.strip();
    const what = this.plugin(slot === undefined ? 'instrument' : `slot ${slot}`);
    if (!what) throw refused(`Track ${track.number} "${track.name}" has no ${slot === undefined ? 'instrument' : `effect in slot ${slot + 1}`}`);
    if (slot !== undefined) this.wire.send(say.slot(slot));
    await this.showKnobs(slot);
    const now = this.whose!;
    if (now.number !== track.number || now.name !== track.name) throw refused('Another track was selected meanwhile');
    const outOf = this.count;
    const knobs = range(MOST_KNOBS).flatMap((i) => this.knob(i) ?? []);
    if (!knobs.length) throw refused(`Logic told us no knobs of ${what}`);
    this.openAs = this.plugin(slot === undefined ? 'instrument' : 'effect');
    this.open = { track, plugin: what, slot, knobs, ...(outOf !== undefined && outOf > knobs.length && { outOf }) };
    return this.open;
  }

  /** This knob as it is at this moment. Someone may have turned it since the panel was read. */
  now(panel: Panel, index: number): LiveKnob {
    return this.mustBeOpen(panel, index);
  }

  /**
   * Moves one knob to a place from 0 to 1, and waits for Logic to say where it
   * is. Logic may choose the nearest place it has. `confirmed` is false if it
   * said nothing: then it may have moved or not.
   */
  async turn(panel: Panel, index: number, place: number): Promise<Change<LiveKnob>> {
    const before = this.mustBeOpen(panel, index);
    const to = Math.round(Math.min(1, Math.max(0, place)) * TOP);
    if (Math.round(before.place * TOP) === to) return { before, after: before, confirmed: true };
    const seen = this.seen.get(`knob ${index}`)!;
    const { moves } = seen;
    for (const message of say.turn(index, to)) this.wire.send(message);
    // A list says nothing between two of its entries. Reading it all again tells: the question comes after the move, so the answer does too.
    const answered = await this.until(() => seen.moves > moves && this.clock.now() - seen.at >= MOVED_MS, STILL_MS) || await this.again(panel);
    const after = this.knob(index);
    return { before, after, confirmed: answered && after !== undefined && this.open === panel };
  }

  /**
   * A finger on a knob while `work` runs. In Touch and Latch Logic writes
   * automation from then on, while the song plays. It always comes off again.
   */
  async holding<T>(panel: Panel, index: number, work: () => Promise<T>): Promise<T> {
    this.mustBeOpen(panel, index);
    this.fingers.add(index);
    this.wire.send(say.touch(index, true));
    try {
      return await work();
    } finally {
      this.wire.send(say.touch(index, false));
      this.fingers.delete(index);
    }
  }

  /** Moves without waiting: for curves while the song plays. */
  slide(panel: Panel, index: number, place: number): void {
    this.mustBeOpen(panel, index);
    for (const message of say.turn(index, Math.round(Math.min(1, Math.max(0, place)) * TOP))) this.wire.send(message);
  }

  /** Sets what Logic does with automation on the selected track. It has to be the one that `strip()` showed. */
  async automation(track: Whose, mode: OurMode): Promise<Change<AutomationMode>> {
    const now = await this.strip();
    if (now.track.number !== track.number || now.track.name !== track.name) throw refused('Another track is selected');
    const before = now.automation;
    if (before === mode) return { before, after: before, confirmed: true };
    this.wire.send(say.automation(mode));
    const confirmed = await this.until(() => MODES[this.seen.get('automation')?.value ?? -1] === mode, ANSWER_MS);
    return { before, after: MODES[this.seen.get('automation')?.value ?? -1], confirmed };
  }

  /** Lets go of everything, and leaves Logic with nothing to tell us: that costs it a little each time. */
  leave(): void {
    for (const index of this.fingers) this.wire.send(say.touch(index, false));
    this.fingers.clear();
    this.wire.send(say.look('nothing'));
  }

  // --- What Logic says -----------------------------------------------------

  private hear(message: Uint8Array): void {
    const told = decodeTold(message);
    if (!told) return;
    this.alive = told.kind !== 'bye';
    this.lastHeard = this.clock.now();
    if (told.kind === 'hello' || told.kind === 'bye') {
      this.missing = told.kind === 'hello' ? told.missing : '';
      this.forget();
    } else {
      const one: Seen = this.seen.get(told.control) ?? { moves: 0, at: 0 };
      this.seen.set(told.control, one);
      one.at = this.lastHeard;
      if (told.kind === 'value') Object.assign(one, { value: told.value, low: told.low, high: told.high, moves: one.moves + 1 });
      else one[told.kind] = told.text;
      if (this.open && !this.isOpen(this.open)) this.open = undefined; // for good, also if the person comes back to it
    }
    for (const look of [...this.waiting]) look();
  }

  private forget(): void {
    this.seen.clear();
    this.open = undefined;
  }

  /**
   * Asks Logic for all of it again: it tells everything about what comes into
   * view. Done once all of it is there, or the least of it and then nothing more.
   */
  private async show(what: 'strip' | 'instrument' | 'effect', least: () => boolean, all: () => boolean): Promise<void> {
    this.forget();
    this.wire.send(say.look('nothing'));
    this.wire.send(say.look(what));
    const asked = this.clock.now();
    const quiet = () => this.clock.now() - Math.max(asked, this.lastHeard) >= QUIET_MS;
    if (await this.until(() => least() && (all() || quiet()), ANSWER_MS)) return;
    throw refused(this.alive ? `Logic told us only part of what the ${what} has` : 'Our script in Logic, "logic-mcpl knobs", doesn\'t answer. logic_check says how to set it up');
  }

  private showKnobs(slot: number | undefined): Promise<void> {
    return this.show(slot === undefined ? 'instrument' : 'effect', () => this.whose !== undefined && this.count !== undefined, () =>
      range(Math.min(this.count!, MOST_KNOBS)).every((i) => {
        const one = this.seen.get(`knob ${i}`);
        return one?.name !== undefined && one.value !== undefined && one.text !== undefined;
      }));
  }

  /** Reads the same panel once more. False if it can't be read, or isn't the same any more. */
  private async again(panel: Panel): Promise<boolean> {
    if (this.open !== panel) return false;
    try {
      await this.showKnobs(panel.slot);
    } catch {
      return false;
    }
    if (!this.isOpen(panel)) return false;
    this.open = panel;
    return true;
  }

  private get whose(): Whose | undefined {
    const [, number, name] = /^(\d+)-(.*)$/s.exec(this.seen.get('track')?.name ?? '') ?? [];
    return number ? { number: Number(number), name: name! } : undefined;
  }

  private get count(): number | undefined {
    const count = Number(this.seen.get('count')?.name || NaN);
    return Number.isInteger(count) ? count : undefined;
  }

  /** A star in front means that it is switched off (seen in another script). "-" and "--" are empty. */
  private plugin(control: string): string | undefined {
    const one = this.seen.get(control);
    const name = (one?.text || one?.name || '').replace(/^\*/, '');
    return name === '' || /^-+$/.test(name) || name.startsWith('@') ? undefined : name;
  }

  private knob(index: number): LiveKnob | undefined {
    const one = this.seen.get(`knob ${index}`);
    if (!one?.name || one.name.startsWith('@') || one.value === undefined || index >= (this.count ?? MOST_KNOBS)) return undefined;
    const { value, low = 0, high = 1 } = one;
    return { index, name: one.name, shows: one.text ?? '', place: high > low ? (value - low) / (high - low) : 0 };
  }

  private isOpen({ track, slot }: Panel): boolean {
    const now = this.whose;
    return now?.number === track.number && now.name === track.name && this.plugin(slot === undefined ? 'instrument' : 'effect') === this.openAs;
  }

  private mustBeOpen(panel: Panel, index: number): LiveKnob {
    const knob = this.knob(index);
    if (this.open !== panel || !this.isOpen(panel) || !knob) throw refused("The track or its plug-ins aren't as they were when the knobs were read");
    return knob;
  }

  /** Looks after each message, and when time alone may have made it true. */
  private until(done: () => boolean, ms: number): Promise<boolean> {
    if (done()) return Promise.resolve(true);
    return new Promise((resolve) => {
      let again = () => {};
      const end = (result: boolean) => {
        late();
        again();
        this.waiting.delete(look);
        resolve(result);
      };
      const look = () => {
        if (done()) return end(true);
        again();
        again = this.clock.after(MOVED_MS, look);
      };
      const late = this.clock.after(Math.max(0, ms), () => end(done()));
      this.waiting.add(look);
      look();
    });
  }
}

const range = (count: number) => [...Array(count).keys()];
