/**
 * What can be done with a saved song without Logic: read it, copy it, compare
 * two. No window comes up, and it doesn't matter what Logic does meanwhile.
 */
import { basename } from 'node:path';
import { rangeOf } from '../bars.js';
import type { MidiTrack } from '../midiread.js';
import { heardIn, textOf } from '../print.js';
import type { Tool } from '../server.js';
import { absentText, differenceText, leftOut, placer, stretches, trackLine, trackText } from '../song-files.js';
import type { SavedSong, SavedTrack, SongFiles } from '../song-files.js';
import { songPath } from '../songs.js';
import { timeLineText } from '../timeline.js';
import type { TimeLine } from '../timeline.js';
import { duration, quoted } from '../view.js';
import { reasonOf } from './bounce.js';
import type { Shelf } from './new-song.js';

/** More bars than this are too much to read at once. */
const MANY = 64;
/** What a live take is off by, in ticks, as in logic_read_part. */
const JITTER = 12;
/** So many differences are told one by one. */
const MOST = 60;

interface Around { folder: string; files: SongFiles; shelf: Pick<Shelf, 'times' | 'timeLine' | 'now'> }

const SONG = (folder: string) => ({ type: 'string' as const, minLength: 1, description: `The name of a song in ${folder}, or the whole path of one that lies elsewhere` });
const nothing = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was changed.`); };

export function songTools(around: Around): Tool[] {
  return [readTool(around), copyTool(around), compareTool(around)];
}

function readTool({ folder, files, shelf }: Around): Tool {
  return {
    name: 'logic_read_song',
    description: 'Read a saved song from its file, without Logic: tracks with fader, pan, instrument, effects and sends, what is automated, where the regions are, tempo, time signature and markers, and which of its plug-ins this Mac doesn\'t have. '
      + 'With track, all of one track, with the values of its effects, and with bars its notes too, as the text that logic_write_part takes. What was changed since the song was saved isn\'t in it. Nothing in Logic moves.',
    effect: 'reads',
    args: {
      song: SONG(folder),
      track: { type: 'integer', minimum: 1, description: "Only this track, by its number in Logic's list" },
      bars: { type: 'string', minLength: 1, description: `The notes of these bars of the track, "9-16", or "9" for one. At most ${MANY}` },
      round: { type: 'integer', minimum: 0, maximum: 240, description: `A note up to so many ticks off its cell is shown on it. ${JITTER} if left out` },
    },
    required: ['song'],
    run: async ({ song, track, bars, round = JITTER }: { song: string; track?: number; bars?: string; round?: number }) => {
      if (bars !== undefined && track === undefined) nothing(new Error('bars needs a track'));
      const range = bars === undefined ? undefined : rangeOf(bars);
      if (range && range.to - range.from >= MANY) nothing(new Error(`That is ${range.to - range.from + 1} bars, and ${MANY} is the most at once`));
      const { path, called, saved, line, age } = await load({ folder, files, shelf }, song).catch(nothing);
      const place = placer(line), head = `${called}, as ${saved.savedBy} saved it${age}.`;
      if (track === undefined) return [head, timeLineText(line), '', `${saved.tracks.length} tracks:`, ...overview(saved, place)].join('\n');
      const one = saved.tracks[track - 1] ?? nothing(new Error(`${quoted(basename(path), 100)} has only ${saved.tracks.length} tracks`));
      return [head, trackText(one, place), ...(range ? ['', ...notesOf(one, line, range, round)] : one.regions?.some(({ notes }) => notes?.length) ? ['bars shows its notes.'] : [])].join('\n');
    },
  };
}

function overview({ tracks, others, unknown, absent, wrong }: SavedSong, place: (at: number) => string): string[] {
  return [
    ...tracks.map((one) => trackLine(one, place)),
    ...(others.length ? ['', 'Strips without a track:', ...others.map((one) => trackLine(one, place))] : []),
    ...(absent.length ? ['', absentText(absent)!] : []),
    ...(wrong ? ['', `${wrong}.`] : []),
    ...(unknown.length ? ['', `Couldn't be read: ${unknown.join(', ')}.`] : []),
    '', 'Not in here, because nobody can read it yet: solo, which regions are muted or looped, and stacks.',
  ];
}

