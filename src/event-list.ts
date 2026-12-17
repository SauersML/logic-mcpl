/**
 * The notes of a track out of Logic's Event List. It says everything about
 * each event, but only for the one region that is selected, so the regions
 * are selected one after the other. Nothing in the song changes.
 */
import { isDeepStrictEqual } from 'node:util';
import { AS_BEFORE, openPane } from './panes.js';
import type { Note } from './logic.js';
import type { Message, MidiTrack } from './midiread.js';
import { meter } from './notes.js';
import { regionsAgain, sameRegion } from './regions.js';
import { until } from './songs.js';
import { notNow, sameProject } from './tools/add-track.js';
import { quoted } from './view.js';
import type { Clock, EventList, EventPiece, Front, Region, UiWire } from './wires.js';

/**
 * Between beats and ticks Logic counts divisions. In a new song these are
 * sixteenths [manual]. Nothing in the window says whether a person has chosen
 * others [measured]: that shows only when a number is too high for sixteenths.
 * Until then a place between two beats would be read wrong.
 */
const DIVISION = 240;
/** Guess. How long Logic takes to show that a region is selected, and then its events, in ms. */
const SELECTS_MS = 5000;
const SETTLES_MS = 300;
const LISTS = [300, 700, 1500, 3000];
/** So many rows are read at once. Between two pieces the client can cancel, and others get their turn. */
const PIECE = 100;
/** Which region the list shows, without a single row. */
const GLANCE: EventPiece = { from: 0, most: 0 };

export type Listing = UiWire & Required<Pick<UiWire, 'regions' | 'events' | 'tab' | 'choose' | 'panes' | 'pane'>>;
export const canList = (ui: UiWire | undefined): ui is Listing => !!(ui?.regions && ui.events && ui.tab && ui.choose && ui.panes && ui.pane);

/** A region, and the ticks of the song where it begins and ends. */
export interface Lying extends Region { from: number; to: number }

export interface Listed {
  track: MidiTrack;
  /** Events of kinds that we can't read yet, in words, and the same as numbers. */
  left: string[];
  others: Record<string, number>;
  /** The kinds that somebody has hidden there: nobody can tell whether there are any. */
  hidden: string[];
  /** How many events lie beyond the borders of their region, where they are silent. */
  beyond?: number;
  /** What is in there and no MIDI file can carry, as far as it can be seen: "1 muted event (bar 3)". */
  lost: string[];
  /** Those notes and messages of `track` that are muted, as far as it can be seen: the same objects. */
  mute?: (Note | Message)[];
  /** The same, as far as nobody can see it, for a sentence with "It can't be seen": "whether notes in it are muted". */
  untold: string[];
  /** Whatever else nobody should overlook, in sentences. */
  says: string[];
}

/** The list has a column for muted events, but what that says of one hasn't been seen. The one for articulations is only there after View > Articulation. */
const UNTOLD = ['whether notes in it are muted', 'whether notes in it have articulations'];

/** What lies on a track, from the first to the last. */
export async function lyingOn(ui: Listing, seen: Front, track: number, time: string): Promise<Lying[]> {
  const found = (await ui.regions(seen, track)).map((one) => ({ ...one, from: tickOf(placeOf(one.start), time), to: tickOf(placeOf(one.end), time) }));
  return found.sort((a, b) => a.from - b.from);
}

