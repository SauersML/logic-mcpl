import type { PitchNote, PitchRegion, PitchTrack } from '../mac/pitch-data.js';
import type { Session } from '../logic.js';
import { meter, pitchName } from '../notes.js';
import type { Tool } from '../server.js';
import { neverSaved } from '../songs.js';
import type { SongDisk } from '../songs.js';
import type { TimeLine } from '../timeline.js';
import { duration, findTrack, quoted } from '../view.js';
import type { UiWire } from '../wires.js';
import { rangeOf } from './read-part.js';

/** More than these are counted, not told one by one. */
const MOST = 200;
/** In ticks. */
const QUARTER = 960;

/** All of it from one reading of the file, so that it fits together. `rate` is missing if the song doesn't say it. */
export interface PitchFile { tracks: PitchTrack[]; line: TimeLine; rate?: number }

/** Where the notes come from. So tests need no disk. */
export interface PitchDisk extends SongDisk {
  /** Rejects, saying why, if they can't be read for certain. */
  pitchNotes(path: string): Promise<PitchFile>;
}

export const canReadPitches = (disk: (SongDisk & Partial<PitchDisk>) | undefined): disk is PitchDisk => disk?.pitchNotes !== undefined;

interface Args { track: number; name: string; bars?: string }

export function pitchNotesTool(ui: Pick<UiWire, 'front'>, session: () => Session, disk: PitchDisk): Tool {
  return {
    name: 'logic_pitch_notes',
    description: 'What was sung or played on an audio track, as the notes that Flex Pitch has found in its recordings: where each one is, its pitch with how many cents it is off, '
      + "how far somebody has moved it, and which ones were changed. It reads the song's file as it was last saved, so Logic may play meanwhile, and nothing in the song changes. "
      + "Notes are only there once Flex Pitch was on for that track. For a track with an instrument take logic_read_part.",
    effect: 'reads',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check' },
      bars: { type: 'string', minLength: 1, description: '"9-16", or "9" for one. All bars if left out' },
    },
    required: ['track', 'name'],
    run: async ({ track: number, name, bars }: Args) => {
      const meant = findTrack(session(), { number, name });
      const asked = bars === undefined ? undefined : rangeOf(bars);
      const called = `Track ${number} ${quoted(meant.name!, 60)}`;
      const file = await read(ui, disk);
      const { regions } = inFile(meant.name!, number, session(), file.tracks);
      const saved = `From the song's file, saved ${file.age} ago. What was changed since then isn't in it.`;
      const all = regions.flatMap((region) => region.notes.filter((note) => plays(region, note)));
      if (!all.length) return `${called} has no Flex Pitch notes. ${saved}`;

      const place = placer(file);
      const changed = ({ shift, other }: PitchNote) => shift !== 0 || other;
      const lines: string[] = [];
      let [told, there, moved] = [0, 0, 0];
      for (const region of [...regions].sort((a, b) => a.at - b.at)) {
        const notes = region.notes.filter((note) => plays(region, note)).sort((a, b) => a.start - b.start).map((note) => ({ note, at: place(region, note) }))
          .filter(({ at }) => !asked || (at.bar >= asked.from && at.bar <= asked.to));
        if (!notes.length) continue;
        there += notes.length;
        moved += notes.filter(({ note }) => changed(note)).length;
        const shown = notes.slice(0, MOST - told);
        told += shown.length;
        if (shown.length) lines.push('', `Region ${region.name === undefined ? '(its name can\'t be read)' : quoted(region.name, 60)}:`, ...shown.map(({ note, at }) => `${at.bar} | ${at.beat.toFixed(2)} | ${wordsFor(note)}`));
      }
      const which = asked ? ` in ${asked.from === asked.to ? `bar ${asked.from}` : `bars ${asked.from}-${asked.to}`}` : '';
      if (!there) return `${called} has no Flex Pitch notes${which}. In the whole song it has ${all.length}. ${saved}`;
      return [
        `${called}: ${there} ${there === 1 ? 'note' : 'notes'} that Flex Pitch has found${which}, ${moved || 'none'} of them changed. Bar | beat | what was sung, and what it was moved to.`,
        ...lines, '',
        ...(there > told ? [`${there - told} more aren't shown. Ask for them with bars.`] : []),
        saved,
      ].join('\n');
    },
  };
}

