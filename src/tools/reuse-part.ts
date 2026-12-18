/**
 * A part that is in a song already, once more somewhere else. It comes out of
 * the song's file, where every note is to the tick, and goes in like any part
 * that an agent has written.
 */
import { rangeOf, rangeText } from '../bars.js';
import { aboutMoves, whatOf } from '../midi-in.js';
import { eventsOf, fileOf } from '../midifile.js';
import { meter } from '../notes.js';
import { GRIDS, again, changed } from '../reuse.js';
import type { Otherwise } from '../reuse.js';
import type { Tool } from '../server.js';
import { heardOf, stretches } from '../song-files.js';
import type { SongFiles } from '../song-files.js';
import { neverSaved, songPath } from '../songs.js';
import { duration, quoted } from '../view.js';
import type { Front } from '../wires.js';
import type { Shelf } from './new-song.js';
import { placeScore, reasonOf } from './place-part.js';
import type { Goal, Placing, Score } from './place-part.js';
import { canReplace, replaceBars } from './replace.js';
import { layer } from './write-part.js';

interface Asked extends Otherwise {
  track: number;
  name: string;
  bars: string;
  to?: number;
  times?: number;
  toTrack?: number;
  toName?: string;
  onTop?: boolean;
  song?: string;
  asSaved?: boolean;
  theirs?: boolean;
}

interface Sources { folder: string; files: Pick<SongFiles, 'read'>; shelf: Pick<Shelf, 'timeLine' | 'times' | 'now'>; /** Whether Logic shows something unsaved. Undefined if we don't know. */ unsaved(): boolean | undefined }

const STRENGTH = 'strength says how far tighten goes, so it needs tighten';
/** More bars than this in one region are a slip. */
const MANY = 512;

