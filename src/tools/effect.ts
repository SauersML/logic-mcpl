import { EFFECTS } from '../effects.js';
import { finished, isThere, letters, like, pathOf, parts, saysSo, settingInMenu, unitsThere, whatThere } from '../instruments.js';
import type { Chosen, Instrument, Setting, There } from '../instruments.js';
import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { LookAt } from '../picture.js';
import { canReadKnobs, needsWindow, opensWindows } from '../plug-in.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Front, Strip, StripUi, UiWire } from '../wires.js';
import { notNow, notSelected, otherShown } from './add-track.js';
import { lowered, stripWatch } from './sound.js';
import type { Placed } from './sound.js';

/** In an effect slot it plays its tone at once, and goes on, whether Logic runs or not [manual]. Nobody should have that in their headphones. */
const LOUD = 'Test Oscillator';

const KINDS = [...new Set(EFFECTS.map(({ menu }) => parts(menu!)[0]))].join(', ');

/**
 * What is meant by "Reverb > ChromaVerb > Ambiences > Small Ambience", by the end of its place in the menu, "ChromaVerb", or by
 * the name of a setting that only one effect has. An Audio Unit is "Audio Units > its maker > its name". Or what there is,
 * if a kind of effect is named, a folder or "?". Or a sentence about why not.
 */
export function effectCalled(asked: string, settings: (effect: Instrument) => Setting[]): Omit<Chosen, 'nearest'> | There | string {
  const said = parts(finished(asked)), name = said.at(said.at(-1) === '?' ? -2 : -1);
  if (name === undefined) return { there: `The kinds of effects are: ${KINDS}. Name one of them to see what is in it.` };
  if (letters(said[0]) === 'audiounits') {
    if (said.slice(1, 3).includes('?')) return unitsThere('Audio Units');
    return said.length < 3 ? 'An Audio Unit needs its maker, too: "Audio Units > its maker > its name".' : settingInMenu({ name: said[2]!, menu: `Audio Units > ${said[1]}` }, said.slice(3), settings);
  }
  // Each effect goes by its name with as much of its place before it as was said. The one that takes up most of the words is meant: "Distortion > Grit" is a pedal.
  const taken = (effect: Instrument) => pathOf(effect).reduce((most, _, from, path) => {
    const end = path.slice(from);
    return end.every((part, i) => letters(part) === letters(said[i])) ? Math.max(most, end.length) : most;
  }, 0);
  const [best] = EFFECTS.map((effect) => ({ effect, words: taken(effect) })).filter(({ words }) => words).sort((a, b) => b.words - a.words);
  if (best) return settingInMenu(best.effect, said.slice(best.words), settings);

  const folder = EFFECTS.filter(({ menu }) => parts(menu!).some((part) => letters(part) === letters(name)));
  if (folder.length) return { there: `${quoted(name, 60)} is a kind of effect. In it are: ${folder.map((effect) => effect.name).join(', ')}. Say which.` };
  const all = EFFECTS.flatMap((effect) => settings(effect).map((setting) => ({ effect, setting })));
  const found = all.filter(({ setting }) => letters(setting.name) === letters(name));
  const shown = (some: typeof all) => some.filter(({ setting }) => !setting.own).slice(0, 8).map(({ effect, setting }) => [effect.name, ...setting.place, setting.name].join(' > ')).join('; ');
  if (found.length === 1 && said.length === 1) return { instrument: found[0]!.effect, path: [...found[0]!.setting.place, found[0]!.setting.name] };
  if (shown(found)) return `${quoted(name, 60)} is a setting of: ${shown(found)}. Say which.`;
  const kinds = EFFECTS.filter((effect) => like(said.join(' '))({ name: pathOf(effect).join(' '), place: [] })).map((effect) => effect.name);
  const near = kinds.length ? kinds.slice(0, 12).join(', ') : shown(all.filter(({ setting }) => like(name)(setting)));
  return `No effect here is called ${quoted(said.join(' > '), 100)}. ${near ? `Nearest: ${near}.` : `The kinds are: ${KINDS}.`}`;
}

