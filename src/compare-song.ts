/**
 * Whether a whole Patina song stands in Logic as Patina meant it: the notes of
 * each track with its pedal and pitch wheel, and where its sound files lie.
 * Nothing in the song changes. It takes minutes, so what was compared is kept,
 * and a later call goes on from there.
 */
import { basename, extname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { linesOf, notesThere, placeOf } from './all-there.js';
import type { Found } from './all-there.js';
import { lyingOn } from './event-list.js';
import type { Listing } from './event-list.js';
import { takeTrack } from './midi-in.js';
import type { Taken } from './midi-in.js';
import { meter } from './notes.js';
import { isPlayed } from './patina-folder.js';
import type { PatinaSong, PatinaTrack, Printed } from './patina-folder.js';
import { midiAt } from './songs.js';
import { notNow, sameProject } from './tools/add-track.js';
import { duration, quoted } from './view.js';
import type { Clock, Front } from './wires.js';

export { canList as canCompare } from './event-list.js';

/** How long Logic takes to tell one event, and what each track takes besides, in ms. [guess] The first is measured as soon as a long track was read. */
const [EVENT_MS, TRACK_MS] = [50, 5000];
/** So many events say how long one takes. */
const ENOUGH = 200;
/** Minutes. What takes longer is only begun if whoever asks can wait. */
const LONG = 10;
/** Minutes. Hosts are asked to wait fifteen for one call. After this long no other track is begun. */
const MOST = 13;

/** A track of Patina's, and where it is in Logic. */
export interface Seated { track: PatinaTrack; number: number; name: string }

export interface SongComparer {
  /**
   * Compares the song in front, and tells in whole sentences what came out. It
   * doesn't throw. `busy` tells why Logic must be left alone now. Whoever calls
   * has made sure that automation isn't shown.
   */
  compare(front: Front, seats: Seated[], song: PatinaSong, busy: () => string | undefined, cancelled: AbortSignal, canWait?: boolean): Promise<string>;
  /** What was compared doesn't count any more: of this track, by its name in Patina, or of the whole song at this path. */
  forget(home: string, track?: string): void;
}

/** A track with notes, and what they should be, or why nobody knows. */
interface Part { name: string; number: number; meant: Taken['track'] | string; events: number }
interface Compared { at: number; meant: Part['meant']; found: Found[] }

export function songComparer({ ui, clock, midi = midiAt }: { ui: Listing; clock: Clock; midi?: (path: string) => Promise<Uint8Array> }): SongComparer {
  /** By the song's path, then by the track's name in Patina. */
  const kept = new Map<string, Map<string, Compared>>();
  let eventMs = EVENT_MS;

  const takes = ({ events }: Part) => TRACK_MS + events * eventMs;

  return {
    forget(home, track) {
      if (track === undefined) kept.delete(plain(home));
      else kept.get(plain(home))?.delete(track);
    },

    async compare(front, seats, song, busy, cancelled, canWait = false) {
      const called = quoted(song.name, 100), { time } = song.frame;
      let bytes: Uint8Array;
      try {
        bytes = await midi(song.midi);
      } catch (error) {
        return `${called} wasn't compared: its song.mid can't be read (${reasonOf(error)}). Nothing was changed.`;
      }
      const parts = seats.filter(({ track }) => isPlayed(track)).map(({ track: { name }, number }): Part => {
        const meant = meantIn(bytes, name);
        return { name, number, meant, events: typeof meant === 'string' ? 0 : meant.notes.length + meant.messages.length };
      });

      const home = plain(front.project ?? ''), before = kept.get(home) ?? new Map<string, Compared>();
      for (const { name, meant } of parts) if (!isDeepStrictEqual(before.get(name)?.meant, meant)) before.delete(name); // Patina has written the file anew
      const done = parts.some(({ name }) => !before.has(name)) ? before : new Map<string, Compared>(); // once all are compared, it begins anew
      kept.set(home, done);
      const earlier = parts.filter(({ name }) => done.has(name));
      // The notes of most tracks are there soon. The one with thousands of bends comes last: if it is cut off, the others are known.
      const waiting = parts.filter(({ name }) => !done.has(name)).sort((a, b) => a.events - b.events);
      const minutes = Math.round(waiting.reduce((sum, part) => sum + takes(part), 0) / 60_000);
      if (minutes > LONG && !canWait) {
        return `${called} wasn't compared yet: that takes about ${minutes} minutes, and nobody can use Logic all that time. It can be stopped at any point, and the next call goes on from there. If that is fine, call again with canWait: true. Nothing was changed.`;
      }

      /** Why we have to stop here. */
      const inTheWay = async (): Promise<string | undefined> => {
        if (cancelled.aborted) return 'the call was cancelled';
        try {
          const now = await ui.front();
          return notNow(now) ?? busy() ?? (sameProject(now, front) ? undefined : 'another project is in front now');
        } catch (error) {
          return reasonOf(error);
        }
      };

      const failed = new Map<string, Found[]>(), began = clock.now();
      let stopped: string | undefined, read = 0;
      for (const part of waiting) {
        const start = clock.now(), { name, number, meant, events } = part;
        stopped = await inTheWay() ?? (read && start - began + takes(part) > MOST * 60_000 ? `one call shouldn't take longer than about ${MOST} minutes` : undefined);
        if (stopped) break;
        const found = typeof meant === 'string' ? [{ what: 'notes', is: 'unknown' as const, says: meant }] : await notesThere({ ui, clock }, front, number, meant, time, busy, cancelled);
        read++;
        if (found[0]!.is !== 'unknown') {
          done.set(name, { at: clock.now(), meant, found });
          if (events >= ENOUGH) eventMs = (clock.now() - start) / events;
        } else {
          stopped = await inTheWay(); // then that is why it couldn't be read
          if (stopped) break;
          failed.set(name, found);
        }
      }

      const files: Sound[] = [];
      for (const { track, number } of seats) {
        if (isPlayed(track)) continue;
        stopped ??= await inTheWay();
        files.push(stopped ? { name: track.name, is: 'left', says: '' } : { name: track.name, ...await fileThere(front, track, number, song) });
      }

      const foundOf = (name: string) => done.get(name)?.found ?? failed.get(name);
      const all = [...parts.map(({ name }) => ({ name, is: verdict(foundOf(name)) })), ...files];
      const those = (is: Verdict) => all.filter((one) => one.is === is).map(({ name }) => quoted(name, 60)).join(', ');
      const say = (is: Verdict, words: string) => (those(is) ? `; ${words}: ${those(is)}` : '');
      const lines = linesOf(parts.flatMap(({ name }): [string, Found[]][] => (foundOf(name) ? [[name, foundOf(name)!]] : [])));
      return [
        `${called} in Logic, compared with what Patina meant: ${all.filter(({ is }) => is === 'right').length} of ${all.length} ${all.length === 1 ? 'track' : 'tracks'} as meant${say('different', 'different')}${say('unknown', "can't be told")}${say('left', 'not compared yet')}.`,
        ...(stopped ? [`It stopped there: ${stopped}. The tracks with the fewest events come first. Call this again, and it goes on from there.`] : []),
        '',
        ...(lines ? [lines] : []),
        ...files.filter(({ says }) => says).map(({ name, says }) => `${quoted(name, 60)}: ${says}.`),
        ...(earlier.length ? [`From an earlier call: ${earlier.map(({ name }) => `${quoted(name, 60)} (${duration(clock.now() - done.get(name)!.at)} ago)`).join(', ')}. ${earlier.length === 1 ? 'It was' : 'They were'} not looked at again.`] : []),
        '',
        `Not compared: ${files.length ? 'what is in the sound files, ' : ''}how knobs, faders and pans stand and move, and the sounds of the plug-ins. Nothing in the song was changed${read ? '; another region may be selected now' : ''}. Nobody has listened.`,
      ].join('\n');
    },
  };

  /** Whether the region of a sound file is there, and from where to where. What is in it nobody can see. */
  async function fileThere(front: Front, { title, audio }: Printed, number: number, { frame: { time }, bars }: PatinaSong): Promise<Omit<Sound, 'name'>> {
    const titles = [title, basename(audio, extname(audio))]; // the second if a person has brought it in by hand
    try {
      const mine = (await lyingOn(ui, front, number, time)).filter(({ name }) => titles.includes(name));
      if (mine.length !== 1) return { is: 'different', says: mine.length ? `its sound file lies on track ${number} ${mine.length} times` : `its sound file isn't on track ${number}` };
      const { from, to } = mine[0]!, end = bars * meter(time).bar;
      const ends = `ends at ${placeOf(to, time)}, ${to === end ? "as Patina's song does" : `and Patina's song at ${placeOf(end, time)}`}`;
      return from ? { is: 'different', says: `its sound file begins at ${placeOf(from, time)}, not at bar 1, and ${ends}` } : { is: 'right', says: `its sound file begins at bar 1 and ${ends}` };
    } catch (error) {
      return { is: 'unknown', says: `its sound file can't be found (${reasonOf(error)})` };
    }
  }
}

type Verdict = 'right' | 'different' | 'unknown' | 'left';
/** The track of a sound file. */
interface Sound { name: string; is: Verdict; says: string }

function verdict(found: Found[] | undefined): Verdict {
  if (!found) return 'left';
  if (found.some(({ is }) => is === 'different')) return 'different';
  return found.some(({ is }) => is === 'unknown') ? 'unknown' : 'right';
}

/** The notes of this track in Patina's file, or why there are none. */
function meantIn(bytes: Uint8Array, name: string): Taken['track'] | string {
  try {
    return takeTrack(bytes, name).track;
  } catch (error) {
    return reasonOf(error);
  }
}

const plain = (path: string) => path.replace(/\/+$/, '').normalize('NFC');
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
