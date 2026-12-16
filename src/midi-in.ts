/**
 * Takes one track out of somebody's MIDI file, so that Logic can put it onto a
 * track that is there. Every note, controller and bend stays as it is, to the
 * tick. Whatever is about the song or about a sound stays behind.
 */
import { fileOf } from './midifile.js';
import type { MidiEvent } from './midifile.js';
import { quoted } from './view.js';

export interface Taken {
  /** It as a file of its own, with this name. */
  file(name: string): Uint8Array;
  /** The bars it covers in the file, from the one with its first note. */
  from: number;
  bars: number;
  notes: number;
  /** What moves beside the notes, in words. */
  moves: string[];
  /** What an agent should know about it, in whole sentences. */
  remarks: string[];
}

interface FileTrack { name?: string; events: MidiEvent[]; behind: number; end: number }

const CONTROLLERS: Record<number, string> = { 1: 'mod', 7: 'volume', 10: 'pan', 11: 'expression', 64: 'pedal' };

export function takeTrack(bytes: Uint8Array, wanted: string): Taken {
  const { unit, metres, tracks } = readTracks(bytes);
  const withNotes = tracks.filter(({ events }) => events.some(isOn));
  const fitting = withNotes.filter(({ name }) => clean(name ?? '') === clean(wanted));
  if (fitting.length !== 1) {
    const names = withNotes.slice(0, 40).map(({ name }) => quoted(name ?? 'no name', 60)).join(', ');
    throw new Error(`The file has ${fitting.length ? `${fitting.length} tracks` : 'no track with notes'} called ${quoted(wanted, 60)}. ${names ? `With notes it has: ${names}` : 'No track in it has notes'}`);
  }
  const [{ events, behind }] = fitting as [FileTrack];
  if (new Set(events.map(({ bytes: [status = 0] }) => status & 15)).size > 1) throw new Error(`${quoted(wanted, 60)} is on more than one MIDI channel, and Logic would make several tracks of it`);
  const held = new Map<number, number>();
  for (const event of events) if (isNote(event)) held.set(event.bytes[1]!, (held.get(event.bytes[1]!) ?? 0) + (isOn(event) ? 1 : -1));
  if ([...held.values()].some((count) => count > 0)) throw new Error(`${quoted(wanted, 60)} has a note that never ends`);
  const other = metres.find(({ at, time }) => at > 0 && time !== metres[0]!.time);
  if (other) throw new Error(`The file changes its time signature to ${other.time} on the way, and then its bars can't be counted yet`);
  const time = metres[0]?.time ?? '4/4';
  const [beats = 4, note = 4] = time.split('/').map(Number);
  const bar = (unit * 4 * beats) / note;

  const first = Math.floor(events.find(isOn)!.at / bar);
  const start = first * bar;
  // What was set before the first note still holds there, so the last value of each goes along.
  const before = new Map<string, MidiEvent>();
  for (const event of events) if (event.at < start && !isNote(event)) before.set(keyOf(event), event);
  const kept = [...[...before.values()].map((event) => ({ ...event, at: start })), ...events.filter(({ at }) => at >= start)];
  const bars = Math.max(1, Math.ceil((kept.at(-1)!.at - start) / bar));
  const end = bars * bar;
  const inside = kept.map(({ at, bytes: [status = 0, ...rest] }) => ({ at: at - start, bytes: [status & 0xf0, ...rest] }));
  const pedal = inside.filter(({ bytes: [status, number] }) => status === 0xb0 && number === 64).at(-1);
  const down = (pedal?.bytes[2] ?? 0) >= 64;
  if (down) inside.push({ at: end, bytes: [0xb0, 64, 0] });
  if (inside[0]!.at > 0) inside.unshift({ at: 0, bytes: [0xb0, 110, 0] }); // or Logic drops the silence

  const moves = [...new Set(inside.flatMap(({ bytes: [status, number = 0] }) => (status === 0xb0 ? (number === 110 ? [] : [CONTROLLERS[number] ?? `controller ${number}`]) : status === 0xe0 ? ['bend'] : status === 0xa0 || status === 0xd0 ? ['aftertouch'] : [])))];
  return {
    file: (name) => fileOf({ name, events: inside, end, unit }), from: first + 1, bars, notes: inside.filter(isOn).length, moves,
    remarks: [
      ...(metres.length ? [] : ['The file names no time signature, so its bars were counted as 4/4.']),
      ...(down ? ['The pedal was still down at the end, so it is lifted there.'] : []),
      ...(behind ? [`${behind === 1 ? '1 event' : `${behind} events`} that would choose a sound or talk to a device stayed behind.`] : []),
    ],
  };
}

const isOn = ({ bytes: [status = 0, , velocity = 0] }: MidiEvent) => (status & 0xf0) === 0x90 && velocity > 0;
const isNote = ({ bytes: [status = 0] }: MidiEvent) => (status & 0xe0) === 0x80;
const clean = (name: string) => name.normalize('NFC').trim().toLowerCase();
/** What it moves. */
const keyOf = ({ bytes: [status = 0, number = 0] }: MidiEvent) => ((status & 0xf0) === 0xb0 ? `${number}` : `${status & 0xf0}`);

/** Every track with its notes, controllers and bends. Times are in the file's own ticks. */
function readTracks(bytes: Uint8Array): { unit: number; metres: { at: number; time: string }[]; tracks: FileTrack[] } {
  const all = new Reader(bytes);
  if (bytes.length < 14 || all.text(4) !== 'MThd') throw new Error('This is no MIDI file');
  const head = all.part(all.number(4));
  const format = head.number(2);
  head.number(2);
  const unit = head.number(2);
  if (format > 1) throw new Error('This MIDI file holds several songs, and only one can be read');
  if (unit === 0 || unit & 0x8000) throw new Error('This MIDI file counts in film frames, not in beats');
  const metres: { at: number; time: string }[] = [];
  const tracks: FileTrack[] = [];
  while (!all.done) {
    const kind = all.text(4);
    const chunk = all.part(all.number(4));
    if (kind === 'MTrk') tracks.push(readTrack(chunk, metres));
  }
  return { unit, metres: metres.sort((a, b) => a.at - b.at), tracks };
}

function readTrack(r: Reader, metres: { at: number; time: string }[]): FileTrack {
  const track: FileTrack = { events: [], behind: 0, end: 0 };
  let status = 0;
  while (!r.done) {
    track.end += r.variable();
    const at = track.end;
    if (r.peek() >= 0x80) status = r.number(1);
    if (status === 0xff) {
      const kind = r.number(1);
      const data = r.part(r.variable());
      if (kind === 0x03) track.name ??= data.text();
      else if (kind === 0x58) metres.push({ at, time: `${data.number(1)}/${2 ** data.number(1)}` });
      else if (kind === 0x2f) break;
    } else if (status === 0xf0 || status === 0xf7) {
      r.part(r.variable());
      track.behind++;
    } else if (status >= 0x80 && status < 0xf0) {
      const kind = status & 0xf0;
      const data = kind === 0xc0 || kind === 0xd0 ? [r.number(1)] : [r.number(1), r.number(1)];
      if (kind === 0xc0 || (kind === 0xb0 && (data[0] === 0 || data[0] === 32))) track.behind++; // which sound it is
      else track.events.push({ at, bytes: [status, ...data] });
    } else throw new Error('This MIDI file is damaged: an event has no kind');
  }
  return track;
}

class Reader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}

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