/** Where the one that is new stands, if there is just one more than before and all others are as they were. */
export function addedTo(before: string[], now: string[]): number | undefined {
  const at = now.findIndex((one, i) => one !== before[i]);
  return now.length === before.length + 1 && now.toSpliced(at, 1).every((one, i) => one === before[i]) ? at : undefined;
}

export type Adding = UiWire & { strip: StripUi & Required<Pick<StripUi, 'add'>> };
export const canAddEffects = (ui: UiWire | undefined): ui is Adding => !!ui?.strip?.add;

type Asked = { track: number; name: string; effect: string; another?: true; remove?: true };

/** An effect in its slot. `said`: where it is now, `label`: what the slot says. */
export interface InSlot { now: Front; strip: Strip; at: number; label: string; said: string }
type Where = { whose: string; seen: Front; before: Strip; cancelled: AbortSignal; /** What to do if nobody knows what came of it. */ again?: string };

const listed = (effects: string[]) => effects.map((one) => quoted(one, 40)).join(', ') || 'no effects';
const effectWatch = (at: { ui: Adding; clock: Clock }) => stripWatch(at, ({ name, effects }) => `the strip of ${quoted(name, 60)} shows ${listed(effects)}`);

/** One more effect on the strip that is in the inspector, `before` as it was just seen there. `whose`: 'Track 2 "Waltz"'. */
export async function addEffect({ ui, clock }: { ui: Adding; clock: Clock }, { whose, seen, before, cancelled, again = 'The same call again looks first.' }: Where, wanted: Instrument): Promise<InSlot> {
  const whenIt = effectWatch({ ui, clock });
  await ui.strip.add(seen, { track: before.name, effects: before.effects }, pathOf(wanted)).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} Nothing was added.`); });
  const came = await whenIt(({ name, effects }) => name === before.name && addedTo(before.effects, effects) !== undefined, seen, cancelled);
  if (typeof came === 'string') throw new Error(`Unknown: ${quoted(wanted.name, 60)} was chosen once for ${whose}, but ${came}. It may still come. ${again}`);
  const { now, strip } = came, at = addedTo(before.effects, strip.effects)!, label = strip.effects[at]!;
  const short = letters(label) === letters(wanted.name) ? '' : ` (its slot says ${quoted(label, 40)})`;
  return { now, strip, at, label, said: `${whose} has ${quoted(wanted.name, 60)}${short} now, ${strip.effects.length === 1 ? 'its only effect' : `number ${at + 1} of its ${strip.effects.length} effects`}.` };
}

/** One of its own settings. Says so, or rejects with what has been done so far, `said`. */
export async function loadSetting(ui: Adding, { now, strip, at, label, said }: InSlot, path: string[], cancelled: AbortSignal, again = "The person can see it at the top of the effect's window, and choose it there."): Promise<string> {
  const partly = `Only in part: ${said}`;
  if (cancelled.aborted) throw new Error(`${partly} Then the call was cut off, before the setting was chosen.`);
  const setting = path.at(-1)!;
  const { took, shows } = await ui.strip.load!(now, { track: strip.name, holds: label, effect: at }, path)
    .catch((error: unknown) => { throw new Error(`${partly} It is as Logic starts it: the setting was not loaded. ${whyOf(error).replace(/ ?Nothing was chosen\.$/, '').replace(/\.?$/, '.')}`); });
  const asks = await ui.front().then(notNow, () => undefined), person = asks && `${lowered(asks)}. Leave that to the person.`;
  if (letters(shows) !== letters(setting)) {
    throw new Error(`${partly} Unknown: the setting ${quoted(setting, 60)} was chosen once, but ${shows ? `the effect's window says ${quoted(shows, 60)}` : `nobody could read what came of it${took === 'unknown' ? ', and Logic didn\'t answer' : ''}`}. ${person ? `And ${person}` : again}`);
  }
  const done = `Its setting is ${quoted(setting, 60)}${path.length > 1 ? ` (${path.slice(0, -1).join(' > ')})` : ''}.`;
  if (person) throw new Error(`${said} ${done} But now ${person}`);
  return done;
}

/**
 * Takes out one that we have put there. What a person has set in one of theirs would be lost for good, and Logic doesn't say whose it
 * is: so only if all effects are still as we left them. Of two that fit, the lower one goes.
 */
async function takeOut({ ui, clock }: { ui: Adding; clock: Clock }, placed: Placed, { whose, seen, before, cancelled }: Where, number: number, wanted: Instrument): Promise<{ left: string[]; said: string }> {
  const no = (why: string): never => { throw new Error(`${why.replace(/\.?$/, '.')} Nothing was taken out.`); };
  const which = { number, name: before.name }, { effects } = before, fits = effects.flatMap((label, at) => (saysSo(label, wanted) ? [at] : []));
  if (!ui.strip.remove) return no("An effect can't be taken out from here yet. The person can, with No Plug-in in the menu of its slot");
  if (!fits.length) return no(`${whose} has no ${quoted(wanted.name, 60)}. It has ${listed(effects)}`);
  const ours = placed.oursOf(seen, which, effects), at = fits.findLast((one) => ours?.[one]);
  if (at === undefined) {
    return no(`${quoted(effects[fits[0]!]!, 40)} stays on ${whose}. This tool takes out only what it has put there itself, and only if nobody has changed the track's effects since. The person can take it out, with No Plug-in in the menu of its slot`);
  }
  if (cancelled.aborted) return no('Cancelled');
  await ui.strip.remove(seen, { track: before.name, effects, at }).catch((error: unknown) => no(whyOf(error)));
  const left = effects.toSpliced(at, 1);
  const came = await effectWatch({ ui, clock })((now) => now.name === before.name && now.effects.join('\n') === left.join('\n'), seen, cancelled);
  if (typeof came === 'string') throw new Error(`Unknown: No Plug-in was chosen once for ${quoted(effects[at]!, 40)} on ${whose}, but ${came}. It may still go. The same call again looks first.`);
  placed.tookEffect(came.now, which, effects, at);
  return { left, said: `Taken out of ${lowered(whose)}: ${quoted(wanted.name, 60)}, ${effects.length === 1 ? 'its only effect' : `number ${at + 1} of its ${effects.length} effects`}, with all that was set in it. It has ${listed(left)} now.` };
}

