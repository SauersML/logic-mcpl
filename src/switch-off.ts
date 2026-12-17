/**
 * Cycle and the click may be as the person wants them. A tool that needs one
 * of them off switches it off only for as long as that takes, and then on again.
 */
import type { Desk } from './desk.js';
import { notAtRest } from './logic.js';
import type { CycleOrClick } from './logic.js';
import { whyOf } from './mixer.js';
import type { Lent } from './panes.js';
import { sameProject } from './tools/add-track.js';
import { quoted } from './view.js';
import type { Front, UiWire } from './wires.js';

const CALLED: Record<CycleOrClick, string> = { cycle: 'Cycle', click: 'The click' };

/** giveBack() switches on again what was on, and reads that it is. It says something only if that didn't work. */
export interface SwitchedOff extends Lent {
  /** Something was on, and has to be switched on again. */
  readonly any: boolean;
  /** What to say about what is still off, where nothing can be pressed now. Without `why`, whoever hears it can do it at once. */
  left(why?: string): string;
}

/**
 * Switches off which of these are on. Rejects with all of them as they were,
 * or saying which isn't. The caller has seen that Logic stands still and has
 * told us how they are.
 */
export async function switchOff(desk: Desk, ui: Pick<UiWire, 'front'>, home: Front, which: readonly CycleOrClick[]): Promise<SwitchedOff> {
  const off: { one: CycleOrClick; ours: boolean }[] = [];

  const left = (why?: string): string => stillOff(off.map(({ one }) => one).filter((one) => desk.transport[one] !== true), why);

  const giveBack = async (): Promise<string> => {
    if (!off.length) return '';
    await desk.shown(() => true); // a dialog puts all lights out, and they come back a moment after it has gone
    const now = await ui.front().catch((): Front => ({})); // a locked screen is no reason to leave it off
    const why = notAtRest(desk.transport)
      ?? (now.dialog ? `a dialog is open in Logic: ${quoted(now.dialog, 200)}` : undefined)
      ?? (now.project !== undefined && !sameProject(now, home) ? 'another project is in front now' : undefined);
    if (why) return left(why);
    const said: string[] = [];
    for (const { one, ours } of off) {
      // If somebody has switched it on since, this presses nothing.
      said.push(await desk.turn(one, true, ours).then(
        ({ confirmed }) => (confirmed ? '' : `${CALLED[one]} was on before this. It was switched on again once, and Logic hasn't shown that it is on. Look with logic_session; logic_transport switches it.`),
        (error) => stillOff([one], reasonOf(error)),
      ));
    }
    return said.filter(Boolean).join(' ');
  };

  for (const one of which) {
    if (!desk.transport[one]) continue;
    const ours = desk.isOurs(one);
    const why = await desk.turn(one, false).then(
      ({ confirmed }) => (confirmed ? undefined : `${CALLED[one]} has to be off for this. It was switched off once, and Logic hasn't shown that it is off. Look with logic_session, and switch it on again with logic_transport if it is`),
      (error) => `${CALLED[one]} is on, and can't be switched off for this: ${reasonOf(error)}`,
    );
    if (why) throw new Error([await giveBack(), why].filter(Boolean).join(' '));
    off.push({ one, ours });
  }
  return { any: off.length > 0, left, giveBack };
}

function stillOff(which: CycleOrClick[], why?: string): string {
  const [first, ...more] = which;
  if (!first) return '';
  const [names, were, are, them] = more.length ? ['Cycle and the click', 'were', 'are', 'them'] : [CALLED[first], 'was', 'is', 'it'];
  return `${names} ${were} on before this, and ${are} off now${why ? `: ${why}. Once that is over, switch` : '. Switch'} ${them} on again with logic_transport.`;
}

const reasonOf = (error: unknown) => whyOf(error).replace(/\.$/, '');
