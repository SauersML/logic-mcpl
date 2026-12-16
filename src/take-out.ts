/** Takes one whole region off its track, and nothing else. What it was is the caller's to know: here nobody looks at its notes. */
import { sameRegion } from './event-list.js';
import { until } from './songs.js';
import { sameProject } from './tools/add-track.js';
import { notNowFor } from './tools/place-part.js';
import { quoted } from './view.js';
import type { Clock, Front, Region, UiWire } from './wires.js';

const LOGIC = {
  deselect: ['Edit', 'Select', 'Deselect All'],
  remove: ['Edit', 'Delete'], // and not Cut, which would take the place of what the person has copied
};
/** Guess. */
const PATIENCE_MS = 5000;

export type Taking = UiWire & Required<Pick<UiWire, 'regions' | 'choose' | 'panes'>>;
export const canTakeOut = (ui: UiWire | undefined): ui is Taking => !!(ui?.regions && ui.choose && ui.panes);

/** Delete is meant for what is selected in an editor, if one has the keyboard [guess]. What can't be seen counts as open. */
async function noEditor(ui: Taking, front: Front): Promise<void> {
  const panes = await ui.panes(front);
  for (const which of ['Editors', 'List Editors'] as const) {
    if (panes[which] === false) continue;
    const it = which === 'Editors' ? 'an editor such as the Piano Roll is' : 'the List Editors are';
    throw new Error(`${panes[which] ? it[0]!.toUpperCase() + it.slice(1) : `It can't be seen whether ${it}`} open, and Edit > Delete could take what is selected there. Close that first`);
  }
}

/**
 * `busy` tells why Logic must be left alone now. Throws if the region isn't
 * plainly gone, or if anything else is; the last sentence says what is known
 * about it then. It presses Delete once, and never again.
 */
export async function takeOut(region: Region, { ui, clock }: { ui: Taking; clock: Clock }, home: Front, busy: () => string | undefined, cancelled: AbortSignal): Promise<void> {
  const it = `the region ${quoted(region.name, 60)} on track ${region.track}`;
  const here = async (): Promise<Front> => {
    const front = await ui.front();
    const why = busy() ?? notNowFor(front) ?? (sameProject(front, home) ? undefined : 'Another project is in front now');
    if (why) throw new Error(why);
    return front;
  };
  const look = async () => {
    const front = await here();
    return { front, regions: await ui.regions(front) };
  };
  /** Waits for it. If it doesn't come because somebody has, that is the reason. */
  const wait = async (is: (regions: Region[]) => boolean, otherwise: string) => {
    const found = await until(clock, PATIENCE_MS, undefined, async () => {
      const now = await look();
      return is(now.regions) ? now : undefined;
    });
    if (found) return found;
    await here();
    throw new Error(otherwise);
  };
  const onlyIt = (regions: Region[]) => {
    const some = regions.filter(({ selected }) => selected !== false); // what Logic doesn't say counts, too
    return some.length === 1 && sameRegion(some[0]!, region);
  };

  let left = `${it[0]!.toUpperCase()}${it.slice(1)} is still there`;
  try {
    if (cancelled.aborted) throw new Error('Cancelled');
    const first = await look();
    const twins = first.regions.filter((one) => sameRegion(one, region)).length;
    if (twins !== 1) throw new Error(twins ? `${twins} regions there have the same name and the same bars, and nobody can tell which is which` : `There is no such region any more: ${it}`);
    await noEditor(ui, first.front);
    // One that is scrolled out of the window can be selected without anyone seeing it, and would go with it.
    await ui.menu(LOGIC.deselect, first.front);
    const free = await wait((regions) => regions.every(({ selected }) => selected === false), "Logic was asked to select nothing, and it can't be seen that it did");
    await ui.choose(free.front, region);
    await wait(onlyIt, `Logic was asked to select ${it} and no other, and it can't be seen that it did`);
    // Everything once more, right before the press.
    const last = await look();
    await noEditor(ui, last.front);
    if (!onlyIt(last.regions) || !same(last.regions, first.regions)) throw new Error('Somebody has changed something meanwhile');
    if (cancelled.aborted) throw new Error('Cancelled');
    left = `Unknown: Edit > Delete was pressed once for ${it}, and it can't be seen what came of it. Look before you try again. Edit > Undo in Logic brings back what is gone`;
    await ui.menu(LOGIC.remove, last.front);
    await wait((regions) => same(regions, first.regions.filter((one) => !sameRegion(one, region))), 'Logic shows something else than all regions but this one');
  } catch (error) {
    const why = (error instanceof Error ? error.message : String(error)).replace(/( Nothing was (done|pressed))?\.?$/, '');
    throw new Error(`${why.replace(/\.$/, '')}. ${left}.`);
  }
}

/** The same regions, whatever their order and whichever are selected. */
function same(one: Region[], other: Region[]): boolean {
  const [a, b] = [one, other].map((list) => list.map(({ name, start, end, track }) => JSON.stringify([name, start, end, track])).sort());
  return a!.join() === b!.join();
}
