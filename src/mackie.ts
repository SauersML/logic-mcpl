/**
 * Mackie Control, the language Logic speaks to a mixing desk with eight strips.
 * Bytes and button numbers are from the Logic Control User's Manual, appendix B
 * and C. Where Logic was seen to behave otherwise, a comment says so.
 *
 * This file knows strips, not tracks. Logic never says which tracks the eight
 * strips show, only a label of six letters for each.
 */

import type { MidiWire } from './wires.js';

const HEADER = [0xf0, 0x00, 0x00, 0x66, 0x14]; // 0x14 is the Mackie Control itself
const SERIAL = 'MCPL-01'; // must be seven letters
const RIDDLE = [1, 2, 3, 4];

export const STRIPS = 8;
/** The master fader comes after the eight strips. */
export const MASTER = 8;
export const FADER_TOP = 0x3fff;

/**
 * Buttons we may press. Left out on purpose: SAVE, WRITE and OPTION, which act
 * on the whole project; ENTER, CANCEL and pushing a knob, which answer a dialog
 * if one is open; and the cursor keys, which type arrows into whatever has the
 * keyboard.
 */
export const BUTTON = {
  track: 0x28, send: 0x29, pan: 0x2a, plugin: 0x2b, eq: 0x2c, instrument: 0x2d,
  bankLeft: 0x2e, bankRight: 0x2f, channelLeft: 0x30, channelRight: 0x31,
  nameValue: 0x34, smpteBeats: 0x35,
  cycle: 0x56, click: 0x59, rewind: 0x5b, forward: 0x5c, stop: 0x5d, play: 0x5e, record: 0x5f,
} as const;

/** Buttons every strip has: add the strip, 0 to 7. */
export const STRIP_BUTTON = { arm: 0x00, solo: 0x08, mute: 0x10, select: 0x18 } as const;

/**
 * Lights to read, never to press. `save` is lit while the project has unsaved
 * changes, `flip` while the faders do what the knobs did, `replace` while a
 * recording wipes what was there.
 */
export const LIGHT = { flip: 0x32, save: 0x50, replace: 0x58, smpte: 0x71, beats: 0x72, anySolo: 0x73 } as const;

const TOUCH = 0x68;

export type Light = 'on' | 'off' | 'blinking';

/** One message from Logic. */
export type Heard =
  | { kind: 'fader'; strip: number; value: number }
  | { kind: 'light'; id: number; light: Light }
  /** The ring of lights around a knob. Position 1 to 11, 6 is the middle, 0 is dark. */
  | { kind: 'ring'; strip: number; position: number; style: 'dot' | 'boost' | 'wrap' | 'spread' }
  /** Letters for the display, 2 rows of 56. */
  | { kind: 'text'; offset: number; text: string }
  /** Digits right to left: 0 to 9 are the clock, 10 and 11 the mode. A dot belongs to its digit: "9.". */
  | { kind: 'digits'; from: number; digits: string[] }
  /** Level from 0 to 1, or the clip light. */
  | { kind: 'meter'; strip: number; level: number | 'clip' | 'clip cleared' }
  | { kind: 'who are you' }
  | { kind: 'which version' }
  | { kind: 'answer'; serial: string; answer: number[] }
  | { kind: 'other' };

const RING_STYLES = ['dot', 'boost', 'wrap', 'spread'] as const;

export function decode(message: Uint8Array): Heard {
  const [status = 0, a = 0, b = 0] = message;
  const low = status & 0x0f;
  if (status === 0xf0) return decodeSysex(message);
  switch (status & 0xf0) {
    case 0xe0:
      if (low <= MASTER) return { kind: 'fader', strip: low, value: (b << 7) | a };
      break;
    case 0x80:
      return { kind: 'light', id: a, light: 'off' };
    case 0x90:
      return { kind: 'light', id: a, light: b === 0 ? 'off' : b === 1 ? 'blinking' : 'on' };
    case 0xb0:
      if (a >= 0x30 && a < 0x30 + STRIPS) {
        return { kind: 'ring', strip: a - 0x30, position: b & 0x0f, style: RING_STYLES[(b >> 4) & 3]! };
      }
      if (a >= 0x40 && a <= 0x4b) return { kind: 'digits', from: a - 0x40, digits: [digit(b)] };
      break;
    case 0xd0: {
      const level = a & 0x0f;
      const strip = (a >> 4) & 7;
      if (level === 0x0e) return { kind: 'meter', strip, level: 'clip' };
      if (level === 0x0f) return { kind: 'meter', strip, level: 'clip cleared' };
      return { kind: 'meter', strip, level: Math.min(level, 0x0c) / 0x0c };
    }
  }
  return { kind: 'other' };
}

