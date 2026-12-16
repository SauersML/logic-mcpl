/**
 * What is on a track, in a few lines. Every tool that has changed a track ends
 * its answer with this, so that an agent learns to read one picture and sees
 * at once what came of its step. logic_look shows the same.
 */
import { placeOf } from './event-list.js';
import type { Session, Track } from './logic.js';
import { pitchName } from './notes.js';
import { STILL } from './still.js';
import { nameOf, panned, quoted, volumeOf } from './view.js';
import type { Region, UiWire } from './wires.js';

/**
 * What a tool knows about a track because it has just read it in Logic, or
 * seen Logic confirm it. Never what it only asked for. A list without anything
 * in it means that it looked and there is none; leave out what it didn't look at.
 */
export interface Known {
  /** The instrument in its slot, and which of its settings. */
  sound?: { instrument: string; setting?: string };
  effects?: string[];
  /** Those on this track, from whoever has read them before Logic showed automation: after that it doesn't tell them. */
  regions?: Region[];
  /** `seen` says how far one could see, if not all of them may be there. */
  notes?: { from: number; to: number; count: number; low: string; high: string; seen?: string }[];
  /** `from` and `to` are bars, `low` and `high` have their units: "-20.0 dB". */
  lines?: { what: string; from: number; to: number; low: string; high: string }[];
}

/**
 * Looks at the track and says what is on it. It never rejects: if something
 * can't be seen, it says so, because the step before it has worked all the same.
 */
export type LookAt = (track: { number: number; name?: string }, known?: Known) => Promise<string>;

export function eyesOn(ui: UiWire | undefined, session: () => Session): LookAt {
  return async ({ number, name }, known = {}) => {
    const track = session().tracks.find((one) => one.number === number && (name === undefined || one.name === name)) ?? { number, name };
    const regions = known.regions ?? await regionsOn(ui, number);
    const notes = known.notes ?? await notesOn(ui, track, regions);
    return typeof notes === 'string' ? pictureOf(track, known, regions, notes) : pictureOf(track, { ...known, ...(notes && { notes }) }, regions);
  };
}

/** The notes of a track, if the piano roll happens to show them. Otherwise why not, or undefined if it can't be read here. It opens nothing. */
async function notesOn(ui: UiWire | undefined, track: Track, regions: Region[] | string): Promise<Known['notes'] | string> {
  if (!ui?.roll || typeof regions === 'string') return undefined;
  try {
    const roll = await ui.roll(await ui.front());
    if (!roll) return "the piano roll isn't open";
    // It names the track without its number, and two can share a name.
    if (!track.selected || roll.track !== track.name || !regions.some(({ name }) => name === roll.region)) return `the piano roll shows ${quoted(roll.region, 60)} on track ${quoted(roll.track, 60)}`;
    if (!roll.notes.length) return 'the piano roll shows none';
    const at = roll.notes.map((note) => Number(/^\s*(-?\d+) bars?\b/.exec(note.at)?.[1] ?? NaN));
    if (at.some(Number.isNaN)) return "the piano roll says their place in a way we don't know";
    const pitches = roll.notes.map(({ pitch }) => pitch);
    return [{
      from: Math.min(...at), to: Math.max(...at), count: at.length, low: pitchName(Math.min(...pitches)), high: pitchName(Math.max(...pitches)),
      seen: `in ${quoted(roll.region, 60)}, as far as the piano roll shows them`,
    }];
  } catch (error) {
    return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
  }
}

/** What can be seen of the regions, all or on one track, or why they can't be seen. */
export async function regionsOn(ui: UiWire | undefined, number?: number): Promise<Region[] | string> {
  if (!ui?.regions) return "regions can't be read here";
  try {
    const front = await ui.front();
    if (front.silent) return STILL;
    if (front.typing !== false) return front.typing ? 'someone is typing in Logic' : "it can't be seen whether someone is typing in Logic";
    if (front.dialog) return `Logic shows a dialog, ${quoted(front.dialog, 100)}`;
    return await ui.regions(front, number);
  } catch (error) {
    return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
  }
}

/** The most that is listed of one kind. */
const MOST = 6;

/** `noNotes` is why the notes weren't looked at, if there is more to say than that. */
export function pictureOf(track: Track, known: Known, regions: Region[] | string, noNotes?: string): string {
  const { pan, mute, solo, armed } = track, volume = volumeOf(track, 'about ', 'under ', 'over ');
  const strip = [
    volume !== undefined && `volume ${volume} dB`, pan !== undefined && `pan ${panned(pan)}`,
    mute && 'muted', solo && 'solo', armed && 'armed',
  ].filter(Boolean);
  const { sound, effects, notes, lines } = known;
  const instrument = sound ? `${quoted(sound.instrument, 60)}${sound.setting === undefined ? '' : ` with ${quoted(sound.setting, 60)}`}` : track.instrument && quoted(track.instrument, 60);
  const rows: [string, string | undefined][] = [
    ['sound', instrument || undefined],
    ['effects', listed(effects, (one) => quoted(one, 60))],
    ['regions', typeof regions === 'string' ? undefined : listed(regions, (one) => `${quoted(one.name, 60)} ${whereIs(one)}`)],
    ['notes', listed(notes, ({ from, to, count, low, high, seen }) => `${count} in ${bars(from, to)}${count === 0 ? '' : low === high ? `, all ${low}` : `, ${low} to ${high}`}${seen ? ` ${seen}` : ''}`)],
    ['lines', listed(lines, ({ what, from, to, low, high }) => `${what} in ${bars(from, to)}, ${low === high ? low : `${low} to ${high}`}`)],
  ];
  const unseen = rows.filter(([, said]) => said === undefined).map(([what]) => (what === 'regions' ? `regions (${regions as string})` : what === 'notes' && noNotes ? `notes (${noNotes})` : what));
  return [
    `Track ${track.number} ${nameOf(track)}${strip.length ? `: ${strip.join(', ')}` : ''}`,
    ...rows.flatMap(([what, said]) => (said === undefined ? [] : [`  ${what}: ${said}`])),
    ...(unseen.length ? [`  not looked at: ${unseen.join(', ')}`] : []),
  ].join('\n');
}

