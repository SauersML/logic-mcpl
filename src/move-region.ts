/**
 * One region of the open song goes to another place or onto another track, with
 * the commands in Logic's own Edit > Move. So all that is in it stays in it,
 * nothing is dragged, and what somebody has copied stays copied.
 *
 * Onto another track it takes a selection for a moment, and playback runs on.
 * To another place it goes to the playhead, and for that Logic has to stand still.
 *
 * If there is automation on its track, Logic may ask whether that should move
 * along. No window of Logic's that our own press has opened stays in front of
 * the person: it is answered at once, with what the agent has said, or else
 * with Cancel.
 */
import type { Desk } from './desk.js';
import { placeOf } from './event-list.js';
import { notAtRest } from './logic.js';
import type { Track } from './logic.js';
import type { Mixer } from './mixer.js';
import type { OurTracks } from './ours.js';
import { placeFrom } from './place.js';
import { dragInTheWay, editorInTheWay, newcomers, sameRegion, sameRegions, theOnlyOne } from './regions.js';
import { workTime } from './doing.js';
import { question, theButton, until } from './songs.js';
import { sameProject, whyCut } from './tools/add-track.js';
import { notNowFor, reasonOf, theSelected } from './tools/place-part.js';
import { putPlayhead } from './tools/playhead.js';
import { theOneAt } from './tools/select.js';
import { findTrack, quoted } from './view.js';
import type { Clock, Front, Region, UiWire } from './wires.js';

/** Guess. */
const PATIENCE_MS = 5000;
/** So often the playhead is put there again if a person takes it along. */
const TRIES = 3;
/** When to look after a press, in ms: soon, because a window of Logic's may stand in front of somebody, and then less and less often. Guess. */
const SOON_MS = 150, SELDOM_MS = 1000;

/**
 * The question and the names of its first two buttons are from Logic 13.0.1's own files. That they belong together, and that there is
 * a Cancel, is a [guess]: nobody has seen it yet. Logic's setting "Move Track Automation with Regions" can also be Always or Never,
 * and then it doesn't ask.
 */
const LOGIC = { asks: 'Do you want to move the Track Automation data?', moves: 'Move', stays: 'Don\u2019t Move', no: 'Cancel' };

export type Moving = UiWire & Required<Pick<UiWire, 'regions' | 'panes' | 'repick' | 'playhead' | 'toPlayhead' | 'dialog'>>;
export const canMove = (ui: UiWire | undefined): ui is Moving => !!(ui?.regions && ui.panes && ui.repick && ui.playhead && ui.toPlayhead && ui.dialog);

export interface Movers { ui: Moving; desk: Desk; mixer: Pick<Mixer, 'select' | 'minds' | 'regionMoved'>; clock: Clock; ours: OurTracks; /** What moves on a track because we have drawn it. Of a person's lines nobody can tell. */ drawn(track: Track): string[]; /** Lines on its track may go along with it. */ forget(): void }
/** `region` and `to` are places, and `toName` and `toTrack` another track. */
export interface Wish { track?: number; name: string; region: string; /** The region's own name, where others may begin at the same place. */ called?: string; to?: string; toName?: string; toTrack?: number; /** What to answer if Logic asks. */ automation?: 'moves' | 'stays' }
interface Song { front: Front; tracks: Track[]; regions: Region[] }

