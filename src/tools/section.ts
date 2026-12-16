/**
 * logic_section: bars that go out of the whole song, come once more, or make
 * room. Logic does it between the locators, and only in the selected regions if
 * some are [manual], so first nothing may be selected. Where every region should
 * lie is worked out before, and compared with what Logic shows afterwards: so
 * it is seen, too, if a repeat covers what comes next and doesn't move it.
 */

import type { Desk } from '../desk.js';
import { placeOf, tickOf } from '../event-list.js';
import { notAtRest } from '../logic.js';
import { whyOf } from '../mixer.js';
import { meter } from '../notes.js';
import { automationAside } from '../panes.js';
import { editorInTheWay, sameRegions } from '../regions.js';
import type { Tool } from '../server.js';
import { until } from '../songs.js';
import { songName } from '../tracklist.js';
import { quoted } from '../view.js';
import type { Clock, Front, Region, UiWire } from '../wires.js';
import { sameProject } from './add-track.js';
import { BEATS, canSetLocators, isBefore, locatorsTool, placeText, startOf } from './locators.js';
import type { Edges } from './locators.js';
import { notNowFor } from './place-part.js';

const DESELECT = ['Edit', 'Select', 'Deselect All'];
/** How long Logic may take until nothing is selected, and until a whole song has moved. Guesses. */
const SELECTS_MS = 5000;
const MOVES_MS = 20_000;

type What = 'cut' | 'insert' | 'repeat';
type Ready = UiWire & Required<Pick<UiWire, 'playhead' | 'locator' | 'regions' | 'panes' | 'section'>>;
/** A region, and where it begins and ends as numbers that can be compared. */
interface Lying extends Region { from: number; to: number }
/** What lies between `from` and `to` lies `by` later afterwards. */
interface Shift { from: number; to: number; by: number; copy?: true }

/** Whether the locators can be set, and what lies between them can be seen and moved. */
export const canCutSections = (ui: UiWire | undefined): ui is Ready => canSetLocators(ui) && ui.regions !== undefined && ui.panes !== undefined && ui.section !== undefined;

interface Around {
  ui: Ready;
  desk: Desk;
  clock: Clock;
  /** The song's time signature, if Logic has told it. */
  time(): string | undefined;
  /** The lines that we have drawn may lie elsewhere from now on. */
  forget(): void;
}