function listed<T>(all: T[] | undefined, say: (one: T) => string): string | undefined {
  if (!all) return undefined;
  const more = all.length - MOST;
  return [...all.slice(0, MOST).map(say), ...(more > 0 ? [`and ${more} more`] : [])].join('; ') || 'none';
}

const bars = (from: number, to: number) => (from === to ? `bar ${from}` : `bars ${from}-${to}`);

/** Logic's words for a place: "1 bar", or within one "130 bars 3 beats" [both measured]. That it says divisions and ticks the same way is a [guess]. */
const PLACE = /^\s*-?\d+ bars?(?:,? \d+ (?:beat|division|tick)s?)*\s*$/;

const isInside = ([, ...within]: number[]) => within.some((one) => one !== 1);

/**
 * The first and the last bar that a region touches. The end that Logic says is
 * where the next one could begin [measured], so "71 bars" means up to bar 70,
 * and "71 bars 2 beats" up to somewhere in bar 71.
 */
export function barsOf({ start, end }: Region): { from: number; to: number } | undefined {
  if (!PLACE.test(start) || !PLACE.test(end)) return undefined;
  const until = placeOf(end), from = placeOf(start)[0]!, to = until[0]! - (isInside(until) ? 0 : 1);
  return to >= from ? { from, to } : undefined;
}

/** In bars, or if it begins or ends within one, from place to place as Logic's display writes them. */
export function whereIs(region: Region): string {
  const seen = barsOf(region);
  if (!seen) return `from ${quoted(region.start, 40)} to ${quoted(region.end, 40)}`;
  const [start, end] = [placeOf(region.start), placeOf(region.end)];
  return isInside(start) || isInside(end) ? `from ${start.join(' ')} to ${end.join(' ')}` : bars(seen.from, seen.to);
}

/** Nobody has seen yet whether Logic tells of rows and regions that are scrolled away. */
const SIGHT = "What is scrolled out of Logic's window may be missing.";

/** Signs in one row of the map. */
const WIDEST = 64;

/** Every track with its regions along the song: "[" where one begins, "=" as long as it lasts, "." where there is none. */
export function mapOf(tracks: Track[], regions: Region[]): string {
  const placed = regions.flatMap((region) => {
    const seen = barsOf(region);
    return seen && region.track !== undefined ? [{ ...region, ...seen, track: region.track }] : [];
  });
  const other = regions.length - placed.length;
  const rest = other ? `${other === 1 ? 'One region is' : `${other} regions are`} not in the map, because Logic says ${other === 1 ? 'its place or its track' : 'their place or their track'} in a way we don't know.` : '';
  if (!placed.length) return [...tracks.map((track) => `${track.number} ${nameOf(track)}`), '', `${rest || 'No regions in sight.'} ${SIGHT}`].join('\n');
  const [first, last] = [Math.min(1, ...placed.map(({ from }) => from)), Math.max(...placed.map(({ to }) => to))];
  let step = 1;
  while ((last - first + 1) / step > WIDEST) step *= 2;
  const width = Math.ceil((last - first + 1) / step);
  const rows = tracks.map((track) => {
    const signs = Array.from({ length: width }, () => '.');
    const own = placed.filter((one) => one.track === track.number);
    for (const { from, to } of own) signs.fill('=', Math.floor((from - first) / step), Math.floor((to - first) / step) + 1);
    for (const { from } of own) signs[Math.floor((from - first) / step)] = '[';
    return [`${track.number} ${nameOf(track)}`, signs.join('')] as const;
  });
  const margin = Math.max(...rows.map(([name]) => [...name].length));
  let ruler = '';
  for (let sign = 0; sign < width; sign += 8) ruler = `${ruler.padEnd(sign)}${first + sign * step} `;
  return [
    `${''.padEnd(margin)}  ${ruler.trimEnd()}`,
    ...rows.map(([name, signs]) => `${name}${' '.repeat(margin - [...name].length)}  ${signs}`),
    '', `One sign is ${step === 1 ? 'a bar' : `${step} bars`}. A region begins at "["${placed.some(({ start, end }) => isInside(placeOf(start)) || isInside(placeOf(end))) ? ', and some begin or end inside a bar' : ''}. ${SIGHT}`,
    ...(rest ? [rest] : []),
  ].join('\n');
}
