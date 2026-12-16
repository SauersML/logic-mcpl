import type { Session, Track } from '../logic.js';
import { songAsMidi } from '../midi-out.js';
import type { Exports } from '../midi-out.js';
import type { MidiSong, MidiTrack } from '../midiread.js';
import { meter } from '../notes.js';
import { heardIn, textOf } from '../print.js';
import type { Tool } from '../server.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, DialogUi, UiWire } from '../wires.js';
import { notNow } from './add-track.js';
import type { Saw } from './add-track.js';

/** What a live take is off by, in ticks. At 120 bpm that is 6 ms. */
const JITTER = 12;
/** More bars than this are too much to read at once. */
const MANY = 64;

interface Args { track: number; name: string; bars?: string; round?: number; drums?: boolean }

export const canRead = (ui: UiWire | undefined): ui is UiWire & { dialog: DialogUi } => ui?.dialog !== undefined;

export function readPartTool(ui: UiWire & { dialog: DialogUi }, clock: Clock, session: () => Session, exports: Exports, saw: Saw): Tool {
  return {
    name: 'logic_read_part',
    description: "Read the notes on a track, as the text that logic_write_part takes: pitches, lengths, velocities, pedal, bends and swells. So you can see what is there, change some of it, and write it again. "
      + 'Only what the text can say comes back; the answer names the rest. Logic must be stopped. Its window for exporting MIDI opens for a moment, and nothing in the song changes.',
    effect: 'edits', // it works Logic's windows, so it waits for its turn
    busy: 'Logic is writing out its notes',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      bars: { type: 'string', pattern: '^[0-9]+( *- *[0-9]+)?$', description: `"9-16", or "9" for one. All bars with notes if left out, up to ${MANY}` },
      round: {
        type: 'integer', minimum: 0, maximum: 240,
        description: `A note that is so many ticks or less off its cell is shown on it (960 to a quarter). ${JITTER} if left out, which hides only the jitter of a live take. 150 gives a clean score to look at, but the feel is gone if you write that back. 0 shows every tick`,
      },
      drums: { type: 'boolean', description: 'A line for each drum or pitch. If left out, that is so for a track with a kick and a snare or a hat' },
    },
    required: ['track', 'name'],
    run: async ({ track: number, name, bars, round = JITTER, drums }: Args, cancelled) => {
      const nothing = (error: unknown): never => { throw new Error(`${(error as Error).message.replace(/\.?( Nothing was \w+)?\.?$/, '')}. Nothing in the song was changed.`); };
      const { transport: { state }, timeSignature } = session();
      if (state !== 'stopped') nothing(new Error(state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first'));
      const asked = bars === undefined ? undefined : rangeOf(bars);
      const front = await ui.front().catch(nothing);
      const why = notNow(front);
      if (why) nothing(new Error(why));
      const list = await ui.tracks(front).catch(nothing);
      if (!list.all) nothing(new Error("The track list couldn't be read to its end"));
      saw(front, list, false);
      const meant = await (async () => findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, { number, name }))().catch(nothing);
      const called = `Track ${number} ${quoted(meant.name!, 60)}`;
      const song = await songAsMidi(ui, clock, exports, cancelled).catch(nothing);
      const track = trackIn(song, list.tracks, meant);
      if (typeof track === 'string') return nothing(new Error(`${called}: ${track}`));
      if (!track.notes.length) return `${called} has no notes.`;

      const metres = metresOf(song, timeSignature);
      const [first, last] = [track.notes[0]!, track.notes.at(-1)!].map(({ start }) => barAt(metres, start)) as [number, number];
      const from = asked?.from ?? first;
      const to = asked?.to ?? Math.min(last, first + MANY - 1);
      if (to - from + 1 > MANY) nothing(new Error(`That is ${to - from + 1} bars, and ${MANY} is the most at once`));
      const { time, start, until } = metreIn(metres, from);
      if (to >= until) nothing(new Error(`The time signature changes in bar ${until}. Ask for ${barsOf(from, until - 1)} and for the rest one after the other`));

      const heard = heardIn(track, start, { from, bars: to - from + 1, time });
      if (!heard.notes.length) return `${called} has no notes in ${barsOf(from, to)}. Its notes are in ${barsOf(first, last)}.`;
      const { text, about, left, moved, cut } = textOf(heard, { lanes: drums, flats: song.flats }, round);
      const [more] = heard.notes.length === track.notes.length ? [''] : [` of ${track.notes.length}`];
      const said = [
        heard.from < from ? `A note begins just before bar ${from}, so the text starts with a silent bar ${from - 1} that gives it room.` : '',
        about.length ? `${listed(about)} ${about.length > 1 ? 'come' : 'comes'} close, but not exactly: what is played or drawn by hand is finer than text. Written back, it would be as it stands here.` : '',
        ...left.map((what) => `Not in the text: ${what}. Written back, that would be missing.`),
        moved ? `${moved === 1 ? '1 note is' : `${moved} notes are`} shown on the beat and ${moved === 1 ? 'is' : 'are'} up to ${round} ticks off it. round: 0 shows how much.` : '',
        cut ? `${cut === 1 ? '1 note sounds' : `${cut} notes sound`} into the next one of the same pitch. In the text ${cut === 1 ? 'it ends' : 'they end'} where that begins.` : '',
        track.channels.length > 1 ? `The notes are on ${track.channels.length} MIDI channels, and the text has only one.` : '',
        song.times.length || timeSignature ? '' : "Logic didn't say which time signature the song has, so the bars are counted in 4/4.",
      ].filter(Boolean);
      return [`${called}, ${barsOf(from, to)}: ${heard.notes.length}${more} ${track.notes.length === 1 ? 'note' : 'notes'}.${!asked && last > to ? ` There are more up to bar ${last}.` : ''}`, '', text, ...(said.length ? ['', ...said.map((line) => `- ${line}`)] : [])].join('\n');
    },
  };
}

