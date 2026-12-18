import { messagesOf } from './curves.js';
import type { Note, Part } from './logic.js';
import type { MidiSong } from './midiread.js';
import { checkPart, meter } from './notes.js';

/** Logic's ticks, and this file's: 960 to a quarter note. */
const QUARTER = 960;

/** One MIDI message, in ticks from the start. */
export interface MidiEvent { at: number; bytes: number[] }

/**
 * A part as a MIDI file for Logic: one track on one channel, because Logic makes a track per channel.
 * It says nothing about tempo, key or time signature, because Logic may take those into the project.
 *
 * `pad` puts a controller that means nothing (110) at the very start of a part that begins with silence, and at the
 * very end of one that ends with it. Logic's menu import drops the silence before the first event, so the part would
 * start too early. And it lets a region end with the bar of its last event, wherever the file says that the track ends [measured].
 * A controller right on the last bar line might be in the next bar then [guess], so it comes one tick earlier.
 */
export function writeMidi(part: Part, { name, pad }: { name: string; pad: boolean }): Uint8Array {
  checkPart(part);
  const end = part.bars * meter(part.time).bar;
  return fileOf({ name, events: eventsOf(part.notes, messagesOf(part), pad ? end : undefined), end });
}

/** Notes, and what moves beside them, as MIDI on one channel in the order it has to come. `padTo`: both ends are held as above, and this is the end. */
export function eventsOf(notes: Note[], messages: MidiEvent[], padTo?: number): MidiEvent[] {
  const events: Array<MidiEvent & { order: number }> = [];
  for (const { start, length, pitch, velocity } of notes) {
    events.push({ at: start, order: 2, bytes: [0x90, pitch, velocity] });
    // At the same tick, an ending note goes before a new one, or a repeated note would be cut.
    events.push({ at: start + length, order: 0, bytes: [0x80, pitch, 0] });
  }
  // A bend or a pedal belongs to the note that starts with it, not to the one that ends.
  for (const { at, bytes } of messages) events.push({ at: padTo === undefined ? at : Math.min(at, padTo - 1), order: 1, bytes });
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  if (padTo === undefined) return events;
  const hold = (at: number) => ({ at, order: 0, bytes: [0xb0, 110, 0] });
  if (!events.some(({ at }) => at === 0)) events.unshift(hold(0));
  if (events.at(-1)!.at < padTo - 1) events.push(hold(padTo - 1));
  return events;
}

/** A file with one track that has these events, in this order, and ends at `end`. */
export function fileOf({ name, events, end }: { name: string; events: MidiEvent[]; end: number }): Uint8Array {
  return file(0, [track([{ at: 0, bytes: text(0x03, name) }, ...events], end)]);
}

export interface Marker {
  bar: number;
  name: string;
}

/** From the beginning of this bar on, another tempo. `glide`: it gets there little by little, from the change before or from bar 1. */
export interface TempoChange {
  bar: number;
  tempo: number;
  glide?: boolean;
}

/** What a new song begins with. */
export interface Beginning {
  /** In bar 1, in quarter notes a minute. */
  tempo: number;
  changes?: TempoChange[];
  /** "4/4", "6/8". */
  time: string;
  markers: Marker[];
}

/** A glide has a new tempo every eighth note, unless it would be less than this away from the last one, in bpm. */
const GLIDES_BY = 0.2;

/** Each tempo of a song and the tick where it begins. Throws, saying why, if Logic can't have it so. */
function temposOf({ tempo, changes = [], time }: Pick<Beginning, 'tempo' | 'changes' | 'time'>): { at: number; bpm: number }[] {
  const { bar } = meter(time);
  const all = [{ bar: 1, tempo, glide: false }, ...[...changes].sort((a, b) => a.bar - b.bar)];
  const tempos: { at: number; bpm: number }[] = [];
  for (const [i, { bar: number, tempo: bpm, glide }] of all.entries()) {
    if (!(bpm >= 5 && bpm <= 990)) throw new Error(`Logic's tempo goes from 5 to 990, and ${bpm} doesn't fit`);
    if (i > 0 && (!Number.isInteger(number) || number < 2)) throw new Error(`The tempo can change in bar 2 or later, and not in bar ${number}`);
    const before = all[i - 1];
    if (before?.bar === number) throw new Error(`The tempo changes twice in bar ${number}`);
    const at = (number - 1) * bar;
    if (glide && before) {
      const from = (before.bar - 1) * bar;
      for (let step = from + QUARTER / 2; step < at; step += QUARTER / 2) {
        const now = Math.round((before.tempo + (bpm - before.tempo) * (step - from) / (at - from)) * 100) / 100;
        if (Math.abs(now - tempos.at(-1)!.bpm) >= GLIDES_BY) tempos.push({ at: step, bpm: now });
      }
    }
    if (tempos.at(-1)?.bpm !== bpm) tempos.push({ at, bpm });
  }
  return tempos;
}