export function sectionTool({ ui, desk, clock, time, forget }: Around): Tool {
  const locators = locatorsTool(ui, desk);
  const aside = automationAside({ ui, clock }, () => notAtRest(desk.transport));

  /** What is in front, if nothing is in the way there. */
  const here = async (home?: Front): Promise<Front> => {
    const front = await ui.front();
    const why = notNowFor(front) ?? notAtRest(desk.transport) ?? (home && !sameProject(front, home) ? 'Another project is in front now' : undefined)
      ?? await editorInTheWay(ui, front, 'Cut/Insert Time');
    if (why) throw new Error(why);
    return front;
  };

  return {
    name: 'logic_section',
    description: 'Cuts bars out of the whole song in Logic, on all tracks, and closes the gap; or repeats them right after themselves; or makes room for as many empty bars. What comes later moves along. '
      + 'Without "do" it only says which regions lie there, and changes nothing: ask that first. In a song that is not yours, do only what the person asked for. '
      + 'It sets the locators to the section, and no region is selected afterwards. Logic must be stopped.',
    effect: 'edits',
    args: {
      do: { enum: ['cut', 'repeat', 'insert'], description: '"cut" takes the section out, "repeat" puts it there once more, right behind itself, "insert" makes room for as many bars before it' },
      left: { type: 'integer', minimum: 1, maximum: 998, description: 'The bar at whose beginning the section begins' },
      right: { type: 'integer', minimum: 1, maximum: 999, description: 'The bar at whose beginning it ends: 9 and 17 are the eight bars 9-16' },
      ...BEATS,
      time: { type: 'string', description: 'Only with a beat, and only if this server asks for it: the time signature, "4/4"' },
    },
    required: ['left', 'right'],
    run: ({ do: what, time: told, ...edges }: Edges & { do?: What; time?: string }, cancelled) => aside.during(async () => {
      const { left, right, leftBeat = 1, rightBeat = 1 } = edges;
      const [begin, end] = [startOf(left, leftBeat), startOf(right, rightBeat)];
      const section = leftBeat !== 1 || rightBeat !== 1 ? `the section from ${placeText(begin)} to ${placeText(end)}` : right - left === 1 ? `bar ${left}` : `bars ${left}-${right - 1}`;

      const prepare = async () => {
        if (!isBefore(begin, end)) throw new Error(`A section has to begin before it ends, and ${placeText(begin)} doesn't come before ${placeText(end)}`);
        const known = time();
        if (known && told && known !== told) throw new Error(`The song is in ${known}, not in ${told}`);
        const scale = scaleFor(leftBeat === 1 && rightBeat === 1, known ?? told);
        const [a, b] = [scale.count([left, leftBeat]), scale.count([right, rightBeat])];
        const lying = async (front: Front): Promise<Lying[]> => (await ui.regions(front)).map((one) => ({ ...one, from: scale.count(placeOf(one.start)), to: scale.count(placeOf(one.end)) }));
        const home = await here();
        await aside.hide();
        return { scale, a, b, lying, home, before: await lying(await here(home)) };
      };
      const { scale, a, b, lying, home, before } = await prepare().catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); });
      const name = songName(home), song = name ? quoted(name, 80) : 'the song';
      const inside = before.filter(({ from, to }) => from >= a && to <= b), over = before.filter((one) => one.from < b && one.to > a && !inside.includes(one));

      if (!what) {
        const found = inside.length + over.length, on = new Set([...inside, ...over].map(({ track }) => track)).size, later = before.filter(({ from }) => from >= b).length;
        return [
          `In ${section} of ${song} Logic shows ${found ? `${count(found)} on ${on === 1 ? '1 track' : `${on} tracks`}` : 'no region'}.`,
          inside.length ? `Whole: ${listed(inside)}.` : '', over.length ? `Only in part, so that ${over.length === 1 ? 'it would be cut through' : 'they would be cut through'}: ${listed(over)}.` : '',
          `${later ? `Later begin${later === 1 ? 's' : ''} ${later} more` : 'None begins later'}. Nothing was changed.`,
        ].filter(Boolean).join(' ');
      }

      const { pieces, same } = afterwards(before, shiftsFor(what, a, b));
      /** The tracks on which something lies otherwise than it should. */
      const wrong = (now: Lying[]): number[] => {
        const [is, should] = [stretches(now), stretches(pieces)];
        const off = [...new Set([...is.keys(), ...should.keys()])].filter((track) => JSON.stringify(is.get(track)) !== JSON.stringify(should.get(track)));
        return [...new Set([...off, ...missing(same, now).map(({ track = 0 }) => track)])].sort((one, other) => one - other);
      };
      if (!wrong(before).length) throw new Error(`Everything that Logic shows of ${song} would lie just as before, so nobody could see whether it worked. Nothing was done.`);

      const STAYS = 'All regions are as they were.';
      const set = await Promise.resolve(locators.run(edges, cancelled)).catch((error: Error) => { throw new Error(`${error.message} ${STAYS}`); });
      let did = `${STAYS} The locators are at the section now`, pressed = false;
      const seen: Lying[][] = [];
      try {
        const picked = (await lying(await here(home))).some(({ selected }) => selected !== false);
        if (picked) await ui.menu(DESELECT, await here(home));
        const free = await until(clock, SELECTS_MS, cancelled, async () => {
          const now = await lying(await here(home));
          return now.every(({ selected }) => selected === false) ? now : undefined;
        });
        if (cancelled.aborted) throw new Error('Cancelled');
        const front = await here(home);
        if (!free) throw new Error(`${picked ? 'Logic was asked to select nothing, and' : 'Nothing was selected before, but now'} it can't be seen that no region is. With a region selected it would work on that one only`);
        if (!sameRegions(free, before)) throw new Error('Somebody has changed something meanwhile');
        forget();
        await ui.section(front, what); // it rejects only if nothing was pressed
        pressed = true;
        did = 'Look before you try again. Edit > Undo in Logic takes it back, if it was done';
        const done = await until(clock, MOVES_MS, undefined, async () => {
          const now = await lying(await here(home));
          seen.push(now);
          return wrong(now).length ? undefined : now;
        });
        if (!done) {
          await here(home); // it may say why nothing can be seen
          const now = seen.at(-1);
          throw new Error(!now ? "What came of it can't be seen" : sameRegions(now, before) ? 'All regions still lie where they were'
            : `What Logic shows now is something else than should have come of it. ${wrong(now).slice(0, 3).map((track) => otherwise(track, now, pieces, scale)).join(' ')}`);
        }
        return [
          what === 'cut' ? `Cut out of ${song}: ${section}, on all tracks. What was at ${placeText(end)} is at ${placeText(begin)} now.`
            : what === 'insert' ? `Made room in ${song}, on all tracks: ${section} ${/^bars/.test(section) ? 'are' : 'is'} empty now. What was at ${placeText(begin)} is at ${placeText(end)} now.`
              : `Repeated in ${song}, on all tracks: ${section}, once more from ${placeText(end)} on. What was there has moved along.`,
          what === 'cut' && inside.length ? `Gone whole: ${listed(inside)}.` : '',
          what === 'cut' && over.length ? `Gone in part: ${listed(over)}.` : '',
          `Read back: ${done.length === 1 ? 'the one region that Logic shows lies where it should' : `all ${done.length} regions that Logic shows lie where they should`}. Whether tempo changes, markers and automation have moved along can't be seen from here.`,
          what === 'cut' ? "What was cut is in Logic's clipboard now, in the place of what was there before." : '',
          'Edit > Undo in Logic takes it back.', String(set),
        ].filter(Boolean).join(' ');
      } catch (error) {
        throw new Error(`${pressed ? "Unknown: Logic's command for it was chosen once. " : ''}${reasonOf(error)}. ${did}.`);
      }
    }),
  };
}

