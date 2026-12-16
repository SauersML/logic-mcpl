/**
 * logic_locators: where the cycle area begins and ends, for Logic's commands
 * that take a whole section. The desk can put either end to where the playhead
 * is, so the playhead goes there first. The desk doesn't show where they are:
 * to see one, the playhead goes to it by Logic's own menu, and the clock tells.
 * That is another way than the one it was set by.
 */

import type { Desk } from '../desk.js';
import { notAtRest, unsaid } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Tool } from '../server.js';
import type { Front, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';

/** How long the playhead may take. Guess. */
const MOVES_MS = 2000;
/** The clock may come digit by digit. Once it is still for so long, the place is whole. Guess. */
const STILL_MS = 150;

const LOOK = 'logic_locators without bars says where they are';

type End = 'left' | 'right';
type Ends = Record<End, string>;
type Ready = UiWire & Required<Pick<UiWire, 'playhead' | 'locator'>>;

/** Whether the playhead can go to a bar, and to the locators. */
export const canSetLocators = (ui: UiWire | undefined): ui is Ready => ui?.playhead !== undefined && ui.locator !== undefined;

export function locatorsTool(ui: Ready, desk: Desk): Tool {
  return {
    name: 'logic_locators',
    description: "Where the cycle area begins and ends in Logic: its left and its right locator. Say both, or neither to hear where they are. "
      + 'Logic goes by them when a whole section is cut out, inserted or repeated (Edit > Cut/Insert Time), and when the cycle is on. '
      + 'Only the locators change, and the playhead ends at one of them. Cycle stays on or off as it was; logic_transport switches it. Logic must be stopped.',
    effect: 'edits',
    args: {
      left: { type: 'integer', minimum: 1, maximum: 998, description: 'The bar at whose beginning the section begins' },
      right: { type: 'integer', minimum: 2, maximum: 999, description: 'The bar at whose beginning it ends: 9 and 17 are the eight bars 9-16' },
    },
    run: async ({ left, right }: { left?: number; right?: number }, cancelled) => {
      if ((left === undefined) !== (right === undefined)) throw new Error('Say both, left and right, or neither to hear where they are. Nothing was done.');
      if (left !== undefined && left >= right!) throw new Error(`The left locator has to come before the right one, and bar ${left} doesn't come before bar ${right}. Nothing was done.`);
      const home = await ui.front();
      const { cycle } = desk.transport;
      const why = notNow(home) ?? notAtRest(desk.transport) ?? (cycle === undefined ? unsaid('cycle is on') : undefined);
      if (why) throw new Error(`${why}. Nothing was done.`);

      const front = async (): Promise<Front> => {
        if (cancelled.aborted) throw new Error('Cancelled');
        const now = await ui.front();
        const not = notNow(now) ?? notAtRest(desk.transport) ?? (sameProject(now, home) ? undefined : 'Another project is in front now');
        if (not) throw new Error(not);
        return now;
      };
      /** The place on the clock, once it stands still. */
      const still = async (): Promise<string | undefined> => {
        for (;;) {
          const { state, position } = desk.transport;
          if (state !== 'stopped') throw new Error(notAtRest(desk.transport));
          if (!(await desk.until(() => desk.transport.position !== position, STILL_MS))) return position;
        }
      };
      /** Sends the playhead to a locator. Where it is then, or undefined if it didn't move. */
      const goTo = async (end: End): Promise<string | undefined> => {
        const before = desk.transport.position;
        await ui.locator(await front(), end);
        const moved = () => desk.transport.position !== undefined && desk.transport.position !== before;
        if (await desk.until(moved, MOVES_MS)) return still();
        if (before === undefined) throw new Error("The desk's clock doesn't say in which bar the playhead is. Perhaps it shows time instead of bars");
        return undefined;
      };
      /** Where both are. If the playhead doesn't move, it may have been there, or Logic hasn't done it: then it comes back once more, from the other end. */
      const look = async (first: End): Promise<Ends> => {
        const seen: Partial<Ends> = {}, second = other(first);
        for (const end of [first, second, first, second]) {
          const at = await goTo(end);
          if (at !== undefined) seen[end] = at;
          const { left: from, right: to } = seen;
          if (from !== undefined && to !== undefined) return { left: from, right: to };
        }
        throw new Error('The playhead was sent to both locators, and it stays where it is');
      };
      const playhead = () => `The playhead is at ${placeText(desk.transport.position)} now.`;

      let did = 'Neither of them was moved';
      const moved: End[] = [];
      let asked = false;
      /** Cycle as it was before. Says so if it isn't. */
      const giveBack = async (): Promise<string> => {
        if (!asked || desk.transport.cycle === cycle) return '';
        const back = await desk.setCycle(cycle!).then(({ confirmed }) => confirmed, () => false);
        return back ? '' : 'Setting them switches cycle on, and it may not be as before: look with logic_session. logic_transport switches it.';
      };
      try {
        const were = await look('right');
        if (left === undefined || right === undefined) return `${told(were)} ${playhead()}`;
        const wanted: Ends = { left: barText(left), right: barText(right) };
        if (were.left === wanted.left && were.right === wanted.right) return `${told(were)} They were there already, and nothing was changed. ${playhead()}`;

        // Never past each other on the way: a left locator behind the right one makes a cycle that skips [manual].
        const first: End = left < barOf(were.right) ? 'left' : 'right';
        for (const end of [first, other(first)]) {
          if (were[end] === wanted[end]) continue;
          await ui.playhead(await front(), barOf(wanted[end]));
          if (!(await desk.shown(() => desk.transport.position === wanted[end], MOVES_MS))) {
            throw new Error(`The playhead was sent to ${placeText(wanted[end])}, and Logic shows it at ${placeText(desk.transport.position)}`);
          }
          await front();
          asked = true;
          did = `${moved.length ? 'Both' : `The ${end} one`} may have been moved; ${LOOK}`;
          if (!(await desk.setLocator(end))) {
            await front(); // if somebody plays, that is why
            throw new Error(`The desk's buttons for the ${end} locator were pressed once. Cycle should be on then, and Logic doesn't show that it is`);
          }
          moved.push(end);
        }
        const are = await look(other(moved.at(-1)!)); // the playhead is still at the last one
        const cycleSays = await giveBack();
        if (are.left !== wanted.left || are.right !== wanted.right) {
          throw new Error(`Only in part: they should be at ${placeText(wanted.left)} and ${placeText(wanted.right)}. ${told(are)} Before, they were at ${placeText(were.left)} and ${placeText(were.right)}.${cycleSays && ` ${cycleSays}`}`);
        }
        return `${told(are)} Before, they were at ${placeText(were.left)} and ${placeText(were.right)}. ${cycleSays || `Cycle is ${cycle ? 'on' : 'off'}, as before.`} ${playhead()}`;
      } catch (error) {
        const { message } = error as Error;
        if (message.startsWith('Only in part')) throw error;
        throw new Error([`${whyOf(error).replace(/\.$/, '')}. ${did}.`, await giveBack()].filter(Boolean).join(' '));
      }
    },
  };
}

const other = (end: End): End => (end === 'left' ? 'right' : 'left');
/** As the desk's clock shows the beginning of a bar. */
const barText = (bar: number) => `${bar} 1 1 1`;
const barOf = (place: string) => Number(place.split(' ')[0]);
const placeText = (place: string | undefined) => (place === undefined ? "a place we can't read" : / 1 1 1$/.test(place) ? `bar ${barOf(place)}` : `"${place}"`);

function told({ left, right }: Ends): string {
  const [from, to] = [left, right].map((place) => place.split(' ').map(Number)) as [number[], number[]];
  const at = from.findIndex((number, i) => number !== to[i]);
  const skips = at >= 0 && from[at]! > to[at]!;
  return `The left locator is at ${placeText(left)}, the right one at ${placeText(right)}.${skips ? ' The left one comes after the right one: with cycle on, Logic skips what is between them.' : ''}`;
}
