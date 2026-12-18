/**
 * Takes one track out of somebody's MIDI file, so that Logic can put it onto a
 * track that is there. Every note, controller and bend stays as it is, to the
 * tick. Whatever is about the song or about a sound stays behind.
 */
import { eventsOf, fileOf } from './midifile.js';
import { readMidi } from './midiread.js';
import type { Message, MidiTrack } from './midiread.js';
import { quoted } from './view.js';

export interface Taken {
  /** It as a file of its own, with this name. */
  file(name: string): Uint8Array;
  /** The same in ticks from the beginning of the song, as Logic should have it then. */
  track: Pick<MidiTrack, 'notes' | 'messages'>;
  /** The bars it covers in the file, from the one with its first note. */
  from: number;
  bars: number;
  notes: number;
  /** How long a bar is, in ticks. */
  bar: number;
  /** What moves beside the notes, in words. */
  moves: string[];
  /** What an agent should know about it, in whole sentences. */
  remarks: string[];
}

const QUARTER = 960;
const CONTROLLERS: Record<number, string> = { 1: 'mod', 7: 'volume', 10: 'pan', 11: 'expression', 64: 'pedal' };
/** These only mean something one after the other: which setting of the instrument, then its value. The range of the pitch wheel comes so. */
const SETTINGS = [6, 38, 96, 97, 98, 99, 100, 101];

/** `fromBar1`: it covers the file from its first bar on, however late its first note comes. */
export function takeTrack(bytes: Uint8Array, wanted: string, { fromBar1 = false } = {}): Taken {
  const { tracks, times, exact } = readMidi(bytes);
  const withNotes = tracks.filter(({ notes }) => notes.length);
  const [track, ...more] = withNotes.filter(({ name }) => clean(name ?? '') === clean(wanted));
  if (!track || more.length) {
    const names = withNotes.slice(0, 40).map(({ name }) => quoted(name ?? 'no name', 60)).join(', ');
    throw new Error(`The file has ${track ? `${more.length + 1} tracks` : 'no track with notes'} called ${quoted(wanted, 60)}. ${names ? `With notes it has: ${names}` : 'No track in it has notes'}`);
  }
  if (track.channels.length > 1) throw new Error(`${quoted(wanted, 60)} is on more than one MIDI channel, and Logic would make several tracks of it`);
  const time = times[0]?.time ?? '4/4';
  const other = times.find((one) => one.time !== time);
  if (other) throw new Error(`The file changes its time signature to ${other.time} on the way, and then its bars can't be counted yet`);
  const [beats = 4, unit = 4] = time.split('/').map(Number);
  const bar = (QUARTER * 4 * beats) / unit;

  const first = fromBar1 ? 0 : Math.floor(track.notes[0]!.start / bar);
  const start = first * bar;
  const moving = track.messages.filter(shapes);
  // What was set before the first note still holds there, so the last value of each goes along, and settings as they came.
  const early = moving.filter(({ at }) => at < start);
  const before = [...early.filter(isSetting), ...new Map(early.filter((one) => !isSetting(one)).map((one) => [whatOf(one), one])).values()].map((one) => ({ ...one, at: start }));
  const kept = [...before, ...moving.filter(({ at }) => at >= start)].map((message) => ({ ...message, at: message.at - start }));
  const notes = track.notes.map((note) => ({ ...note, start: note.start - start }));
  const bars = Math.max(1, Math.ceil(Math.max(kept.at(-1)?.at ?? 0, ...notes.map((note) => note.start + note.length)) / bar));
  const end = bars * bar;
  const down = (kept.filter((message) => whatOf(message) === 'pedal').at(-1)?.bytes[2] ?? 0) >= 64;
  if (down) kept.push({ at: end, bytes: [0xb0, 64, 0] });

  const behind = track.messages.length - moving.length;
  const wheel = wheelIn(kept);
  return {
    file: (name) => fileOf({ name, events: eventsOf(notes, kept, end), end }), from: first + 1, bars, notes: notes.length, bar,
    moves: [...new Set(kept.filter((one) => wheel === undefined || !isSetting(one)).map(whatOf))],
    track: { notes: track.notes, messages: kept.map((message) => ({ ...message, at: Math.min(message.at, end - 1) + start })) },
    remarks: [
      ...(times.length ? [] : ['The file names no time signature, so its bars were counted as 4/4.']),
      ...(exact ? [] : ["The file counts finer than Logic does, so some times were rounded to Logic's ticks."]),
      ...aboutMoves(kept),
      ...(down ? ['The pedal was still down at the end, so it is lifted there.'] : []),
      ...(behind ? [`${behind === 1 ? '1 event' : `${behind} events`} that would choose a sound or talk to a device stayed behind.`] : []),
    ],
  };
}

/** What moves beside the notes can reach further than they do. In whole sentences. */
export function aboutMoves(messages: Message[]): string[] {
  const wheel = wheelIn(messages), owns = ['volume', 'pan'].filter((one) => messages.some((message) => whatOf(message) === one)); // the fader: [measured]
  return [
    ...(owns.length ? [`It brings its own ${owns.join(' and ')}: while Logic plays it, that moves the track's ${owns.map((one) => (one === 'pan' ? 'pan knob' : 'fader')).join(' and ')}.`] : []),
    ...(wheel === undefined ? [] : [`It asks for a pitch wheel that goes ${wheel === 1 ? '1 semitone' : `${wheel} semitones`} each way. Not every instrument follows that, so listen to a bend.`]),
  ];
}

const clean = (name: string) => name.normalize('NFC').trim().toLowerCase();

/** Whether it shapes the notes. Program changes, banks and system messages choose a sound or talk to a device. */
export const shapes = ({ bytes: [status = 0, number] }: Message) => (status === 0xb0 ? number !== 0 && number !== 32 : status < 0xf0 && status !== 0xc0);

export const isSetting = ({ bytes: [status, number = 0] }: Message) => status === 0xb0 && SETTINGS.includes(number);

/** How many semitones its pitch wheel goes each way, if it says so: setting 0 of those that all instruments have in common. */
export function wheelIn(messages: Message[]): number | undefined {
  let [high, low, range]: (number | undefined)[] = [];
  for (const { bytes: [, number, value] } of messages.filter(isSetting)) {
    if (number === 101) high = value;
    else if (number === 100) low = value;
    else if (number === 98 || number === 99) high = undefined; // one of an instrument's own
    else if (number === 6 && high === 0 && low === 0) range = value;
  }
  return range;
}

export function whatOf({ bytes: [status, number = 0] }: Message): string {
  if (status === 0xb0) return CONTROLLERS[number] ?? `controller ${number}`;
  return status === 0xe0 ? 'bend' : 'aftertouch';
}
