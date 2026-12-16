import { checkPart } from './notes.js';
import type { Note, Part } from './logic.js';

const QUARTER = 960;

/** What a MIDI file holds, with times in Logic's ticks (960 to a quarter) from the start of the file. */
export interface MidiSong {
  tracks: MidiTrack[];
  tempos: Array<{ at: number; bpm: number }>;
  times: Array<{ at: number; time: string }>;
  markers: Array<{ at: number; name: string }>;
  /** False when the file counts in units that don't fit Logic's ticks, so some times were rounded. */
  exact: boolean;
}

export interface MidiTrack {
  name?: string;
  notes: Note[];
  /** Pitch bends, controllers and the like. They are counted, not shown: say so before replacing such a track. */
  others: number;
}

/**
 * A part as a MIDI file for Logic: one track on one channel, because Logic makes a track per channel.
 * It says nothing about tempo, key or time signature, because Logic may take those into the project.
 */
export function writeMidi(part: Part, name: string): Uint8Array {
  checkPart(part);
  const events: Array<{ at: number; order: number; bytes: number[] }> = [];
  for (const { start, length, pitch, velocity } of part.notes) {
    events.push({ at: start, order: 1, bytes: [0x90, pitch, velocity] });
    // At the same tick, an ending note goes before a new one, or a repeated note would be cut.
    events.push({ at: start + length, order: 0, bytes: [0x80, pitch, 0] });
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  // Logic's menu import drops the silence before the first event. Controller 110 means nothing and holds the place.
  if (events[0] && events[0].at > 0) events.unshift({ at: 0, order: 0, bytes: [0xb0, 110, 0] });

  const title = new TextEncoder().encode(name);
  const track = [0, 0xff, 0x03, ...variable(title.length), ...title];
  let now = 0;
  for (const { at, bytes } of events) {
    track.push(...variable(at - now), ...bytes);
    now = at;
  }
  track.push(...variable(Math.max(0, part.bars * barTicks(part.time) - now)), 0xff, 0x2f, 0);
  return Uint8Array.from([
    ...ascii('MThd'), ...big(6, 4), ...big(0, 2), ...big(1, 2), ...big(QUARTER, 2),
    ...ascii('MTrk'), ...big(track.length, 4), ...track,
  ]);
}

export function readMidi(file: Uint8Array): MidiSong {
  const r = new Reader(file);
  if (r.text(4) !== 'MThd') throw new Error('This is not a MIDI file');
  const header = r.part(r.number(4));
  header.number(2);
  header.number(2);
  const unit = header.number(2);
  if (unit === 0 || unit & 0x8000) throw new Error('This MIDI file counts in film frames, not beats; I can only read beats');

  const song: MidiSong = { tracks: [], tempos: [], times: [], markers: [], exact: true };
  const ticks = (t: number): number => {
    const exact = t * QUARTER / unit;
    if (!Number.isInteger(exact)) song.exact = false;
    return Math.round(exact);
  };
  while (!r.done) {
    const kind = r.text(4);
    const chunk = r.part(r.number(4));
    if (kind === 'MTrk') song.tracks.push(readTrack(chunk, song, ticks));
  }
  return song;
}

function readTrack(r: Reader, song: MidiSong, ticks: (t: number) => number): MidiTrack {
  const track: MidiTrack = { notes: [], others: 0 };
  const sounding = new Map<number, Array<{ at: number; velocity: number }>>();
  let now = 0;
  let status = 0;
  while (!r.done) {
    now += r.variable();
    if (r.peek() >= 0x80) status = r.number(1);
    if (status === 0xff) {
      const kind = r.number(1);
      const data = r.part(r.variable());
      const at = ticks(now);
      if (kind === 0x03) track.name ??= data.text();
      else if (kind === 0x06) song.markers.push({ at, name: data.text() });
      else if (kind === 0x51) song.tempos.push({ at, bpm: 60_000_000 / data.number(3) });
      else if (kind === 0x58) song.times.push({ at, time: `${data.number(1)}/${2 ** data.number(1)}` });
      else if (kind === 0x2f) break;
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      r.part(r.variable());
      track.others++;
      continue;
    }
    if (status < 0x80 || status > 0xef) throw new Error('This MIDI file is damaged: an event has no kind');
    const kind = status >> 4;
    const a = r.number(1);
    const b = kind === 0xc || kind === 0xd ? 0 : r.number(1);
    const key = (status & 15) * 128 + a;
    if (kind === 9 && b > 0) {
      sounding.set(key, [...(sounding.get(key) ?? []), { at: now, velocity: b }]);
    } else if (kind === 8 || kind === 9) {
      const on = sounding.get(key)?.shift();
      if (on) track.notes.push({ start: ticks(on.at), length: ticks(now) - ticks(on.at), pitch: a, velocity: on.velocity });
    } else track.others++;
  }
  const stuck = [...sounding.values()].flat().length;
  if (stuck) throw new Error(`This MIDI file is damaged: ${stuck} notes never end`);
  track.notes.sort((x, y) => x.start - y.start || x.pitch - y.pitch);
  return track;
}

class Reader {
  private at = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  get done(): boolean {
    return this.at >= this.bytes.length;
  }
  peek(): number {
    const byte = this.bytes[this.at];
    if (byte === undefined) throw new Error('This MIDI file is cut short');
    return byte;
  }
  /** A number of n bytes, the big end first. */
  number(n: number): number {
    let value = 0;
    for (let i = 0; i < n; i++) {
      value = value * 256 + this.peek();
      this.at++;
    }
    return value;
  }
  /** MIDI's own numbers: seven bits a byte, the high bit says more follow. */
  variable(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.number(1);
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
    throw new Error('This MIDI file is damaged: a number is too long');
  }
  part(length: number): Reader {
    if (this.at + length > this.bytes.length) throw new Error('This MIDI file is cut short');
    this.at += length;
    return new Reader(this.bytes.subarray(this.at - length, this.at));
  }
  text(length = this.bytes.length): string {
    return new TextDecoder().decode(this.part(length).bytes);
  }
}

function barTicks(time: string): number {
  const [beats, unit] = time.split('/').map(Number) as [number, number];
  return beats * QUARTER * 4 / unit;
}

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
