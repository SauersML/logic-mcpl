/**
 * One region of the open song goes to another place or onto another track, with
 * the commands in Logic's own Edit > Move. So all that is in it stays in it,
 * nothing is dragged, and what somebody has copied stays copied.
 *
 * Onto another track it takes a selection for a moment, and playback runs on.
 * To another place it goes to the playhead, and for that Logic has to stand still.
 */
import type { Desk } from './desk.js';
import { placeOf } from './event-list.js';
import { notAtRest } from './logic.js';
import type { Track } from './logic.js';
import type { Mixer } from './mixer.js';
import type { OurTracks } from './ours.js';
import { placeFrom } from './place.js';
import { dragInTheWay, editorInTheWay, newcomers, sameRegion, sameRegions, theOnlyOne } from './regions.js';
import { until } from './songs.js';
import { sameProject, whyCut } from './tools/add-track.js';
import { notNowFor, reasonOf, theSelected } from './tools/place-part.js';
import { putPlayhead } from './tools/playhead.js';
import { theOneAt } from './tools/select.js';
import { findTrack, quoted } from './view.js';
import type { Clock, Front, Region, UiWire } from './wires.js';

/** Guess. */
const PATIENCE_MS = 5000;

export type Moving = UiWire & Required<Pick<UiWire, 'regions' | 'panes' | 'repick' | 'playhead' | 'toPlayhead'>>;
export const canMove = (ui: UiWire | undefined): ui is Moving => !!(ui?.regions && ui.panes && ui.repick && ui.playhead && ui.toPlayhead);

export interface Movers { ui: Moving; desk: Desk; mixer: Pick<Mixer, 'select' | 'minds' | 'regionMoved'>; clock: Clock; ours: OurTracks; /** Lines on its track may go along with it. */ forget(): void }
/** `region` and `to` are places, and `toName` and `toTrack` another track. */
export interface Wish { track?: number; name: string; region: string; to?: string; toName?: string; toTrack?: number }
interface Song { front: Front; tracks: Track[]; regions: Region[] }

