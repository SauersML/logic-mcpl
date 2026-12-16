/**
 * Logic's side of our device script, simulated: what it tells about the
 * selected track's plug-ins, and what our bytes do to them.
 *
 *   [script]  seen in Melbourne Instruments' script for Logic (MIT), which does the same with a real controller
 *   [guess]   nobody has told us; to be replaced when our own run in Logic has seen it
 */
import type { Clock, MidiWire } from '../wires.js';

/** A knob of a simulated plug-in. `place` runs from 0 to 1. */
export interface SimKnob {
  name: string;
  place: number;
  /** What Logic writes for a place. */
  shows(place: number): string;
  /** Only so many places. */
  steps?: number;
}

export interface SimPlugin { name: string; knobs: SimKnob[] }

/** What was written while the song played: knob by name, tick and place. */
export interface Written { knob: string; at: number; place: number }

export interface SimStrip {
  name: string;
  instrument?: SimPlugin;
  effects: (SimPlugin | undefined)[];
  /** By Logic's number: 0 off, 1 read, 2 touch, 3 latch, 4 write [script]. */
  automation: number;
  written: Written[];
}

type Mode = 'nothing' | 'strip' | 'instrument' | 'effect';
/** What Logic says about one control. */
interface Line { name?: string; value?: [value: number, low: number, high: number]; text?: string }

const KNOBS = 256;
const SLOTS = 15;
const HEADER = [0xf0, 0x7d, 0x4c, 0x4d];

export class SimKnobs {
  readonly wire: MidiWire;
  /** False: nobody has put the script into Logic. */
  installed = true;
  /** Asked about every line on its way to us: false loses it. */
  gremlin?: (line: string) => boolean;

  private readonly listeners: ((message: Uint8Array) => void)[] = [];
  private mode: Mode = 'nothing';
  private slot = 0;
  private sent = new Map<string, Line>();
  private readonly coarse = new Map<number, number>();
  private readonly fingers = new Set<number>();
  private answering = false;

  constructor(private readonly clock: Clock, private readonly selected: () => [number: number, strip: SimStrip], private readonly song: () => { running: boolean; position: number }, private readonly answerMs = 20) {
    this.wire = {
      send: (message) => this.fromUs(message),
      onMessage: (listener) => {
        if (this.listeners.push(listener) === 1) clock.after(200, () => this.installed && this.tell('hello', 1, 'Logic Pro', '')); // [guess]
      },
    };
  }

  /** Something may have changed: say what is different from before, a moment later. */
  show(): void {
    if (this.answering || !this.installed) return;
    this.answering = true;
    this.clock.after(this.answerMs, () => {
      this.answering = false;
      const now = this.face();
      for (const [control, line] of now) {
        const before = this.sent.get(control);
        if (line.name !== undefined && line.name !== before?.name) this.tell('name', control, line.name);
        if (line.value && line.value.join() !== before?.value?.join()) this.tell('value', control, ...line.value);
        if (line.text !== undefined && line.text !== before?.text) this.tell('text', control, line.text);
      }
      this.sent = now;
    });
  }

  /** Turned with the mouse, in the plug-in's window. */
  turned(knob: SimKnob, place: number): void {
    knob.place = nearest(knob, place);
    this.show();
  }

  private get plugin(): SimPlugin | undefined {
    const [, { instrument, effects }] = this.selected();
    if (this.mode === 'instrument') return instrument;
    return this.mode === 'effect' ? effects[this.slot] : undefined;
  }

