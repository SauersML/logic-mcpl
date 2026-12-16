import type { Track } from '../logic.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, UiWire, Wires } from '../wires.js';

const NEW_TRACK = ['Track', 'New Software Instrument Track'];
/** When to look for the new track after the press, in ms. A guess, until the check has seen how long Logic takes. */
const LOOKS = [500, 1500];

export type Added =
  | { track: Track }
  /** Pressed, and not seen what came of it. */
  | { unknown: string };

/**
 * Adds an empty software instrument track below the selected one. Presses
 * once, and says it is there only when Logic's own track list shows it.
 * Throws if nothing was done.
 */
export async function addTrack({ ui, clock }: Pick<Wires, 'ui' | 'clock'>, cancelled: AbortSignal): Promise<Added> {
  if (!ui) throw new Error("Logic's menus are closed to us: macOS Accessibility isn't allowed for this program. Nothing was done.");
  const seen = await ui.front();
  if (seen.typing) throw new Error('Someone is typing in Logic. Nothing was done.');
  if (seen.dialog) throw new Error(`A dialog is open in Logic: ${quoted(seen.dialog, 200)}. Nothing was done.`);
  const before = await ui.tracks(seen);
  if (!before.all) throw new Error("The track list couldn't be read to its end. Nothing was done.");
  if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');

  const pressed = await ui.menu(NEW_TRACK, seen);
  let why = pressed === 'unknown' ? "Logic didn't answer the menu" : 'no new track is in the list yet';
  for (const wait of LOOKS) {
    await pause(clock, wait);
    if (cancelled.aborted) break;
    const look = await lookFor(ui, before.tracks, seen.project);
    if (typeof look !== 'string') return { track: look };
    why = look;
  }
  return { unknown: why };
}

/** The new track, or why it can't be told. */
async function lookFor(ui: UiWire, before: Track[], home: Front['project']): Promise<Track | string> {
  try {
    const now = await ui.front();
    if (now.typing) return 'someone is typing in Logic, so the track list was left alone';
    if (now.dialog) return `Logic has opened a dialog: ${quoted(now.dialog, 200)}`;
    if (now.project !== home) return 'another project is in front now';
    const { tracks, all } = await ui.tracks(now);
    return all ? newcomer(before, tracks) : "the track list couldn't be read to its end";
  } catch (error) {
    return `the track list can't be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

/**
 * The one track in `after` without which the list is as it was. Next to a
 * track with the same name the list alone can't tell which of them is new, and
 * the wrong answer would be someone's own track. Then the new one must also be
 * where Logic puts it, right below the track that was selected, and selected
 * in its place.
 */
function newcomer(before: Track[], after: Track[]): Track | string {
  if (after.length === before.length) return 'no new track is in the list yet';
  const fitting = after.filter((track) => {
    const others = after.filter((other) => other !== track);
    return others.length === before.length && others.every((other, i) => other.name === before[i]!.name);
  });
  if (fitting.length === 0) return 'the track list has changed in more than one way, so nobody can tell which track is new';
  if (fitting.length === 1) return fitting[0]!;
  const [was, ...more] = before.filter((track) => track.selected);
  const [is, ...others] = after.filter((track) => track.selected);
  if (was && is && !more.length && !others.length && is.number === was.number + 1 && fitting.includes(is)) return is;
  return `tracks ${fitting.map((track) => track.number).join(' and ')} have the same name, so nobody can tell which one is new`;
}

export function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}

export function addTrackTool(wires: Pick<Wires, 'ui' | 'clock'>): Tool {
  return {
    name: 'logic_add_track',
    description: 'Add an empty software instrument track below the selected one. It gets the instrument Logic gives new tracks; '
      + 'choosing one is not possible yet, so tell the person if it matters.',
    effect: 'edits',
    run: async (_args, cancelled) => {
      const added = await addTrack(wires, cancelled);
      if ('unknown' in added) return `Unknown: the menu item was pressed once, but ${added.unknown}. Look at the track list before you try again, or there may be two.`;
      const { number, name, selected } = added.track;
      return `Track ${number}${name === undefined ? '' : ` ${quoted(name, 60)}`} is new and empty${selected ? ', and selected' : ''}. Its instrument was not chosen by us. Any track below it has moved down by one.`;
    },
  };
}
