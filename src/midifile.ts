import { messagesOf } from './curves.js';
import type { Part } from './logic.js';
import { checkPart, meter } from './notes.js';

/** Logic's ticks, and this file's: 960 to a quarter note. */
const QUARTER = 960;

/**
 * A part as a MIDI file for Logic: one track on one channel, because Logic makes a track per channel.
 * It says nothing about tempo, key or time signature, because Logic may take those into the project.
 *
 * `pad` puts a controller that means nothing (110) at the very start of a part that begins with silence.
 * Logic's menu import drops the silence before the first event, and the part would start too early.
 */
export function writeMidi(part: Part, { name, pad }: { name: string; pad: boolean }): Uint8Array {
  checkPart(part);
  const events: Array<{ at: number; order: number; bytes: number[] }> = [];
  for (const { start, length, pitch, velocity } of part.notes) {
    events.push({ at: start, order: 2, bytes: [0x90, pitch, velocity] });
    // At the same tick, an ending note goes before a new one, or a repeated note would be cut.
    events.push({ at: start + length, order: 0, bytes: [0x80, pitch, 0] });
  }
  // A bend or a pedal belongs to the note that starts with it, not to the one that ends.
  for (const { at, bytes } of messagesOf(part)) events.push({ at, order: 1, bytes });
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  if (pad && events[0] && events[0].at > 0) events.unshift({ at: 0, order: 0, bytes: [0xb0, 110, 0] });

  events.unshift({ at: 0, order: 0, bytes: text(0x03, name) });
  const [beats, unit] = part.time.split('/').map(Number) as [number, number];
  return file(0, [track(events, part.bars * beats * QUARTER * 4 / unit)]);
}

export interface Marker {
  bar: number;
  name: string;
}

/** What a new song begins with. */
export interface Beginning {
  /** In quarter notes a minute. */
  tempo: number;
  /** "4/4", "6/8". */
  time: string;
  markers: Marker[];
}

/**
 * A MIDI file that Logic makes a new song of when it opens it. A file like
 * this one brought its tempo, time signature and markers into Logic 13.0.1
 * [measured]. The one note in it can't be heard: without any, Logic may make
 * no song at all [guess]. Logic makes a track for it, "GM Device 1" [measured].
 */
export function writeSong({ tempo, time, markers }: Beginning): Uint8Array {
  if (!(tempo >= 5 && tempo <= 990)) throw new Error(`Logic's tempo goes from 5 to 990, and ${tempo} doesn't fit`);
  const { beats, bar } = meter(time);
  const unit = beats * 4 * QUARTER / bar;
  const marks = [...markers].sort((a, b) => a.bar - b.bar);
  for (const [i, { bar: at, name }] of marks.entries()) {
    if (!Number.isInteger(at) || at < 1) throw new Error(`Bars count from 1, and there is none called ${at}`);
    if (!name.trim() || /\p{Cc}/u.test(name) || name.length > 100) throw new Error(`The marker in bar ${at} needs a name of 1 to 100 letters, on one line`);
    if (marks[i + 1]?.bar === at) throw new Error(`There are two markers in bar ${at}. Put them into one`);
  }
  const song = [
    { at: 0, bytes: [0xff, 0x51, 3, ...big(Math.round(60_000_000 / tempo), 3)] },
    // Then, the MIDI clocks from one click to the next, and how many 32nds are in a quarter.
    { at: 0, bytes: [0xff, 0x58, 4, beats, Math.log2(unit), Math.max(1, 96 / unit), 8] },
    ...marks.map(({ bar: at, name }) => ({ at: (at - 1) * bar, bytes: text(0x06, name) })),
  ];
  const quiet = [{ at: 0, bytes: text(0x03, 'Notes') }, { at: 0, bytes: [0x90, 0, 1] }, { at: QUARTER / 4, bytes: [0x80, 0, 0] }];
  const end = (marks.at(-1)?.bar ?? 1) * bar;
  return file(1, [track(song, end), track(quiet, end)]);
}

type Event = { at: number; bytes: number[] };

/** Events in their order, each after the time since the one before. */
function track(events: Event[], end: number): number[] {
  const bytes: number[] = [];
  let now = 0;
  for (const { at, bytes: event } of events) {
    bytes.push(...variable(at - now), ...event);
    now = at;
  }
  return [...bytes, ...variable(Math.max(0, end - now)), 0xff, 0x2f, 0];
}

function file(format: 0 | 1, tracks: number[][]): Uint8Array {
  return Uint8Array.from([
    ...ascii('MThd'), ...big(6, 4), ...big(format, 2), ...big(tracks.length, 2), ...big(QUARTER, 2),
    ...tracks.flatMap((track) => [...ascii('MTrk'), ...big(track.length, 4), ...track]),
  ]);
}

/** A text of this kind. That Logic reads letters beyond ASCII as UTF-8 is a [guess]. */
function text(kind: number, what: string): number[] {
  const bytes = new TextEncoder().encode(what);
  return [0xff, kind, ...variable(bytes.length), ...bytes];
}

/** MIDI's own numbers: seven bits a byte, the high bit says more follow. */
function variable(n: number): number[] {
  if (n >= 2 ** 28) throw new Error('This part is too long for a MIDI file');
  const bytes = [n & 127];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift(rest & 127 | 128);
  return bytes;
}

function big(n: number, length: number): number[] {
  return Array.from({ length }, (_, i) => Math.floor(n / 256 ** (length - 1 - i)) % 256);
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}
