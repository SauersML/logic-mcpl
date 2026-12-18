/**
 * Some bars of a part once more: as they are, to the tick, with their pedal
 * and bends, or higher, softer, tighter, looser. Nobody has to write the notes
 * a second time, and nothing of how they were played is lost on the way.
 */
import { PEDAL_UP, RESTS } from './curves.js';
import type { Note } from './logic.js';
import { isSetting, shapes } from './midi-in.js';
import { laneOf } from './midiread.js';
import type { Message } from './midiread.js';
import { pitchName } from './notes.js';
import { home } from './print.js';
import { isPlaceholder } from './weave.js';
import type { Events } from './weave.js';

/** In ticks. T is for triplets. */
export const GRIDS: Record<string, number> = { '1/4': 960, '1/8': 480, '1/8T': 320, '1/16': 240, '1/16T': 160, '1/32': 120 };

/** What should be different. Nothing given, nothing changes. */
export interface Otherwise {
  /** In semitones. */
  transpose?: number;
  /** Added to each velocity. */
  louder?: number;
  /** One of GRIDS, and how much of the way each note goes there, in percent. */
  tighten?: string;
  strength?: number;
  /** Each note comes up to so many ticks earlier or later. */
  loosen?: number;
}

export interface Again extends Events {
  /** Notes that were played a little before the first bar line, and begin on it now. */
  early: number;
  /** Notes that would ring on over the end, and stop there now. */
  cut: number;
}

/** A sixteenth. A note that is cut by less is no loss. */
const HARDLY = 240;
/** A note that comes later than this before a bar line may be the next bar's. */
const EARLY = 120;
const rests = new Map(RESTS.map((bytes) => [laneOf({ bytes }), bytes]));
/** What must not stay as it is where the part is over: all that comes after it would hang in the pedal, or be out of tune. */
const LETS_GO = [laneOf({ bytes: PEDAL_UP }), String(0xe0)];

/** All that lies from tick `start` to `end`, so many times one after the other, in ticks from the first of its bars. */
export function again({ notes, messages }: Events, start: number, end: number, times = 1, otherwise: Otherwise = {}): Again {
  const long = end - start, over = long * times, turns = Array.from({ length: times }, (_, turn) => turn * long);
  const mine = notes.filter((note) => home(note.start) >= start && home(note.start) < end).map((note) => ({ ...note, start: note.start - start }));
  const all = changed(turns.flatMap((at) => mine.map((note) => ({ ...note, start: note.start + at }))), over, otherwise);
  return { ...all, early: mine.filter((note) => note.start < 0).length, messages: moving(messages, start, end, turns).map((one) => higher(one, otherwise.transpose)) };
}

/**
 * These notes otherwise, all within `over` ticks. Two of one pitch never sound at once: nobody would know which one ends.
 * `goesOn`: there are other notes before and after them, so one may still come a little early, and ring on over the end.
 */
export function changed(notes: Note[], over: number, { transpose = 0, louder = 0, tighten, strength = 100, loosen = 0 }: Otherwise, goesOn = false): { notes: Note[]; cut: number } {
  const grid = tighten === undefined ? undefined : GRIDS[tighten]!;
  const moved = notes.map(({ start, length, pitch, velocity }, i): Note => {
    let to = start;
    if (grid) {
      const line = Math.round(start / grid) * grid;
      to += ((line < over ? line : line - grid) - start) * strength / 100;
    }
    to = Math.min(over - 1, Math.max(goesOn ? Math.min(0, start) : 0, Math.round(to + chance(i) * loosen)));
    if (home(to) >= over && home(start) < over) to = over - EARLY; // or it would be a note of the next bar
    const higher = pitch + transpose;
    if (higher < 0 || higher > 127) throw new Error(`${pitchName(pitch)} can't go ${Math.abs(transpose)} semitones ${transpose < 0 ? 'down' : 'up'}: MIDI goes from C-2 to G8`);
    return { start: to, length, pitch: higher, velocity: Math.min(127, Math.max(1, velocity + louder)) };
  }).sort((a, b) => a.start - b.start || a.pitch - b.pitch || b.velocity - a.velocity);
  let cut = 0;
  const said: Note[] = [];
  const last = new Map<number, Note>();
  for (const note of moved) {
    const before = last.get(note.pitch);
    if (before?.start === note.start) continue;
    if (before) before.length = Math.min(before.length, note.start - before.start);
    if (!goesOn) {
      if (note.start + note.length > over + HARDLY) cut++;
      note.length = Math.max(1, Math.min(note.length, over - note.start));
    }
    last.set(note.pitch, note);
    said.push(note);
  }
  return { notes: said, cut };
}

/** From -1 to 1, and for the same note always the same: so a second call gives what the first one gave. */
function chance(i: number): number {
  const far = Math.sin((i + 1) * 12.9898) * 43758.5453;
  return 2 * (far - Math.floor(far)) - 1;
}

/** Pressure on one key alone goes along with its note. */
const higher = ({ at, bytes: [status, key, value] }: Message, by = 0): Message => ({ at, bytes: status === 0xa0 ? [status, key! + by, value!] : [status!, key!, ...(value === undefined ? [] : [value])] });

/** What moves beside the notes. Each turn begins as the first one did: with what was set before these bars and still held in them. */
function moving(messages: Message[], start: number, end: number, turns: number[]): Message[] {
  const all = messages.filter((one) => shapes(one) && !isPlaceholder(one));
  const early = all.filter(({ at }) => at < start), inside = all.filter(({ at }) => at >= start && at < end).map((one) => ({ ...one, at: one.at - start }));
  const held = new Map(early.filter((one) => !isSetting(one)).map((one) => [laneOf(one), one.bytes]));
  const lanes = new Set(inside.filter((one) => !isSetting(one)).map(laneOf));
  const out: Message[] = early.filter(isSetting).map(({ bytes }) => ({ at: 0, bytes }));
  for (const [turn, at] of turns.entries()) {
    for (const lane of turn ? lanes : new Set([...held.keys(), ...lanes])) {
      const bytes = held.get(lane) ?? rests.get(lane);
      if (bytes && !inside.some((one) => one.at === 0 && laneOf(one) === lane)) out.push({ at, bytes });
    }
    out.push(...inside.map((one) => ({ ...one, at: one.at + at })));
  }
  out.sort((a, b) => a.at - b.at);
  for (const lane of LETS_GO) {
    const last = out.findLast((one) => laneOf(one) === lane), rest = rests.get(lane)!;
    if (last && String(last.bytes) !== String(rest)) out.push({ at: turns.length * (end - start), bytes: rest });
  }
  return out;
}
