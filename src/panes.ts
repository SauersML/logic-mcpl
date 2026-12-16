/**
 * Opens a part of Logic's window for as long as a tool needs it, and leaves
 * the window as the person had it. What Logic takes away to make room for it
 * comes back, too.
 */
import { until } from './songs.js';
import { notNow, sameProject } from './tools/add-track.js';
import { quoted } from './view.js';
import type { Clock, Front, Pane, UiWire } from './wires.js';

/** Guess. How long a part takes to come or go. */
export const MOVES_MS = 5000;

export interface Lent {
  /** Puts the window back, and says how that went. It says nothing if nothing was opened. It never rejects. */
  giveBack(): Promise<string>;
}

/**
 * `busy` tells why nothing may be pressed now, as while Logic plays. Rejects
 * with nothing changed, or saying what is, if the part can't be opened.
 */
export async function openPane({ ui, clock }: { ui: UiWire; clock: Clock }, home: Front, which: Pane, busy: () => string | undefined): Promise<Lent> {
  const nothing: Lent = { giveBack: async () => '' };
  const { panes, pane } = ui;
  if (!panes || !pane) return nothing;
  const before = await panes(home);
  if (before[which] !== false) return nothing; // open, or nobody can tell

  /** What is open once it is as it should be, or undefined. */
  const seen = (fits: (now: Partial<Record<Pane, boolean>>) => boolean) => until(clock, MOVES_MS, undefined, async () => {
    const now = await panes(await ui.front());
    return fits(now) ? now : undefined;
  });

  await pane(home, which, true);
  const opened = await seen((now) => now[which] === true);
  if (!opened) throw new Error(`Logic was asked once to open its ${which}, and it can't be seen that it did`);
  const pushedOut = (Object.keys(before) as Pane[]).filter((other) => before[other] && opened[other] === false);

  return {
    giveBack: async () => {
      const left = (why: string) => `The ${which} was opened for this, and is still open: ${why.replace(/\.$/, '')}.`;
      try {
        const now = await ui.front();
        const why = busy() ?? notNow(now) ?? (sameProject(now, home) ? undefined : 'another project is in front now');
        if (why) return left(why);
        if (!(await panes(now))[which]) return `The ${which} was opened for this, and somebody has closed it since.`;
        await pane(now, which, false);
        if (!await seen((after) => after[which] === false)) return left("Logic was asked once to close it, and it can't be seen that it did");
        const missing: Pane[] = [];
        for (const other of pushedOut) {
          const after = await ui.front();
          if (!(await panes(after))[other]) await pane(after, other, true);
          if (!await seen((then) => then[other] === true)) missing.push(other);
        }
        return missing.length ? `The ${which} was opened for this and is closed again, but ${missing.map((other) => quoted(other)).join(' and ')} went away for it and didn't come back.`
          : `The ${which} was opened for this, and the window is as it was before.`;
      } catch (error) {
        return left(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/** Whether automation is shown in the tracks area. Undefined if nobody can tell. `front` rejects if Logic must be left alone. */
async function lanesShown(ui: UiWire, front: () => Promise<Front>): Promise<boolean | undefined> {
  const seen = await front();
  return (await ui.views?.(seen).catch(() => undefined))?.Automation;
}

/**
 * Shows or hides automation, and says whether it had to. While it is shown,
 * Logic doesn't say which regions there are [measured in 13.0.1], so whoever
 * needs them hides it first. If it can't be told how it is now, nothing is pressed.
 */
export async function turnLanes({ ui, clock }: { ui: UiWire; clock: Clock }, front: () => Promise<Front>, shown: boolean): Promise<boolean> {
  if (!ui.pane || await lanesShown(ui, front) !== !shown) return false;
  await ui.pane(await front(), 'Automation', shown);
  if (await until(clock, MOVES_MS, undefined, async () => (await lanesShown(ui, front) === shown ? true : undefined))) return true;
  throw new Error(`Unknown: Logic was asked once to ${shown ? 'show' : 'hide'} its automation, and it can't be seen that it did`);
}

/** Hides automation for one short look, and shows it again: the person is to see it. */
export async function withoutLanes<T>(wires: { ui: UiWire; clock: Clock }, front: () => Promise<Front>, look: () => Promise<T>): Promise<T> {
  const were = await lanesShown(wires.ui, front);
  if (were) await turnLanes(wires, front, false).catch(() => {}); // then the look says what is in its way
  try {
    return await look();
  } finally {
    if (were) await turnLanes(wires, front, true).catch(() => {});
  }
}
