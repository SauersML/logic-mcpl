/**
 * Lines in a closed copy of a song: drawn, corrected and taken out again, all
 * at once and without Logic. The notation is that of logic_automate.
 */
import { SCALES, marksOf, parseLine, placeText, stretchBefore, stretchText } from '../automation.js';
import type { Stretch, Written } from '../automation.js';
import { meter } from '../notes.js';
import { dbOf, valueOf } from '../song-files.js';
import type { LineChange, PointAt, SavedSong, SavedTrack, SongFiles } from '../song-files.js';
import type { TimeLine } from '../timeline.js';
import { quoted } from '../view.js';
import { reasonOf } from './bounce.js';
import { refused } from './in-copy.js';
import type { InCopy } from './in-copy.js';

interface Asked { track?: number; name: string; what: string; plugin?: string; slot?: number; curve: string; keep?: boolean }

export const LINE_IN_COPY = 'There it draws only volume so far, any number of corners at once, and an old line in those bars gives way to the new one. The answer says how it was before. The curve "none" takes the whole line out.';

/** Where the line is at a tick. It goes straight from point to point, in the fader's own values [guess]. Without points, the fader counts. */
export function along(points: PointAt[], fader: number): (at: number) => number {
  return (at) => {
    const i = points.findLastIndex(([place]) => place <= at);
    const [before, after] = [points[i], points[i + 1]];
    if (!before) return after?.[1] ?? fader;
    return after ? before[1] + (after[1] - before[1]) * (at - before[0]) / (after[0] - before[0]) : before[1];
  };
}

export function lineInCopy({ files, timeLine }: { files: SongFiles; timeLine(path: string): Promise<TimeLine> }): InCopy<Asked> {
  return async ({ track, name, what, plugin, slot, curve, keep }, path, ready) => {
    if (!/^volume$/i.test(what.trim()) || plugin !== undefined || slot !== undefined) throw refused('In a closed copy only the volume can be drawn so far: nobody has read yet how pan and the knobs of plug-ins are written down in the file');
    const { say } = SCALES.volume;
    const [saved, { times }] = await Promise.all([files.read(path), timeLine(path).catch((): TimeLine => ({}))]).catch((error: unknown) => { throw refused(reasonOf(error)); });
    const { track: number = 0, faderDb, lines = [] } = trackIn(saved, name, track), title = `track ${number} ${quoted(name, 60)}`;
    if (faderDb === undefined) throw refused(`${title} has no fader`);
    const old = lines.find(({ of }) => of === 'volume')?.points ?? [], fader = valueOf(faderDb ?? -Infinity);
    const oldDb = (at: number) => dbOf(along(old, fader)(at));
    const change = (from: number | null, to: number | null, points: PointAt[]): LineChange => ({ set: 'line', track: number, called: name, to: { of: 'volume', from, to, points } });
    const draw = async (changes: LineChange[]) => {
      await ready();
      const { changed } = await files.draw(path, changes, saved.file).catch((error: unknown) => { throw refused(reasonOf(error)); });
      const also = changed[0]?.also;
      return also?.length ? ` The same channel plays on track ${also.join(' and ')}, so the line is there, too.` : '';
    };
    /** How it was in this stretch, so that it can be written again. */
    const before = (stretch: Stretch, song: { bar: number; beat: number }) => {
      const corners = old.filter(([at]) => at > stretch.from && at < (stretch.until ?? Infinity)).map(([at, value]) => ({ at, value: dbOf(value) }));
      return stretchText(SCALES.volume, stretchBefore(SCALES.volume, stretch, corners, oldDb), oldDb, song, Infinity);
    };

    const time = oneTime(times, curve);
    if (/^none$/i.test(curve.trim())) {
      if (!old.length) throw refused(`The volume of ${title} has no line. Its fader stands at ${say(dbOf(fader))}`);
      const { bar, beats } = meter(time ?? '4/4');
      const was = before({ from: 0, points: [] }, { bar, beat: bar / beats });
      const also = await draw([change(null, null, [])]);
      return `the line that moved the volume of ${title} is out, with its ${old.length} ${old.length === 1 ? 'point' : 'points'}. Now it stays where its fader is, at ${say(dbOf(fader))}.${also} Before, the line there was: ${was}. To have it back, draw that again.`;
    }

    const line = lineIn(curve, time);
    if (time && (line.bar !== meter(time).bar || line.bar / line.beat !== meter(time).beats)) throw refused(`The song is in ${time}, so leave out the time in the curve, or write that`);
    const moves = line.stretches.filter(({ from, until }) => old.some(([at]) => at >= from && at < (until ?? Infinity)) || (until !== undefined && say(oldDb(from)) !== say(oldDb(until))));
    if (keep && moves.length) throw refused(`The volume of ${title} moves there already, and keep leaves it: ${moves.map((stretch) => before(stretch, line)).join('; ')}`);
    const was = line.stretches.map((stretch) => before(stretch, line)).join('; ');
    const still = !moves.length && new Set(line.stretches.map(({ from }) => say(oldDb(from)))).size === 1;
    const drawn = line.stretches.map((stretch) => {
      const { from, until } = stretch;
      const marks = marksOf({ ...stretch, points: stretch.points.map((point) => ({ ...point, value: valueOf(point.value) })) }, along(old, fader));
      // A point that stands right before our line stays as it is: there may be two at that tick, for a jump. What comes before bar 1 has no name in the notation, and goes with a line that begins there.
      const meets = old.some(([at]) => at === from - 1);
      return change(from === 0 ? null : meets ? from : from - 1, until ?? null, marks.filter(({ at }) => !meets || at >= from).map(({ at, value }): PointAt => [at, value]));
    });
    const also = await draw(drawn);
    const count = drawn.reduce((sum, { to }) => sum + to.points.length, 0);
    return [
      `the volume of ${title} moves now: ${line.stretches.map((stretch) => stretchText(SCALES.volume, stretch, oldDb, line)).join('; ')}. That took ${count} ${count === 1 ? 'point' : 'points'}.${also}`,
      ...line.again?.map((words) => `${words}.`) ?? [],
      still ? `Before, it was ${say(oldDb(line.stretches[0]!.from))} there.` : `Before, the line there was: ${was}. To have it back, draw that again.`,
      `In Logic, Mix > Show Automation shows it on the track, from ${placeText(line.stretches[0]!.from, line)} on.`,
    ].join(' ');
  };
}

