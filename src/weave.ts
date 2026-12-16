/**
 * Some bars of a region exchanged, and all else as it was, to the tick. What is
 * left of the old and what is new go into one MIDI file, and that takes the old
 * region's place. So nothing has to be cut in Logic.
 */
import { BEND, messagesOf, RESTS } from './curves.js';
import type { Listed, Lying } from './event-list.js';
import type { Note, Part } from './logic.js';
import { isSetting, wheelIn } from './midi-in.js';
import { eventsOf, fileOf } from './midifile.js';
import { laneOf } from './midiread.js';
import type { Message } from './midiread.js';
import { meter } from './notes.js';
import { home } from './print.js';
import type { Load } from './tools/place-part.js';
import { quoted } from './view.js';

/** Both in ticks from the beginning of the song. */
export interface Events { notes: Note[]; messages: Message[] }

export interface Woven extends Load, Events {
  /** How many of the old notes are gone, and how many are still there. */
  went: number;
  stayed: number;
  /** Of those that are still there: how many begin before these bars and ring on into them. */
  ringing: number;
  came: number;
}

/** What we put at both ends of a region so that Logic doesn't shorten it. It means nothing, and gets put there anew. */
export const isPlaceholder = ({ bytes: [status, number, value] }: Message) => status === 0xb0 && number === 110 && value === 0;
const rests = new Map(RESTS.map((bytes) => [laneOf({ bytes }), bytes]));

/** A part as it is written, where it stands in the song. A line that begins later than the part says nothing about the time before. */
export function eventsIn(part: Part): Events {
  const origin = (part.from - 1) * meter(part.time).bar;
  const curves = part.curves?.map((curve) => ({ ...curve, points: curve.points.filter(({ implied }) => !implied) }));
  return {
    notes: part.notes.map((note) => ({ ...note, start: note.start + origin })),
    messages: messagesOf({ ...part, curves }).map(({ at, bytes }) => ({ at: at + origin, bytes })),
  };
}

/**
 * `old` is all that the region holds. A note belongs to the bar where a person
 * would write it, as in the text that logic_read_part gives. One that begins
 * before these bars stays, however far it rings into them. A controller that
 * the new part has a line for is as it says there, and after the last of these
 * bars as it was before. All others stay. Throws if anything would be lost.
 */
