import { GIVEN, instrumentCalled, isLogics, isThere, letters, pathOf, saysSo, soundCalled, whatThere } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { OurTracks } from '../ours.js';
import type { LookAt } from '../picture.js';
import { canReadKnobs } from '../plug-in.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, Strip, StripUi, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';

/** When to look what came of it, in ms, one after the other. A guess: a large instrument may take longer. */
const LOOKS = [1000, 2000, 4000, 8000];

/**
 * What we have put into slots ourselves, or had put there with a new track. That we may replace or take out without a question.
 * It hangs on the track and not on its number, so it stays when another track goes or comes above it. It is forgotten as soon
 * as nobody can tell which track it was, and when the server ends.
 */
export class Placed {
  private readonly known = new WeakMap<object, { song: string; holds: string; what?: string }>();
  /** All effects of a track as we left them, and which of them are ours. */
  private readonly effects = new WeakMap<object, { song: string; all: string[]; ours: boolean[] }>();

  constructor(private readonly tracks: Pick<OurTracks, 'handle' | 'renamed'>) {}

  /** `what`: the whole name of the instrument, for the slot may cut it short. */
  note(front: Front, { number, name }: { number: number; name?: string }, holds: string = GIVEN, what?: string): void {
    this.known.set(this.tracks.handle({ number, name }), { song: songOf(front), holds, ...what !== undefined && { what } });
  }

  /** What we have put there stays ours when the track gets another name. */
  renamed(which: { number: number; name: string }, to: string): void {
    this.tracks.renamed(which, to);
  }

  /** `effects`: all that are there now. The one at `at` is new, and ours. */
  addedEffect(front: Front, { number, name }: { number: number; name: string }, effects: string[], at: number): void {
    const before = effects.toSpliced(at, 1), ours = this.oursOf(front, { number, name }, before) ?? before.map(() => false);
    this.effects.set(this.tracks.handle({ number, name }), { song: songOf(front), all: effects, ours: ours.toSpliced(at, 0, true) });
  }

  /** `effects`: all that were there. The one at `at` is gone. */
  tookEffect(front: Front, { number, name }: { number: number; name: string }, effects: string[], at: number): void {
    const ours = this.oursOf(front, { number, name }, effects);
    if (ours) this.effects.set(this.tracks.handle({ number, name }), { song: songOf(front), all: effects.toSpliced(at, 1), ours: ours.toSpliced(at, 1) });
  }

  /** For each of these effects whether it is ours. Nothing if they aren't as we left them: then somebody else was there, and nobody knows any more which is which. */
  oursOf(front: Front, { number, name }: { number: number; name: string }, effects: string[]): boolean[] | undefined {
    const known = this.effects.get(this.tracks.handle({ number, name }));
    return known?.song === songOf(front) && known.all.join('\n') === effects.join('\n') ? known.ours : undefined;
  }

  isOurs(front: Front, { number, name }: { number: number; name?: string }, holds: string, what?: string): boolean {
    const known = this.known.get(this.tracks.handle({ number, name }));
    return known?.song === songOf(front) && known.holds === holds && (what === undefined || known.what === what);
  }
}

/** Another song may be in front before any list of its tracks was read, and it can have a track of the same number and name. */
const songOf = ({ project, title }: Front) => `${project ?? title}`;

type Asked = { track: number; name: string; sound: string; replaces?: string };

/** Waits for the strip to be as it should be. Says why, if nobody can tell; `else_`: what it shows instead. */
export function stripWatch({ ui, clock }: { ui: UiWire & { strip: StripUi }; clock: Clock }, else_: (strip: Strip) => string) {
  return watch({ ui, clock }, (now) => ui.strip.look(now), else_);
}

/** The same for anything that `read` finds in the inspector. */
export function watch<T>({ ui, clock }: { ui: UiWire; clock: Clock }, read: (now: Front) => Promise<T>, else_: (strip: T) => string) {
  return async (is: (strip: T) => boolean, home: Front, cancelled: AbortSignal): Promise<{ now: Front; strip: T } | string> => {
    let missing = '';
    for (const wait of LOOKS) {
      await new Promise<void>((resolve) => clock.after(wait, resolve));
      if (cancelled.aborted) return 'the call was cut off before anyone looked';
      try {
        const now = await ui.front();
        const why = notNow(now);
        if (why) return `${lowered(why)}. Leave that to the person`;
        if (!sameProject(now, home)) return 'another project is in front now';
        const strip = await read(now);
        if (is(strip)) return { now, strip };
        missing = else_(strip);
      } catch (error) {
        missing = `the channel strip can't be read (${whyOf(error)})`;
      }
    }
    return missing;
  };
}