  private face(): Map<string, Line> {
    const [number, { name, instrument, effects, automation }] = this.selected();
    const lines = new Map<string, Line>();
    if (this.mode === 'nothing') return lines;
    lines.set('track', { name: `${number}-${name}` }); // [script]
    if (this.mode === 'strip') {
      lines.set('automation', { value: [automation, 0, 4], text: ['Off', 'Read', 'Touch', 'Latch', 'Write'][automation] });
      // Whether an empty one is "--", "-" or nothing depends on where it is asked [script].
      for (let i = 0; i < SLOTS; i++) lines.set(`slot ${i}`, { name: `Insert ${i + 1}`, value: [effects[i] ? 1 : 0, 0, 200], text: effects[i]?.name ?? '--' });
    }
    if (this.mode !== 'effect') lines.set('instrument', { name: 'Instrument', value: [instrument ? 1 : 0, 0, 200], text: instrument?.name ?? '--' });
    if (this.mode === 'strip') return lines;
    const { plugin } = this;
    if (this.mode === 'effect') lines.set('effect', { name: `${this.slot + 1}-${plugin?.name ?? '--'}` }); // [script]
    lines.set('count', { name: String(plugin?.knobs.length ?? 1) }); // an empty slot has one [script]
    for (let i = 0; i < KNOBS; i++) {
      const knob = plugin?.knobs[i];
      const blank = ' '.repeat(64); // [script]
      lines.set(`knob ${i}`, knob
        ? { name: knob.name, value: knob.steps ? [Math.round(knob.place * (knob.steps - 1)), 0, knob.steps - 1] : [Math.round(knob.place * 1e6) / 1e6, 0, 1], text: knob.shows(knob.place) }
        : { name: blank, value: [0, 0, 1], text: blank });
    }
    return lines;
  }

  private fromUs(message: Uint8Array): void {
    if (!this.installed) return;
    const [status = 0, control = 0, value = 0] = message;
    if (status === 0xbf) return this.choose(control, value);
    if (status < 0xb0 || status > 0xb7) throw new Error(`Our script knows no such message: ${[...message].join(' ')}`);
    const index = (status - 0xb0) * 32 + (control & 31);
    const knob = this.plugin?.knobs[index];
    if (control >= 0x40) {
      if (value) this.fingers.add(index);
      else this.fingers.delete(index);
      return;
    }
    if (control < 0x20) return void this.coarse.set(index, value); // it moves once both halves are there [guess]
    if (!knob) return;
    knob.place = nearest(knob, ((this.coarse.get(index) ?? 0) * 128 + value) / 0x3fff);
    const { running, position } = this.song();
    const [, { automation, written }] = this.selected();
    // Touch and Latch write while the song runs, from the first touch on.
    if (running && (automation === 2 || automation === 3) && this.fingers.has(index)) written.push({ knob: knob.name, at: position, place: knob.place });
    const before = this.sent.get(`knob ${index}`);
    if (before) this.sent.set(`knob ${index}`, { ...before, value: undefined }); // it says where it went, also if that is where it was [guess]
    this.show();
  }

  private choose(control: number, value: number): void {
    const mode = ([undefined, 'strip', 'instrument', 'effect', 'nothing'] as const)[control];
    if (mode) {
      if (mode === this.mode) return; // the same again brings nothing new [guess]
      this.mode = mode;
      this.sent = new Map();
    } else if (control === 5) this.slot = value;
    else if (control === 6) this.selected()[1].automation = value;
    else throw new Error(`Our script knows no such choice: ${control}`);
    this.show();
  }

  private tell(...parts: (string | number)[]): void {
    const line = parts.map((part) => [...Buffer.from(String(part))].map((byte) => (byte < 0x20 || byte > 0x7e || byte === 0x7c || byte === 0x5c ? `\\x${byte.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(byte))).join('')).join('|');
    if (this.gremlin && !this.gremlin(line)) return;
    const message = Uint8Array.from([...HEADER, ...Buffer.from(line.slice(0, 400), 'latin1'), 0xf7]);
    for (const listener of this.listeners) listener(message);
  }
}

const nearest = ({ steps }: SimKnob, place: number) => (steps ? Math.round(place * (steps - 1)) / (steps - 1) : place);

const between = (low: number, high: number) => (place: number) => low + place * (high - low);

/** Knobs as Logic's plug-ins have them, for tests. The numbers are made up. */
export const someKnobs = {
  /** 20 Hz to 20 kHz, even to the ear, so the middle is 632 Hz. */
  hertz: (name: string, place = 0.5): SimKnob => ({
    name, place, shows: (at) => { const hz = 20 * 1000 ** at; return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`; },
  }),
  percent: (name: string, place = 0): SimKnob => ({ name, place, shows: (at) => `${Math.round(at * 100)} %` }),
  decibels: (name: string, low: number, high: number, place = 0.5): SimKnob => ({ name, place, shows: (at) => { const db = between(low, high)(at); return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`; } }),
  choice: (name: string, words: string[], place = 0): SimKnob => ({ name, place, steps: words.length, shows: (at) => words[Math.round(at * (words.length - 1))]! }),
};