export function weave({ region, track, left, hidden, beyond, lost: mute }: Listed & { region: Lying }, fresh: Events, { from, bars, time, name }: { from: number; bars: number; time: string; name: string }): Woven {
  const { bar } = meter(time);
  const [start, end] = [(from - 1) * bar, (from - 1 + bars) * bar];
  const inside = (note: Note) => home(note.start) >= start && home(note.start) < end;
  const only = bars === 1 ? `bar ${from}` : `bars ${from}-${from + bars - 1}`;

  const lost = left.length ? `there ${/^1 /.test(left[0]!) ? 'is' : 'are'} ${left.join(' and ')} in it, and those can't be read yet`
    : hidden.length ? `somebody has hidden ${hidden.map((kind) => quoted(kind, 40)).join(', ')} in Logic's Event List, so nobody can tell whether there are any in it`
      : mute.length ? `there ${/^1 /.test(mute[0]!) ? 'is' : 'are'} ${mute.join(' and ')} in it, and a MIDI file can't mute anything`
        : track.channels.length > 1 ? `its notes are on ${track.channels.length} MIDI channels, and Logic would make several tracks of it`
          : beyond ? `${beyond === 1 ? '1 event lies' : `${beyond} events lie`} beyond its borders, silent, and ${beyond === 1 ? 'that' : 'those'} would be gone` : undefined;
  if (lost) throw new Error(`The region ${quoted(region.name, 60)} can't be written anew without losing something: ${lost}`);
  const stray = fresh.notes.find((note) => !inside(note));
  if (stray) throw new Error(`Only ${only} should change, and the new part has a note in bar ${Math.floor(home(stray.start) / bar) + 1}`);
  if (fresh.messages.some(isSetting)) throw new Error('The new part sets how the instrument itself works, such as how far its pitch wheel goes, and that would hold for the rest of the region, too');

  const stayed = track.notes.filter((note) => !inside(note));
  const notes = [...stayed, ...fresh.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const first = notes.reduce((at, note) => Math.min(at, note.start), Math.min(region.from, start));
  const last = notes.reduce((at, note) => Math.max(at, note.start + note.length), Math.max(region.to, end));
  const [begins, over] = [Math.floor(first / bar) * bar, Math.ceil(last / bar) * bar];

  const was = track.messages.filter((message) => !isPlaceholder(message));
  const wheel = wheelIn(was);
  if (wheel === undefined && was.some(isSetting)) throw new Error(`The region ${quoted(region.name, 60)} sets how its instrument works, and Logic's list doesn't show in a clear order how. Written anew, that might be lost`);
  if (wheel !== undefined && wheel !== BEND && fresh.messages.some(({ bytes: [status] }) => status === 0xe0)) {
    throw new Error(`The region sets its pitch wheel to go ${wheel} semitones each way, and a bend in the text is for one that goes ${BEND}. It would go ${Number((wheel / BEND).toFixed(2))} times as far as it says there`);
  }
  const lanes = [...new Set(fresh.messages.map(laneOf))];
  // What isn't exchanged keeps its order, also at the same tick: how far the wheel goes is set by several messages, one after the other.
  const messages = [...was.filter((message) => !lanes.includes(laneOf(message))), ...lanes.flatMap((lane) => {
    const [old, now] = [was, fresh.messages].map((all) => all.filter((message) => laneOf(message) === lane)) as [Message[], Message[]];
    return exchanged(old, now, { start, end, over, rest: rests.get(lane) });
  })].map((message) => ({ ...message, at: Math.min(message.at, over - 1) })).sort((a, b) => a.at - b.at);

  const events = eventsOf(notes.map((note) => ({ ...note, start: note.start - begins })), messages.map((message) => ({ ...message, at: message.at - begins })), over - begins);
  return {
    bytes: fileOf({ name, events, end: over - begins }), name, from: begins / bar + 1, bars: (over - begins) / bar, notes, messages,
    went: track.notes.length - stayed.length, stayed: stayed.length, came: fresh.notes.length,
    ringing: stayed.filter((note) => note.start < start && note.start + note.length > start).length,
  };
}

/** One controller. `over`: where the region ends. `rest`: where it stands if nobody has ever moved it, if we know that. */
function exchanged(old: Message[], now: Message[], { start, end, over, rest }: { start: number; end: number; over: number; rest?: number[] }): Message[] {
  const woven = old.filter(({ at }) => at < start);
  /** Unless it is there already. */
  const put = (at: number, bytes: number[] | undefined) => {
    if (bytes && String(woven.at(-1)?.bytes) !== String(bytes)) woven.push({ at, bytes });
  };
  const lastBy = (all: Message[], tick: number) => all.filter(({ at }) => at <= tick).at(-1);

  // Where the new line begins later, it goes on as before until then.
  const opens = lastBy(now, start)?.bytes ?? lastBy(old, start)?.bytes;
  const there = old.find(({ at, bytes }) => at === start && String(bytes) === String(opens));
  if (there) woven.push(there);
  else put(start, opens);
  const inner = now.filter(({ at }) => at > start && at < end);
  woven.push(...inner);

  const after = old.filter(({ at }) => at >= end);
  if (end === over) woven.push(...now.filter(({ at }) => at === end)); // the pedal goes up with the last bar
  else if (after[0]?.at !== end) {
    const held = lastBy(old, end - 1);
    // Played a little before the bar line, it is the next bar's, and stays where it was.
    const early = held && home(held.at) === end && !inner.some(({ at }) => at >= held.at);
    put(early ? held.at : end, held?.bytes ?? rest);
  }
  return [...woven, ...after];
}

/**
 * What Logic shows of a region otherwise than it was written, in words.
 * Undefined if it sounds the same, to the tick. Of two notes of one pitch that
 * overlap, a MIDI file can't say which of the two ends first, and nobody hears
 * it: so where notes begin counts, and where notes end, but not which of them.
 */
export function unlike({ notes, messages }: Events, { track, left, hidden }: Listed, time: string): string | undefined {
  const { bar } = meter(time);
  if (left.length || hidden.length) return `it can't be compared, because ${left.length ? `${left.join(' and ')} can't be read yet` : 'somebody has hidden something in the Event List'}`;
  const [asked, goes] = [wheelIn(messages), wheelIn(track.messages)];
  if (asked !== goes) return `its pitch wheel should go ${asked ?? 'as far as it did'} and Logic's list says ${goes ?? 'nothing clear about that'}`;
  const compare = (what: string, wanted: Array<[at: number, key: string]>, seen: Array<[at: number, key: string]>) => {
    const [missing, extra] = [minus(wanted, seen), minus(seen, wanted)];
    const all = [...missing, ...extra].map(([at]) => at);
    return all.length ? `${missing.length} of ${wanted.length} ${what} aren't there as they were written, and ${extra.length} are there that weren't, the first in bar ${Math.floor(Math.min(...all) / bar) + 1}` : undefined;
  };
  const begins = ({ start, pitch, velocity }: Note): [number, string] => [start, [start, pitch, velocity].join()];
  const ends = ({ start, length, pitch }: Note): [number, string] => [start + length, [start + length, pitch].join()];
  const move = ({ at, bytes }: Message): [number, string] => [at, [at, ...bytes].join()];
  const heard = (all: Message[]) => all.filter((message) => !isPlaceholder(message)).map(move);
  return compare('notes', notes.map(begins), track.notes.map(begins)) ?? compare('ends of notes', notes.map(ends), track.notes.map(ends))
    ?? compare('moves of a controller', heard(messages), heard(track.messages));
}

function minus(all: Array<[number, string]>, others: Array<[number, string]>): Array<[number, string]> {
  const known = new Map<string, number>();
  for (const [, key] of others) known.set(key, (known.get(key) ?? 0) + 1);
  return all.filter(([, key]) => {
    const count = known.get(key) ?? 0;
    known.set(key, count - 1);
    return count <= 0;
  });
}