/** In an effect slot this one is loud at once, so none of our tools puts it there. */
export const tooLoud = ({ name }: Instrument): string | undefined => (name === LOUD ? `In an effect slot, ${LOUD} plays a loud tone at once. If the person wants that, they can add it themselves.` : undefined);

/** `settings`: which ones an effect has. `room`: whether logic_send is here for what several tracks share. */
export function effectTool(
  { ui, clock }: { ui: Adding; clock: Clock }, settings: (effect: Instrument) => Setting[],
  mixer: Pick<Mixer, 'select'>, session: () => Session, placed: Placed, lookAt: LookAt, room = false,
): Tool {
  const canRemove = ui.strip.remove !== undefined, opens = opensWindows(ui);
  return {
    name: 'logic_effect',
    description: "Put one more effect on a track, such as a reverb, after those it has" + (opens ? ', best with one of its settings. ' : `. It is as Logic starts it. ${needsWindow('Choosing one of its settings, or turning its knobs,')}. The person can do both there. `) + (ui.strip.knobs ? 'To turn its knobs afterwards, logic_plugin. ' : '')
      + (room ? 'For one room or echo that several tracks share, logic_send. ' : '')
      + (canRemove ? 'One that doesn\'t fit can go again: the same call with remove: true. That is only for what this tool has put there, while nobody else has changed the track\'s effects. All others stay, and nothing is replaced. Whether somebody has turned its knobs since can\'t be seen from here, so if the person may have worked with it, ask first. '
        : 'Nothing that is there is replaced, and no tool here takes an effect out again: the person can, with No Plug-in in the menu of its slot. ')
      + 'The person\'s selected track is selected again afterwards. '
      + 'To see what there is, ask for something that is no effect: "reverb" lists the reverbs, "ChromaVerb > ?" its settings or the folders they are in, "ChromaVerb > Ambiences" what is in one. That adds nothing. '
      + 'Only while Logic is stopped. Nobody has listened: whether it is too much or too little, the person hears.',
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check' },
      effect: { type: 'string', maxLength: 200, description: `${opens ? '"ChromaVerb > Ambiences > Small Ambience", or ' : ''}"ChromaVerb" as Logic starts it. An Audio Unit is "Audio Units > its maker > its name"` },
      another: { enum: [true], description: 'Only if the track has this effect already and shall have a second one' },
      ...canRemove && { remove: { enum: [true], description: 'Takes this effect out again, and with it all that is set in it. Of two with this name the lower one goes' } },
    },
    required: ['track', 'name', 'effect'],
    run: async (asked: Asked, cancelled) => {
      const meant = effectCalled(asked.effect, settings);
      const nothing = asked.remove ? 'Nothing was taken out.' : 'Nothing was added.';
      if (typeof meant === 'string') throw new Error(`${meant} ${nothing}`);
      if (isThere(meant)) return `${whatThere(meant, canReadKnobs(ui))}${opens || meant.of === undefined ? '' : ` ${needsWindow('Choosing one of them')}.`} ${nothing}`;
      const { instrument: wanted, path } = meant;
      if (path && !opens && !asked.remove) throw new Error(`${needsWindow(`Choosing the setting ${quoted(path.at(-1)!, 60)}`)}. ${quoted(wanted.name, 60)} alone goes without it, as Logic starts it. ${nothing}`);
      if (asked.remove && asked.another) throw new Error(`One more and one less at once: say either another or remove. ${nothing}`);
      if (tooLoud(wanted) && !asked.remove) throw new Error(`${tooLoud(wanted)} ${nothing}`);
      const running = notAtRest(session().transport);
      if (running) throw new Error(`${running}. ${asked.remove ? 'Taking an effect out' : 'A new effect'} could interrupt it. ${nothing}`);
      const none = (error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} ${nothing}`); };
      const { after: chosen, confirmed } = await mixer.select({ number: asked.track, name: asked.name, cancelled }).catch(none);
      if (!confirmed) throw new Error(`${notSelected(chosen)}. ${nothing}`);

      const seen = await ui.front(), why = notNow(seen);
      if (why) throw new Error(`${why}. ${nothing}`);
      const before = await ui.strip.look(seen).catch(none);
      if (before.name !== asked.name) throw new Error(`${otherShown(before.name, asked.name)}. ${nothing}`);
      const track = `Track ${asked.track} ${quoted(asked.name, 60)}`;
      if (asked.remove) {
        const { left, said } = await takeOut({ ui, clock }, placed, { whose: track, seen, before, cancelled }, asked.track, wanted);
        return `${said} Nobody has listened.\n\n${await lookAt({ number: asked.track, name: before.name }, { effects: left })}`;
      }
      const there = before.effects.find((one) => saysSo(one, wanted));
      if (there !== undefined && !asked.another) throw new Error(`${track} has ${quoted(there, 40)} already. Nothing was added. If it shall have a second one, ask again with another: true.`);
      if (cancelled.aborted) throw new Error('Cancelled. Nothing was added.');

      const put = await addEffect({ ui, clock }, { whose: track, seen, before, cancelled, ...asked.another && { again: 'Ask the person whether it is there before you try again, or it may be there twice.' } }, wanted);
      placed.addedEffect(put.now, { number: asked.track, name: put.strip.name }, put.strip.effects, put.at);
      const how = path ? await loadSetting(ui, put, path, cancelled) : 'It is as Logic starts it.';
      return `${put.said} ${how} Nobody has listened.\n\n${await lookAt({ number: asked.track, name: put.strip.name }, { effects: put.strip.effects })}`;
    },
  };
}