/** `settings`: which ones an instrument has. */
export function soundTool(
  { ui, clock }: { ui: UiWire & { strip: StripUi }; clock: Clock }, settings: (instrument: Instrument) => Setting[],
  mixer: Pick<Mixer, 'select'>, session: () => Session, placed: Placed, lookAt: LookAt, saw: Saw = () => {},
): Tool {
  const whenIt = stripWatch({ ui, clock }, ({ name, instrument }) => `the slot of ${quoted(name, 60)} says ${holding(instrument)}`);

  /**
   * After a setting: what the track is called now, for Logic gives a track that still has its name from Logic the name of the
   * setting [measured]. And what stands in the way, such as a question whether to download recordings.
   */
  async function afterwards(number: number, name: string, holds: string, what: string): Promise<{ now?: Strip; asks?: string }> {
    try {
      const front = await ui.front(), asks = notNow(front);
      if (asks) return { asks };
      const now = await ui.strip.look(front);
      const list = await ui.tracks(front).catch(() => undefined);
      if (now.name !== name) placed.renamed({ number, name }, now.name); // before the list, which has the new name only
      if (list) saw(front, list, true);
      placed.note(front, { number, name: now.name }, holds, what);
      return { now };
    } catch {
      return {};
    }
  }

  return {
    name: 'logic_sound',
    description: 'Choose the sound of a software instrument track. logic_find with among: "sounds" tells which there are: copy its line as it stands. "Sculpture > ?" lists the settings of one instrument, or the folders they are in, and changes nothing. '
      + 'A sound is an instrument of Logic with one of its own settings. It selects the track. The notes and the effects stay as they are. '
      + 'A setting gives its name to a track that still has its name from Logic. An instrument alone renames nothing, so a track can go on being called after a sound that it no longer has. '
      + 'An Audio Unit works too: its name in Logic\'s menu, or "AU Instruments > maker > name > preset". Only while Logic is stopped. '
      + 'The answer says what the slot says afterwards. Nobody has listened: whether it fits, the person hears.',
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      sound: { type: 'string', minLength: 1, maxLength: 200, description: '"Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar". "Nylon Fingered Guitar" is enough if there is only one. "Sculpture" alone chooses just the instrument' },
      replaces: { type: 'string', minLength: 1, description: 'What the slot says now. Needed only if you did not put that there yourself: it goes, and so does what is set in it' },
    },
    required: ['track', 'name', 'sound'],
    run: async (asked: Asked, cancelled) => {
      const meant = soundCalled(asked.sound, settings);
      if (typeof meant === 'string') throw new Error(`${meant} Nothing was done.`);
      if (isThere(meant)) return `${whatThere(meant, canReadKnobs(ui))} Nothing was done.`;
      const { instrument: wanted, path, nearest } = meant;
      if (session().transport.state !== 'stopped') throw new Error('A new instrument could interrupt what is playing. Stop first. Nothing was done.');
      const which = { number: asked.track, name: asked.name, cancelled };
      const { after: chosen, confirmed } = await mixer.select(which).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} Nothing was done.`); });
      if (!confirmed) throw new Error(`The track couldn't be selected${chosen ? `: track ${chosen.number} is` : ''}. No instrument was chosen.`);

      const seen = await ui.front();
      const why = notNow(seen);
      if (why) throw new Error(`${why}. No instrument was chosen.`);
      const before = await ui.strip.look(seen).catch((error: unknown) => { throw new Error(`${whyOf(error)}. No instrument was chosen.`); });
      const track = `Track ${asked.track} ${quoted(asked.name, 60)}`;
      if (before.name !== asked.name) throw new Error(`The inspector shows ${quoted(before.name, 60)}, not ${quoted(asked.name, 60)}. No instrument was chosen.`);
      const { instrument: held } = before;
      if (held === undefined) throw new Error(`${track} has no instrument slot, so it is no software instrument track. Nothing was changed.`);
      if (cancelled.aborted) throw new Error('Cancelled. No instrument was chosen.');

      let now = seen, strip = before;
      // Logic's own have known short names. An Audio Unit has to be there by its whole name: "Patina" in a slot is not "Patina Test", unless that is what we put there.
      const there = isLogics(wanted) ? saysSo(held, wanted) : held !== null && (letters(held) === letters(wanted.name) || placed.isOurs(seen, which, held, wanted.name));
      if (held !== null && (!there || path) && !placed.isOurs(seen, which, held) && !saysSo(held, instrumentCalled(asked.replaces ?? ''))) {
        throw new Error(`${track} has ${quoted(held, 40)} in its instrument slot, and it didn't get that from you. ${there ? 'Whatever is set in it would be lost. ' : ''}`
          + `Nothing was changed. If it may go, ask again with replaces: ${quoted(held, 40)}.`);
      }
      if (!there) {
        await ui.strip.insert(seen, { track: before.name, holds: held }, pathOf(wanted)).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} ${track} is as it was.${nearest ? ` ${nearest}` : ''}`); });
        // Whatever the press said: what counts is what the slot says. Nobody knows how it writes an Audio Unit, so there it has to be something new.
        const came = await whenIt(({ instrument }) => (isLogics(wanted) ? saysSo(instrument, wanted) : !!instrument && instrument !== held), seen, cancelled);
        if (typeof came === 'string') throw new Error(`Unknown: ${quoted(wanted.name, 60)} was chosen once for ${track}, but ${came}. It may still come. Look before you try again.`);
        ({ now, strip } = came);
        placed.note(now, { number: asked.track, name: strip.name }, strip.instrument!, wanted.name);
      }
      const renamed = (name: string | undefined) => (name === undefined || name === asked.name ? '' : ` The track is called ${quoted(name, 60)} now.`);
      const short = letters(strip.instrument) === letters(wanted.name) ? '' : ` (its slot says ${quoted(strip.instrument!, 40)})`;
      const instrument = `${track} has ${quoted(wanted.name, 60)}${short} ${there ? 'already' : 'now'}${there || held === null ? '' : `, in place of ${quoted(held, 40)}`}.`;
      const begun = there ? instrument : `Only in part: ${instrument}`;
      const silent = wanted.samples ? ' It plays recordings from a download of its own. If this Mac doesn\'t have them, it is silent.' : '';
      const picture = async (shown: Strip | undefined, setting?: string) => `\n\n${await lookAt(
        { number: asked.track, ...shown && { name: shown.name } },
        { sound: { instrument: wanted.name, ...setting !== undefined && { setting } }, ...shown && { effects: shown.effects } },
      )}`;
      if (!path) return `${instrument}${renamed(strip.name)}${silent} Nobody has listened.${await picture(strip)}`;

      if (cancelled.aborted) throw new Error(`${begun} Then the call was cut off, before the setting was chosen.`);
      const name = path.at(-1)!;
      const { took, shows } = await ui.strip.load(now, { track: strip.name, holds: strip.instrument! }, path)
        .catch((error: unknown) => { throw new Error(`${begun}${renamed(strip.name)} The setting was not loaded: ${whyOf(error).replace(/ ?Nothing was chosen\.$/, '').replace(/\.?$/, '.')}`); });
      const { now: after, asks } = await afterwards(asked.track, strip.name, strip.instrument!, wanted.name), called = renamed(after?.name);
      if (letters(shows) !== letters(name)) {
        throw new Error(`${begun}${called} Unknown: the setting ${quoted(name, 60)} was chosen once, but ${shows ? `the instrument's window says ${quoted(shows, 60)}` : `nobody could read what came of it${took === 'unknown' ? ', and Logic didn\'t answer' : ''}`}. ${asks ? `And ${lowered(asks)}. Leave that to the person.` : 'Look before you try again.'}`);
      }
      const done = `${instrument} Its setting is ${quoted(name, 60)}${path.length > 1 ? ` (${path.slice(0, -1).join(' > ')})` : ''}.`;
      if (asks) throw new Error(`Only in part: ${done} But now ${lowered(asks)}. Leave that to the person.`);
      return `${done}${called}${silent} Nobody has listened.${await picture(after, name)}`;
    },
  };
}

/** To go on in a sentence with what notNow() says. */
export const lowered = (why: string) => why.replace(/^[AST]/, (letter) => letter.toLowerCase());
const holding = (label: string | null | undefined) => (label ? quoted(label, 40) : 'nothing');
