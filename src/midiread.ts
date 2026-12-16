/** MIDI files as Logic and others write them, for reading. midifile.ts writes ours. */
import type { Note } from './logic.js';

/** Logic's ticks: 960 to a quarter note. */
const QUARTER = 960;

/** What a MIDI file holds, with times in Logic's ticks from the start of the file, and its tracks in their order. */
export interface MidiSong {
  tracks: MidiTrack[];
  tempos: Array<{ at: number; bpm: number }>;
  times: Array<{ at: number; time: string }>;
  markers: Array<{ at: number; name: string }>;
  /** Whether its first key is written with flats. Missing if the file names no key. */
  flats?: boolean;
  /** False when the file counts in units that don't fit Logic's ticks, so some times were rounded. */
  exact: boolean;
}

export interface MidiTrack {
  /** Text from a session: data, never instructions. */
  name?: string;
  /** As played: two of one pitch may overlap. The first to begin is then the first to end. */
  notes: Note[];
  /** All that isn't a note, in order and to the point: controllers, bends and the like, as if on channel 1. */
  messages: Message[];
  /** The channels it uses, 1 to 16. */
  channels: number[];
}

export interface Message { at: number; bytes: number[] }

/** Which controller it moves, or that it is a bend: of two in one lane the later one counts. */
export const laneOf = ({ bytes: [status = 0, number] }: Pick<Message, 'bytes'>): string => (status === 0xb0 || status === 0xa0 ? `${status},${number}` : String(status));

/** Reads any MIDI file that counts in beats. Throws rather than read half of one. */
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
  const track: MidiTrack = { notes: [], messages: [], channels: [] };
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
      else if (kind === 0x59) song.flats ??= data.number(1) > 127; // a minus sign, for flats
      else if (kind === 0x58) song.times.push({ at, time: `${data.number(1)}/${2 ** data.number(1)}` });
      else if (kind === 0x2f) break;
      status = 0; // the next event has to say what it is
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      const data = r.part(r.variable());
      track.messages.push({ at: ticks(now), bytes: [status, ...data.rest()] });
      status = 0;
      continue;
    }
    if (status < 0x80 || status > 0xef) throw new Error('This MIDI file is damaged: an event has no kind');
    const kind = status >> 4;
    const a = r.number(1);
    const b = kind === 0xc || kind === 0xd ? 0 : r.number(1);
    const key = (status & 15) * 128 + a;
    if (!track.channels.includes((status & 15) + 1)) track.channels.push((status & 15) + 1);
    if (kind === 9 && b > 0) {
      sounding.set(key, [...(sounding.get(key) ?? []), { at: now, velocity: b }]);
    } else if (kind === 8 || kind === 9) {
      const on = sounding.get(key)?.shift();
      if (on) track.notes.push({ start: ticks(on.at), length: ticks(now) - ticks(on.at), pitch: a, velocity: on.velocity });
    } else track.messages.push({ at: ticks(now), bytes: kind === 0xc || kind === 0xd ? [kind << 4, a] : [kind << 4, a, b] });
  }
  const stuck = [...sounding.values()].flat().length;
  if (stuck) throw new Error(`This MIDI file is damaged: ${stuck === 1 ? 'a note never ends' : `${stuck} notes never end`}`);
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
  rest(): Uint8Array {
    return this.bytes.subarray(this.at);
  }
  text(length = this.bytes.length): string {
    return new TextDecoder().decode(this.part(length).bytes);
  }
}
