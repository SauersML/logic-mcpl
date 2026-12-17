import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import { alike, called, canReadKnobs, canTurnKnobs, isDoubtful, needsWindow, pick, placeOf, printed, same, says, slotsOf, withPlugIn } from '../plug-in.js';
import type { OpenPlugIn, Turned } from '../plug-in.js';
import { likeThese, read } from '../readings.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import { NotThisKnob } from '../wishes.js';
import type { PlugInKnob, PlugInKnobs, PlugInSlot, Strip, StripUi, UiWire } from '../wires.js';
import { notNow, notSelected, otherShown } from './add-track.js';

interface Wish { knob: string; to: string }
type Asked = { track: number; name: string; plugin?: string; slot?: number; set?: Wish[] };

/** Where plug-in windows stay shut, it tells what is in the slots, and asks for no more. */
export function pluginTool(ui: UiWire & { strip: StripUi }, mixer: Pick<Mixer, 'select'>, session: () => Session): Tool {
  const turns = canTurnKnobs(ui), reads = canReadKnobs(ui);
  return {
    name: 'logic_plugin',
    description: !reads ? `What is on a track already: its instrument, and its effects from the top. To choose another instrument, take logic_sound. The person's selected track is selected again afterwards. Only while Logic is stopped. ${needsWindow('Reading or turning a knob')}.`
      : "What is on a track already: its instrument and its effects. To choose another sound, take logic_sound. With `plugin`, all knobs of that one by name, and what each says now, in Logic's words, and where in its range a slider stands. "
      + (turns ? 'With `set` it turns knobs until Logic shows what you asked for, and answers with the old and the new value of each. ' : '')
      + 'For the knobs it opens the plug-in\'s window and closes it again, and with it any other that was open under this track\'s name. The person\'s selected track is selected again afterwards. Only while Logic is stopped.'
      + (turns ? " Logic's Undo doesn't bring a knob back: set it to its old value." : ' It changes no knob.'),
    effect: 'edits', // the selection, windows, and knobs
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      plugin: { type: 'string', description: '"instrument", or the name of the instrument or effect, as this tool lists it ("Tape Dly") or as Logic\'s menu has it ("Tape Delay")' },
      slot: { type: 'integer', minimum: 1, description: 'The place of the effect from the top, if the track has two of that name' },
      ...(turns || !reads) && { set: { // where windows stay shut, whoever asks for it hears why
        type: 'array', minItems: 1, maxItems: 40, description: 'Knobs to set, in this order',
        items: {
          type: 'object', required: ['knob', 'to'], additionalProperties: false,
          properties: {
            knob: { type: 'string', minLength: 1, description: 'Its name as listed. Where two have one name, with the number behind it: "Level (knob 14)"' },
            to: { type: 'string', minLength: 1, description: 'As Logic writes it: "1.2 kHz", "-12 dB", "0.40", "LP 24dB Lush", "on". Or "25 % of its range"' },
          },
        },
      } },
    },
    required: ['track', 'name'],
    run: async ({ track: number, name, plugin: said, slot, set }: Asked, cancelled) => {
      // As in logic_effect: "?" asks what there is, and "ChromaVerb > ?" what is in that one.
      const plugin = said?.replace(/\s*(?:>\s*)?\??\s*$/, '') || undefined;
      const nothing = set ? 'Nothing was changed.' : 'Nothing was read.';
      if (!canReadKnobs(ui) && (set || plugin !== undefined || slot !== undefined)) throw new Error(`${needsWindow(set ? 'Turning a knob' : 'Reading its knobs')}. ${nothing} With only \`track\` and \`name\`, this tool tells what is in each slot.`);
      if (set && plugin === undefined && slot === undefined) throw new Error(`Say with \`plugin\` whose knobs these are. ${nothing}`);
      const running = notAtRest(session().transport);
      if (running) throw new Error(`${running}. ${nothing}`);
      const { after, confirmed } = await mixer.select({ number, name, cancelled }).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} ${nothing}`); });
      if (!confirmed) throw new Error(`${notSelected(after)}. ${nothing}`);
      const seen = await ui.front(), why = notNow(seen);
      if (why) throw new Error(`${why}. ${nothing}`);
      const strip = await ui.strip.look(seen);
      if (strip.name !== name) throw new Error(`${otherShown(strip.name, name)}. ${nothing}`);
      if (!canReadKnobs(ui) || (plugin === undefined && slot === undefined)) return listed(number, strip);
      const { holds, effect } = theSlot(number, strip, plugin, slot, nothing);
      if (cancelled.aborted) throw new Error('Cancelled. No window was opened.');
      const where: PlugInSlot = { track: strip.name, holds, ...effect !== undefined && { effect } };
      const whose = `${quoted(holds, 60)}${effect === undefined ? '' : ` in slot ${effect + 1}`} on track ${number} ${quoted(name, 60)}`;
      if (!set) {
        const found = await ui.strip.knobs(seen, where);
        return knobsOf(whose, found) + (found.listed ? `\n${LISTED}` : '');
      }
      if (!turns) throw new Error(`Knobs can't be turned here yet. ${nothing}`);
      let isListed = false;
      const did = withPlugIn(ui, seen, where, () => notAtRest(session().transport), (open) => granted(whose, open, set, cancelled), undefined, () => { isListed = true; });
      return did.then((said) => (isListed ? `${said} ${LISTED}` : said), (error: unknown) => {
        throw isListed ? new Error(`${whyOf(error).replace(/\.?$/, '.')} ${LISTED}`) : error;
      });
    },
  };
}

