import type { Track } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { Did, OurTracks } from '../ours.js';
import { makeRoom } from '../panes.js';
import type { Tool } from '../server.js';
import { STILL } from '../still.js';
import { quoted } from '../view.js';
import type { Clock, Front, UiWire, Wires } from '../wires.js';
import { asName, nameIt } from './name-it.js';
import type { Rename } from './rename.js';

/** The first is from the manual, the second was pressed in Logic 13. */
const NEW_TRACK = { instrument: ['Track', 'New Software Instrument Track'], audio: ['Track', 'New Audio Track'] };
/** When to look for the new track after the press, in ms. A guess, until the check has seen how long Logic takes. */
const LOOKS = [500, 1500];

export type Added =
  | { track: Track; /** None that Logic showed was selected, so this one was first. */ first?: Track; /** The person gets their own selection back. */ back: boolean }
  /** Pressed, and not seen what came of it. */
  | { unknown: string };

/** Told each list of tracks that was read. `ours`: all that is different from the one before is our own doing, and `did` is what we did. */
export type Saw = (front: Front, list: Awaited<ReturnType<UiWire['tracks']>>, ours: boolean, did?: Did) => void;

/** Selects tracks, and can give the person theirs back when Logic has selected a new one. */
export type Lender = Pick<Mixer, 'select' | 'theirs' | 'lends' | 'minds'>;

/** Brings all tracks in sight before one more comes, if it can. Whether something was pressed for that. */
export type Room = (front: Front, list: Awaited<ReturnType<UiWire['tracks']>>) => Promise<boolean>;

/**
 * Adds an empty track below the selected one, for an instrument if nothing else is said. Presses
 * once, and says it is there only when Logic's own track list shows it.
 * Throws if no track was added.
 *
 * If no track is selected, Logic greys the menu item out, as in a song that it
 * has just made from a MIDI file [measured]. Then `mixer` selects the last one.
 * Hidden tracks and those in a closed stack aren't in the list, so the answer
 * speaks only of the tracks Logic shows.
 *
 * Those out of sight aren't in it either. If Logic scrolls to the new one, the
 * list can be as long as before, so `room` is asked first to bring all in sight.
 * It tells whether it has done something; then everything is read again.
 *
 * Logic selects the new track. With a `mixer` the person has their own back at
 * the end of the call, and with `ours` the next one goes below this one.
 */
