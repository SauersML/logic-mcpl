/** What every tool that moves regions has to be sure of. Logic gives them no number: they are known by name, track and place, and two can be alike. */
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
 * Why a command of the Edit menu could take something else than the selected
 * region: with an editor open it may be meant for what is selected in there
 * [guess], and that may be a person's. If it can't be seen whether one is open,
 * that is a reason too. For the List Editors only before Delete: whoever cuts
 * sees afterwards what was cut, and can paste it again.
 */
export async function editorInTheWay(ui: Required<Pick<UiWire, 'panes'>>, front: Front, command: 'Cut' | 'Delete'): Promise<string | undefined> {
  const { Editors, 'List Editors': lists } = await ui.panes(front);
  const why = Editors ? 'An editor is open below the tracks, such as the Piano Roll'
    : Editors === undefined ? "It can't be seen whether an editor is open below the tracks"
      : lists ? 'The List Editors are open beside the tracks'
        : lists === undefined && command === 'Delete' ? "It can't be seen whether the List Editors are open beside the tracks" : undefined;
  return why && `${why}. Edit > ${command} could take what is selected in ${Editors === false ? 'them' : 'it'}. Close ${Editors === false ? 'them' : 'it'} first`;
}