export function reusePartTool(placing: Placing, { folder, files, shelf, unsaved }: Sources): Tool {
  const layers = layer(placing), { ui } = placing;
  const swapping = canReplace(ui) ? { ...placing, ui } : undefined;

  /** Undefined if it hasn't one yet. */
  const lineOf = async (front: Front) => (neverSaved(front) ? undefined : shelf.timeLine!(front.project!.replace(/\/$/, '')));

  const inPlace = async ({ track, name, bars, times, onTop, asSaved, theirs, strength, tighten, ...rest }: Asked, cancelled: AbortSignal): Promise<string> => {
    const otherwise = { strength, tighten, ...rest };
    if (times !== undefined || onTop || asSaved) throw new Error('Without to or toTrack the part is changed where it is, and then times, onTop and asSaved mean nothing. Nothing was done.');
    if (strength !== undefined && tighten === undefined) throw new Error(`${STRENGTH}. Nothing was done.`);
    const [first, ...more] = (await lineOf(await ui.front()).catch(() => undefined))?.times ?? [];
    return layers.aside.during(() => replaceBars({ part: (notes, over) => changed(notes, over, otherwise, true).notes, bars, number: track, name, theirs, time: more.length ? undefined : first?.time }, swapping!, layers.aside, layers.running, cancelled));
  };

  const taken = async ({ track, name, bars, to, times = 1, toTrack, toName, song, asSaved, onTop, theirs, ...otherwise }: Asked): Promise<{ score: Score; called: string; goal: Goal }> => {
    if ((toTrack === undefined) !== (toName === undefined)) throw new Error('toTrack and toName go together: the number, and the name as a check');
    if (song !== undefined && toTrack === undefined) throw new Error('For a part out of another song, say with toTrack and toName where it should go in this one');
    if (otherwise.strength !== undefined && otherwise.tighten === undefined) throw new Error(STRENGTH);
    if (theirs !== undefined) throw new Error('theirs is for a part that is changed where it is');
    const range = rangeOf(bars), count = range.to - range.from + 1;
    if (to === undefined && toTrack === undefined) throw new Error(`Say where ${rangeText(range)} should come again: to is the bar, toTrack and toName are another track${swapping ? '' : ". Notes can't be changed where they are from here yet"}`);
    if (count * times > MANY) throw new Error(`That would be ${count * times} bars`);

    const front = await placing.ui.front();
    if (song === undefined && neverSaved(front)) throw new Error('A part is taken from the song\'s file, and this song has never been saved');
    if (song === undefined && !asSaved && unsaved()) throw new Error('A part is taken from the song\'s file, and something in the song isn\'t saved yet. Save it first, with logic_save or in Logic. Or call again with asSaved: true, if these bars are as they were when it was saved');
    const path = song === undefined ? front.project!.replace(/\/$/, '') : songPath(folder, song);
    const [saved, line, when] = await Promise.all([files.read(path), shelf.timeLine!(path), shelf.times(path)]);
    const source = saved.tracks[track - 1];
    if (source?.name !== name) throw new Error(`In the song's file, track ${track} ${source ? `is called ${quoted(source.name ?? '?', 60)}` : "isn't there"}, not ${quoted(name, 60)}`);

    const [piece, ...more] = stretches(line, range.from, range.to), first = to ?? range.from;
    const here = song === undefined ? line : await lineOf(front), known = placing.time?.();
    if (!here && !known) throw new Error("Logic hasn't told which time signature this song has, and it has no file yet that does");
    const there = here ? stretches(here, first, first + count * times - 1).map(({ time }) => time) : [known!];
    if (more.length || there.some((time) => time !== piece!.time)) throw new Error(`The time signature isn't the same everywhere: ${rangeText(range)} ${count === 1 ? 'is' : 'are'} in ${[piece!, ...more].map(({ time }) => time).join(', then ')}, and where it should go it is ${there.join(', then ')}`);

    const { bar } = meter(piece!.time), [start, end] = [piece!.at, piece!.at + count * bar];
    const under = (source.regions ?? []).filter(({ at, ticks = 0 }) => at < end && at + ticks > start);
    const { notes, messages, early, cut } = again(heardOf(under), start, end, times, otherwise);
    if (!notes.length) throw new Error(`No notes begin on track ${track} ${quoted(name, 60)} in ${rangeText(range)}`);
    const others = Object.entries(under.reduce<Record<string, number>>((all, { others = {} }) => { for (const [what, n] of Object.entries(others)) all[what] = (all[what] ?? 0) + n; return all; }, {}));
    const many = (n: number) => (n === 1 ? '1 note' : `${n} notes`);
    return {
      goal: { number: toTrack ?? track, name: toName ?? name, onTop },
      called: new Set(under.map((one) => one.name)).size === 1 && under[0]!.name.trim() ? under[0]!.name : name,
      score: {
        from: first, bars: count * times, bar, notes: notes.length, moves: [...new Set(messages.map(whatOf))],
        file: (title) => fileOf({ name: title, events: eventsOf(notes, messages, count * times * bar), end: count * times * bar }),
        remarks: [
          `Taken from ${rangeText(range)} of track ${track} ${quoted(name, 60)}${song === undefined ? '' : ` in ${quoted(song, 100)}`}, as ${when?.written ? `it was saved ${duration(Math.max(0, shelf.now() - when.written))} ago` : 'it was saved'}. Whether Logic transposes, loops or mutes that region can't be seen in the file.`,
          ...(early ? [`${many(early)} came a little before the first bar line, and ${early === 1 ? 'begins' : 'begin'} on it here.`] : []),
          ...(cut ? [`${many(cut)} would ring on over the last bar, and ${cut === 1 ? 'stops' : 'stop'} there.`] : []),
          ...(under.some(({ quantised }) => quantised) && otherwise.tighten === undefined ? ['Logic quantizes that region while it plays, and here the notes are as they were played. tighten puts them on the grid.'] : []),
          ...(others.length ? [`Left behind, because nobody can read it yet: ${others.map(([what, n]) => `${n} x ${what}`).join(', ')}.`] : []),
          ...aboutMoves(messages),
        ],
      },
    };
  };

  return {
    name: 'logic_reuse_part',
    description: 'Use some bars of a part again: in later bars, on another track, or out of another song, without writing the notes once more. Every note, velocity, pedal and bend comes along, to the tick. '
      + 'They can come higher or lower, louder or softer, tighter on the beat or looser, and several times in a row. It is a new region that the person can open in the Piano Roll. The part it comes from stays as it is. '
      + (swapping ? 'Without to and toTrack nothing comes again: then the notes are changed right where they are, as Logic has them now, and all else in that region stays. ' : '')
      + 'It is read from the song\'s saved file, so save the song first if something in it is new.',
    effect: 'edits',
    busy: 'Logic is taking in a part',
    args: {
      track: { type: 'integer', minimum: 1, description: 'The track it is on' },
      name: { type: 'string', minLength: 1, description: 'The name of that track, as a check' },
      bars: { type: 'string', minLength: 1, description: 'The bars to take, "9-16", or "9" for one' },
      to: { type: 'integer', minimum: 1, description: 'The bar where it begins again. Left out, it goes to the same bars of another track' },
      times: { type: 'integer', minimum: 1, maximum: 64, description: 'So many times in a row, as one region. Once if left out' },
      toTrack: { type: 'integer', minimum: 1, description: 'Another track of the open song that it goes to, with toName. Left out, it stays on its own' },
      toName: { type: 'string', minLength: 1, description: 'The name of that track, as a check' },
      transpose: { type: 'integer', minimum: -48, maximum: 48, description: 'In semitones: 12 is an octave up, -12 one down' },
      louder: { type: 'integer', minimum: -126, maximum: 126, description: 'Added to every velocity: 10 is a little louder, -20 clearly softer' },
      tighten: { type: 'string', enum: Object.keys(GRIDS), description: 'Moves each note to this grid. T is for triplets. It takes the swing out, too' },
      strength: { type: 'integer', minimum: 1, maximum: 100, description: 'With tighten: how much of the way each note goes, in percent. 50 keeps half of the feel. 100 if left out' },
      loosen: { type: 'integer', minimum: 1, maximum: 120, description: 'Each note comes up to so many ticks earlier or later, 960 to a quarter. 8 sounds played, 25 sloppy' },
      onTop: { type: 'boolean', description: 'true adds it although something lies in those bars already. Both sound then' },
      song: { type: 'string', minLength: 1, description: `Take it out of this saved song: its name in ${folder}, or its whole path. Track, name and bars are those in there` },
      ...(swapping && { theirs: { type: 'boolean' as const, description: "To change notes where they are: true if the person wants it, although the region isn't yours, or somebody has worked on it since" } }),
      asSaved: { type: 'boolean', description: "true takes it from the file although something in the song isn't saved" },
    },
    required: ['track', 'name', 'bars'],
    run: async (asked: Asked, cancelled) => {
      const { transpose, louder, tighten, loosen } = asked;
      if (swapping && [asked.to, asked.toTrack, asked.toName, asked.song].every((one) => one === undefined) && [transpose, louder, tighten, loosen].some((one) => one !== undefined)) return inPlace(asked, cancelled);
      const { score, called, goal } = await taken(asked).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); });
      return layers.lay(1, cancelled, () => placeScore(layers.inReach(score), called, goal, placing, cancelled));
    },
  };
}