/** Reads these regions. `busy` tells why Logic must be left alone now. Throws rather than leave out a note. */
export async function notesOn({ ui, clock }: { ui: Listing; clock: Clock }, home: Front, regions: Lying[], time: string, busy: () => string | undefined, cancelled: AbortSignal): Promise<Listed> {
  /** What is in front, if we may go on. */
  const here = async (): Promise<Front> => {
    if (cancelled.aborted) throw new Error('The client has cancelled');
    const now = await ui.front();
    const why = busy() ?? notNow(now) ?? (sameProject(now, home) ? undefined : 'Another project is in front now');
    if (why) throw new Error(why);
    return now;
  };
  const picked = async () => (await ui.regions(await here())).filter(({ selected }) => selected);
  const only = (some: Region[], region: Lying) => some.length === 1 && sameRegion(some[0]!, region);
  /** What the list shows, or why that can't be told. */
  const shown = async (piece: EventPiece) => ui.events(await here(), piece).catch((error: Error) => error);
  /** Waits for it. If it doesn't come because somebody has, that is the reason. */
  const wait = async (ask: () => Promise<boolean>, otherwise: string): Promise<void> => {
    if (await until(clock, SELECTS_MS, cancelled, async () => (await ask()) || undefined)) return;
    await here();
    throw new Error(otherwise);
  };

  /**
   * The list follows the selection with a delay, and regions on two tracks can
   * have the same name and even the same notes. So first nothing is selected,
   * until the list has let go of whatever has this name. Only then what it
   * shows under it can be this region.
   */
  const select = async (region: Lying): Promise<void> => {
    const some = (await picked()).length > 0;
    // Also if none is seen to be selected: one that is scrolled out of the window may be, and the list would show both, or neither.
    await ui.menu(['Edit', 'Select', 'Deselect All'], await here()).catch((error: Error) => { if (some) throw error; });
    if (some) await wait(async () => !(await picked()).length, 'Logic was asked to select nothing, and there are still regions selected');
    let failed = 0;
    await wait(async () => {
      const list = await shown(GLANCE);
      // One look can fail while the old region is still there. What isn't a list of events fails every time.
      failed = list instanceof Error ? failed + 1 : 0;
      return list instanceof Error ? failed > 1 : list?.region !== region.name;
    }, `Nothing is selected, and the Event List still shows a region ${quoted(region.name, 60)}. So it can't be told whose notes these are`);
    await ui.choose(await here(), region);
    await wait(async () => only(await picked(), region), `Logic was asked to select the region ${quoted(region.name, 60)} and no other, and it can't be seen that it did`);
  };

  /** The rest of a long list, piece by piece. Each begins with the last row of the one before, so that it is seen to be the same list. */
  const goOn = async (list: EventList, region: Lying): Promise<EventList | Error> => {
    while (list.rows.length && list.rows.length < list.count) {
      if (!only(await picked(), region)) return new Error("while it was read, the region was moved, or isn't the one that is selected any more");
      const piece = { from: list.rows.length - 1, most: PIECE + 1 };
      let next = await shown(piece);
      if (next instanceof Error) next = await shown(piece); // one look can fail, and to begin anew takes long
      if (next instanceof Error) return next;
      if (!next || !goesOn(list, next)) return new Error('it changed while it was read');
      if (next.rows.length < 2) break; // Logic tells of no more
      list.rows.push(...next.rows.slice(1));
    }
    return list;
  };

  const listOf = async (region: Lying): Promise<EventList> => {
    let why = '', anew = false;
    for (const ms of LISTS) {
      await new Promise<void>((resolve) => clock.after(ms, resolve));
      let list = await shown({ from: 0, most: PIECE });
      if (list && !(list instanceof Error) && list.region === region.name && !list.hidden.includes('Notes') && list.rows.length < list.count) {
        list = await goOn(list, region);
        if (list instanceof Error && anew) throw new Error(`The Event List doesn't show the region ${quoted(region.name, 60)} as it should: ${list.message}`);
        anew = true;
      }
      if (list instanceof Error) why = list.message;
      else if (list?.hidden.includes('Notes')) throw new Error('Somebody has hidden the notes in Logic\'s Event List. The button "Notes" above the list shows them again');
      else {
        why = faultOf(list, region, time);
        if (!why) return list!;
      }
    }
    throw new Error(`The Event List doesn't show the region ${quoted(region.name, 60)} as it should: ${why}`);
  };

  const before = await ui.regions(home).catch(() => []);
  const { giveBack } = await openPane({ ui, clock }, home, 'List Editors', busy);
  const read: { region: Lying; list: EventList }[] = [];
  let failed: Error | undefined;
  let first: EventList | undefined;
  try {
    first = await until(clock, SELECTS_MS, cancelled, async () => (await ui.events(await here(), GLANCE)) ?? undefined);
    if (first && first.list !== 'Event') await ui.tab(await here(), 'Event');
    for (const region of regions) {
      await select(region);
      read.push({ region, list: await listOf(region) });
    }
  } catch (error) {
    failed = error as Error;
  }
  if (first?.list && first.list !== 'Event') await here().then((front) => ui.tab(front, first!.list)).catch(() => {}); // giveBack() tells if we may not
  const back = await giveBack();
  const last = read.at(-1)?.region;
  const theirs = last && await picked().then((now) => now.length > 0 && !only(now, last), () => false); // they have selected something else meanwhile
  const regionsSay = theirs || !before.length ? undefined : await regionsAgain(ui, here, before, () => new Promise<void>((resolve) => clock.after(SETTLES_MS, resolve)));
  const problem = [!back || back.endsWith(AS_BEFORE) ? '' : back, regionsSay].filter(Boolean).join(' ');
  if (failed) throw new Error([failed.message.replace(/\.?$/, '.'), problem].filter(Boolean).join(' '));
  const listed = gathered(read, time);
  return { ...listed, says: [...listed.says, problem].filter(Boolean) };
}

/** Whether this piece goes on where the rows end, in the same list. */
const goesOn = ({ rows, ...list }: EventList, { rows: [first], ...next }: EventList) => isDeepStrictEqual([list, rows.at(-1)], [next, first]);