function decodeSysex(message: Uint8Array): Heard {
  if (!HEADER.every((byte, i) => message[i] === byte)) return { kind: 'other' };
  const end = message.at(-1) === 0xf7 ? message.length - 1 : message.length;
  const body = [...message.subarray(HEADER.length + 1, end)];
  switch (message[HEADER.length]) {
    case 0x00: return { kind: 'who are you' };
    case 0x02: return { kind: 'answer', serial: String.fromCharCode(...body.slice(0, 7)), answer: body.slice(7) };
    case 0x10: return { kind: 'digits', from: 0, digits: body.map(digit) };
    case 0x11: return { kind: 'digits', from: 10, digits: body.map(digit) };
    case 0x12: return { kind: 'text', offset: body[0] ?? 0, text: String.fromCharCode(...body.slice(1)) };
    case 0x13: return { kind: 'which version' };
  }
  return { kind: 'other' };
}

/** The seven-segment digits have an alphabet of their own; 0x40 adds the dot. */
function digit(value: number): string {
  const code = value & 0x3f;
  const letter = code === 0 ? ' ' : String.fromCharCode(code < 0x20 ? code + 0x40 : code);
  return value & 0x40 ? `${letter}.` : letter;
}

const bytes = (...values: number[]) => Uint8Array.from(values);
const sysex = (...body: number[]) => bytes(...HEADER, ...body, 0xf7);
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

function check(name: string, value: number, low: number, high: number): number {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new RangeError(`${name} must be a whole number from ${low} to ${high}, not ${value}`);
  }
  return value;
}

/** What a desk may say to Logic. */
export const say = {
  /** Down and up again: without the release Logic takes the button as held, and repeats it. */
  press: (id: number) => [bytes(0x90, check('button', id, 0, 0x7f), 0x7f), bytes(0x90, id, 0)],
  fader: (strip: number, value: number) =>
    bytes(0xe0 | check('strip', strip, 0, MASTER), check('fader', value, 0, FADER_TOP) & 0x7f, value >> 7),
  /** A finger on the fader. Logic asks desks to report moves only while one is there (seen in Logic 12.3). */
  touch: (strip: number, down: boolean) => bytes(0x90, TOUCH + check('strip', strip, 0, MASTER), down ? 0x7f : 0),
  /** Turn a knob: ticks to the right, or to the left if negative. */
  turn: (strip: number, ticks: number) =>
    bytes(0xb0, 0x10 + check('strip', strip, 0, STRIPS - 1), check('ticks', Math.abs(ticks), 1, 0x3f) | (ticks < 0 ? 0x40 : 0)),
  hello: () => sysex(0x01, ...ascii(SERIAL), ...RIDDLE),
  welcome: (right: boolean) => sysex(right ? 0x03 : 0x04, ...ascii(SERIAL)),
  version: () => sysex(0x14, ...ascii('V1.00')),
};

/** The answer Logic must give to our riddle. The formula is the manual's. */
export function answerTo([a = 0, b = 0, c = 0, d = 0]: number[]): number[] {
  return [
    a + (b ^ 0x0a) - d,
    (c >> 4) ^ (a + d),
    (d - (c << 2)) ^ (a | b),
    b - c + (0xf0 ^ (d << 4)),
  ].map((value) => value & 0x7f);
}

/** These move the strips on to other tracks. */
const SHIFTS: number[] = [BUTTON.bankLeft, BUTTON.bankRight, BUTTON.channelLeft, BUTTON.channelRight];
/** Guess. By then Logic has moved the strips. It may not say so: if all letters stay the same, perhaps nothing is written. */
const SHIFT_MS = 2000;

/** Guess. An echo comes back this close to what we sent: the desk's faders count in steps of 16, and Logic may keep only tenths of a dB. */
export const ECHO_STEP = 40;
/** Guess. Real Logic will tell. */
const ECHO_MS = 1000;
/** Logic makes the light of an armed track blink by switching it, about 0.7 s dark (seen in Logic 12.3). */
const BLINK_MS = 1000;

/** What one strip shows. Undefined: Logic has not said, or it cannot be told from the lights. */
export interface Strip {
  /** Six letters at most, shortened by Logic, not unique, and sometimes covered by a passing message. */
  label: string;
  /** Lower row: usually the value of the parameter on the knob. */
  value: string;
  fader?: number;
  armed?: boolean;
  solo?: boolean;
  muted?: boolean;
  selected?: boolean;
}