const LISTED = 'Its window will show the knobs as a list the next time, too. View > Editor in its header brings its own face back.';

function listed(number: number, { name, instrument, effects }: Strip): string {
  const has = instrument === undefined ? 'It has no instrument slot' : `Instrument: ${instrument === null ? 'none' : quoted(instrument, 60)}`;
  return `Track ${number} ${quoted(name, 60)}. ${has}. Effects from the top: ${effects.map((effect, i) => `${i + 1} ${quoted(effect, 60)}`).join(', ') || 'none'}.`;
}

function theSlot(number: number, strip: Strip, plugin: string | undefined, slot: number | undefined, nothing: string) {
  try {
    return slotsOf(strip, plugin, slot)[0]!;
  } catch (error) {
    throw new Error(`${whyOf(error)}. ${listed(number, strip)} ${nothing}`);
  }
}

function knobsOf(whose: string, { knobs, missing, why }: PlugInKnobs): string {
  if (!knobs.length && why) throw new Error(`Which knobs ${whose} has, nobody can say here. ${why}. That says nothing about the real Logic. Nothing was read.`);
  const lost = missing ? ` ${missing} more ${missing === 1 ? 'is' : 'are'} in Logic's list, but can't be read or ${missing === 1 ? 'has' : 'have'} no name.` : '';
  if (!knobs.length) throw new Error(`Logic lists no knob that can be read for ${whose}.${lost} Only the person can see and turn them, in its window.`);
  const lines = knobs.flatMap((knob, i) => {
    const title = knob.under !== undefined && knob.under !== knobs[i - 1]?.under ? [`${printed(knob.under, 60)}:`] : [];
    const choices = knob.choices ? ` (of ${knob.choices.map((one) => printed(one, 40)).join(', ')})` : '';
    const place = knob.shows === undefined ? undefined : placeOf(knob), range = place === undefined || same(place, knob.shows!) ? '' : ` (${place} of its range)`;
    if (isDoubtful(knob)) return [...title, `"${called(knobs, knob)}": ${says(knob)}?`]; // "45 % of its range" would set it to something else
    return [...title, `"${called(knobs, knob)}": ${says(knob)}${range}${choices}${knob.enabled === false ? ' (greyed out)' : ''}`];
  });
  return [`${whose}, ${knobs.length} knob${knobs.length === 1 ? '' : 's'}.${lost}`, ...lines, ...knobs.some(isDoubtful) ? ['A "?" means that Logic\'s list may show this wrongly: a knob in Hz or seconds is only right there once it is turned. With `set`, the answer has the true value.'] : []].join('\n');
}

function theKnob(whose: string, knobs: PlugInKnob[], said: string): PlugInKnob {
  const found = pick(knobs, said);
  if (found.length === 1) return found[0]!;
  if (found.length) throw new Error(`${whose} has ${found.length} knobs of that name: ${found.map((knob) => `"${called(knobs, knob)}" (${says(knob)})`).join(', ')}. Nothing was changed.`);
  const near = alike(knobs, said).slice(0, 8);
  throw new Error(`${whose} has no knob ${quoted(said, 80)}.${near.length ? ` It has ${near.join(', ')}.` : ' Call without `set` to see all.'} Nothing was changed.`);
}