/** Why this can't be the whole region. */
function faultOf(list: EventList | null, { name, from, to }: Lying, time: string): string {
  if (!list) return "it isn't open any more";
  if (list.list !== 'Event') return `the list ${quoted(list.list, 30)} is in front of it`;
  if (list.region !== name) return `it shows ${quoted(list.region, 60)}`;
  if (list.rows.length !== list.count) return `Logic counts ${list.count} events, and ${list.rows.length} of them can be seen`;
  if (!list.rows.length) return '';
  return list.rows.some(({ at }) => within(tickOf(at, time), from, to)) ? '' : 'none of its events lies within the region';
}

const within = (tick: number, from: number, to: number) => tick >= from && tick < to;

function gathered(read: { region: Lying; list: EventList }[], time: string): Listed {
  const track: MidiTrack = { notes: [], messages: [], channels: [] };
  const others = new Map<string, number>();
  const hidden = new Set<string>();
  let beyond = 0;
  const muted: number[] = []; // the bar of each
  const mute: (Note | Message)[] = [];
  for (const { region: { from, to }, list } of read) {
    for (const kind of list.hidden) hidden.add(kind);
    for (const row of list.rows) {
      const { kind, at, channel = 1, number = 0, value = 0, length, muted: silent } = row;
      const start = tickOf(at, time), [notes, messages] = [track.notes.length, track.messages.length];
      if (silent && within(start, from, to)) muted.push(at[0]!);
      if (!within(start, from, to)) beyond++; // a border was drawn in over it: it is still there, and silent [manual]
      else if (kind === 'Note') track.notes.push({ start, length: ticksIn(length!, time), pitch: number, velocity: value });
      else if (kind === 'Control') track.messages.push({ at: start, bytes: [0xb0, number, value] });
      else if (kind === 'Pitch Bend' && row.value !== undefined) track.messages.push({ at: start, bytes: [0xe0, number, value] });
      else others.set(kind, (others.get(kind) ?? 0) + 1);
      if (kind === 'Note' && !track.channels.includes(channel)) track.channels.push(channel);
      if (silent) mute.push(...track.notes.slice(notes), ...track.messages.slice(messages));
    }
  }
  track.notes.sort((a, b) => a.start - b.start);
  track.messages.sort((a, b) => a.at - b.at);
  const lost = muted.length ? [muted.length === 1 ? `1 muted event (bar ${muted[0]})` : `${muted.length} muted events (the first in bar ${Math.min(...muted)})`] : [];
  return {
    track, lost, mute,
    untold: muted.length ? UNTOLD.slice(1) : UNTOLD, // where one can be seen, the others can, too
    left: [...others].map(([kind, count]) => `${count} ${count === 1 ? 'event' : 'events'} of the kind ${quoted(kind, 40)}`),
    others: Object.fromEntries(others),
    hidden: [...hidden],
    beyond,
    says: [
      hidden.size ? `Somebody has hidden ${[...hidden].map((kind) => quoted(kind)).join(', ')} in Logic's Event List, so it can't be told whether there are any.` : '',
      ...lost.map((some) => `${some} ${muted.length === 1 ? 'is' : 'are'} in the text like all others, and Logic doesn't play ${muted.length === 1 ? 'it' : 'them'}. Written back, ${muted.length === 1 ? 'it' : 'they'} would sound.`),
      beyond ? `${beyond === 1 ? '1 event lies' : `${beyond} events lie`} beyond the borders of the region, where Logic doesn't play ${beyond === 1 ? 'it' : 'them'}. Not in the text.` : '',
    ].filter(Boolean),
  };
}

/** Bar, beat, division and tick, each from 1, out of "1 bar" or "3 bars 2 beats". What is 1 is left out there [measured]. */
export function placeOf(words: string): number[] {
  const units = ['bar', 'beat', 'division', 'tick'];
  const at = [NaN, 1, 1, 1];
  for (const [, count, unit] of words.matchAll(/(-?\d+) (bar|beat|division|tick)s?\b/g)) at[units.indexOf(unit!)] = Number(count);
  if (Number.isNaN(at[0])) throw new Error(`Logic says that a region begins or ends at ${quoted(words, 40)}, and I can't read that`);
  return at;
}

/** A tick of the song, from 0. */
export function tickOf([bar = 1, beat = 1, division = 1, tick = 1]: number[], time: string): number {
  return ticksIn([bar - 1, beat - 1, division - 1, tick - 1], time);
}

/** From bars, beats, divisions and ticks, each from 0. A number that is too high shows that Logic counts otherwise than we think. */
function ticksIn([bars = 0, beats = 0, divisions = 0, ticks = 0]: number[], time: string): number {
  const whole = meter(time);
  const beat = whole.bar / whole.beats;
  if (beats >= whole.beats) throw new Error(`Logic counts ${beats + 1} beats or more in a bar, and as far as I know the song is in ${time}`);
  if (divisions * DIVISION >= beat || ticks >= DIVISION) throw new Error("Logic's window doesn't count in sixteenths here, as it does in a new song, and nothing in it says in what");
  return bars * whole.bar + beats * beat + divisions * DIVISION + ticks;
}
