import type { PitchNote, PitchRegion, PitchTrack } from '../mac/pitch-data.js';
import type { Session } from '../logic.js';
import { pitchName } from '../notes.js';
import type { Tool } from '../server.js';
import { neverSaved } from '../songs.js';
import type { SongDisk } from '../songs.js';
import { barsIn } from '../timeline.js';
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
      const { regions, twins } = inFile(meant.name!, number, session(), file.tracks);
      const heard = regions.map((region) => ({ region, notes: region.notes.filter((note) => plays(region, note)).sort((a, b) => a.start - b.start) }))
        .filter(({ notes }) => notes.length).sort((a, b) => a.region.at - b.region.at);
      const count = (all: { notes: PitchNote[] }[]) => all.reduce((sum, { notes }) => sum + notes.length, 0);
      const [all, silent] = [count(heard), count(regions) - count(heard)];
      const end = [
        ...(silent ? [silent === 1 ? "1 outside its region, where nobody hears it, isn't counted." : `${silent} outside their regions, where nobody hears them, aren't counted.`] : []),
        ...(twins ? [twins] : []),
        `From the song's file, saved ${file.age} ago. What was changed since then isn't in it.`,
      ].join(' ');
      if (!all) return `${called} has no Flex Pitch notes. ${end}`;

      const { regionAt, noteAt, rate } = placer(file);
      const lines: string[] = [];
      let [told, there, moved] = [0, 0, 0];
      for (const { region, notes } of heard) {
        const from = regionAt(region);
        const chosen = notes.map((note) => ({ note, at: noteAt?.(region, note) })).filter(({ at }) => !asked || within(asked, (at ?? from).bar));
        there += chosen.length;
        moved += chosen.filter(({ note: { shift, other } }) => shift !== 0 || other).length;
        const shown = chosen.slice(0, MOST - told);
        told += shown.length;
        if (!shown.length) continue;
        lines.push('', `Region ${region.name === undefined ? '(its name can\'t be read)' : quoted(region.name, 60)}, from bar ${from.bar}, beat ${beatText(from.beat)}:`);
        lines.push(...shown.map(({ note, at }) => `${at ? `${at.bar} | ${beatText(at.beat)}` : (note.start / rate).toFixed(2)} | ${wordsFor(note)}`));
      }
      const which = asked ? ` in ${noteAt ? '' : 'regions that begin in '}${asked.from === asked.to ? `bar ${asked.from}` : `bars ${asked.from}-${asked.to}`}` : '';
      if (!there) return `${called} has no Flex Pitch notes${which}. In the whole song it has ${all}. ${end}`;
      return [
        `${called}: ${there} ${there === 1 ? 'note' : 'notes'} that Flex Pitch has found${which}, ${moved || 'none'} of them changed. ${noteAt ? 'Bar | beat' : 'Their bars are unknown, because the song changes its tempo. Seconds from the start of the region'} | what was sung, and what it was moved to.`,
        ...lines, '',
        ...(there > told ? [`${there - told} more aren't shown. Ask for them with bars.`] : []),
        end,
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
function inFile(name: string, number: number, { tracks, allTracksSeen }: Session, all: PitchTrack[]): PitchTrack & { twins?: string } {
  const same = (one: string | undefined) => one !== undefined && one.normalize('NFC').trim() === name.normalize('NFC').trim();
  const [here, there] = [tracks.filter((track) => same(track.name)), all.filter((track) => same(track.name))];
  const no = (why: string) => new Error(`${quoted(name, 60)} can't be told apart in the song's file: ${why}. Nothing was done.`);
  if (!there.length) throw new Error(`The song's file has no track called ${quoted(name, 60)}. If it is new or was renamed since the last save, the song has to be saved first. Nothing was done.`);
  if (there.length === 1 && here.length === 1) return there[0]!;
  if (!allTracksSeen) throw no(`${there.length} tracks in it have this name, and not all tracks in Logic have been seen`);
  if (there.length !== here.length) throw no(`${there.length} ${there.length === 1 ? 'track in it has' : 'tracks in it have'} this name, and ${here.length} in Logic`);
  const one = here.findIndex((track) => track.number === number);
  return { ...there[one]!, twins: `${there.length} tracks have this name; this is number ${one + 1} of them, counted from the top in Logic and in the file.` };
}

/** A recording goes on outside its region, and its notes stay in the file. Nobody hears those. */
const plays = (region: PitchRegion, { start, length }: PitchNote) => start + length > 0 && start < region.length;

const within = ({ from, to }: { from: number; to: number }, bar: number) => bar >= from && bar <= to;

/** "A3 -31 cents", and for one that was changed what it is now. */
function wordsFor({ sung, shift, other }: PitchNote): string {
  const now = shift === 0 ? '' : `, moved ${shift > 0 ? 'up' : 'down'} ${Math.abs(shift).toFixed(2)} to ${pitch(sung + shift)}`;
  return `${pitch(sung)}${now}${other ? `${now ? ', and' : ','} something else about it was changed` : ''}`;
}

function pitch(value: number): string {
  const nearest = Math.min(127, Math.max(0, Math.round(value))), cents = Math.round((value - nearest) * 100);
  return `${pitchName(nearest)}${cents === 0 ? '' : ` ${cents > 0 ? '+' : ''}${cents} cents`}`;
}

type Place = ReturnType<ReturnType<typeof barsIn>>;

/**
 * Where regions and their notes are. A recording counts in samples and the song
 * in ticks, so a note can only be placed while the song keeps one tempo:
 * whether a recording goes along with a change isn't known.
 */
function placer({ line: { tempos, times }, rate }: PitchFile): { regionAt(region: PitchRegion): Place; noteAt?: (region: PitchRegion, note: PitchNote) => Place; rate: number } {
  if (!tempos?.length || !times?.length || !rate) {
    const missing = [!tempos?.length && 'tempo', !times?.length && 'time signature', !rate && 'sample rate'].filter(Boolean).join(' and ');
    throw new Error(`Where the Flex Pitch notes are can't be told: the ${missing} can't be read from the song's file. Nothing was done.`);
  }
  const barAt = barsIn(times), { bpm } = tempos[0]!;
  return {
    rate, regionAt: ({ at }) => barAt(at),
    noteAt: tempos.every((one) => one.bpm === bpm) ? ({ at }, { start }) => barAt(Math.round(at + start / rate * bpm / 60 * QUARTER)) : undefined,
  };
}

/** Rounded down, or the end of a beat would be the next one. */
const beatText = (beat: number) => (Math.floor(beat * 100 + 1e-6) / 100).toFixed(2);
