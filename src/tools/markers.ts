/**
 * Named markers where bars begin. Logic's own menu makes one at the playhead and opens a field for its name, and its Marker
 * List says what came of it. Nothing is ever made twice: each bar is looked at first, and after a doubt the tool stops.
 */
import type { Desk } from '../desk.js';
import { notAtRest } from '../logic.js';
import { inOrder } from '../midifile.js';
import type { Marker } from '../midifile.js';
import { whyOf } from '../mixer.js';
import { AS_BEFORE, openPane } from '../panes.js';
import type { Tool } from '../server.js';
import { until } from '../songs.js';
import { quoted } from '../view.js';
import type { Clock, Front, SongMarker, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';

/** It makes one at the playhead. The item is there in 13.0.1 [measured]. */
const CREATE = ['Navigate', 'Create Marker'];
const [PANE, LIST] = ['List Editors', 'Marker'] as const;
/** In one call. Each takes about four seconds [guess]. */
const MOST = 40;
/** How long the list, the playhead, a new marker and its name may each take [guess]. */
const TAKES_MS = 5000;

type Marking = UiWire & Required<Pick<UiWire, 'markers' | 'nameMarker' | 'playhead' | 'tab' | 'panes' | 'pane'>>;
export const canMark = (ui: UiWire | undefined): ui is Marking => !!(ui?.markers && ui.nameMarker && ui.playhead && ui.tab && ui.panes && ui.pane);

export function markersTool({ ui, desk, clock }: { ui: Marking; desk: Desk; clock: Clock }): Tool {
  const busy = () => notAtRest(desk.transport);
  return {
    name: 'logic_markers',
    description: "Name the sections of the open song: sets a marker with your name at the beginning of each bar you give, and reads it back from Logic's Marker List. Without markers it lists the ones that are there. "
      + 'A bar that has a marker already keeps it, so the same call can be made again. Logic must be stopped, and for new markers it must be the program in front. About four seconds for each new one. A new song takes its markers from logic_new_song at once.',
    effect: 'edits',
    busy: 'Markers are being set',
    args: {
      markers: {
        type: 'array',
        description: `Like { bar: 17, name: "Drop" }, up to ${MOST}. Left out, nothing is set`,
        items: { type: 'object', properties: { bar: { type: 'integer', minimum: 1 }, name: { type: 'string' } }, required: ['bar', 'name'], additionalProperties: false },
      },
    },
    run: async ({ markers = [] }: { markers?: Marker[] }, cancelled) => {
      const made: Marker[] = [];
      const fail = (error: unknown, more = ''): never => {
        const why = whyOf(error).replace(/\.?( Nothing was \w+)?\.?$/, '');
        const stands = made.length ? `Set before that: ${listed(made)}. The same call again goes on from there: a bar that has its marker is left as it is` : 'No other marker was set';
        throw new Error([`${why}.`, /^(?:Unknown|Bar \d)/.test(why) || made.length ? `${stands}.` : 'Nothing in the song was changed.', more].filter(Boolean).join(' '));
      };
      const wishes = await (async () => {
        if (markers.length > MOST) throw new Error(`These are ${markers.length} markers, and ${MOST} are the most in one call`);
        return inOrder(markers.map(({ bar, name }) => ({ bar, name: name.trim() })));
      })().catch(fail);

      let home: Front | undefined;
      const front = async (): Promise<Front> => {
        const now = await ui.front();
        const why = busy() ?? notNow(now) ?? (home && !sameProject(now, home) ? 'Another project is in front now' : undefined);
        if (why) throw new Error(why);
        return now;
      };
      /** The field for a name opens only there, and a marker without its name helps nobody. */
      const inFront = async (): Promise<Front> => {
        const now = await front();
        if (now.background) throw new Error("Logic is in the background, and a new marker gets its name only while it is in front. It isn't brought there");
        return now;
      };
      let doubt = ''; // why the list couldn't be read the last time
      const read = async (): Promise<SongMarker[]> => {
        doubt = '';
        try {
          const shown = await ui.markers(await front());
          if (shown?.list !== LIST) throw new Error("Logic's Marker List isn't in front");
          return shown.markers;
        } catch (error) {
          doubt = `: ${whyOf(error).replace(/\.$/, '')}`;
          throw error;
        }
      };
      /** Waits until the list is so. Also for a client that has left: what was pressed has to be seen. */
      const seen = <T>(fits: (markers: SongMarker[]) => T | undefined) => until(clock, TAKES_MS, undefined, async () => fits(await read()));
      const isAt = (bar: number) => numbers(desk.transport.position).join() === `${bar},1,1,1`;

      /** Makes one, once. Whatever goes wrong from the press on says what is in that bar now. */
      const make = async ({ bar, name }: Marker, before: SongMarker[]): Promise<void> => {
        await inFront();
        if (!isAt(bar)) {
          await ui.playhead(await front(), bar);
          if (!await desk.until(() => isAt(bar), TAKES_MS)) throw new Error(`The playhead was sent to bar ${bar}, and Logic shows it at ${desk.transport.position ?? "a place we can't read"}. Perhaps the song ends before that`);
        }
        const now = await inFront();
        if (cancelled.aborted) throw new Error('Cancelled');
        if (!isAt(bar)) throw new Error('Someone has moved the playhead');
        await ui.menu(CREATE, now);
        // By its place alone: Logic may count the names of the others anew, "Marker 3" to "Marker 4" [guess].
        const fresh = await seen((after) => { const more = after.filter((one) => !before.some((other) => place(other) === place(one))); return more.length ? more : undefined; });
        if (!fresh) throw new Error(`Unknown: Logic was asked once for a marker in bar ${bar}, and its Marker List doesn't show a new one${doubt}`);
        const [first] = fresh as [SongMarker];
        if (fresh.length > 1 || !begins(first, bar)) throw new Error(`Unknown: Logic was asked once for a marker in bar ${bar}, and its Marker List shows ${fresh.length > 1 ? `${fresh.length} new ones` : `a new one at ${place(first)}`}`);
        if (first.name === name) return;
        const has = `Bar ${bar} has a new marker`;
        await (async () => {
          if (!isAt(bar)) throw new Error('someone has moved the playhead');
          await ui.nameMarker(await front(), first.name, name);
        })().catch((error: unknown) => { throw new Error(`${has}, but it is still called ${quoted(first.name, 60)}, not ${quoted(name, 60)}: ${whyOf(error)}`); });
        if (!await seen((after) => after.some((one) => begins(one, bar) && same(one.name, name)) || undefined)) throw new Error(`${has}, and it can't be seen that it is called ${quoted(name, 60)}${doubt}`);
      };

      const set = async (): Promise<string> => {
        const begun = desk.transport.position;
        const kept: Marker[] = [], others: string[] = [];
        try {
          for (const wish of wishes) {
            if (cancelled.aborted) throw new Error('Cancelled');
            const before = await read(), there = before.filter((one) => begins(one, wish.bar));
            if (there.some(({ name }) => same(name, wish.name))) kept.push(wish);
            else if (there.length) others.push(`bar ${wish.bar} has ${quoted(there[0]!.name, 60)}, not ${quoted(wish.name, 60)}`);
            else {
              await make(wish, before);
              made.push(wish);
            }
          }
        } catch (error) {
          throw Object.assign(new Error(whyOf(error)), { beside: await goBack(begun) });
        }
        return [
          made.length ? `Set ${count(made.length)}: ${listed(made)}. Logic's Marker List shows ${made.length === 1 ? 'it' : 'them'} so.` : 'No marker was set.',
          kept.length ? `There already: ${listed(kept)}.` : '',
          others.length ? `Left alone, because another one is there: ${others.join('; ')}. The person can rename it in Logic.` : '',
          await goBack(begun),
        ].filter(Boolean).join(' ');
      };

      /** The playhead goes back to where the person had it. Only a courtesy, so if it fails, that is said and nothing more. */
      const goBack = async (begun: string | undefined): Promise<string> => {
        if (desk.transport.position === begun) return '';
        const [bar = 0, ...rest] = numbers(begun);
        const back = rest.length === 3 && [bar, ...rest].every((n) => n > 0) && await (async () => {
          await ui.playhead(await front(), bar, ...rest as [number, number, number]);
          return desk.until(() => desk.transport.position === begun, TAKES_MS);
        })().catch(() => false);
        return back ? '' : 'The playhead is somewhere else than before.';
      };

      home = await front().catch(fail);
      const { giveBack } = await openPane({ ui, clock }, home, PANE, busy).catch(fail);
      let first: string | undefined, said = '', failed: unknown;
      try {
        first = (await until(clock, TAKES_MS, cancelled, async () => await ui.markers(await front()) ?? undefined))?.list;
        if (first !== LIST) {
          if (first === undefined) throw new Error(`Logic's ${PANE} can't be read`);
          await ui.tab(await front(), LIST);
          if (!await seen((markers) => markers)) throw new Error(`Logic was asked once to show its Marker List, and it can't be read${doubt}`);
        }
        said = wishes.length ? await set() : told(await read());
      } catch (error) {
        failed = error;
      }
      if (first !== undefined && first !== LIST) await front().then((now) => ui.tab(now, first!)).catch(() => {}); // giveBack() tells if we may not
      const back = await giveBack(), problem = !back || back.endsWith(AS_BEFORE) ? '' : back;
      if (failed) fail(failed, [(failed as { beside?: string }).beside, problem].filter(Boolean).join(' '));
      return [said, problem].filter(Boolean).join('\n\n');
    },
  };
}

/** "9 1 1 1", as the desk shows a place. */
const numbers = (position = '') => position.trim().split(/\s+/).map(Number);
const place = ({ at }: SongMarker) => at.join(' ');
const begins = (one: SongMarker, bar: number) => place(one) === `${bar} 1 1 1`;
/** macOS may hand a letter with its accent back as two. */
const same = (one: string, other: string) => one.normalize('NFC') === other.normalize('NFC');
const count = (n: number) => `${n} ${n === 1 ? 'marker' : 'markers'}`;
const listed = (markers: Marker[]) => markers.map(({ bar, name }) => `bar ${bar} ${quoted(name, 60)}`).join(', ');

function told(markers: SongMarker[]): string {
  if (!markers.length) return 'The song has no markers.';
  return [`${count(markers.length)}, by bar:`, ...markers.map((one) => `  ${one.at.slice(1).every((n) => n === 1) ? one.at[0] : place(one)}  ${quoted(one.name, 60)}`)].join('\n');
}
