/**
 * Opens a part of Logic's window for as long as a tool needs it, and leaves
 * the window as the person had it. What Logic takes away to make room for it
 * comes back, too.
 */
import { until } from './songs.js';
import { notNow, sameProject } from './tools/add-track.js';
import { outOfSight } from './tracklist.js';
import type { List } from './tracklist.js';
import { quoted } from './view.js';
import type { Clock, Front, Pane, UiWire, View } from './wires.js';

/** How giveBack() ends if nobody needs to know about it. */
export const AS_BEFORE = 'and the window is as it was before.';

/** Guess. How long a part takes to come or go. */
export const MOVES_MS = 5000;

/** So many tracks had room in a real window [measured]. In a lower one it is fewer. */
const FIT = 8;

/** For the answer of a tool that has made room. */
const IN_SIGHT = 'Vertical Auto Zoom was turned on, so that Logic keeps all tracks in sight. The button of that name above the tracks turns it off.';
/** The same if it was pressed and nobody can see what came of it. */
const UNSEEN = "Vertical Auto Zoom was pressed once, and it can't be seen whether it is on now. The button of that name above the tracks turns it on and off.";

export interface Lent {
  /** Puts the window back, and says how that went. It says nothing if nothing was opened. It never rejects. */
  giveBack(): Promise<string>;
}

/** Gives all of it back, the last first. What there is to say about it. */
export async function giveAllBack(lent: Lent[]): Promise<string[]> {
  const said: string[] = [];
  for (let last = lent.pop(); last; last = lent.pop()) said.push(await last.giveBack());
  return said.filter(Boolean);
}

/**
 * `busy` tells why nothing may be pressed now, as while Logic plays. Rejects
 * with nothing changed, or saying what is, if the part can't be opened.
 */
