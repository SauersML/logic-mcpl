/**
 * Lines in a closed copy of a song: drawn, corrected and taken out again, all
 * at once and without Logic. The notation is that of logic_automate.
 */
import { marksOf, mayComeEarly, parseLine, placeText, stretchBefore, stretchText } from '../automation.js';
import type { LineScale, Stretch, Written } from '../automation.js';
import { meter } from '../notes.js';
import { IN_FILE, canMove, levelOf } from '../song-files.js';
import type { Drawn, LineChange, PointAt, SavedSong, SavedTrack } from '../song-files.js';
import type { TimeLine } from '../timeline.js';
import { quoted } from '../view.js';
import { reasonOf } from './bounce.js';
import { refused } from './in-copy.js';
import type { Plan, Planned } from './in-copy.js';

interface Asked { track?: number; name: string; what: string; plugin?: string; slot?: number; curve: string; keep?: boolean }

export const LINE_IN_COPY = 'There it draws volume, pan and what goes to a bus so far ("send to bus 3", in dB, only for the first send of the track), any number of corners at once, and an old line in those bars gives way to the new one. The answer says how it was before. The curve "none" takes the whole line out.';

/** Where the line is at a tick. It goes straight from point to point, in the file's own values [guess]. Without points, what the strip `stands` at counts. */
export function along(points: PointAt[], stands: number): (at: number) => number {
  return (at) => {
    const i = points.findLastIndex(([place]) => place <= at);
    const [before, after] = [points[i], points[i + 1]];
    if (!before) return after?.[1] ?? stands;
    return after ? before[1] + (after[1] - before[1]) * (at - before[0]) / (after[0] - before[0]) : before[1];
  };
}

/** For logic_automate. */
export function linePlan(timeLine: (path: string) => Promise<TimeLine>): Plan<Asked> {
  return async ({ track, name, what, plugin, slot, curve, keep }, { path, saved }) => {
    if (plugin !== undefined || slot !== undefined) throw refused(ONLY);
    const { times } = await timeLine(path).catch((): TimeLine => ({}));
    const its = trackIn(saved, name, track), { track: number = 0, lines = [] } = its, title = `track ${number} ${quoted(name, 60)}`;
    const { of, called, stands: set } = meant(what, its, title);
    const { scale, value: inFile, known } = IN_FILE[of], { say } = scale, stand = of === 'volume' ? 'fader' : 'knob';
    const old = lines.find((one) => one.of === of)?.points ?? [], stands = inFile(set ?? -Infinity);
    const was = (at: number) => known(along(old, stands)(at));
    const change = (from: number | null, to: number | null, points: PointAt[]): LineChange => ({ set: 'line', track: number, called: name, to: { of, from, to, points } });
    const planned = (changes: LineChange[], says: (also: string) => string): Planned => ({
      changes,
      says: ([first]) => says(first && 'also' in first && first.also?.length ? ` The same channel plays on track ${first.also.join(' and ')}, so the line is there, too.` : ''),
    });
    /** How it was in this stretch, so that it can be written again. */
    const before = (stretch: Stretch, song: { bar: number; beat: number }) => {
      const corners = old.filter(([at]) => at > stretch.from && at < (stretch.until ?? Infinity)).map(([at, value]) => ({ at, value: known(value) }));
      return stretchText(scale, stretchBefore(scale, stretch, corners, was), was, song, Infinity);
    };

    const time = oneTime(times, curve);
    if (/^none$/i.test(curve.trim())) {
      if (!old.length) throw refused(`The ${called} of ${title} has no line. Its ${stand} stands at ${say(known(stands))}`);
      const { bar, beats } = meter(time ?? '4/4');
      const drew = before({ from: 0, points: [] }, { bar, beat: bar / beats });
      return planned([change(null, null, [])], (also) => `the line that moved the ${called} of ${title} is out, with its ${old.length} ${old.length === 1 ? 'point' : 'points'}. `
        + `Now it stays where its ${stand} is, at ${say(known(stands))}.${also} Before, the line there was: ${drew}. To have it back, draw that again.`);
    }

    const line = lineIn(scale, curve, time);
    if (time && (line.bar !== meter(time).bar || line.bar / line.beat !== meter(time).beats)) throw refused(`The song is in ${time}, so leave out the time in the curve, or write that`);
    const moves = line.stretches.filter(({ from, until }) => old.some(([at]) => at >= from && at < (until ?? Infinity)) || (until !== undefined && say(was(from)) !== say(was(until))));
    if (keep && moves.length) throw refused(`The ${called} of ${title} moves there already, and keep leaves it: ${moves.map((stretch) => before(stretch, line)).join('; ')}`);
    const drew = line.stretches.map((stretch) => before(stretch, line)).join('; ');
    const still = !moves.length && new Set(line.stretches.map(({ from }) => say(was(from)))).size === 1;
    const drawn = line.stretches.map((stretch) => {
      const { from, until } = stretch;
      const marks = marksOf({ ...stretch, points: stretch.points.map((point) => ({ ...point, value: inFile(point.value) })) }, along(old, stands));
      // A point that stands right before our line stays as it is: there may be two at that tick, for a jump. What comes before bar 1 has no name in the notation, and goes with a line that begins there.
      const meets = old.some(([at]) => at === from - 1);
      return change(from === 0 ? null : meets ? from : from - 1, until ?? null, marks.filter(({ at }) => !meets || at >= from).map(({ at, value }): PointAt => [at, value]));
    });
    const count = drawn.reduce((sum, { to }) => sum + to.points.length, 0);
    return planned(drawn, (also) => [
      `the ${called} of ${title} moves now: ${line.stretches.map((stretch) => stretchText(scale, stretch, was, line)).join('; ')}. That took ${count} ${count === 1 ? 'point' : 'points'}.${also}`,
      ...line.again?.map((words) => `${words}.`) ?? [],
      still ? `Before, it was ${say(was(line.stretches[0]!.from))} there.` : `Before, the line there was: ${drew}. To have it back, draw that again.`,
      `In Logic, Mix > Show Automation shows it on the track, from ${placeText(line.stretches[0]!.from, line)} on.`,
      mayComeEarly([name, its.strip], drawn.flatMap(({ to }) => to.points.map(([, value]) => value))) ?? [],
    ].flat().join(' '));
  };
}

