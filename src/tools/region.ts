/**
 * One region begins somewhere else or lies on another track, with all that is
 * in it: in the open song by Logic's own commands (move-region.ts), or in a
 * closed copy, where nothing has to be selected, and it can get shorter or
 * longer, too.
 */
import { moveRegion } from '../move-region.js';
import type { Movers } from '../move-region.js';
import { automationAside } from '../panes.js';
import type { Tool } from '../server.js';
import type { RegionChange, SavedRegion, SavedTrack } from '../song-files.js';
import { exactly, tickOf } from '../timeline.js';
import type { TimeLine } from '../timeline.js';
import { quoted } from '../view.js';
import { reasonOf } from './bounce.js';
import { refused } from './in-copy.js';
import type { Plan } from './in-copy.js';
import { trackIn } from './line-in-copy.js';

interface Asked { track?: number; name: string; region: string; to?: string; end?: string; toName?: string; toTrack?: number; automation?: 'moves' | 'stays' }

/** So many regions of a track are named if the one asked for isn't there. */
const MOST = 12;

/** Without `movers` nobody can do it in Logic's own window, and it works only with what inCopy() adds. */
export function regionTool(movers?: Movers): Tool {
  const aside = movers && automationAside(movers);
  return {
    name: 'logic_region',
    description: 'Move one region, make it shorter or longer, or lay it on another track, with all that is in it. Several at once are fine: to, end and toName. '
      + `Which regions there are, and where they begin, ${movers ? 'logic_look says for the open song, and logic_read_song for a closed one' : 'logic_read_song says'}. ` + 'Places are bars, or bar and beat, "9 3", as Logic shows them. '
      + "A recording keeps its length so far. Muting, looping, splitting and copying a region can't be done here yet. "
      + (movers ? 'In the song that is open in Logic it can be moved; how long it is can only be changed in a closed copy.' : "In the song that is open in Logic it can't be done yet: give song."),
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. Needed if several have the same name" },
      name: { type: 'string', minLength: 1, description: "The track's full name" },
      region: { type: 'string', minLength: 1, description: 'Where the region begins now: "9", or "9 3" for the third beat of bar 9' },
      to: { type: 'string', minLength: 1, description: 'Where it is to begin. It keeps its length, unless end says otherwise' },
      end: { type: 'string', minLength: 1, description: 'Where it is to end: "13" if bar 12 is the last one in it. Notes behind that stay in the region, but are not played' },
      toName: { type: 'string', minLength: 1, description: 'The full name of another track that it is to lie on. Notes need one with an instrument, and a recording needs an audio track' },
      toTrack: { type: 'integer', minimum: 1, description: 'The number of that track. Needed if several have the same name' },
      ...movers && { automation: { enum: ['moves', 'stays'], description: 'In the open song, what to answer if Logic asks whether the automation on its track should move along. Needed if you have drawn a line there. In a closed copy it always stays' } },
    },
    required: ['name', 'region'],
    run: ({ end, ...wish }: Asked, cancelled) => {
      if (movers && aside) {
        if (end !== undefined) throw new Error("In the open song a region can't be made shorter or longer from here yet: leave end out. Nothing was done.");
        if (wish.to === undefined && wish.toName === undefined) throw new Error(`${wish.toTrack === undefined ? 'Give at least one of to and toName' : 'toTrack needs toName, too, as a check'}. Nothing was done.`);
        return aside.during(async () => {
          await aside.hide().catch((error) => { throw new Error(`${reasonOf(error)}. No region was moved.`); });
          return moveRegion(wish, movers, cancelled);
        });
      }
      throw new Error('In the open song no region can be moved from here yet. Make a copy with logic_copy, and give its name as song. Or the person can drag it in Logic. Nothing was done.');
    },
  };
}

