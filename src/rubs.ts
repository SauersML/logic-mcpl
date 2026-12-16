/**
 * Where two tracks hold notes a half step apart. Whoever writes a song from
 * here can't hear it, and a tune that leans on the wrong side of a chord looks
 * right in every single part. It is only ever told: sometimes it is meant.
 */
import type { Note, Track } from './logic.js';
import { pitchName } from './notes.js';
import { drums, home } from './print.js';
import { sameRegion } from './regions.js';
import { quoted } from './view.js';
import type { Events } from './weave.js';
import type { Region } from './wires.js';

/** Shorter than this it is a passing note. In ticks. */
const BEAT = 960;
/** A half step, also with one octave or two between. */
const RUBS = [1, 13, 25];
/** The most that is told, of pairs and of bars. */
const [PAIRS, BARS] = [3, 6];

/** The notes of one track, in ticks from bar 1 of the song. */
export interface Voice { name: string; notes: Note[] }
interface Tone { name: string; pitch: number }
export interface Rub { high: Tone; low: Tone; /** Where each begins. */ at: number[] }

/** In the order they come. Drums have no pitch that could rub. `about`: only what this one of the voices has to do with. */
export function rubs(voices: Voice[], about?: Voice): Rub[] {
  const all = voices.filter(({ name, notes }) => !drums(notes) && !/\b(?:drums?|kit|percussion)\b/i.test(name))
    .flatMap((voice) => voice.notes.map(({ start, length, pitch }) => ({ voice, name: voice.name, start, end: start + length, pitch })))
    .sort((one, other) => one.start - other.start);
  const found = new Map<string, Rub>();
  let held: typeof all = [];
  for (const note of all) {
    held = held.filter(({ end }) => end - note.start > BEAT);
    if (note.end - note.start <= BEAT) continue;
    for (const other of held) {
      if (other.voice === note.voice || !RUBS.includes(Math.abs(note.pitch - other.pitch)) || (about && other.voice !== about && note.voice !== about)) continue;
      const [high, low] = note.pitch > other.pitch ? [note, other] : [other, note];
      const key = JSON.stringify([high, low].map(({ voice, pitch }) => [voices.indexOf(voice), pitch]));
      const rub = found.get(key) ?? { high: { name: high.name, pitch: high.pitch }, low: { name: low.name, pitch: low.pitch }, at: [] };
      rub.at.push(note.start);
      found.set(key, rub);
    }
    held.push(note);
  }
  return [...found.values()];
}

/** One sentence, or nothing. `bar`: how long one is, in ticks. */
export function toldRubs(found: Rub[], bar: number, flats?: boolean): string {
  if (!found.length) return '';
  const tone = ({ name, pitch }: Tone) => `${quoted(name, 60)} ${pitchName(pitch, flats)}`;
  const pairs = found.slice(0, PAIRS).map(({ high, low, at }) => `${tone(high)} and ${tone(low)} in ${barsOf([...new Set(at.map((tick) => Math.floor(home(tick) / bar) + 1))])}`);
  const more = found.length - PAIRS;
  return `Half steps between two tracks, octaves aside, for more than a beat: ${pairs.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Fine if you mean it.`;
}

function barsOf(bars: number[]): string {
  const more = bars.length - BARS, all = bars.slice(0, BARS).map(String);
  if (more > 0) all.push(`${more} more`);
  return all.length === 1 ? `bar ${all[0]}` : `bars ${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}

/**
 * The parts that were written since this server started: the next one is
 * compared with them, and they tell whether a region is still as we left it. A
 * part counts for as long as a region with its name and its bars is in the song.
 */
export class Written {
  private parts: { region: Region; events: Events; mine: boolean }[] = [];

  /** Remembers this part, and says where it rubs. `song`: as it is now, with this region in it. `mine`: false if somebody else's notes are in it, too. */
  add(region: Region, events: Events, song: { tracks: Track[]; regions: Region[] }, bar: number, mine = true): string {
    const at = song.regions.findIndex((one) => sameRegion(one, region));
    this.follow(song.regions.filter((_, i) => i !== at));
    const elsewhere = this.parts.filter((part) => part.region.track !== region.track);
    this.parts.push({ region, events, mine });
    const [voice, ...rest] = [{ region, events }, ...elsewhere].map((part): Voice => ({ name: song.tracks.find(({ number }) => number === part.region.track)?.name ?? part.region.name, notes: part.events.notes }));
    return toldRubs(rubs([voice!, ...rest], voice), bar);
  }

  /** What we wrote into this region, if nobody else's notes were in it then. `regions`: all that are in the song. */
  of(region: Region, regions: Region[]): Events | undefined {
    this.follow(regions);
    return this.parts.find((one) => one.mine && sameRegion(one.region, region))?.events;
  }

  /** Two may be called the same and lie in the same bars. Tracks keep their order when others come in between, and if one has gone, nobody can tell which. */
  private follow(regions: Region[]): void {
    const inOrder = (one: Region, other: Region) => (one.track ?? 0) - (other.track ?? 0);
    this.parts = this.parts.flatMap((part) => {
      const twins = this.parts.filter((one) => alike(one.region, part.region)).sort((one, other) => inOrder(one.region, other.region));
      const there = regions.filter((one) => alike(one, part.region)).sort(inOrder);
      const now = twins.length === there.length ? there[twins.indexOf(part)] : undefined;
      return now ? [{ ...part, region: now }] : [];
    });
  }
}

const alike = (one: Region, other: Region) => one.name === other.name && one.start.trim() === other.start.trim() && one.end.trim() === other.end.trim();