const ONLY = 'In a closed copy only "volume", "pan" and the first send, like "send to bus 3", can be drawn so far: nobody has read yet how the knobs of plug-ins are written down in the file';

/** What is to move, what an answer calls it, and where it stands now. null is silence. */
function meant(what: string, { faderDb, pan, sends = [] }: SavedTrack, title: string): { of: Drawn; called: string; stands: number | null } {
  const word = what.trim().toLowerCase(), [send, bus] = /^send(?: to bus (\d+))?$/.exec(word) ?? [];
  if (send === undefined) {
    if (word !== 'volume' && word !== 'pan') throw refused(ONLY);
    const stands = word === 'volume' ? faderDb : pan;
    if (stands === undefined) throw refused(`${title} has no ${word === 'volume' ? 'fader' : 'pan'}`);
    return { of: word, called: word, stands };
  }
  const all = sends.map((one) => `to bus ${one.bus} at ${levelOf(one.db)}`).join(', ');
  const [one, ...more] = bus === undefined ? sends : sends.filter((some) => some.bus === Number(bus));
  if (!one) throw refused(sends.length ? `${title} sends nothing to bus ${bus}, only ${all}` : `${title} has no send. One made in Logic, before the copy is made, can be drawn then`);
  if (more.length) throw refused(`${title} has several sends: ${all}. ${bus === undefined ? 'Say which, like "send to bus 3"' : "Which of them is meant can't be said yet"}`);
  const of = `send ${one.send}`;
  if (!canMove(of)) throw refused(`Only the first send of a track can be drawn so far, and to bus ${one.bus} goes number ${one.send} of ${title}`);
  return { of, called: `send to bus ${one.bus}`, stands: one.db };
}

function lineIn(scale: LineScale, curve: string, time?: string): Written {
  try {
    return parseLine(scale, curve, time);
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
