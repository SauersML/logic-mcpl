import { placeOf } from '../event-list.js';
import { PLACE_NOTATION, placeFrom, type Place } from '../place.js';
import { sameRegion, theOnlyOne } from '../regions.js';
import type { Tool } from '../server.js';
import { until } from '../songs.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, Front, Region, UiWire } from '../wires.js';
import { LIST_CUT, sameProject } from './add-track.js';
import { notNowFor, reasonOf } from './place-part.js';

const DESELECT = ['Edit', 'Select', 'Deselect All'];
/** Guess. */
const PATIENCE_MS = 5000;
/** So many regions are named, if none begins at the place that was asked for: the nearest ones. */
const NEAREST = 8;

type Selecting = UiWire & Required<Pick<UiWire, 'regions' | 'choose'>>;
export const canSelect = (ui: UiWire | undefined): ui is Selecting => !!(ui?.regions && ui.choose);

interface Asked { track?: number; name: string; at: string }

/**
 * Selects exactly one region. The next command may be Delete, and that takes
 * every selected region, seen or not. So whatever isn't certain is an error.
 * Logic stays where it is: behind other windows if it is there.
 */
export function selectTool(ui: Selecting, clock: Clock): Tool {
  return {
    name: 'logic_select',
    description: 'Select exactly one region, by its track and the place where it begins, and nothing else. Logic\'s Edit commands then work on this one. The answer says what is selected afterwards. '
      + 'If it begins with "Unknown", something else may be selected as well: then don\'t cut, delete or move anything. Nothing in the song changes.',
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: "The track's name, as a check: numbers change when tracks are moved" },
      at: { type: 'string', minLength: 1, description: `Where the region begins. ${PLACE_NOTATION}` },
    },
    required: ['name', 'at'],
    async run({ track, name, at }: Asked, cancelled) {
      const place = placeFrom(at);
      let left = 'Nothing was done';
      const front = async (home?: Front): Promise<Front> => {
        if (cancelled.aborted) throw new Error('Cancelled');
        const now = await ui.front();
        const why = notNowFor(now) ?? (home && !sameProject(now, home) ? 'Another project is in front now' : undefined);
        if (why) throw new Error(why);
        return now;
      };
      try {
        const home = await front();
        const list = await ui.tracks(home);
        if (!list.all) throw new Error(LIST_CUT);
        const { number, name: called = name } = findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, { number: track, name });
        const region = theOneAt(place, await ui.regions(home, number), `track ${number} ${quoted(called, 60)}`);
        const it = `${told(region)} on track ${number} ${quoted(called, 60)}`;

        let last: Region[] = [];
        /** Waits until the regions that Logic shows are so. */
        const wait = async (is: (regions: Region[]) => boolean): Promise<boolean> => {
          const found = await until(clock, PATIENCE_MS, cancelled, async () => {
            last = await ui.regions(await front(home));
            return is(last) || undefined;
          });
          if (!found) await front(home); // if somebody is in the way, that is the reason
          return found ?? false;
        };

        // Logic doesn't show a region that is scrolled out of sight. Only this command is known to let go of it.
        let unseen: string | undefined;
        const before = await front(home);
        left = "Perhaps nothing is selected any more; the song is as it was";
        await ui.menu(DESELECT, before, { stay: true }).catch((error) => { unseen = reasonOf(error); });
        if (unseen === undefined && !await wait((regions) => regions.every(({ selected }) => selected === false))) {
          throw new Error(`Unknown: Logic was asked to select nothing, and it can't be seen that it did. ${selectedIn(last)}`);
        }

        const ready = await front(home);
        left = `Unknown: ${it} may be selected, and others too. Look with logic_look`;
        await ui.choose(ready, region);
        const only = await wait((regions) => {
          const one = theOnlyOne(regions);
          return one !== undefined && sameRegion(one, region);
        });
        left = '';
        if (!only) throw new Error(`Unknown: Logic was asked once to select ${it} and no other, and it can't be seen that it did. ${selectedIn(last)}`);
        if (unseen !== undefined) {
          throw new Error(`Unknown: ${it} is selected, and no other one that Logic shows. But one that is scrolled out of sight may be, too, because Logic couldn't be asked to let go of it: ${unseen}. Don't cut or delete now`);
        }
        return `Selected: ${it}. No other region is.`;
      } catch (error) {
        throw new Error([reasonOf(error), left].filter(Boolean).join('. ') + '.');
      }
    },
  };
}

/** The region that begins there. Throws if it isn't exactly one, and says what there is. */
function theOneAt(place: Place, regions: Region[], where: string): Region {
  const all = regions.map((region) => ({ region, from: placeOf(region.start) }));
  const [one, ...more] = all.filter(({ from }) => from.join() === place.join());
  const at = place.join(' ');
  if (more.length) throw new Error(`${more.length + 1} regions begin at ${at} on ${where}, and it can't be told which one is meant`);
  if (one) return one.region;
  if (!all.length) throw new Error(`There is no region on ${where}`);
  const far = ({ from: [bar = 0] }: { from: number[] }) => Math.abs(bar - place[0]);
  const near = [...all].sort((a, b) => far(a) - far(b)).slice(0, NEAREST), rest = all.length - near.length;
  throw new Error(`No region begins at ${at} on ${where}. ${rest ? 'The nearest there' : 'There'}: ${all.filter((some) => near.includes(some)).map(({ region }) => told(region)).join('; ')}`);
}

const told = ({ name, start, end }: Region) => `${quoted(name, 60)} (${placeOf(start).join(' ')} to ${placeOf(end).join(' ')})`;

/** What Logic shows as selected, for whoever has to clear it up. */
function selectedIn(regions: Region[]): string {
  if (regions.some(({ selected }) => selected === undefined)) return "Logic doesn't say of every region whether it is selected";
  const some = regions.filter(({ selected }) => selected).map((one) => `${told(one)}${one.track === undefined ? '' : ` on track ${one.track}`}`);
  if (!some.length) return 'It shows none as selected';
  return `It shows as selected: ${some.slice(0, NEAREST).join('; ')}${some.length > NEAREST ? `, and ${some.length - NEAREST} more` : ''}`;
}
