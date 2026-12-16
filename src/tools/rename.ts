/** Gives the one selected track another name, and reads in the track list what came of it. */
import { whyOf } from '../mixer.js';
import type { Which } from '../mixer.js';
import { quoted } from '../view.js';
import type { Clock, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';
import type { Placed } from './sound.js';

/** When to look, in ms, one after the other [guess]. */
const LOOKS = [300, 700, 1500, 3000];

export interface Renamed {
  /** What it is called afterwards, as far as anybody could see. */
  after?: string;
  /** Another track is called the same. */
  twin?: boolean;
  /** Why it isn't clear. */
  why?: string;
}

export type Rename = (which: Which & { name: string }, to: string) => Promise<Renamed>;

/** A track's name is one line with something in it. Undefined if this can't be one. */
export function asName(text: string): string | undefined {
  const name = text.trim();
  return name && name.length <= 100 && !/\p{Cc}/u.test(name) ? name : undefined;
}

/** Throws if nothing was changed. */
export function renamer({ ui, clock }: { ui: Pick<UiWire, 'front' | 'tracks'> & Required<Pick<UiWire, 'rename'>>; clock: Clock }, placed: Pick<Placed, 'renamed'>, saw: Saw = () => {}): Rename {
  return async ({ number, name, cancelled }, to) => {
    const seen = await ui.front(), not = notNow(seen);
    if (not) throw new Error(not);
    if (cancelled?.aborted) throw new Error('Cancelled');
    await ui.rename(seen, { number, name }, to);
    let after: string | undefined, why = '';
    for (const wait of LOOKS) {
      await new Promise<void>((resolve) => clock.after(wait, resolve));
      try {
        const now = await ui.front(), busy = notNow(now);
        if (busy) { why = busy; continue; }
        if (!sameProject(now, seen)) return { why: 'another project is in front now' };
        const list = await ui.tracks(now), { tracks } = list;
        after = tracks.find((track) => track.number === number)?.name;
        if (after === to) {
          placed.renamed(now, { number, name }, to);
          saw(now, list, true); // it stays ours, if it was
          return { after, twin: tracks.some((track) => track.number !== number && track.name === to) };
        }
        why = after === undefined ? "the track list doesn't show it" : `the track list says ${quoted(after, 60)}`;
      } catch (error) {
        why = whyOf(error);
      }
    }
    return { ...after !== undefined && { after }, why };
  };
}
