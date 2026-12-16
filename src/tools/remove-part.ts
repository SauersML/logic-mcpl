import type { Desk } from '../desk.js';
import type { Track } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import { sameTracks } from '../ours.js';
import type { Mine, OurTracks } from '../ours.js';
import type { Tool } from '../server.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, Control, DialogUi, Front, Region, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';

/**
 * All that only the real Logic can tell about it. The question's words are
 * from Logic 13.0.1's own files, which have others for cells and automation.
 * The names of its two buttons are a [guess]: nobody has seen it yet.
 */
const LOGIC = {
  menu: ['Track', 'Delete Track'],
  question: 'Delete Track and Regions? Deleting this track also deletes the regions on the track.',
  yes: 'Delete',
  no: 'Cancel',
};
/** When to look after the press, in ms. A guess, until the check has seen how long Logic takes. */
const LOOKS = [300, 500, 1000, 2000];

type Ready = UiWire & { regions: NonNullable<UiWire['regions']>; dialog: DialogUi };

/** Whether we can see what lies on a track, and answer Logic's question. Without both nothing is ever deleted. */
export function canRemove(ui: UiWire | undefined): ui is Ready {
  return ui?.regions !== undefined && ui.dialog !== undefined;
}

/** What lies on each track, by its number; undefined where nothing reads that yet. Rejects unless it is known of every region on which track it lies. */
export async function regionsByTrack(ui: UiWire, seen: Front): Promise<((number: number) => Region[]) | undefined> {
  const all = await ui.regions?.(seen);
  if (all?.some(({ track }) => track === undefined)) throw new Error("Logic doesn't say of every region on which track it lies");
  return all && ((number) => all.filter(({ track }) => track === number));
}

interface Seen { front: Front; tracks: Track[]; mine: Mine; selected: boolean }