export async function addTrack({ ui, clock }: Pick<Wires, 'ui' | 'clock'>, cancelled: AbortSignal, saw: Saw = () => {}, mixer?: Lender, kind: keyof typeof NEW_TRACK = 'instrument', room?: Room, ours?: OurTracks): Promise<Added> {
  if (!ui) throw new Error("Logic's menus are closed to us: macOS Accessibility isn't allowed for this program. logic_check says how the person can allow it. Nothing was done.");
  let did = 'Nothing was done';
  let home: Front | undefined;
  const look = async () => {
    const seen = await ui.front();
    const why = notNow(seen) ?? (home && !sameProject(seen, home) ? 'Another project is in front now' : undefined); // what comes in between can take a moment
    if (why) throw new Error(`${why}. ${did}.`);
    home ??= seen;
    const before = await ui.tracks(seen);
    if (!before.all) throw new Error(`${whyCut(before)}. ${did}.`);
    return { seen, before };
  };
  let { seen, before } = await look();
  if (await room?.(seen, before)) ({ seen, before } = await look());
  saw(seen, before, false);
  if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');

  const last = before.tracks.at(-1);
  let first: Track | undefined;
  if (mixer && last?.name !== undefined && !before.tracks.some((track) => track.selected)) {
    const called = `track ${last.number} ${quoted(last.name, 60)}`;
    const { confirmed } = await mixer.select({ number: last.number, name: last.name, cancelled }).catch((error: unknown) => {
      throw new Error(`None of the tracks that Logic shows is selected, so we tried to select ${called}: ${whyOf(error).replace(/\.$/, '')}. Nothing was done.`);
    });
    if (!confirmed) throw new Error(`None of the tracks that Logic shows is selected. The desk's button for ${called} was pressed once, and Logic doesn't show it as selected. Look with logic_session before you try again. No track was added.`);
    first = last;
    did = `Only ${called} was selected, because none that Logic shows was`;
    ({ seen, before } = await look());
  }
  // If the selected one isn't the person's, a tool has chosen the place itself.
  const place = before.tracks.find((track) => track.selected), above = place && place === mixer?.theirs(before.tracks) ? ours?.lastBeside(place) : undefined;
  if (mixer && above?.name !== undefined) {
    // If that can't be done, the new one only stands somewhere else. The checks below say if something is wrong.
    await mixer.select({ number: above.number, name: above.name, cancelled }).catch(() => {});
    ({ seen, before } = await look());
  }
  if (before.tracks.length > 0 && before.tracks.filter((track) => track.selected).length !== 1) {
    throw new Error(`A new track goes below the selected one, and not exactly one is selected; logic_set_track with select: true makes it one. ${did}.`);
  }
  if (cancelled.aborted) throw new Error(`Cancelled. ${did}.`);
  const theirs = mixer?.theirs(before.tracks), came = theirs && ours?.comes(theirs);
  const lent = await mixer?.lends(seen, before.tracks).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.$/, '')}. ${did}.`); });
  if (cancelled.aborted) throw new Error(`Cancelled. ${did}.`);

  const pressed = await ui.menu(NEW_TRACK[kind], seen).catch((error: unknown) => {
    const selected = before.tracks.find((track) => track.selected);
    throw new Error(`${whyOf(error)} In front is ${quoted(seen.title ?? '?', 100)}, and ${selected ? `track ${selected.number} ${quoted(selected.name ?? '?', 60)} is selected` : 'the song has no tracks'}. No track was added.`);
  });
  let missing = pressed === 'unknown' ? "Logic didn't answer the menu" : 'no new track is in the list yet';
  for (const wait of LOOKS) {
    await pause(clock, wait);
    if (cancelled.aborted) break;
    const found = await lookFor(ui, before.tracks, seen, saw);
    if (typeof found !== 'string') {
      lent?.(found);
      came?.(found);
      return { track: found, ...first && { first }, back: theirs !== undefined };
    }
    missing = found;
  }
  return { unknown: missing };
}

/** The new track, or why it can't be told. */
async function lookFor(ui: UiWire, before: Track[], home: Front, saw: Saw): Promise<Track | string> {
  try {
    const now = await ui.front();
    const why = notNow(now);
    if (why) return `the track list was left alone. ${why}`;
    if (!sameProject(now, home)) return 'another project is in front now';
    const list = await ui.tracks(now);
    if (!list.all) return "the track list couldn't be read to its end";
    const found = newcomer(before, list.tracks);
    if (typeof found !== 'string') saw(now, list, true, { added: found.number });
    return found;
  } catch (error) {
    return `the track list can't be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

/**
 * The new track, only if it is where Logic puts it: right below the track that
 * was selected, and selected in its place, with everything else as it was. One
 * more name in the list proves nothing: someone may have dragged in a file.
 */
function newcomer(before: Track[], after: Track[]): Track | string {
  if (after.length === before.length) return 'no new track is in the list yet';
  const [track, ...more] = after.filter((one) => one.selected);
  const rest = after.filter((one) => one !== track);
  if (rest.length !== before.length || rest.some((one, i) => one.name !== before[i]!.name)) {
    return 'the track list has changed in another way than by one new, selected track';
  }
  const below = before.find((one) => one.selected)?.number ?? 0;
  if (!track || more.length || track.number !== below + 1) return 'the one selected track is not where a new one would be, so nobody can tell which is new';
  return track;
}

/** Why Logic must be left alone at this moment. Not being able to see it is a reason too. */
export function notNow({ typing, dialog, silent }: Front): string | undefined {
  if (silent) return STILL;
  if (typing) return 'Someone is typing in Logic';
  if (typing === undefined) return "It can't be seen whether someone is typing in Logic. Try again when nobody has touched this Mac for 10 seconds";
  if (dialog === undefined) return "It can't be seen whether a dialog is open in Logic";
  return dialog === null ? undefined : `A dialog is open in Logic, and only the person can answer it: ${quoted(dialog, 200)}`;
}

export const LIST_CUT = "The track list couldn't be read to its end; try again in a moment";

