import { GIVEN, instrumentCalled, isLogics, isThere, letters, pathOf, saysSo, soundCalled, whatThere } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { OurTracks } from '../ours.js';
import type { LookAt } from '../picture.js';
import { canReadKnobs, needsWindow, opensWindows } from '../plug-in.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, Strip, StripUi, UiWire } from '../wires.js';
import { notNow, notSelected, otherShown, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';
import { nameIt } from './name-it.js';
import type { Rename } from './rename.js';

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
  /** The names that we have given. */
  private readonly names = new WeakMap<object, { song: string; name: string }>();

  constructor(private readonly tracks: Pick<OurTracks, 'handle' | 'renamed'>) {}

  /** `what`: the whole name of the instrument, for the slot may cut it short. */
  note(front: Front, { number, name }: { number: number; name?: string }, holds: string = GIVEN, what?: string): void {
    this.known.set(this.tracks.handle({ number, name }), { song: songOf(front), holds, ...what !== undefined && { what } });
  }

  /** What we have put there stays ours when the track gets another name. */
  renamed(which: { number: number; name: string }, to: string): void {
    this.tracks.renamed(which, to);
  }

  /** We have given the track this name, because somebody wanted it. */
  gave(front: Front, { number, name }: { number: number; name: string }): void {
    this.names.set(this.tracks.handle({ number, name }), { song: songOf(front), name });
  }

  /** Whether the track has its name from us. */
  isNamed(front: Front, { number, name }: { number: number; name: string }): boolean {
    const known = this.names.get(this.tracks.handle({ number, name }));
    return known?.song === songOf(front) && known.name === name;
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

/** `settings`: which ones an instrument has. `rename`: only where a name can be given. */
export function soundTool(
  { ui, clock }: { ui: UiWire & { strip: StripUi }; clock: Clock }, settings: (instrument: Instrument) => Setting[],
  mixer: Pick<Mixer, 'select'>, session: () => Session, placed: Placed, lookAt: LookAt, saw: Saw = () => {}, rename?: Rename,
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

  const opens = opensWindows(ui);
  return {
    name: 'logic_sound',
    description: (opens ? 'Choose the sound of a software instrument track, in place of the one it has: an instrument of Logic, best with one of its settings. logic_find with among: "sounds" tells which there are: copy its line as it stands. '
      : `Choose the instrument of a software instrument track, in place of the one it has. It begins with its own first sound. ${needsWindow('Choosing one of its settings')}. The person can choose one there. logic_find with among: "sounds" tells which instruments there are: each line begins with one. `)
      + '"Sculpture > ?" lists the settings of one instrument, or the folders they are in, and changes nothing. '
      + (ui.strip.knobs ? 'To turn single knobs of it, logic_plugin. ' : '') + (ui.strip.add ? 'To put an effect behind it, logic_effect. ' : '')
      + 'The person\'s selected track is selected again afterwards. The notes and the effects stay as they are. '
      + (opens ? 'A setting gives its name to a track that still has its name from Logic. An instrument alone renames nothing' + (rename ? ', and a name that you gave stays. ' : '. ') : 'It renames nothing. ')
      + `An Audio Unit works too: its name in Logic's menu, or "AU Instruments > maker > name${opens ? ' > preset' : ''}". Only while Logic is stopped. `
      + 'Nobody has listened: whether it fits, the person hears.',
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check' },
      sound: { type: 'string', maxLength: 200, description: !opens ? '"Sculpture", or "AU Instruments > maker > name"' : '"Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar". "Nylon Fingered Guitar" is enough if there is only one. "Sculpture" alone chooses just the instrument' },
      replaces: { type: 'string', minLength: 1, description: 'What the slot says now. Needed only if you did not put that there yourself: it goes, and so does what is set in it' },
    },
    required: ['track', 'name', 'sound'],
    run: async (asked: Asked, cancelled) => {
      const meant = soundCalled(asked.sound, settings);
      if (typeof meant === 'string') throw new Error(`${meant} Nothing was done.`);
      if (isThere(meant)) return `${whatThere(meant, canReadKnobs(ui))}${opens || meant.of === undefined ? '' : ` ${needsWindow('Choosing one of them')}.`} Nothing was done.`;
      const { instrument: wanted, path, nearest } = meant;
      if (path && !opens) throw new Error(`${needsWindow(`Choosing the setting ${quoted(path.at(-1)!, 60)}`)}. ${quoted(wanted.name, 60)} alone goes without it, and begins with its own first sound. Nothing was done.`);
      const running = notAtRest(session().transport);
      if (running) throw new Error(`${running}. A new instrument could interrupt it. Nothing was done.`);
      const which = { number: asked.track, name: asked.name, cancelled };
      const { after: chosen, confirmed } = await mixer.select(which).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} Nothing was done.`); });
      if (!confirmed) throw new Error(`${notSelected(chosen)}. No instrument was chosen.`);

      const seen = await ui.front();
      const why = notNow(seen);
      if (why) throw new Error(`${why}. No instrument was chosen.`);
      const before = await ui.strip.look(seen).catch((error: unknown) => { throw new Error(`${whyOf(error)}. No instrument was chosen.`); });
      const track = `Track ${asked.track} ${quoted(asked.name, 60)}`;
      if (before.name !== asked.name) throw new Error(`${otherShown(before.name, asked.name)}. No instrument was chosen.`);
      const { instrument: held } = before;
      if (held === undefined) throw new Error(`${track} has no instrument slot, so it is no software instrument track. Nothing was changed. logic_add_track makes one.`);
      if (cancelled.aborted) throw new Error('Cancelled. No instrument was chosen.');

      const given = placed.isNamed(seen, which);
      /** Once all is loaded: what the track is called. A name that we gave stays, whatever Logic makes of it [asked for; nobody has seen yet that Logic does that]. */
      const nameNow = async (name: string | undefined): Promise<{ called?: string; says: string }> => {
        if (name === undefined || name === asked.name) return { says: '' };
        if (!given) return { called: name, says: ` The track is called ${quoted(name, 60)} now.` };
        const { called, says } = await nameIt(rename, { number: asked.track, name }, asked.name); // even if the call was cut off: this only puts something back
        return { called, says: `${called === asked.name ? ` Logic had called the track ${quoted(name, 60)}, and it has its own name again.` : ` It was called ${quoted(asked.name, 60)} before.`}${says ? ` ${says}` : ''}` };
      };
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
        if (typeof came === 'string') throw new Error(`Unknown: ${quoted(wanted.name, 60)} was chosen once for ${track}, but ${came}. It may still come. The same call again looks first.`);
        ({ now, strip } = came);
        if (strip.name !== asked.name) placed.renamed(which, strip.name);
        placed.note(now, { number: asked.track, name: strip.name }, strip.instrument!, wanted.name);
      }
      const short = letters(strip.instrument) === letters(wanted.name) ? '' : ` (its slot says ${quoted(strip.instrument!, 40)})`;
      const instrument = `${track} has ${quoted(wanted.name, 60)}${short} ${there ? 'already' : 'now'}${there || held === null ? '' : `, in place of ${quoted(held, 40)}`}.`;
      const begun = there ? instrument : `Only in part: ${instrument}`;
      const silent = wanted.samples ? ' It plays recordings from a download of its own. If this Mac doesn\'t have them, it is silent.' : '';
      const picture = async (shown: Strip | undefined, called: string | undefined, setting?: string) => `\n\n${await lookAt(
        { number: asked.track, ...shown && { name: called ?? shown.name } },
        { sound: { instrument: wanted.name, ...setting !== undefined && { setting } }, ...shown && { effects: shown.effects } },
      )}`;
      if (!path) {
        const { called, says } = await nameNow(strip.name);
        return `${instrument}${says}${silent} Nobody has listened.${await picture(strip, called)}`;
      }

      if (cancelled.aborted) throw new Error(`${begun}${(await nameNow(strip.name)).says} Then the call was cut off, before the setting was chosen.`);
      const name = path.at(-1)!;
      const { took, shows } = await ui.strip.load!(now, { track: strip.name, holds: strip.instrument! }, path)
        .catch(async (error: unknown) => { throw new Error(`${begun}${(await nameNow(strip.name)).says} The setting was not loaded: ${whyOf(error).replace(/ ?Nothing was chosen\.$/, '').replace(/\.?$/, '.')}`); });
      const { now: after, asks } = await afterwards(asked.track, strip.name, strip.instrument!, wanted.name), { called, says } = await nameNow(after?.name);
      if (letters(shows) !== letters(name)) {
        throw new Error(`${begun}${says} Unknown: the setting ${quoted(name, 60)} was chosen once, but ${shows ? `the instrument's window says ${quoted(shows, 60)}` : `nobody could read what came of it${took === 'unknown' ? ', and Logic didn\'t answer' : ''}`}. ${asks ? `And ${lowered(asks)}. Leave that to the person.` : 'The same call again chooses it once more.'}`);
      }
      const done = `${instrument} Its setting is ${quoted(name, 60)}${path.length > 1 ? ` (${path.slice(0, -1).join(' > ')})` : ''}.`;
      if (asks) throw new Error(`Only in part: ${done} But now ${lowered(asks)}. Leave that to the person.`);
      return `${done}${says}${silent} Nobody has listened.${await picture(after, called, name)}`;
    },
  };
}

/** To go on in a sentence with what notNow() says. */
export const lowered = (why: string) => why.replace(/^[AST]/, (letter) => letter.toLowerCase());
const holding = (label: string | null | undefined) => (label ? quoted(label, 40) : 'nothing');