/** Throws if the region isn't plainly where it should be, or if anything else has changed. The last sentence says what is known then. Each command is chosen once, and never again. */
export async function moveRegion({ track, name, region, called, to: goesTo, toName, toTrack, automation }: Wish, { ui, desk, mixer, clock, ours, drawn, forget }: Movers, cancelled: AbortSignal): Promise<string> {
  const from = placeFrom(region), to = goesTo === undefined ? from : placeFrom(goesTo), there = to.join(' ');
  let left = 'Nothing was done';
  let home: Front | undefined;
  let steps = 0;
  const replies: Reply[] = [];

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
    const was = theOneAt(from, first.regions.filter((one) => one.track === own.number && (called === undefined || one.name === called)), title(own));
    const it = `The region ${quoted(was.name, 60)}`;
    const moves = there !== from.join(' '), crosses = goal !== own;
    if (!moves && !crosses) throw new Error(`${it} lies there already, on ${title(own)} ${lies(was)}`);
    if (crosses && !ui.toFocused) throw new Error('No region of the open song can be laid on another track from here yet');
    const { drag } = ui; // while the Mac doesn't have it, we only see afterwards what Logic has done
    const itself = drag && await dragInTheWay({ drag }, first.front);
    if (itself) throw new Error(itself);
    await onlyRegions(first.front);
    const lines = drawn(own);
    if (lines.length && !automation) {
      throw new Error(`You have drawn automation on ${title(own)} (${lines.join(', ')}), and Logic may ask whether it should move along. Say automation: "moves" or "stays", and call again`);
    }
    if (cancelled.aborted) throw new Error('Cancelled');
    mixer.minds(first.tracks, first.regions, was);

    left = 'The region is where it was';
    const isThere = () => desk.transport.position === there;
    const toPlace = async () => {
      await desk.rest();
      const running = notAtRest(desk.transport);
      if (running) throw new Error(running);
      const front = await ui.front();
      const shows = isThere() ? undefined : await desk.moves(() => putPlayhead(ui, desk, front, to));
      if (shows !== undefined) throw new Error(`It would go to the playhead, and ${shows}`);
    };
    if (moves) await toPlace(); // first, because this can fail without anything having moved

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
      for (let left = TRIES; moves && !isThere(); left--) { // the person plays or has clicked somewhere: they go on with that afterwards
        if (!left) throw new Error('Somebody has moved the playhead again and again');
        await toPlace();
        if (!alone(await look())) throw new Error('Somebody has selected something else meanwhile');
        if (cancelled.aborted) throw new Error('Cancelled');
      }
      forget();
      const before = left, pressed = workTime(clock);
      await choose(ready.front);
      steps++;
      left = `Unknown: Edit > Move > ${command} was chosen once for it, and it can't be seen what came of it. Look before you try again. ${back()}`;
      let reply: Reply | undefined;
      for (let end = pressed + PATIENCE_MS, soon = SOON_MS; workTime(clock) < end; soon = Math.min(soon * 1.5, SELDOM_MS)) {
        await new Promise<void>((resolve) => { clock.after(soon, resolve); });
        const front = await ui.front().catch(() => undefined);
        if (front?.dialog && !reply) {
          reply = await answer(ui, front, cancelled.aborted ? undefined : automation, () => ui.person?.((workTime(clock) - pressed) / 1000) ?? Promise.resolve(false));
          if (reply) [end, soon] = [workTime(clock) + PATIENCE_MS, SOON_MS];
          continue;
        }
        const now = await look().catch(() => undefined), mine = now && theMoved(song.regions, now.regions, one);
        if (now && mine?.track === goal.number && placeOf(mine.start).join() === place.join()) {
          mixer.regionMoved(one, mine);
          if (reply) replies.push(reply);
          return { one: mine, song: now };
        }
        if (now && reply?.pressed === LOGIC.no && sameRegions(song.regions, now.regions)) { // and its window is gone, or look() would have said so
          [left, steps] = [before, steps - 1];
          throw new Error(cancelled.aborted ? 'Cancelled' : whyNot(reply, automation));
        }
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
      ...new Set(replies.map(toldOf)),
      (automation || lines.length) && !replies.some(({ known }) => known) ? "Logic didn't ask about automation. If there is any on the track, Logic's own setting has decided whether it moved along, and that can't be seen from here." : '',
      `${back()}.`,
    ].filter(Boolean).join(' ');
  } catch (error) {
    throw new Error(`${reasonOf(error)}. ${left}.`);
  }
}

/** How a window of Logic's was answered, and which buttons it had. `known`: it was the question about automation. */
interface Reply { asked: string; known: boolean; pressed: string; buttons: string[] }

/** Nothing could be pressed, and the window is still there. */
class Open extends Error {}

/**
 * Answers what our own press has opened, once. Undefined if it asks nothing, or if nothing could be pressed this time. `theirs`: whether
 * somebody has been at work in Logic since our press. Then a window that we don't know may be their own.
 */
async function answer(ui: Moving, front: Front, automation: Wish['automation'], theirs: () => Promise<boolean>): Promise<Reply | undefined> {
  try {
    const list = await question(ui, front);
    if (!list) return undefined;
    const texts = list.filter(({ kind }) => kind === 'StaticText').map(({ value }) => String(value ?? '')), asked = texts.join(' ');
    const known = texts.includes(LOGIC.asks), buttons = list.flatMap(({ kind, name }) => (kind === 'Button' && name ? [name] : []));
    const open = (why: string) => new Open(`Logic asks: ${quoted(asked, 300)}. That is still open, because ${why}. Nothing else works in Logic until somebody has answered it`);
    if (!known && await theirs()) throw open("somebody was at work in Logic just then, and it may be their own window");
    // Without a Cancel, what is asked for least: the region alone moves, and Undo takes that back. A single button is the only way out.
    const ways = [known && automation ? LOGIC[automation] : '', LOGIC.no, known ? LOGIC.stays : '', buttons.length === 1 ? buttons[0]! : ''];
    const pressed = ways.find((name) => name && theButton(list, name) !== undefined);
    if (!pressed) throw open(`it has no button "${LOGIC.no}", only ${buttons.map((name) => quoted(name, 40)).join(', ')}`);
    await ui.dialog.press(list, theButton(list, pressed)!);
    return { asked, known, pressed, buttons };
  } catch (error) {
    if (error instanceof Open) throw error;
    return undefined;
  }
}

/** It was answered with Cancel. */
function whyNot({ asked, known, buttons }: Reply, automation: Wish['automation']): string {
  const said = `Logic asked: ${quoted(asked, 300)}. That was answered with "${LOGIC.no}", so nothing was moved`;
  const its = buttons.map((name) => quoted(name, 40)).join(', ');
  if (!known) return `${said}, because nobody has told us what it means. Its buttons were ${its}`;
  return automation ? `${said}: it has no button "${LOGIC[automation]}", only ${its}` : `${said}. Say automation: "moves" or "stays", and call again`;
}

const toldOf = ({ asked, known, pressed }: Reply): string => (!known ? `Logic said: ${quoted(asked, 300)}. That was closed with ${quoted(pressed, 40)}.`
  : `Logic asked about the automation on its track, and was told ${pressed === LOGIC.moves ? 'to move it along' : 'to leave it where it was'}.`);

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