/** Which rows of the list can't be read. That doesn't get better by trying again. */
export const oddRows = (odd: number[]): string => `${odd.length === 1 ? `Row ${odd[0]}` : `Rows ${odd.join(', ')}`} of Logic's list of tracks, counted from the top, can't be read: Logic words ${odd.length === 1 ? "that track's header" : "those tracks' headers"} in a way we don't know`;

/** Why a list isn't enough for a tool that has to know all tracks. */
export const whyCut = ({ odd }: { odd?: number[] }): string => (odd?.length ? oddRows(odd) : LIST_CUT);

/** A track was to be selected, and `now` is instead, as far as we know. */
export const notSelected = (now: Track | undefined): string => `The track couldn't be selected${now ? `: track ${now.number} is` : ''}. logic_session shows the tracks as they are now`;

/** The inspector shows the selected track, and we have just selected `wanted`. */
export const otherShown = (shown: string, wanted: string): string => `The inspector shows ${quoted(shown, 60)}, not ${quoted(wanted, 60)}. Perhaps someone has selected another track, so try again`;

/** Whether this is the same project. All songs that were never saved have `null`, so there the title has to tell. Not knowing is a no. */
export function sameProject(one: Front, other: Front): boolean {
  if (one.project === undefined || one.project !== other.project) return false;
  return one.project !== null || (one.title !== undefined && one.title === other.title);
}

function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}

/** `rename`: only where a name can be given. */
export function addTrackTool(wires: Pick<Wires, 'ui' | 'clock'>, saw?: Saw, mixer?: Lender, rename?: Rename, ours?: OurTracks): Tool {
  const { ui, clock } = wires;
  return {
    name: 'logic_add_track',
    description: 'Add an empty software instrument track below the selected one and those you have added there before, or at the end if none is selected, for the person to play or record on. For notes you write you need none: '
      + 'logic_write_part makes a track of its own. ' + (rename ? 'With `name` it is called that at once. ' : '')
      + (mixer ? 'The person keeps the track they have selected; logic_set_track with select: true gives them the new one. ' : '') + 'The new track gets the instrument Logic gives new tracks; '
      + (wires.ui?.strip ? 'logic_sound gives it another.' : 'choosing one is not possible yet, so tell the person if it matters.'),
    effect: 'edits',
    ...rename && { args: { name: { type: 'string', minLength: 1, maxLength: 100, description: 'What it is called, "Kick". Left out, it has the name that Logic gives new tracks, as others may, too' } } },
    run: async ({ name: wish }: { name?: string }, cancelled) => {
      const wanted = wish === undefined ? undefined : asName(wish);
      if (wish !== undefined && wanted === undefined) throw new Error('name has to be one line with something in it, 100 characters at most. Nothing was done.');
      let also = '';
      const added = await addTrack(wires, cancelled, saw, mixer, 'instrument', async (front, list) => {
        const pressed = ui && await makeRoom({ ui, clock }, front, list, 1, cancelled);
        if (!pressed) return false;
        also = ` ${pressed}`;
        return true;
      }, ours).catch((error: Error) => {
        throw also ? new Error(`${error.message.replace('Nothing was done.', 'No track was added.')}${also}`) : error;
      });
      if ('unknown' in added) throw new Error(`Unknown: the menu item was pressed once, but ${added.unknown}. Look with logic_session before you try again, or there may be two.${also}`);
      const { track: { number, name: given, selected }, first, back } = added;
      const { called, says } = given === undefined ? { called: undefined, says: wanted && "It didn't get its name: Logic doesn't say what it is called now." }
        : await nameIt(rename, { number, name: given, cancelled }, wanted);
      const is = `Track ${number}${called === undefined ? '' : ` ${quoted(called, 60)}`} is new and empty${selected && !back ? ', and selected' : ''}. `
        + (first ? `None of the tracks that Logic shows was selected, so track ${first.number} ${quoted(first.name ?? '?', 60)} was selected first, and the new one is below it. ` : '')
        + `Its instrument was not chosen by us. Any track below it has moved down by one.${says ? ` ${says}` : ''}${also}`;
      if (wanted !== undefined && called !== wanted) throw new Error(`Only in part: ${is} Don't add another one: logic_set_track with newName names this one.`);
      return is;
    },
  };
}