/** The desk as Logic has set it: every light, letter and fader, and the hands to move them. */
export class MackieSurface {
  private readonly letters: string[] = new Array(112).fill(' ');
  private readonly digits: string[] = new Array(12).fill(' ');
  private readonly faders = new Map<number, number>();
  /** `since`: how long it has been so. `seenLit`: it was lit at some time since the strips last changed. */
  private readonly lights = new Map<number, { light: Light; since: number; seenLit: boolean }>();
  private readonly sent = new Map<number, { value: number; until: number }>();
  /** The faders we are touching. */
  private readonly fingers = new Set<number>();
  private readonly listeners: ((heard: Heard, ours: boolean, at: number) => void)[] = [];
  private written = 0;
  private shiftedAt = -Infinity;

  constructor(private readonly wire: MidiWire, private readonly now: () => number = Date.now) {
    wire.onMessage((message, at) => this.hear(decode(message), at ?? this.now()));
  }

  /**
   * Called after each message has been taken in. `ours` is true for a fader
   * that only reports back our own move. False does not mean a person: Logic
   * also moves faders for automation, and when the strips show other tracks.
   * `at` is when Logic sent it, which can be some time ago.
   */
  onHeard(listener: (heard: Heard, ours: boolean, at: number) => void): void {
    this.listeners.push(listener);
  }

  /** Announce the desk, as a real one does when it is switched on. */
  hello(): void {
    this.wire.send(say.hello());
  }

  /**
   * Take our fingers off the faders they are on, and send nothing for the
   * others: when we let go of nine faders that nobody held, Logic lit SAVE, as
   * if the song had been changed (seen in Logic 13).
   */
  letGo(): void {
    for (const strip of [...this.fingers]) this.touch(strip, false);
  }

  press(button: keyof typeof BUTTON): void {
    if (SHIFTS.includes(BUTTON[button])) this.shift();
    for (const message of say.press(BUTTON[button])) this.wire.send(message);
  }

  /** The first one is held down while the second is pressed. */
  hold(button: keyof typeof BUTTON, second: keyof typeof BUTTON): void {
    const [down, up] = say.press(BUTTON[button]) as [Uint8Array, Uint8Array];
    for (const message of [down, ...say.press(BUTTON[second]), up]) this.wire.send(message);
  }

  pressStrip(button: keyof typeof STRIP_BUTTON, strip: number): void {
    const id = STRIP_BUTTON[button] + check('strip', strip, 0, STRIPS - 1);
    if (button === 'select') this.shift(); // Logic can bring another bank with the selected track
    for (const message of say.press(id)) this.wire.send(message);
  }

  turn(strip: number, ticks: number): void {
    this.wire.send(say.turn(strip, ticks));
  }

  touch(strip: number, down: boolean): void {
    const message = say.touch(strip, down);
    if (down) this.fingers.add(strip);
    else this.fingers.delete(strip);
    this.wire.send(message);
  }

  /** One move at a time: after a second one before the echo, both echoes count as not ours. */
  moveFader(strip: number, value: number): void {
    const message = say.fader(strip, value);
    this.sent.set(strip, { value, until: this.now() + ECHO_MS });
    this.wire.send(message);
  }

  /** Two capitals, and a dot when all eight knobs belong to one track: "PN" for pan, "TR.", "P1.". */
  get mode(): string {
    return `${this.digits[11]}${this.digits[10]}`.trim();
  }

  /** Logic's bar, beat, division and tick, "9 3 2 1". Undefined while the clock shows anything else. */
  get position(): string | undefined {
    if (!this.lit(LIGHT.beats)) return undefined;
    const clock = this.clock.replaceAll('.', '');
    const parts = [clock.slice(0, 3), clock.slice(3, 5), clock.slice(5, 7), clock.slice(7)].map((part) => part.trim());
    return parts.every((part) => /^-?\d+$/.test(part)) ? parts.map(Number).join(' ') : undefined;
  }

  /** The 56 letters under the names, seven to a strip. A longer message runs on under the next one. */
  get lowerRow(): string {
    return this.letters.slice(56).join('');
  }

  /** The text of the dialog Logic is showing. While it is open all lights are out and mean nothing. */
  get alert(): string | undefined {
    if (!/^(alert|message|attention|caution)/i.test(this.clock.trim())) return undefined;
    return this.letters.slice(0, 56).join('').trim();
  }

  isLit(name: keyof typeof BUTTON | keyof typeof LIGHT): boolean | undefined {
    if (this.alert !== undefined) return undefined;
    return this.lit(name in LIGHT ? LIGHT[name as keyof typeof LIGHT] : BUTTON[name as keyof typeof BUTTON]);
  }