/** Throws if the region isn't plainly where it should be, or if anything else has changed. The last sentence says what is known then. Each command is chosen once, and never again. */
export async function moveRegion({ track, name, region, to: goesTo, toName, toTrack }: Wish, { ui, desk, mixer, clock, ours, forget }: Movers, cancelled: AbortSignal): Promise<string> {
  const from = placeFrom(region), to = goesTo === undefined ? from : placeFrom(goesTo), there = to.join(' ');
  let left = 'Nothing was done';
  let home: Front | undefined;
  let steps = 0;

  const look = async (): Promise<Song> => {
    const front = await ui.front();
    const why = notNowFor(front) ?? (home && !sameProject(front, home) ? 'Another project is in front now' : undefined);
    if (why) throw new Error(why);
    const list = await ui.tracks(front);
    if (!list.all) throw new Error(whyCut(list));
    const regions = await ui.regions(front);
    if (regions.some((one) => one.track === undefined)) throw new Error("Logic doesn't say of every region on which track it lies");
    return { front, tracks: list.tracks, regions };
  };
  const onlyRegions = async (front: Front): Promise<void> => {
    const why = await editorInTheWay(ui, front, 'Move');
    if (why) throw new Error(why);
  };

  try {
    // Nothing is touched before all of this is clear.
    const first = await look();
    home = first.front;
    const all = { transport: {}, tracks: first.tracks, allTracksSeen: true };
    const own = findTrack(all, { number: track, name }), goal = toName === undefined ? own : findTrack(all, { number: toTrack, name: toName });
    const was = theOneAt(from, first.regions.filter((one) => one.track === own.number), title(own));
    const it = `The region ${quoted(was.name, 60)}`;
    const moves = there !== from.join(' '), crosses = goal !== own;
    if (!moves && !crosses) throw new Error(`${it} lies there already, on ${title(own)} ${lies(was)}`);
    if (crosses && !ui.toFocused) throw new Error('No region of the open song can be laid on another track from here yet');
    const { drag } = ui; // while the Mac doesn't have it, we only see afterwards what Logic has done
    const itself = drag && await dragInTheWay({ drag }, first.front);
    if (itself) throw new Error(itself);
    await onlyRegions(first.front);
    if (cancelled.aborted) throw new Error('Cancelled');
    mixer.minds(first.tracks, first.regions, was);

    left = 'The region is where it was';
    const isThere = () => desk.transport.position === there;
    if (moves) { // first, because this can fail without anything having moved
      await desk.rest();
      const running = notAtRest(desk.transport);
      if (running) throw new Error(running);
      const front = await ui.front();
      const shows = isThere() ? undefined : await desk.moves(() => putPlayhead(ui, desk, front, to));
      if (shows !== undefined) throw new Error(`It would go to the playhead, and ${shows}`);
    }

    const back = () => `Edit > Undo in Logic takes it back${steps > 1 ? ', in two steps' : ''}`;
    /** Selects it and no other, and chooses the command once. Returns it as it lies then, on this track and at this place. */
    const go = async (command: string, choose: (front: Front) => Promise<unknown>, { one, song }: { one: Region; song: Song }, place: number[]): Promise<{ one: Region; song: Song }> => {
      const { front } = await look();
      await ui.repick(front, [one]);
      const alone = (now: Song) => {
        const only = theOnlyOne(now.regions);
        return only !== undefined && sameRegion(only, one) && sameRegions(song.regions, now.regions) && (!crosses || theSelected(now)?.number === goal.number);
      };
      const ready = await until(clock, PATIENCE_MS, undefined, async () => { const now = await look(); return alone(now) ? now : undefined; });
      if (!ready) {
        await look(); // if somebody is in the way, that is the reason
        throw new Error(`Logic was asked to select it and no other region${crosses ? `, with ${title(goal)} selected` : ''}, and it can't be seen that it did`);
      }
      await onlyRegions(ready.front);
      if (cancelled.aborted) throw new Error('Cancelled');
      if (moves && !isThere()) throw new Error('Somebody has moved the playhead');
      forget();
      await choose(ready.front);
      steps++;
      left = `Unknown: Edit > Move > ${command} was chosen once for it, and it can't be seen what came of it. Look before you try again. ${back()}`;
      const done = await until(clock, PATIENCE_MS, undefined, async () => {
        const now = await look(), mine = theMoved(song.regions, now.regions, one);
        return mine?.track === goal.number && placeOf(mine.start).join() === place.join() ? { one: mine, song: now } : undefined;
      });
      if (done) {
        mixer.regionMoved(one, done.one);
        return done;
      }
      const now = await look(), mine = theMoved(song.regions, now.regions, one);
      if (!mine) throw new Error(sameRegions(song.regions, now.regions) ? 'Logic shows no change' : 'Logic shows other changes than this one region in another place');
      left = back();
      throw new Error(`${it} lies on track ${mine.track} ${lies(mine)} now, and that isn't where it should`);
    };

    let last = { one: was, song: first };
    if (crosses) {
      const { confirmed } = await mixer.select({ number: goal.number, name: goal.name, cancelled });
      if (!confirmed) throw new Error(`${title(goal)} was selected once, and Logic doesn't show that it is`);
      last = await go('To Focused Track', (front) => ui.toFocused!(front), last, from);
      left = `It lies on ${title(goal)} ${lies(last.one)} now. ${back()}`;
    }
    if (moves) last = await go('To Playhead', (front) => ui.toPlayhead(front), last, to);

    const { one, song } = last;
    ours.moved(own.number, was, goal.number, one);
    const under = song.regions.filter((other) => other !== one && other.track === goal.number && isBefore(other.start, one.end) && isBefore(one.start, other.end));
    return [
      `${it} lies on ${title(goal)} ${lies(one)} now. Before, it lay on ${title(own)} ${lies(was)}.`,
      one.name === was.name ? '' : `It is called ${quoted(one.name, 60)} now.`,
      under.length ? `It overlaps there with ${under.map((other) => `${quoted(other.name, 60)} (${lies(other)})`).join(', ')}.` : '',
      `${back()}.`,
    ].filter(Boolean).join(' ');
  } catch (error) {
    throw new Error(`${reasonOf(error)}. ${left}.`);
  }
}

const title = ({ number, name }: Track) => `track ${number} ${quoted(name ?? '?', 60)}`;
/** "9 3" for bar 9, beat 3: what is 1 at the end is left out. */
const short = (words: string) => placeOf(words).join(' ').replace(/(?: 1)+$/, '');
const lies = ({ start, end }: Region) => `from ${short(start)} to ${short(end)}`;

function isBefore(one: string, other: string): boolean {
  const [a, b] = [placeOf(one), placeOf(other)], i = a.findIndex((number, at) => number !== b[at]);
  return i >= 0 && a[i]! < b[i]!;
}

/** The region as it lies now, if it is the only thing that has changed. Logic may have given it another name on another track. */
function theMoved(before: Region[], now: Region[], was: Region): Region | undefined {
  const [mine, ...more] = newcomers(before, now), [gone, ...others] = newcomers(now, before);
  return gone && sameRegion(gone, was) && !more.length && !others.length ? mine : undefined;
}
