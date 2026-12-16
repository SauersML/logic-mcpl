import { BEND } from '../curves.js';
import { canList, lyingOn, notesOn } from '../event-list.js';
import type { Listing } from '../event-list.js';
import type { Session } from '../logic.js';
import type { Message } from '../midiread.js';
import { wheelIn } from '../midi-in.js';
import { meter } from '../notes.js';
import { automationAside } from '../panes.js';
import { heardIn, home, textOf } from '../print.js';
import type { Tool } from '../server.js';
import { findTrack, quoted } from '../view.js';
import type { Clock } from '../wires.js';
import { notNow } from './add-track.js';
import type { Saw } from './add-track.js';

/** What a live take is off by, in ticks. At 120 bpm that is 6 ms. */
const JITTER = 12;
/** More bars than this are too much to read at once. */
const MANY = 64;

interface Args { track: number; name: string; bars?: string; round?: number; drums?: boolean; time?: string }

export { canList as canRead };

export function readPartTool(ui: Listing, clock: Clock, session: () => Session, saw: Saw): Tool {
  const running = () => {
    const { state } = session().transport;
    return state === 'stopped' ? undefined : state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first';
  };
  const aside = automationAside({ ui, clock }, running);
  return {
    name: 'logic_read_part',
    description: "Read the notes on a track, as the text that logic_write_part takes: pitches, lengths, velocities, pedal, swells and bends. So you can see what is there, change some of it, and write it again. "
      + "Only what the text can say comes back; the answer names the rest, such as a vibrato that is too fine for text, or bends that Logic's list doesn't tell clearly. These are the notes as they are in the regions: what is set for a whole region, like Transpose or Loop, isn't in them. Logic must be stopped. The regions on the track get selected one after the other, and Logic's Event List opens for that long. Nothing in the song changes.",
    effect: 'edits', // it works Logic's windows, so it waits for its turn
    busy: "Logic's Event List is being read",
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      bars: { type: 'string', minLength: 1, description: `"9-16", or "9" for one. All bars with notes if left out, up to ${MANY}` },
      round: {
        type: 'integer', minimum: 0, maximum: 240,
        description: `A note that is so many ticks or less off its cell is shown on it (960 to a quarter). ${JITTER} if left out, which hides only the jitter of a live take. 150 gives a clean score to look at, but the feel is gone if you write that back. 0 shows every tick`,
      },
      drums: { type: 'boolean', description: 'A line for each drum or pitch. If left out, that is so for a track with a kick and a snare or a hat' },
      // The Event List counts in bars and beats, and doesn't say how long a bar is.
      time: { type: 'string', description: "The song's time signature, like 3/4. Only needed if the answer asks for it" },
    },
    required: ['track', 'name'],
    run: ({ track: number, name, bars, round = JITTER, drums, time: told }: Args, cancelled) => aside.during(async () => {
      const nothing = (error: unknown): never => { throw new Error(`${(error as Error).message.replace(/\.?( Nothing was \w+)?\.?$/, '')}. Nothing in the song was changed.`); };
      const now = running();
      if (now) nothing(new Error(now));
      const asked = bars === undefined ? undefined : rangeOf(bars);
      const front = await ui.front().catch(nothing);
      const why = notNow(front);
      if (why) nothing(new Error(why));
      const list = await ui.tracks(front).catch(nothing);
      if (!list.all) nothing(new Error("The track list couldn't be read to its end"));
      saw(front, list, false);
      const meant = await (async () => findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, { number, name }))().catch(nothing);
      const called = `Track ${number} ${quoted(meant.name!, 60)}`;
      const { timeSignature } = session();
      if (timeSignature && told && told !== timeSignature) nothing(new Error(`The song is in ${timeSignature}, not in ${told}`));
      const time = timeSignature ?? told ?? nothing(new Error("Logic hasn't told which time signature the song has, and without it the bars can't be read right. Ask again with time, like \"4/4\" or \"3/4\". If you don't know it, ask the person"));
      const { bar } = await (async () => meter(time))().catch(nothing);
      await aside.hide().catch(nothing);
      const lying = await lyingOn(ui, front, number, time).catch(nothing);
      if (!lying.length) return `${called} has no notes: nothing lies on it.`;
      const [begins, ends] = [Math.floor(lying[0]!.from / bar) + 1, Math.ceil(Math.max(...lying.map(({ to }) => to)) / bar)];
      if (asked && asked.to - asked.from + 1 > MANY) nothing(new Error(`That is ${asked.to - asked.from + 1} bars, and ${MANY} is the most at once`));
      const wanted = asked ?? { from: begins, to: begins + MANY - 1 };
      // Also the region that ends where these bars begin: its last note may be meant for them, or ring on into them.
      const meantRegions = lying.filter(({ from, to }) => to >= (wanted.from - 1) * bar && from < wanted.to * bar);
      if (!meantRegions.length) return `${called} has no notes in ${barsOf(wanted.from, wanted.to)}. What lies on it is in ${barsOf(begins, ends)}.`;
      const { track, left: unread, says } = await notesOn({ ui, clock }, front, meantRegions, time, running, cancelled).catch((error: Error) => nothing(new Error(`${called}: ${error.message}`)));
      const whole = meantRegions.length === lying.length;
      const beside = [...unread.map(missing), ...says];
      if (!track.notes.length) return [`${called} has no notes${whole ? '' : ` in ${barsOf(wanted.from, wanted.to)}`}.`, ...beside].join('\n- ');

      const elsewhere = whole ? '' : ` What lies on it is in ${barsOf(begins, ends)}.`;
      const [first, last] = [track.notes[0]!, track.notes.at(-1)!].map(({ start }) => barAt(start, bar)) as [number, number];
      const from = asked?.from ?? first;
      const to = asked?.to ?? Math.min(last, first + MANY - 1);
      const heard = heardIn(track, (from - 1) * bar, { from, bars: to - from + 1, time });
      const { text, about, left, moved, cut, off } = textOf(heard, { lanes: drums }, round);
      if (!heard.notes.length) return [`${called} has no notes in ${barsOf(from, to)}.${whole ? ` Its notes are in ${barsOf(first, last)}.` : elsewhere}`, ...left.map(missing), ...beside].join('\n- ');
      const more = whole && heard.notes.length < track.notes.length ? ` of ${track.notes.length}` : '';
      const said = [
        heard.from < from ? `A note begins just before bar ${from}, so the text starts with a silent bar ${from - 1} that gives it room.` : '',
        about.length ? `${listed(about)} ${about.length > 1 ? 'come' : 'comes'} close, but not exactly: what is played or drawn by hand is finer than text. Written back, it would be as it stands here.` : '',
        ...left.map(missing),
        wheelSays(track.messages),
        ...beside,
        moved ? `${moved === 1 ? '1 note is' : `${moved} notes are`} shown on the beat and ${moved === 1 ? 'is' : 'are'} up to ${off} ${off === 1 ? 'tick' : 'ticks'} off it. round: 0 shows how much.` : '',
        cut ? `${cut === 1 ? '1 note sounds' : `${cut} notes sound`} into the next one of the same pitch. In the text ${cut === 1 ? 'it ends' : 'they end'} where that begins.` : '',
        track.channels.length > 1 ? `The notes are on ${track.channels.length} MIDI channels, and the text has only one.` : '',
      ].filter(Boolean);
      return [`${called}, ${barsOf(from, to)}: ${heard.notes.length}${more} ${(more ? track : heard).notes.length === 1 ? 'note' : 'notes'}.${!asked && (last > to || !whole) ? ` There is more up to bar ${ends}.` : ''}`, '', text, ...(said.length ? ['', ...said.map((line) => `- ${line}`)] : [])].join('\n');
    }),
  };
}