function lineIn(curve: string, time?: string): Written {
  try {
    return parseLine(SCALES.volume, curve, time);
  } catch (error) {
    throw refused(reasonOf(error));
  }
}

/** The song's time signature, or undefined if the curve has to say it. A line can't be counted through a change of it yet. */
function oneTime(times: TimeLine['times'], curve: string): string | undefined {
  const all = [...new Set(times?.map(({ time }) => time))];
  if (all.length > 1) throw refused(`The song's time signature changes, from ${all.slice(0, 4).join(' to ')}, and lines can't be counted through that yet`);
  if (!all.length && !/^\s*time\s/m.test(curve) && !/^\s*none\s*$/i.test(curve)) throw refused("Which time signature the song has can't be read from its file. Begin the curve with it, on a line of its own, like: time 4/4");
  return all[0];
}

/** The one track with this name, or the one of them with this number. */
export function trackIn({ tracks }: SavedSong, name: string, number?: number): SavedTrack {
  const fits = tracks.filter((one) => one.name === name && (number === undefined || one.track === number));
  if (fits.length === 1) return fits[0]!;
  if (fits.length) throw refused(`Tracks ${fits.map(({ track }) => track).join(' and ')} are all called ${quoted(name, 60)}. Give track, too`);
  const there = number === undefined ? undefined : tracks[number - 1];
  throw refused(there ? `Track ${number} is called ${quoted(there.name ?? '?', 60)}, not ${quoted(name, 60)}`
    : `There is no ${number === undefined ? 'track' : `track ${number}`} ${quoted(name, 60)}. There are ${tracks.map((one) => `${one.track} ${quoted(one.name ?? '?', 60)}`).join(', ')}`);
}