/** This part of a frequency or a time may lie between what was asked for and the nearest that the slider has: its steps are about a thousandth of its way. */
const CLOSE = 0.01;

function isClose(shows: string, wish: string): boolean {
  const [now, goal] = [read(shows), read(wish)];
  if (!now || !goal || !['hz', 's'].includes(now.unit) || (goal.unit && goal.unit !== now.unit)) return false;
  const wanted = goal.value * (goal.unit ? 1 : likeThese(shows).size);
  return Math.abs(now.value - wanted) <= CLOSE * Math.abs(wanted);
}

async function granted(whose: string, { knobs, turn }: OpenPlugIn, set: Wish[], cancelled: AbortSignal): Promise<string> {
  const wishes = set.map(({ knob, to }) => ({ knob: theKnob(whose, knobs, knob), to })); // all of them, before the first one moves
  const names = wishes.map(({ knob }) => `"${called(knobs, knob)}"`);
  const said: string[] = [], missed: string[] = [], untold: string[] = [];
  let unseen = false;
  const all = (end?: string) => [
    ...said.length ? [`${whose}: ${said.join(', ')}.`] : [], ...missed,
    ...untold.length ? [`What ${untold.join(', ')} had before can't be told: Logic's list shows such a knob wrongly until it is turned.`] : [],
    ...unseen ? ['Look with this tool before you try again.'] : [], ...end ? [end] : [],
  ].join(' ');
  for (const [i, { knob, to }] of wishes.entries()) {
    const name = names[i]!, left = (from: number) => (from < names.length ? ` Not tried: ${names.slice(from).join(', ')}.` : '');
    if (cancelled.aborted) throw new Error(all(`Cancelled.${left(i)}`));
    const result = await turn(knob, to, cancelled).catch((error: unknown) => {
      if (error instanceof NotThisKnob) return error;
      throw new Error(all(`${whyOf(error).replace(/\.?$/, '.')}${left(i)}`));
    });
    if (result instanceof NotThisKnob) {
      missed.push(`${name}: ${result.message}`);
      continue;
    }
    const { before, after, done, back, left: stays, unknown, halted, doubtful } = result;
    const near = !done && !back && !stays && !unknown && !halted && after !== undefined && isClose(says(after), to);
    if (after && (done || near)) {
      const now = says(after), was = says(before);
      said.push(`${name} ${now}${near ? `, the nearest it has to ${quoted(to, 40)}` : ''}${doubtful ? '' : same(was, now) ? ' already' : ` (was ${was})`}`);
      if (doubtful) untold.push(name);
      continue;
    }
    const why = notDone(name, to, result);
    if (halted) throw new Error(all(`${why}${left(i + 1)}`));
    unseen ||= unknown === true || !after;
    missed.push(why);
  }
  if (missed.length) throw new Error(all());
  return all();
}

function notDone(name: string, to: string, { before, after, back, left, unknown, halted, saw, doubtful }: Turned): string {
  const was = doubtful ? '' : ` (was ${says(before)})`;
  if (unknown || !after) return `Unknown: ${name} was being turned, and Logic hasn't said where it is now. ${doubtful ? "What it had before can't be told either." : `Before, it was at ${says(before)}.`}`;
  if (halted) return `${halted}. ${name} was on its way to ${quoted(to, 40)} then, and stands at ${says(after)}${was}.`;
  if (doubtful && back) return `${name} wasn't turned.`;
  if (left) return `${name} never showed ${quoted(to, 40)}. It is at ${says(after)} now, and can't be put back: what it had before isn't known, because Logic's list shows such a knob wrongly until it is turned.`;
  const words = saw.filter(Boolean).slice(0, 24).map((text) => quoted(text, 40));
  return `${name} never showed ${quoted(to, 40)}. It is ${back ? 'back ' : ''}at ${says(after)}${back ? '' : `, the nearest it has${was}`}.`
    + (back && words.length ? ` On the way it showed ${words.join(', ')}.` : '');
}