export function removePartTool(ui: Ready, clock: Clock, desk: Desk, mixer: Mixer, ours: OurTracks, saw: Saw): Tool {
  /** Everything that has to be so before a track may go. Throws with what isn't. */
  const look = async (which: { number: number; name: string }): Promise<Seen> => {
    const { state } = desk.transport;
    if (state !== 'stopped') throw new Error(state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first');
    const front = await ui.front();
    const why = notNow(front);
    if (why) throw new Error(why);
    const list = await ui.tracks(front);
    if (!list.all) throw new Error("The track list couldn't be read to its end");
    saw(front, list, false);
    const track = findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, which);
    const mine = ours.find(track);
    if (!mine.regions) throw new Error("What was on it after your take couldn't be seen, so nobody can tell whether it is still the same");
    const then = mine.regions;
    const on = await regionsByTrack(ui, front) ?? (() => []);
    const changed = difference(then, on(which.number));
    if (changed) throw new Error(`Somebody has worked on it: ${changed}`);
    // If two tracks of one name have changed places, the list reads as before.
    const twin = list.tracks.find((one) => one.number !== which.number && one.name === track.name && !ours.made(one.number) && !difference(then, on(one.number)));
    if (twin) throw new Error(`You may have made it, but track ${twin.number}, which you haven't made, looks just the same, and somebody may have swapped the two`);
    const selected = list.tracks.filter((one) => one.selected);
    return { front, tracks: list.tracks, mine, selected: selected.length === 1 && selected[0] === track };
  };

  /** Logic's question doesn't say which track it means: it is the selected one. Returns what speaks against its being ours. */
  const meansAnother = async (front: Front, { number, name }: Mine): Promise<string | undefined> => {
    try {
      const [track, ...more] = (await ui.tracks(front)).tracks.filter((one) => one.selected);
      if (track && !more.length && track.number === number && track.name === name) return undefined;
      return `it doesn't say which track it means, and by then ${track && !more.length ? `track ${track.number} ${quoted(track.name ?? '?', 60)}` : 'no single track'} was selected`;
    } catch (error) {
      return `it doesn't say which track it means, and which one is selected can't be seen while it is open: ${reasonOf(error)}`;
    }
  };

  /** Follows what comes of the one press, and answers the one question that we know. */
  const after = async ({ front: home, tracks: before, mine }: Seen, cancelled: AbortSignal): Promise<Track[]> => {
    const { number } = mine;
    let why = 'the track is still in the list';
    let asked: string | undefined;
    let answer: string | undefined;
    let because = '';
    for (const wait of LOOKS) {
      await pause(clock, wait);
      try {
        const front = await ui.front();
        if (front.dialog && answer === undefined) {
          const controls = await ui.dialog.controls();
          if (!controls) continue;
          asked = textOf(controls);
          // A window that shows how far something is has only "Cancel", and that would break it off.
          if (asked !== LOGIC.question && !controls.some(({ kind, name }) => kind === 'Button' && name && name !== LOGIC.no)) {
            why = `Logic shows ${quoted(asked, 200)}, which asks nothing, so we left it alone`;
            continue;
          }
          because = asked !== LOGIC.question || !mine.regions?.length ? "that doesn't come up for a part as you left it, so somebody has worked on it"
            : await meansAnother(front, mine) ?? (cancelled.aborted ? 'the call was cancelled' : '');
          const button = because ? LOGIC.no : LOGIC.yes;
          const which = controls.findIndex(({ kind, name, enabled }) => kind === 'Button' && name === button && enabled !== false);
          if (which < 0) throw new Left(`it has no button ${quoted(button)}`);
          await ui.dialog.press(controls, which).catch((error) => { throw new Left(`${quoted(button)} can't be pressed: ${reasonOf(error)}`); });
          answer = button;
          continue;
        }
        const wrong = notNow(front) ?? (sameProject(front, home) ? undefined : 'another project is in front now');
        if (wrong) {
          why = wrong;
          continue;
        }
        const list = await ui.tracks(front);
        if (!list.all) {
          why = "the track list couldn't be read to its end";
          continue;
        }
        const gone = missing(before, list.tracks, number);
        if (typeof gone === 'number') saw(front, list, true, { removed: gone });
        if (gone === number) return list.tracks;
        if (typeof gone === 'number') throw new Wrong(before.find((one) => one.number === gone)!);
        why = gone;
        if (answer === LOGIC.no && sameTracks(before, list.tracks)) break;
      } catch (error) {
        if (error instanceof Wrong) throw error;
        if (error instanceof Left) {
          throw new Error(`Logic asks: ${quoted(asked ?? '', 300)}. We left that open, because ${error.message}. Nothing else works in Logic until the person has answered it. `
            + 'Whether the track goes is up to them, so look with logic_session afterwards');
        }
        why = reasonOf(error);
      }
    }
    if (answer === LOGIC.no && why === 'the track is still in the list') {
      throw new Error(cancelled.aborted ? 'Cancelled. The track is still there'
        : `Logic asked: ${quoted(asked!, 300)}. We answered ${quoted(LOGIC.no)}, because ${because}. The track is still there. Ask the person`);
    }
    throw new Error(`Unknown: ${LOGIC.menu[1]} was chosen once${answer ? ` and Logic's question answered with ${quoted(answer)}` : ''}, but ${why}. The track may still go. `
      + 'Look with logic_session, and don\'t ask for this again: the next track may be in its place by then');
  };

  return {
    name: 'logic_remove_part',
    description: 'Take back a part that you have written: its track goes, with all that is on it, and everything below moves up by one. '
      + "Only for tracks that this server has made since it started, and only if they are as you left them; the person's own tracks always stay. "
      + "Single notes that somebody has changed, effects and another sound can't be seen from here, so if they may have worked on it, ask first. "
      + 'To correct a part, write the new one first and listen, and then take back the old one.',
    effect: 'edits',
    args: {
      number: { type: 'integer', minimum: 1, description: "The track's number in Logic's list now" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
    },
    required: ['number', 'name'],
    run: async (which: { number: number; name: string }, cancelled) => {
      const track = `Track ${which.number} ${quoted(which.name, 60)}`;
      const byHand = ' If the person wants it gone, they can select it and choose Track > Delete Track in Logic.';
      let nothing = 'Nothing was done.';
      const stop = (error: unknown): never => {
        const why = reasonOf(error);
        // What findTrack says already begins with the track.
        throw new Error(`${/^(No track|Track \d)/.test(why) ? '' : `${track} stays. `}${why}. ${nothing}${/^(You may|This server|Somebody|What was on)/.test(why) ? byHand : ''}`);
      };
      let seen = await look(which).catch(stop);
      if (!seen.selected) {
        const { confirmed } = await mixer.select({ ...which, cancelled }).catch(stop);
        nothing = "Nothing was deleted, but another track may be selected now than before.";
        if (!confirmed) stop("Logic didn't show that it is the selected one");
        seen = await look(which).catch(stop); // that took a while
        if (!seen.selected) stop("It isn't the one selected track any more");
      }
      if (cancelled.aborted) stop('Cancelled');

      const { mine } = seen;
      const pressed = ui.menu(LOGIC.menu, seen.front);
      await pressed.catch(stop); // it rejects only if nothing was pressed
      mine.doubt = 'Logic was asked once before to delete it, and it was still there afterwards';
      const left = await after(seen, cancelled).catch((error: Error) => {
        if (error instanceof Wrong) {
          const { number, name } = error.track;
          throw new Error(`${track} was meant to go, but track ${number} ${quoted(name ?? '?', 60)} went: somebody selected it at that very moment. `
            + 'Tell the person right away: Edit > Undo in Logic brings it back.');
        }
        throw new Error(`${track}: ${error.message}.`);
      });

      const below = left.filter(({ number }) => number >= which.number);
      const names = below.slice(0, 3).map(({ number, name }) => `${quoted(name ?? '?', 60)} is ${number} now`).join(', ');
      return `Took back track ${which.number} ${quoted(which.name, 60)}${mine.wrote ? `, with ${mine.wrote}` : '; it was empty'}.`
        + (below.length ? ` Everything below it has moved up by one: ${names}${below.length > 3 ? ' and so on' : ''}.` : '')
        + ' If that was a mistake, the person can choose Edit > Undo in Logic, as long as nothing else has been done since.';
    },
  };
}

/** Another track went than the one that was meant. */
class Wrong extends Error {
  constructor(readonly track: Track) {
    super();
  }
}

/** Logic's question is open, and a person has to answer it. */
class Left extends Error {}

/** What is different on the track from how we left it, or undefined. */
function difference(then: Region[], now: Region[]): string | undefined {
  const said = ({ length }: Region[]) => (length === 0 ? 'nothing' : length === 1 ? '1 region' : `${length} regions`);
  if (then.length !== now.length) return `there ${now.length > 1 ? 'are' : 'is'} ${said(now)} on it now, and you left ${said(then)}`;
  return then.every(({ name, start, end }, i) => name === now[i]!.name && start === now[i]!.start && end === now[i]!.end) ? undefined : 'what is on it has another name or place now';
}

/**
 * The number of the one track that has gone, if all others are as they were
 * and have closed up. Tracks of the same name look alike, and then it is ours:
 * it was the one selected when we pressed.
 */
function missing(before: Track[], after: Track[], ours: number): number | string {
  if (sameTracks(before, after)) return 'the track is still in the list';
  const without = (gone: number) => before.filter(({ number }) => number !== gone).map(({ number, name }) => ({ number: number > gone ? number - 1 : number, name }));
  return [ours, ...before.map(({ number }) => number)].find((gone) => sameTracks(without(gone), after)) ?? 'the track list has changed in another way than by one track less';
}

/** A dialog's texts, on one line. */
const textOf = (controls: Control[]) => controls.filter(({ kind }) => kind === 'StaticText').map(({ value }) => String(value ?? '')).join(' ').replace(/\s+/g, ' ').trim();

const reasonOf = (error: unknown) => (typeof error === 'string' ? error : whyOf(error)).replace(/\.$/, '');

function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}
