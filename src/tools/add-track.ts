import type { Track } from '../logic.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, UiWire, Wires } from '../wires.js';

/** The first is from the manual, the second was pressed in Logic 13. */
const NEW_TRACK = { instrument: ['Track', 'New Software Instrument Track'], audio: ['Track', 'New Audio Track'] };
/** When to look for the new track after the press, in ms. A guess, until the check has seen how long Logic takes. */
const LOOKS = [500, 1500];

export type Added =
  | { track: Track }
  /** Pressed, and not seen what came of it. */
  | { unknown: string };

/** Told each list of tracks that was read. `ours`: the only difference to the one before is the new track. */
export type Saw = (front: Front, list: Awaited<ReturnType<UiWire['tracks']>>, ours: boolean) => void;

/**
 * Adds an empty track below the selected one, for an instrument if nothing else is said. Presses
 * once, and says it is there only when Logic's own track list shows it.
 * Throws if nothing was done.
 */
export async function addTrack({ ui, clock }: Pick<Wires, 'ui' | 'clock'>, cancelled: AbortSignal, saw: Saw = () => {}, kind: keyof typeof NEW_TRACK = 'instrument'): Promise<Added> {
  if (!ui) throw new Error("Logic's menus are closed to us: macOS Accessibility isn't allowed for this program. Nothing was done.");
  const seen = await ui.front();
  const why = notNow(seen);
  if (why) throw new Error(`${why}. Nothing was done.`);
  const before = await ui.tracks(seen);
  if (!before.all) throw new Error("The track list couldn't be read to its end. Nothing was done.");
  saw(seen, before, false);
  if (before.tracks.length > 0 && before.tracks.filter((track) => track.selected).length !== 1) {
    throw new Error('A new track goes below the selected one, and not exactly one is selected. Nothing was done.');
  }
  if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');

  const pressed = await ui.menu(NEW_TRACK[kind], seen);
  let missing = pressed === 'unknown' ? "Logic didn't answer the menu" : 'no new track is in the list yet';
  for (const wait of LOOKS) {
    await pause(clock, wait);
    if (cancelled.aborted) break;
    const look = await lookFor(ui, before.tracks, seen, saw);
    if (typeof look !== 'string') return { track: look };
    missing = look;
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
    if (typeof found !== 'string') saw(now, list, true);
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
export function notNow({ typing, dialog }: Front): string | undefined {
  if (typing) return 'Someone is typing in Logic';
  if (typing === undefined) return "It can't be seen whether someone is typing in Logic";
  if (dialog === undefined) return "It can't be seen whether a dialog is open in Logic";
  return dialog === null ? undefined : `A dialog is open in Logic: ${quoted(dialog, 200)}`;
}

/** Whether this is the same project. All songs that were never saved have `null`, so there the title has to tell. Not knowing is a no. */
export function sameProject(one: Front, other: Front): boolean {
  if (one.project === undefined || one.project !== other.project) return false;
  return one.project !== null || (one.title !== undefined && one.title === other.title);
}

function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}

export function addTrackTool(wires: Pick<Wires, 'ui' | 'clock'>, saw?: Saw): Tool {
  return {
    name: 'logic_add_track',
    description: 'Add an empty software instrument track below the selected one, for the person to play or record on. For notes you write you need none: '
      + 'logic_write_part makes a track of its own. The new track gets the instrument Logic gives new tracks; '
      + 'choosing one is not possible yet, so tell the person if it matters.',
    effect: 'edits',
    run: async (_args, cancelled) => {
      const added = await addTrack(wires, cancelled, saw);
      if ('unknown' in added) throw new Error(`Unknown: the menu item was pressed once, but ${added.unknown}. Look at the track list before you try again, or there may be two.`);
      const { number, name, selected } = added.track;
      return `Track ${number}${name === undefined ? '' : ` ${quoted(name, 60)}`} is new and empty${selected ? ', and selected' : ''}. Its instrument was not chosen by us. Any track below it has moved down by one.`;
    },
  };
}