async function read(ui: Pick<UiWire, 'front'>, disk: PitchDisk): Promise<PitchFile & { age: string }> {
  const no = (why: string) => new Error(`The Flex Pitch notes stand in the song's file, and ${why}. Nothing was done.`);
  const front = await ui.front();
  if (neverSaved(front)) throw no('this song has never been saved under a name of its own');
  const path = front.project!.replace(/\/+$/, '');
  const before = await disk.times(path);
  if (!before?.written) throw no('nobody can tell when that was saved');
  const file = await disk.pitchNotes(path).catch((error: Error) => { throw no(error.message.replace(/\.$/, '')); });
  if ((await disk.times(path))?.written !== before.written) throw no('Logic was just writing it. Ask again');
  return { ...file, age: duration(Math.max(0, disk.now() - before.written)) };
}

/**
 * The file has tracks that Logic doesn't show, so its numbers aren't Logic's.
 * The name decides. Of several with this name, it is the one that comes as
 * late among them as in Logic.
 */
function inFile(name: string, number: number, { tracks, allTracksSeen }: Session, all: PitchTrack[]): PitchTrack {
  const same = (one: string | undefined) => one !== undefined && one.normalize('NFC').trim() === name.normalize('NFC').trim();
  const [here, there] = [tracks.filter((track) => same(track.name)), all.filter((track) => same(track.name))];
  const no = (why: string) => new Error(`${quoted(name, 60)} can't be told apart in the song's file: ${why}. Nothing was done.`);
  if (!there.length) throw new Error(`The song's file has no track called ${quoted(name, 60)}. If it is new or was renamed since the last save, the song has to be saved first. Nothing was done.`);
  if (there.length === 1 && here.length === 1) return there[0]!;
  if (!allTracksSeen) throw no(`${there.length} tracks in it have this name, and not all tracks in Logic have been seen`);
  if (there.length !== here.length) throw no(`${there.length} ${there.length === 1 ? 'track in it has' : 'tracks in it have'} this name, and ${here.length} in Logic`);
  return there[here.findIndex((track) => track.number === number)]!;
}

/** A recording goes on outside its region, and so do its notes. Nobody hears those. */
const plays = ({ begin, length }: PitchRegion, { start, length: long }: PitchNote) => start + long > begin && start < begin + length;

/** "A3 -31 cents", and for one that was changed what it is now. */
function wordsFor({ sung, shift, other }: PitchNote): string {
  const now = shift === 0 ? '' : `, moved ${shift > 0 ? 'up' : 'down'} ${Math.abs(shift).toFixed(2)} to ${pitch(sung + shift)}`;
  return `${pitch(sung)}${now}${other ? `${now ? ', and' : ','} something else about it was changed` : ''}`;
}

function pitch(value: number): string {
  const nearest = Math.min(127, Math.max(0, Math.round(value))), cents = Math.round((value - nearest) * 100);
  return `${pitchName(nearest)}${cents === 0 ? '' : ` ${cents > 0 ? '+' : ''}${cents} cents`}`;
}

/** Bar and beat of a note. A recording counts in samples and the song in ticks, so its tempos and time signatures have to be known. */
function placer({ line: { tempos, times }, rate }: PitchFile): (region: PitchRegion, note: PitchNote) => { bar: number; beat: number } {
  if (!tempos?.length || !times?.length || !rate) {
    const missing = [!tempos?.length && 'tempo', !times?.length && 'time signature', !rate && 'sample rate'].filter(Boolean).join(' and ');
    throw new Error(`Where the Flex Pitch notes are can't be told: the ${missing} can't be read from the song's file. Nothing was done.`);
  }
  /** Seconds from bar 1. The first tempo holds before it, too. */
  const steps = tempos.reduce<{ at: number; second: number; perTick: number }[]>((all, { at, bpm }) => {
    const last = all.at(-1);
    return [...all, { at, second: last ? last.second + (at - last.at) * last.perTick : at * 60 / bpm / QUARTER, perTick: 60 / bpm / QUARTER }];
  }, []);
  const secondAt = (tick: number) => { const step = steps.findLast(({ at }) => at <= tick) ?? steps[0]!; return step.second + (tick - step.at) * step.perTick; };
  const tickAt = (second: number) => { const step = steps.findLast((one) => one.second <= second) ?? steps[0]!; return step.at + (second - step.second) / step.perTick; };
  return ({ at, begin }, { start }) => {
    const tick = Math.round(tickAt(secondAt(at) + (start - begin) / rate));
    let [bars, from, now] = [0, 0, times[0]!.time];
    for (const next of times.slice(1)) {
      if (next.at > tick) break;
      bars += Math.round((next.at - from) / meter(now).bar);
      [from, now] = [next.at, next.time];
    }
    const { bar, beats } = meter(now), inside = tick - from;
    const beat = 1 + (((inside % bar) + bar) % bar) * beats / bar;
    return { bar: bars + Math.floor(inside / bar) + 1, beat: Math.floor(beat * 100) / 100 };
  };
}