export async function openPane({ ui, clock }: { ui: UiWire; clock: Clock }, home: Front, which: Pane, busy: () => string | undefined): Promise<Lent> {
  const nothing: Lent = { giveBack: async () => '' };
  const [was, is] = which.endsWith('s') ? ['were', 'are'] : ['was', 'is'];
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
      const left = (why: string) => `The ${which} ${was} opened for this, and ${is} still open: ${why.replace(/\.$/, '')}.`;
      try {
        const now = await ui.front();
        const why = busy() ?? notNow(now) ?? (sameProject(now, home) ? undefined : 'another project is in front now');
        if (why) return left(why);
        if (!(await panes(now))[which]) return `The ${which} ${was} opened for this, and somebody has closed ${is === 'are' ? 'them' : 'it'} since.`;
        await pane(now, which, false);
        if (!await seen((after) => after[which] === false)) return left("Logic was asked once to close it, and it can't be seen that it did");
        const missing: Pane[] = [];
        for (const other of pushedOut) {
          const after = await ui.front();
          if (!(await panes(after))[other]) await pane(after, other, true);
          if (!await seen((then) => then[other] === true)) missing.push(other);
        }
        return missing.length ? `The ${which} ${was} opened for this and ${is} closed again, but ${missing.map((other) => quoted(other)).join(' and ')} went away for it and didn't come back.`
          : `The ${which} ${was} opened for this, ${AS_BEFORE}`;
      } catch (error) {
        return left(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/** The song in which that button was pressed and nobody could see what came of it. The tools share the wire, and some call each other. */
const pressedUnseen = new WeakMap<UiWire, Front>();

/**
 * Has Logic keep all tracks in sight from now on, if it doesn't yet: those out of
 * sight it doesn't even list [measured]. If it pressed something, it returns what
 * to say about that. If nobody can tell whether it is on, nothing is pressed, and
 * after a press that couldn't be seen it isn't pressed again in the same song.
 */
async function keepInSight({ ui, clock }: { ui: UiWire; clock: Clock }, front: Front): Promise<string | undefined> {
  const { views, pane } = ui, zoom = 'Vertical Auto Zoom';
  if (!views || !pane) return undefined;
  const on = async (now: Front) => (await views(now).catch(() => undefined))?.[zoom];
  const is = await on(front), before = pressedUnseen.get(ui);
  if (is) pressedUnseen.delete(ui);
  if (is !== false || (before && sameProject(before, front))) return undefined;
  if (await pane(front, zoom, true).catch(() => undefined) === undefined) return undefined; // whoever called looks what is in the way
  if (await until(clock, MOVES_MS, undefined, async () => (await on(await ui.front()) || undefined))) return IN_SIGHT;
  pressedUnseen.set(ui, front);
  return UNSEEN;
}

/** Whether some tracks are out of sight, or may be: below the last one, or above the first if someone has scrolled down. */
export const hides = (list: List): boolean => !!list.more || outOfSight(list) !== undefined;

/**
 * Before `added` more tracks come: has Logic keep all tracks in sight, if some
 * aren't now or may not be then. If something was pressed for that, it returns
 * the sentence for the answer; the front and the list from before don't count
 * any more then. Nobody can see into a closed stack, so with one nothing is
 * pressed.
 */
export async function makeRoom({ ui, clock }: { ui: UiWire; clock: Clock }, front: Front, list: List, added: number, cancelled: AbortSignal): Promise<string | undefined> {
  if (cancelled.aborted || !list.all || list.shut?.length || (!hides(list) && list.tracks.length + added <= FIT)) return undefined;
  const said = await keepInSight({ ui, clock }, front);
  if (said === IN_SIGHT) await until(clock, MOVES_MS, cancelled, async () => (hides(await ui.tracks(await ui.front())) ? undefined : true));
  return said;
}

type Seen = Partial<Record<Pane | View, boolean>>;

/** What is different in Logic's window because of our tools, and stays so. For "as it was" of logic_show. */
export class Changed {
  /** How each part was before. */
  private readonly before = new Map<Pane | View, boolean>();
  private home: Front | undefined;

  /** What to put back in this song. Another one has a window of its own. */
  in(front: Front): Map<Pane | View, boolean> {
    if (this.home && !sameProject(front, this.home)) this.before.clear();
    this.home = front;
    return this.before;
  }

  /** A call has left these parts like this. What couldn't be read before or after counts as unchanged. */
  saw(front: Front, parts: (Pane | View)[], before: Seen, after: Seen): void {
    const changed = this.in(front);
    for (const one of parts) {
      const [was, now] = [before[one], after[one]];
      if (was === undefined || now === undefined || was === now) continue;
      if (changed.get(one) === now) changed.delete(one);
      else if (!changed.has(one)) changed.set(one, was);
    }
  }
}

/** Automation out of the way of the regions. */
export interface Aside {
  /** Hides it if Logic shows it now. A tool calls this before it looks at the regions. Rejects if it can't be seen that it went. */
  hide(): Promise<void>;
  /** The tool is about to show it. */
  show(front: Front): Promise<void>;
  /** Does the tool's work, and then automation is as it was: shown again if `hide` has taken it away, and hidden again if only `show` has brought it. If that fails, the answer says so. */
  during(work: () => Promise<string>): Promise<string>;
}

/**
 * While Logic shows automation over the tracks, it doesn't tell what lies there
 * [measured]. That it does once automation is hidden is a [guess]. If nobody can
 * tell whether it is shown, nothing is pressed: then the regions say what is wrong.
 */
export function automationAside({ ui, clock }: { ui: UiWire; clock: Clock }): Aside {
  /** The song in which we have hidden it, or shown it. */
  let hidden: Front | undefined, shown: Front | undefined;

  const shows = async (front: Front) => (await ui.views?.(front).catch(() => undefined))?.Automation;
  /** Presses once, and waits until it is so. */
  const turn = async (front: Front, on: boolean): Promise<boolean> => {
    await ui.pane!(front, 'Automation', on);
    return await until(clock, MOVES_MS, undefined, async () => ((await shows(await ui.front())) === on ? true : undefined)) ?? false;
  };
  /** `on`: whether it was shown before. */
  const asBefore = async (home: Front, on: boolean): Promise<string> => {
    const [now, back] = on ? ['hidden', 'show'] : ['shown', 'hide'];
    const left = (why: string) => `Automation was ${now} for this, and may still be: ${why.replace(/\.$/, '')}. logic_show can ${back} it again.`;
    try {
      const front = await ui.front();
      const why = notNow(front) ?? (sameProject(front, home) ? undefined : 'another project is in front now');
      if (why) return left(why);
      return await shows(front) === on || await turn(front, on) ? '' : left(`Logic was asked once to ${back} it, and it can't be seen that it did`);
    } catch (error) {
      return left(error instanceof Error ? error.message : String(error));
    }
  };

  return {
    hide: async () => {
      if (!ui.pane || !ui.views) return;
      const front = await ui.front();
      if (notNow(front) || !await shows(front)) return; // whoever asked will find that out, too, and say it better
      hidden = front;
      if (!await turn(front, false)) throw new Error("Automation is shown over the tracks, and then Logic doesn't tell what lies there. It was asked once to hide it, and it can't be seen that it did");
    },
    show: async (front) => {
      if (ui.pane && !hidden && !shown && await shows(front) === false) shown = front;
    },
    during: async (work) => {
      hidden = shown = undefined;
      const [done] = await Promise.allSettled([work()]);
      const problem = hidden ? await asBefore(hidden, true) : shown ? await asBefore(shown, false) : '';
      if (done.status === 'fulfilled') return [done.value, problem].filter(Boolean).join('\n\n');
      if (problem && done.reason instanceof Error) done.reason.message += ` ${problem}`; // still the same error: its class says whether anything was done
      throw done.reason;
    },
  };
}
