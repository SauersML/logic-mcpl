import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, ListedTrack, UiWire, Wires } from '../wires.js';

const NEW_TRACK = ['Track', 'New Software Instrument Track'];
/** When to look for the new track after the press, in ms. A guess, until the check has seen how long Logic takes. */
const LOOKS = [500, 1500];

export type Added =
  | { track: ListedTrack }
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
  const before = await ui.tracks();
  if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');

  const pressed = await ui.menu(NEW_TRACK, seen);
  let why = pressed === 'unknown' ? "Logic didn't answer the menu" : 'no new track is in the list yet';
  for (const wait of LOOKS) {
    await pause(clock, wait);
    if (cancelled.aborted) break;
    const look = await lookFor(ui, before, seen.project);
    if (typeof look !== 'string') return { track: look };
    why = look;
  }
  return { unknown: why };
}

/** The new track, or why it can't be told. */
async function lookFor(ui: UiWire, before: ListedTrack[], home: Front['project']): Promise<ListedTrack | string> {
  try {
    const { typing, dialog, project } = await ui.front();
    if (typing) return 'someone is typing in Logic, so I stopped looking';
    if (dialog) return `Logic has opened a dialog: ${quoted(dialog, 200)}`;
    if (project !== home) return 'another project is in front now';
    return newcomer(before, await ui.tracks());
  } catch (error) {
    return `the track list can't be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

/** The one track in `after` without which the list is as it was. Among neighbours with the same name, the selected one. */
function newcomer(before: ListedTrack[], after: ListedTrack[]): ListedTrack | string {
  if (after.length === before.length) return 'no new track is in the list yet';
  const names = before.map((track) => track.name);
  const fitting = after.filter((track) => {
    const others = after.filter((other) => other !== track);
    return others.length === names.length && others.every((other, i) => other.name === names[i]);
  });
  const selected = fitting.filter((track) => track.selected);
  const found = fitting.length === 1 ? fitting[0] : selected.length === 1 ? selected[0] : undefined;
  return found ?? 'the track list has changed in more than one way, so nobody can tell which track is new';
}

function pause(clock: Clock, ms: number): Promise<void> {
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
      return `Track ${number} ${quoted(name, 60)} is new and empty${selected ? ', and selected' : ''}. Its instrument was not chosen by us. Any track below it has moved down by one.`;
    },
  };
}