function notesOf({ regions = [] }: SavedTrack, line: TimeLine, { from, to }: { from: number; to: number }, round: number): string[] {
  /** What sounds: Logic plays nothing outside a region's borders. */
  const heard: Pick<MidiTrack, 'notes' | 'messages'> = { notes: [], messages: [] };
  const onGrid: typeof heard = { notes: [], messages: [] };
  let outside = 0, moved = 0;
  for (const { at, ticks = 0, notes = [], quantised, messages = [] } of regions) {
    for (const [start, pitch, velocity, length] of notes) {
      if (start < 0 || start >= ticks) outside++;
      else for (const goal of quantised ? [heard, onGrid] : [heard]) goal.notes.push({ start: at + start, pitch, velocity, length });
    }
    for (const [when, ...bytes] of messages) if (when >= 0 && when < ticks) heard.messages.push({ at: at + when, bytes });
  }
  heard.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  heard.messages.sort((a, b) => a.at - b.at);
  const said: string[] = [];
  for (const { at, ...frame } of stretches(line, from, to)) {
    const part = heardIn(heard, at, frame);
    const { text, about, left, moved: near } = textOf(part, {}, round);
    moved += heardIn(onGrid, at, frame).notes.length;
    if (!part.notes.length) said.push(`No notes in ${frame.bars === 1 ? `bar ${frame.from}` : `bars ${frame.from}-${frame.from + frame.bars - 1}`}.`);
    else said.push(`In ${frame.time}:`, text);
    if (about.length) said.push(`- Only nearly so: ${about.join(', ')}.`);
    said.push(...left.map((what) => `- Not in the text: ${what}.`));
    if (near) said.push(`- ${near} ${near === 1 ? 'note is' : 'notes are'} shown on the beat and a little off it. round: 0 shows how much.`);
  }
  if (moved) said.push(`- ${moved} of these notes ${moved === 1 ? 'is' : 'are'} in a region that Logic quantises. They stand here as they were played. Logic sounds them on its grid, probably sixteenths, and that can't be read for certain yet.`);
  if (outside) said.push(`- ${outside} ${outside === 1 ? 'note lies' : 'notes lie'} outside the borders of a region, where Logic doesn't play ${outside === 1 ? 'it' : 'them'}, and ${outside === 1 ? "isn't" : "aren't"} in the text.`);
  return said;
}

function copyTool({ folder, files, shelf }: Around): Tool {
  return {
    name: 'logic_copy',
    description: 'Make a copy of a saved song, beside it, to try things in. The song itself stays as it is, and so does all else that is there. '
      + 'The copy has what was saved: what was changed since then isn\'t in it, nor an autosave of Logic. Input Monitoring is switched off on all its tracks, so that no microphone is heard, or the answer says why not. It isn\'t opened; logic_open_song does that. Before that, logic_set_track, logic_automate and logic_region can change it with song, without Logic.',
    effect: 'reads', // nothing in Logic, so it need not wait for it
    args: {
      song: SONG(folder),
      name: { type: 'string', minLength: 1, maxLength: 100, description: 'What the copy is called, "Night Bus with strings". If left out, "(copy)" stands behind the song\'s name' },
    },
    required: ['song'],
    run: async ({ song, name }: { song: string; name?: string }) => {
      const path = songPath(folder, song);
      const times = await shelf.times(path).catch(nothing);
      const made = await files.copy(path, name?.trim()).catch((error: unknown) => { throw new Error(`${reasonOf(error)}.`); });
      const { copy, tracks, savedBy, canChange } = made;
      return `${quoted(basename(copy, '.logicx'), 100)} is a copy of ${quoted(basename(path, '.logicx'), 100)}${times?.written ? `, as it was saved ${duration(Math.max(0, shelf.now() - times.written))} ago` : ''}. It lies at ${copy} and has ${tracks} tracks.`
        + leftOut(made)
        + (canChange ? '' : ` It can be opened in Logic and read here. It can't be changed without Logic, because ${savedBy} has saved it, and nobody has seen that work yet.`);
    },
  };
}

function compareTool({ folder, files, shelf }: Around): Tool {
  return {
    name: 'logic_compare',
    description: 'Compare two saved songs, such as a song and a copy of it, without Logic: tracks that came or went, names, faders, pan, mute, effects and their values, sends, automation and regions. '
      + 'Only for two that come from the same song: tracks are known by what Logic calls them inside, not by their names.',
    effect: 'reads',
    args: { song: SONG(folder), with: { type: 'string', minLength: 1, description: 'The other one, the later of the two' } },
    required: ['song', 'with'],
    run: async ({ song, with: later }: { song: string; with: string }) => {
      const [one, other] = [song, later].map((name) => songPath(folder, name)) as [string, string];
      if (one === other) nothing(new Error('These are the same song'));
      const { differs, unknown } = await files.compare(one, other).catch(nothing);
      const place = placer(await shelf.timeLine!(other).catch(() => ({})));
      const names = `${quoted(basename(one, '.logicx'), 100)} and ${quoted(basename(other, '.logicx'), 100)}`;
      return [
        differs.length ? `${differs.length} ${differs.length === 1 ? 'thing differs' : 'things differ'} between ${names}, first the one, then the other:` : `${names} have the same tracks, levels, effects, sends, automation and regions.`,
        ...differs.slice(0, MOST).map((what) => `- ${differenceText(what, place)}`),
        ...(differs.length > MOST ? [`- and ${differs.length - MOST} more`] : []),
        ...(unknown.length ? [`Couldn't be read, so not compared: ${unknown.join(', ')}.`] : []),
        'Not compared: tempo, markers and solo.',
      ].join('\n');
    },
  };
}

async function load({ folder, files, shelf }: Around, song: string) {
  const path = songPath(folder, song);
  const [saved, line, times] = await Promise.all([files.read(path), shelf.timeLine!(path).catch((): TimeLine => ({})), shelf.times(path)]);
  return { path, saved, line, called: quoted(basename(path, '.logicx'), 100), age: times?.written ? ` ${duration(Math.max(0, shelf.now() - times.written))} ago` : '' };
}