/** For logic_region. */
export function regionPlan(timeLine: (path: string) => Promise<TimeLine>): Plan<Asked> {
  return async ({ track, name, region, to, end, toName, toTrack, automation }, { path, saved }) => {
    if (automation === 'moves') throw refused('In a closed copy the automation of the track stays where it is so far. Leave automation out, or draw the line anew with logic_automate');
    if (to === undefined && end === undefined && toName === undefined) throw refused(toTrack === undefined ? 'Give at least one of to, end and toName' : 'toTrack needs toName, too, as a check');
    const { times, tempos } = await timeLine(path).catch((): TimeLine => ({}));
    if (!times?.length) throw refused("Which time signature the song has can't be read from its file, so its bars can't be counted");
    const place = exactly(times);
    const tick = (where: string) => {
      try {
        return tickOf(times, where);
      } catch (error) {
        throw refused(reasonOf(error));
      }
    };
    const home = trackIn(saved, name, track), goal = toName === undefined ? home : trackIn(saved, toName, toTrack);
    const one = beginsAt(home, tick(region), place);
    const at = to === undefined ? one.at : tick(to), until = end === undefined ? undefined : tick(end);
    if (until !== undefined && until <= at) throw refused(`It can't end at ${place(until)} if it begins at ${place(at)}`);
    const ticks = until === undefined ? one.ticks : until - at;
    const moves = at !== one.at || goal !== home;
    if (!moves && ticks === one.ticks) throw refused(`The region ${quoted(one.name, 60)} lies there already, ${lies(home, one, place)}`);
    // Its markers say in samples and in ticks where they are, and that fits together only at one tempo.
    if (moves && one.marks && new Set(tempos?.map(({ bpm }) => bpm)).size !== 1) throw refused(`The recording ${quoted(one.name, 60)} has Flex markers, and the song's tempo ${tempos?.length ? 'changes' : "can't be read"}. Nobody knows yet how they would have to follow`);

    const change: RegionChange = { set: 'region', track: home.track!, called: name, to: {
      from: one.at, ...at !== one.at && { at }, ...ticks !== one.ticks && { ticks }, ...goal !== home && { track: goal.track, called: goal.name },
    } };
    const now = { ...one, at, ticks };
    return { changes: [change], says: () => [
      `the region ${quoted(one.name, 60)} lies ${lies(goal, now, place)} now. Before, it lay ${lies(home, one, place)}.`,
      ...heard(one, ticks),
      ...beside(goal, one, now, place),
      ...moves && home.lines?.length ? [`The automation of track ${home.track} stays where it was.`] : [],
    ].join(' ') };
  };
}

function beginsAt({ track, name, regions = [] }: SavedTrack, at: number, place: (at: number) => string): SavedRegion {
  const there = regions.filter((one) => one.at === at), title = `track ${track} ${quoted(name ?? '?', 60)}`;
  if (there.length === 1) return there[0]!;
  if (there.length) throw refused(`${there.length} regions begin at ${place(at)} on ${title}: ${there.map((one) => quoted(one.name, 60)).join(', ')}. Which one is meant can't be said from here yet`);
  const all = regions.slice(0, MOST).map((one) => `${place(one.at)} ${quoted(one.name, 60)}`).join(', ');
  throw refused(regions.length ? `No region begins at ${place(at)} on ${title}. There ${regions.length === 1 ? 'is' : 'are'} ${all}${regions.length > MOST ? ` and ${regions.length - MOST} more` : ''}` : `There is no region on ${title}`);
}

/** How long a recording is in bars, its file doesn't say. */
const lies = ({ track, name }: SavedTrack, { at, ticks }: Pick<SavedRegion, 'at' | 'ticks'>, place: (at: number) => string) =>
  `on track ${track} ${quoted(name ?? '?', 60)} from ${place(at)} ${ticks === undefined ? 'on' : `to ${place(at + ticks)}`}`;

/** What its new end does to the notes. */
function heard({ ticks: was = 0, notes = [] }: SavedRegion, now = 0): string[] {
  const count = (from: number, to: number) => notes.filter(([at]) => at >= from && at < to).length;
  const [gone, back] = [count(now, was), count(was, now)];
  return [
    ...gone ? [`${gone} ${gone === 1 ? 'note lies' : 'notes lie'} behind its end now and ${gone === 1 ? "isn't" : "aren't"} played. ${gone === 1 ? 'It is' : 'They are'} still in it, for when it gets longer again.`] : [],
    ...back ? [`${back} ${back === 1 ? 'note' : 'notes'} that lay behind its end ${back === 1 ? 'is' : 'are'} played now, too.`] : [],
  ];
}

/** Which others it lies over. They may be moved in the same call, so it says that this is how they lay before. */
function beside({ regions = [] }: SavedTrack, was: SavedRegion, { kind, at, ticks }: SavedRegion, place: (at: number) => string): string[] {
  const others = regions.filter((one) => one !== was);
  if (kind === 'audio') return others.length ? ["Whether it lies over another recording there can't be told yet."] : [];
  const over = others.filter((one) => one.ticks !== undefined && one.at < at + (ticks ?? 0) && at < one.at + one.ticks);
  return over.length ? [`As the others lay before, it overlaps with ${over.slice(0, MOST).map((one) => `${quoted(one.name, 60)} (${place(one.at)} to ${place(one.at + one.ticks!)})`).join(', ')}.`] : [];
}