  strip(strip: number): Strip {
    check('strip', strip, 0, STRIPS - 1);
    const cell = (row: number) => this.letters.slice(row * 56 + strip * 7, row * 56 + strip * 7 + 6).join('').trim();
    const shown: Strip = { label: cell(0), value: cell(1), fader: this.faders.get(strip) };
    if (this.alert !== undefined) return shown;
    const muted = this.lit(STRIP_BUTTON.mute + strip);
    return {
      ...shown,
      armed: this.armed(strip),
      solo: this.lit(STRIP_BUTTON.solo + strip),
      // A solo lights the mute light of every strip it silences (seen in Logic 12.3).
      muted: muted && this.lit(LIGHT.anySolo) !== false ? undefined : muted,
      selected: this.lit(STRIP_BUTTON.select + strip),
    };
  }

  /**
   * Goes up each time Logic writes into the upper row, and when we press what
   * can move the strips on. If it has changed, a strip may be another track.
   * Undefined for a moment after such a press, whatever Logic writes: that may
   * be about something else. Take it only while the row shows names: Logic also
   * writes passing messages there, such as "Volume" while a fader moves.
   *
   * The same number proves nothing among tracks with the same six letters: a
   * person can move those, and perhaps not one letter is written.
   */
  get layout(): number | undefined {
    return this.now() - this.shiftedAt < SHIFT_MS ? undefined : this.written;
  }

  /**
   * A passing message lies over the names for certain. After a name of six letters the seventh place is empty, in all rows we have seen,
   * but a longer word runs on into the next strip: of "Selected" that one shows a lone "d", which could be short for "Acid". False proves
   * nothing: "Volume" fits into one strip, and "Record Enable" has its blank in just that place.
   */
  get covered(): boolean {
    return this.letters.slice(0, 56).some((letter, i) => i % 7 === 6 && letter !== ' ');
  }

  get master(): number | undefined {
    return this.faders.get(MASTER);
  }

  private get clock(): string {
    return this.digits.slice(0, 10).reverse().join('');
  }

  private lit(id: number): boolean | undefined {
    const known = this.lights.get(id);
    return known && known.light !== 'off';
  }

  /** The light blinks, so a dark one proves nothing until it has been dark for longer than a blink. */
  private armed(strip: number): boolean | undefined {
    const known = this.lights.get(STRIP_BUTTON.arm + strip);
    if (!known) return undefined;
    if (this.now() - known.since >= BLINK_MS) return known.light !== 'off';
    return known.seenLit || undefined;
  }

  /** We are about to press something that can move the strips on. */
  private shift(): void {
    this.written++;
    this.shiftedAt = this.now();
    this.forgetArmed();
  }

  /** The strips may show other tracks now: what their arm lights said before counts no more. */
  private forgetArmed(): void {
    for (let strip = 0; strip < STRIPS; strip++) {
      const known = this.lights.get(STRIP_BUTTON.arm + strip);
      if (known) Object.assign(known, { since: this.now(), seenLit: false });
    }
  }

  private hear(heard: Heard, at: number): void {
    let ours = false;
    switch (heard.kind) {
      case 'fader': {
        const sent = this.sent.get(heard.strip);
        ours = sent !== undefined && this.now() <= sent.until && Math.abs(heard.value - sent.value) <= ECHO_STEP;
        if (!ours) this.sent.delete(heard.strip);
        this.faders.set(heard.strip, heard.value);
        break;
      }
      case 'light': {
        const before = this.lights.get(heard.id);
        this.lights.set(heard.id, {
          light: heard.light,
          since: before?.light === heard.light ? before.since : this.now(),
          seenLit: heard.light !== 'off' || before?.seenLit === true,
        });
        break;
      }
      case 'text':
        [...heard.text].forEach((letter, i) => {
          if (heard.offset + i < this.letters.length) this.letters[heard.offset + i] = letter;
        });
        if (heard.offset < 56) {
          this.written++;
          this.forgetArmed();
        }
        break;
      case 'digits': {
        const dialog = this.alert !== undefined;
        heard.digits.forEach((shown, i) => {
          if (heard.from + i < this.digits.length) this.digits[heard.from + i] = shown;
        });
        if (dialog && this.alert === undefined) this.forgetArmed(); // the dialog had put the lights out
        break;
      }
      case 'who are you':
        this.wire.send(say.hello());
        break;
      case 'which version':
        this.wire.send(say.version());
        break;
      case 'answer':
        this.wire.send(say.welcome(heard.serial === SERIAL && answerTo(RIDDLE).join() === heard.answer.join()));
        break;
    }
    for (const listener of this.listeners) listener(heard, ours, at);
  }
}