const reasonOf = (error: unknown) => whyOf(error).replace(/\.$/, '');
const count = (regions: number) => (regions === 1 ? '1 region' : `${regions} regions`);
const listed = (regions: Region[]) => regions.slice(0, 8).map(({ name, track, start, end }) => `${quoted(name, 40)}${track === undefined ? '' : ` on track ${track}`} (${start.trim()} to ${end.trim()})`).join(', ')
  + (regions.length > 8 ? ` and ${regions.length - 8} more` : '');

/** Makes numbers of places, and places of numbers. */
interface Scale { count(place: number[]): number; say(at: number): string }

/**
 * For whole bars nobody has to know how long a bar is, and it may change within the song: there a bar is a step so high that
 * nothing inside a bar reaches it. For a beat it has to be known, and these are ticks.
 */
function scaleFor(wholeBars: boolean, time: string | undefined): Scale {
  if (wholeBars) {
    const STEP = 10_000_000;
    return {
      count: ([bar = 1, beat = 1, division = 1, tick = 1]) => bar * STEP + beat * 100_000 + division * 1000 + tick,
      say: (at) => { const bar = Math.floor(at / STEP), rest = at - bar * STEP; return `${bar} ${Math.floor(rest / 100_000)} ${Math.floor(rest / 1000) % 100} ${rest % 1000}`; },
    };
  }
  if (time === undefined) throw new Error("Logic hasn't told which time signature the song has, so nobody can say where a beat is. Give it as time, like \"4/4\". If you don't know it, ask the person");
  const { beats, bar: whole } = meter(time), beat = whole / beats;
  return {
    count: (place) => tickOf(place, time),
    say: (at) => { const bar = Math.floor(at / whole), rest = at - bar * whole; return `${bar + 1} ${Math.floor(rest / beat) + 1} ${Math.floor((rest % beat) / 240) + 1} ${((rest % beat) % 240) + 1}`; },
  };
}

/** As Apple's guide says. For "repeat" it doesn't say that what comes next moves along: that is a [guess]. */
function shiftsFor(what: What, a: number, b: number): Shift[] {
  const long = b - a;
  if (what === 'cut') return [{ from: -Infinity, to: a, by: 0 }, { from: b, to: Infinity, by: -long }];
  if (what === 'insert') return [{ from: -Infinity, to: a, by: 0 }, { from: a, to: Infinity, by: long }];
  return [{ from: -Infinity, to: b, by: 0 }, { from: a, to: b, by: long, copy: true }, { from: b, to: Infinity, by: long }];
}

/** All that should lie there afterwards, and of that the regions that should be the same ones, only elsewhere. What a piece or a copy is called, nobody has seen. */
function afterwards(before: Lying[], shifts: Shift[]): { pieces: Lying[]; same: Lying[] } {
  const moved = (one: Lying, { from, to, by }: Shift): Lying => ({ ...one, from: Math.max(one.from, from) + by, to: Math.min(one.to, to) + by });
  return {
    pieces: before.flatMap((one) => shifts.map((shift) => moved(one, shift))).filter(({ from, to }) => from < to),
    same: before.flatMap((one) => {
      const shift = shifts.find(({ from, to, copy }) => !copy && one.from >= from && one.to <= to);
      return shift ? [moved(one, shift)] : [];
    }),
  };
}

/** Where something lies on each track, whatever it is called and however it is cut up. */
function stretches(regions: Lying[]): Map<number, [number, number][]> {
  const tracks = new Map<number, [number, number][]>();
  for (const { track = 0, from, to } of [...regions].sort((one, other) => one.from - other.from)) {
    const there = tracks.get(track) ?? [], last = there.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else there.push([from, to]);
    tracks.set(track, there);
  }
  return tracks;
}

/** Those of the wanted ones that aren't there. Two can be alike. */
function missing(wanted: Lying[], now: Lying[]): Lying[] {
  const keyOf = ({ name, track, from, to }: Lying) => JSON.stringify([name, track, from, to]);
  const there = now.map(keyOf);
  return wanted.filter((one) => {
    const i = there.indexOf(keyOf(one));
    if (i >= 0) there.splice(i, 1);
    return i < 0;
  });
}

function otherwise(track: number, now: Lying[], pieces: Lying[], { say }: Scale): string {
  const on = now.filter((one) => (one.track ?? 0) === track), should = stretches(pieces).get(track) ?? [];
  return `On ${track ? `track ${track}` : 'a track without a number'} ${on.length === 1 ? 'lies' : 'lie'} ${on.length ? listed(on) : 'nothing'}, and there should be ${should.length ? `something from ${should.slice(0, 6).map(([from, to]) => `${placeText(say(from))} to ${placeText(say(to))}`).join(', and from ')}` : 'nothing'}.`;
}
