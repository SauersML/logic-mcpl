import { GIVEN, instrumentCalled, pathOf, parts, saysSo, settingCalled } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, Strip, StripUi, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';

/** When to look what came of it, in ms, one after the other. A guess: a large instrument may take longer. */
const LOOKS = [1000, 2000, 4000, 8000];

/** What we have put into instrument slots ourselves, or had put there with a new track. That we may replace without a question. Forgotten when the server ends. */
export class Placed {
  private readonly known = new Map<string, string>();

  note(front: Front, { number, name }: { number: number; name?: string }, holds: string = GIVEN): void {
    this.known.set(key(front, number, name), holds);
  }

  isOurs(front: Front, { number, name }: { number: number; name?: string }, holds: string): boolean {
    return this.known.get(key(front, number, name)) === holds;
  }
}

const key = ({ project, title }: Front, number: number, name = '') => [project ?? title, number, name].join('\n');

type Asked = { number: number; name: string; instrument: string; setting?: string; replaces?: string };

/** `settings`: which ones an instrument has. */
export function soundTool(
  { ui, clock }: { ui: UiWire & { strip: StripUi }; clock: Clock }, settings: (instrument: Instrument) => Setting[],
  mixer: Pick<Mixer, 'select'>, session: () => Session, placed: Placed, saw: Saw = () => {},
): Tool {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));

  /** The strip, as soon as it is as it should be, or why nobody can tell. */
  async function whenIt(is: (strip: Strip) => boolean, home: Front, cancelled: AbortSignal): Promise<{ now: Front; strip: Strip } | string> {
    let missing = '';
    for (const wait of LOOKS) {
      await pause(wait);
      if (cancelled.aborted) return 'the call was cut off before anyone looked';
      try {
        const now = await ui.front();
        const why = notNow(now);
        if (why) return `${why.replace(/^[AS]/, (letter) => letter.toLowerCase())}. Leave that to the person`;
        if (!sameProject(now, home)) return 'another project is in front now';
        const strip = await ui.strip.look(now);
        if (is(strip)) return { now, strip };
        missing = `the slot of ${quoted(strip.name, 60)} says ${holding(strip.instrument)}`;
      } catch (error) {
        missing = `the channel strip can't be read (${whyOf(error)})`;
      }
    }
    return missing;
  }

  return {
    name: 'logic_sound',
    description: 'Choose what a software instrument track plays with: an instrument of Logic, and one of its own settings, such as "Sculpture" with "Nylon Fingered Guitar". '
      + 'logic_find with among: "sounds" tells which there are. It selects the track. The notes and the effects stay as they are. '
      + 'Audio Units work too, by the name in the slot\'s menu, but their own presets don\'t. Only while Logic is stopped. '
      + 'The answer says what the slot says afterwards. Nobody has listened: whether it fits, the person hears.',
    effect: 'edits',
    args: {
      number: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      instrument: { type: 'string', minLength: 1, description: '"Sculpture". If it is there already, only the setting is loaded' },
      setting: { type: 'string', minLength: 1, description: '"Nylon Fingered Guitar", or with its folder: "08 Plucked Instruments > Nylon Fingered Guitar"' },
      replaces: { type: 'string', minLength: 1, description: 'What the slot says now. Needed only if something is in there that you did not put there' },
    },
    required: ['number', 'name', 'instrument'],
    run: async (asked: Asked, cancelled) => {
      const wanted = instrumentCalled(asked.instrument), path = settingPath(asked, wanted, settings);
      if (session().transport.state !== 'stopped') throw new Error('A new instrument could interrupt what is playing. Stop first. Nothing was done.');
      const which = { number: asked.number, name: asked.name, cancelled };
      const { after, confirmed } = await mixer.select(which).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} Nothing was done.`); });
      if (!confirmed) throw new Error(`The track couldn't be selected${after ? `: track ${after.number} is` : ''}. No instrument was chosen.`);

      const seen = await ui.front();
      const why = notNow(seen);
      if (why) throw new Error(`${why}. No instrument was chosen.`);
      const before = await ui.strip.look(seen).catch((error: unknown) => { throw new Error(`${whyOf(error)}. No instrument was chosen.`); });
      const track = `Track ${asked.number} ${quoted(asked.name, 60)}`;
      if (before.name !== asked.name) throw new Error(`The inspector shows ${quoted(before.name, 60)}, not ${quoted(asked.name, 60)}. No instrument was chosen.`);
      const { instrument: held } = before;
      if (held === undefined) throw new Error(`${track} has no instrument slot, so it is no software instrument track. Nothing was changed.`);
      if (cancelled.aborted) throw new Error('Cancelled. No instrument was chosen.');

      let now = seen, strip = before;
      const there = saysSo(held, wanted);
      if (!there) {
        if (held !== null && !placed.isOurs(seen, asked, held) && !saysSo(held, instrumentCalled(asked.replaces ?? ''))) {
          throw new Error(`${track} has ${quoted(held, 40)} in its instrument slot, and it didn't get that from you. Nothing was changed. If it may go, ask again with replaces: ${quoted(held, 40)}.`);
        }
        await ui.strip.insert(seen, { track: before.name, holds: held }, pathOf(wanted)).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} ${track} is as it was.`); });
        // Whatever the press said: what counts is what the slot says. A name we can't match is all right if it is a new one.
        const came = await whenIt(({ instrument }) => saysSo(instrument, wanted) || !wanted.menu && !!instrument && instrument !== held, seen, cancelled);
        if (typeof came === 'string') throw new Error(`Unknown: ${quoted(wanted.name, 60)} was chosen once for ${track}, but ${came}. It may still come. Look before you try again.`);
        ({ now, strip } = came);
        placed.note(now, { number: asked.number, name: strip.name }, strip.instrument!);
      }
      const renamed = strip.name === asked.name ? '' : ` The track is called ${quoted(strip.name, 60)} now.`;
      const short = letters(strip.instrument) === letters(wanted.name) ? '' : ` (its slot says ${quoted(strip.instrument!, 40)})`;
      const instrument = `${track} has ${quoted(wanted.name, 60)}${short} ${there ? 'already' : 'now'}${there || held === null ? '' : `, in place of ${quoted(held, 40)}`}.${renamed}`;
      const silent = wanted.samples ? ' It plays recordings from a download of its own. If this Mac doesn\'t have them, it is silent.' : '';
      if (!path) return `${instrument}${silent} Nobody has listened.`;

      if (cancelled.aborted) throw new Error(`${instrument} Then the call was cut off, before the setting was chosen.`);
      const name = path.at(-1)!;
      const { took, shows } = await ui.strip.load(now, { track: strip.name, holds: strip.instrument! }, path)
        .catch((error: unknown) => { throw new Error(`${instrument} The setting was not loaded: ${whyOf(error).replace(/ ?Nothing was chosen\.$/, '').replace(/\.?$/, '.')}`); });
      if (letters(shows) !== letters(name)) {
        throw new Error(`${instrument} Unknown: the setting ${quoted(name, 60)} was chosen once, but ${shows ? `the instrument's window says ${quoted(shows, 60)}` : `nobody could read what came of it${took === 'unknown' ? ', and Logic didn\'t answer' : ''}`}. Look before you try again.`);
      }
      const list = await ui.tracks(now).catch(() => undefined);
      if (list) saw(now, list, false);
      return `${instrument} Its setting is ${quoted(name, 60)}${path.length > 1 ? ` (${path.slice(0, -1).join(' > ')})` : ''}.${silent} Nobody has listened.`;
    },
  };
}

const holding = (label: string | null | undefined) => (label ? quoted(label, 40) : 'nothing');
const letters = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Where the setting is in its menu; undefined if none is asked for. Throws before anything is touched if it can't be found. */
function settingPath({ setting }: Asked, wanted: Instrument, settings: (instrument: Instrument) => Setting[]): string[] | undefined {
  if (setting === undefined) return undefined;
  const all = settings(wanted);
  if (!all.length) return parts(setting); // not on the disk where we look, so the menu has to know
  const found = settingCalled(setting, all, wanted.name);
  if (typeof found === 'string') throw new Error(`${found} Nothing was done.`);
  return [...found.place, found.name];
}