/** The same in ticks, as a MIDI file has it. The first tempo stands at 0. */
export interface Frame {
  tempos: { at: number; bpm: number }[];
  time: string;
  markers: { at: number; name: string }[];
  /** Where the last note of the file it came from ends. */
  rings?: number;
}

/** Markers by their bars. Throws, saying why, if Logic can't have them so. */
export function inOrder(markers: Marker[]): Marker[] {
  const marks = [...markers].sort((a, b) => a.bar - b.bar);
  for (const [i, { bar: at, name }] of marks.entries()) {
    if (!Number.isInteger(at) || at < 1) throw new Error(`Bars count from 1, and there is none called ${at}`);
    if (!name.trim() || /\p{Cc}/u.test(name) || name.length > 100) throw new Error(`The marker in bar ${at} needs a name of 1 to 100 letters, on one line`);
    if (marks[i + 1]?.bar === at) throw new Error(`There are two markers in bar ${at}. Put them into one`);
  }
  return marks;
}

/** Throws, saying why, if Logic can't have it so. */
export function frameOf({ tempo, changes, time, markers }: Beginning): Frame {
  const { bar } = meter(time);
  return { tempos: temposOf({ tempo, changes, time }), time, markers: inOrder(markers).map(({ bar: at, name }) => ({ at: (at - 1) * bar, name })) };
}

/** What a MIDI file says about tempo, time signature and markers. What it doesn't say is as the standard has it: 120 bpm, 4/4. Throws, saying why, if a new song can't begin so. */
export function frameIn({ tracks, tempos, times, markers }: MidiSong): Frame {
  const time = times[0]?.time ?? '4/4';
  if (times.some((one) => one.time !== time) || (times[0]?.at ?? 0) > 0) throw new Error('Its time signature changes on the way, and a new song can only have one so far');
  meter(time);
  const steps: Frame['tempos'] = [{ at: 0, bpm: 120 }];
  for (const { at, bpm } of [...tempos].sort((a, b) => a.at - b.at)) {
    if (!(bpm >= 5 && bpm <= 990)) throw new Error(`Logic's tempo goes from 5 to 990, and its ${Math.round(bpm * 100) / 100} doesn't fit`);
    if (steps.at(-1)!.at === at) steps.pop(); // of two in one place the last one counts
    if (steps.at(-1)?.bpm !== bpm) steps.push({ at, bpm });
  }
  const names = markers.map(({ at, name }) => ({ at, name: name.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 100) })).filter(({ name }) => name);
  const rings = tracks.reduce((last, { notes }) => notes.reduce((end, { start, length }) => Math.max(end, start + length), last), 0);
  return { tempos: steps, time, markers: names.sort((a, b) => a.at - b.at), ...(rings > 0 && { rings }) };
}

/**
 * A MIDI file that Logic makes a new song of when it opens it. A file like
 * this one brought its 228 tempos, time signature and markers into Logic
 * 13.0.1 [measured]. The one note in it can't be heard: without any, Logic may
 * make no song at all [guess]. Logic makes a track for it, "GM Device 1", and
 * selects none [measured].
 */
export function writeSong({ tempos, time, markers, rings = 0 }: Frame): Uint8Array {
  const { beats, bar } = meter(time);
  const unit = beats * 4 * QUARTER / bar;
  const [first, ...later] = tempos.map(({ at, bpm }) => ({ at, bytes: [0xff, 0x51, 3, ...big(Math.round(60_000_000 / bpm), 3)] }));
  const song = [
    first!,
    // Then, the MIDI clocks from one click to the next, and how many 32nds are in a quarter.
    { at: 0, bytes: [0xff, 0x58, 4, beats, Math.log2(unit), Math.max(1, 96 / unit), 8] },
    ...[...later, ...markers.map(({ at, name }) => ({ at, bytes: text(0x06, name) }))].sort((a, b) => a.at - b.at),
  ];
  const quiet = [{ at: 0, bytes: text(0x03, 'Notes') }, { at: 0, bytes: [0x90, 0, 1] }, { at: QUARTER / 4, bytes: [0x80, 0, 0] }];
  const end = Math.max(Math.floor(song.at(-1)!.at / bar) + 1, Math.ceil(rings / bar)) * bar;
  return file(1, [track(song, end), track(quiet, end)]);
}

/** Events in their order, each after the time since the one before. */
function track(events: MidiEvent[], end: number): number[] {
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