function rangeOf(bars: string): { from: number; to: number } {
  const [from = 0, to = from] = bars.split('-').map(Number);
  if (from < 1 || to < from) throw new Error(`Bars ${bars} make no sense; the first bar is 1. Nothing was done.`);
  return { from, to };
}

/**
 * The file's track for one in Logic's list. That they have the same names and
 * the same order is a [guess]. Of several with one name it is the one at the
 * same place among them, but only if none of them is missing.
 */
function trackIn({ tracks }: MidiSong, list: Track[], { number, name }: Track): MidiTrack | string {
  const same = tracks.filter((track) => track.name === name);
  const alike = list.filter((track) => track.name === name);
  if (!same.length) return "it isn't among the tracks with notes that Logic wrote out. Perhaps it is an audio track, or it is empty";
  if (same.length !== alike.length) return `${alike.length} tracks have this name, and Logic wrote out ${same.length} of them, so nobody can tell which notes are whose. The person can give each a name of its own`;
  return same[alike.findIndex((track) => track.number === number)]!;
}

interface Metre { bar: number; at: number; time: string }

/** From which bar and tick on each time signature counts. */
function metresOf({ times }: MidiSong, otherwise = '4/4'): Metre[] {
  const all: Metre[] = [{ bar: 1, at: 0, time: times[0]?.at === 0 ? times[0].time : otherwise }];
  for (const { at, time } of times) {
    const last = all.at(-1)!;
    if (at > 0 && time !== last.time) all.push({ bar: last.bar + Math.round((at - last.at) / meter(last.time).bar), at, time });
  }
  return all;
}

function barAt(metres: Metre[], tick: number): number {
  const { bar, at, time } = metres.filter((one) => one.at <= tick).at(-1) ?? metres[0]!;
  return bar + Math.floor((tick + 60 - at) / meter(time).bar); // a note just before the bar line is the next bar's
}

/** The time signature of a bar, the tick where the bar begins, and the bar where another one follows. */
function metreIn(metres: Metre[], bar: number): { time: string; start: number; until: number } {
  const i = metres.filter((one) => one.bar <= bar).length - 1;
  const { at, time, bar: since } = metres[i]!;
  return { time, start: at + (bar - since) * meter(time).bar, until: metres[i + 1]?.bar ?? Infinity };
}

const barsOf = (from: number, to: number) => (from === to ? `bar ${from}` : `bars ${from}-${to}`);
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join());