export function rangeOf(bars: string): { from: number; to: number } {
  const said = /^\s*(?:bars?\s*)?(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*$/i.exec(bars);
  if (!said) throw new Error(`bars: ${quoted(bars, 40)} can't be read. Write it like "9-16", or "9" for one bar. Nothing was done.`);
  const [from, to] = [Number(said[1]), Number(said[2] ?? said[1])];
  if (from < 1 || to < from) throw new Error(`Bars ${from}-${to} make no sense; the first bar is 1. Nothing was done.`);
  return { from, to };
}

/** A note just before the bar line is the next bar's. */
const barAt = (tick: number, bar: number) => Math.floor(home(tick) / bar) + 1;
/** The text counts a bend in semitones, for a wheel that goes 2 each way. A track may have set its own to go further. */
function wheelSays(messages: Message[]): string {
  const wheel = wheelIn(messages);
  if (wheel === undefined || wheel === BEND || !messages.some(({ bytes: [status] }) => status === 0xe0)) return '';
  return `This track sets its pitch wheel to go ${wheel} semitones each way, and the text counts as if it went ${BEND}. So its bends go ${Number((wheel / BEND).toFixed(2))} times as far as the text says.`;
}
const missing = (what: string) => `Not in the text: ${what}. Written back, that would be missing.`;
const barsOf = (from: number, to: number) => (from === to ? `bar ${from}` : `bars ${from}-${to}`);
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join());
