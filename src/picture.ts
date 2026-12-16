/**
 * What is on a track, in a few lines. Every tool that has changed a track ends
 * its answer with this, so that an agent learns to read one picture and sees
 * at once what came of its step. logic_look shows the same.
 */
import type { Session, Track } from './logic.js';
import { decibels, nameOf, panned, quoted } from './view.js';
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
  notes?: { from: number; to: number; count: number; low: string; high: string }[];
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
    return pictureOf(track, known, await regionsOn(ui, number));
  };
}

/** What can be seen of the regions, all or on one track, or why they can't be seen. */
export async function regionsOn(ui: UiWire | undefined, number?: number): Promise<Region[] | string> {
  if (!ui?.regions) return "regions can't be read here";
  try {
    const front = await ui.front();
    if (front.typing !== false) return front.typing ? 'someone is typing in Logic' : "it can't be seen whether someone is typing in Logic";
    if (front.dialog) return `Logic shows a dialog, ${quoted(front.dialog, 100)}`;
    const all = await ui.regions(front);
    if (number === undefined) return all;
    // One that doesn't say where it belongs could be on this track.
    return all.some(({ track }) => track === undefined) ? "Logic doesn't say for each region which track it is on" : all.filter(({ track }) => track === number);
  } catch (error) {
    return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
  }
}

/** The most that is listed of one kind. */
const MOST = 6;

export function pictureOf(track: Track, known: Known, regions: Region[] | string): string {
  const { volumeDb, pan, mute, solo, armed } = track;
  const strip = [
    volumeDb !== undefined && `volume ${decibels(volumeDb)} dB`, pan !== undefined && `pan ${panned(pan)}`,
    mute && 'muted', solo && 'solo', armed && 'armed',
  ].filter(Boolean);
  const { sound, effects, notes, lines } = known;
  const instrument = sound ? `${quoted(sound.instrument, 60)}${sound.setting === undefined ? '' : ` with ${quoted(sound.setting, 60)}`}` : track.instrument && quoted(track.instrument, 60);
  const rows: [string, string | undefined][] = [
    ['sound', instrument || undefined],
    ['effects', listed(effects, (one) => quoted(one, 60))],
    ['regions', typeof regions === 'string' ? undefined : listed(regions, (one) => `${quoted(one.name, 60)} ${whereIs(one)}`)],
    ['notes', listed(notes, ({ from, to, count, low, high }) => `${count} in ${bars(from, to)}${count === 0 ? '' : low === high ? `, all ${low}` : `, ${low} to ${high}`}`)],
    ['lines', listed(lines, ({ what, from, to, low, high }) => `${what} in ${bars(from, to)}, ${low === high ? low : `${low} to ${high}`}`)],
  ];
  const unseen = rows.filter(([, said]) => said === undefined).map(([what]) => (what === 'regions' ? `regions (${regions as string})` : what));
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

/**
 * The first and the last bar that a region touches. Logic says "1 bar" and
 * "71 bars", and the second is where the next one could begin [measured]. What
 * it says of a place within a bar, nobody has seen: undefined then.
 */
export function barsOf({ start, end }: Region): { from: number; to: number } | undefined {
  const [from, next] = [start, end].map((place) => Number(/^\s*(-?\d+) bars?\s*$/.exec(place)?.[1] ?? NaN)) as [number, number];
  return next > from ? { from, to: next - 1 } : undefined;
}

export function whereIs(region: Region): string {
  const seen = barsOf(region);
  return seen ? bars(seen.from, seen.to) : `from ${quoted(region.start, 40)} to ${quoted(region.end, 40)}`;
}

/** Signs in one row of the map. */
const WIDEST = 64;

/** Every track with its regions along the song: "[" where one begins, "=" as long as it lasts, "." where there is none. */
export function mapOf(tracks: Track[], regions: Region[]): string {
  const placed = regions.flatMap((region) => {
    const seen = barsOf(region);
    return seen && region.track !== undefined ? [{ ...seen, track: region.track }] : [];
  });
  const other = regions.length - placed.length;
  const rest = other ? `${other === 1 ? 'One region is' : `${other} regions are`} not in the map, because Logic says their place in a way we don't know.` : '';
  if (!placed.length) return [...tracks.map((track) => `${track.number} ${nameOf(track)}`), '', rest || 'There are no regions.'].join('\n');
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
    '', `One sign is ${step === 1 ? 'a bar' : `${step} bars`}. A region begins at "[".`,
    ...(rest ? [rest] : []),
  ].join('\n');
}
