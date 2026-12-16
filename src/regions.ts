/** What every tool that moves regions has to be sure of. Logic gives them no number: they are known by name, track and place, and two can be alike. */
import { quoted } from './view.js';
import type { Front, Region, UiWire } from './wires.js';

const keyOf = ({ name, start, end, track }: Region) => JSON.stringify([name, start.trim(), end.trim(), track]);

/** By what Logic says of it. Two can have the same name and place. */
export const sameRegion = (one: Region, other: Region) => keyOf(one) === keyOf(other);

/** What `now` has more than `before`. */
export function newcomers(before: Region[], now: Region[]): Region[] {
  const known = before.map(keyOf);
  return now.filter((one) => {
    const i = known.indexOf(keyOf(one));
    if (i >= 0) known.splice(i, 1);
    return i < 0;
  });
}

/** Whatever their order, and whichever are selected. */
export const sameRegions = (one: Region[], other: Region[]) => one.length === other.length && newcomers(one, other).length === 0;

/** The one that is selected, if Logic says of all others that they aren't: what Edit > Cut and Edit > Delete would take. */
export function theOnlyOne(regions: Region[]): Region | undefined {
  const [one, ...more] = regions.filter(({ selected }) => selected !== false);
  return more.length ? undefined : one;
}

/**
 * Why Logic itself could change other regions than the one we mean. With No
 * Overlap a later region cuts off what it covers of an earlier one, and with
 * Shuffle the others on the track move when one is deleted [manual]. We would
 * notice both, but only afterwards. If the mode can't be told, that is a reason
 * too. `beside`: the new region covers nothing. Then only Shuffle is one, because
 * nobody knows whether the others move when something is pasted.
 */
export async function dragInTheWay(ui: Required<Pick<UiWire, 'drag'>>, front: Front, beside = false): Promise<string | undefined> {
  const mode = await ui.drag(front).catch(() => undefined);
  if (mode === 'Overlap' || (beside && !mode?.startsWith('Shuffle'))) return undefined;
  return mode === undefined ? "It can't be seen which Drag mode is set above the tracks, and in some of them Logic changes other regions by itself"
    : `The Drag mode above the tracks is ${quoted(mode, 40)}, and then Logic may change other regions by itself. Choose Overlap in the Drag menu above the tracks first`;
}

/**
 * Why a command of the Edit menu could take something else than the selected
 * region: with an editor open it may be meant for what is selected in there
 * [guess], and that may be a person's. If it can't be seen whether one is open,
 * that is a reason too. For the List Editors only before Delete: whoever cuts
 * sees afterwards what was cut, and can paste it again.
 */
export async function editorInTheWay(ui: Required<Pick<UiWire, 'panes'>>, front: Front, command: 'Cut' | 'Delete' | 'Cut/Insert Time'): Promise<string | undefined> {
  const { Editors, 'List Editors': lists } = await ui.panes(front);
  const why = Editors ? 'An editor is open below the tracks, such as the Piano Roll'
    : Editors === undefined ? "It can't be seen whether an editor is open below the tracks"
      : lists ? 'The List Editors are open beside the tracks'
        : lists === undefined && command !== 'Cut' ? "It can't be seen whether the List Editors are open beside the tracks" : undefined;
  return why && `${why}. Edit > ${command} could take what is selected in ${Editors === false ? 'them' : 'it'}. Close ${Editors === false ? 'them' : 'it'} first`;
}
