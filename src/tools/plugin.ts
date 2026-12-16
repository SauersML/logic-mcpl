import type { Session } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { PlugInKnob, PlugInKnobs, Strip, StripUi, UiWire } from '../wires.js';
import { notNow } from './add-track.js';

type Asked = { track: number; name: string; plugin?: string; slot?: number };
type Readable = UiWire & { strip: StripUi & Required<Pick<StripUi, 'knobs'>> };

export const canReadKnobs = (ui: UiWire | undefined): ui is Readable => !!ui?.strip?.knobs;

/** Only reads. Whether Logic takes a value in this window, nobody has seen yet. */
export function pluginTool(ui: Readable, mixer: Pick<Mixer, 'select'>, session: () => Session): Tool {
  return {
    name: 'logic_plugin',
    description: "What is on a track: its instrument and its effects. With `plugin`, all knobs of that one by name, and what each says now, in Logic's words. "
      + 'It selects the track, and for the knobs it opens the plug-in\'s window and closes it again, and with it any other plug-in window that was open under this track\'s name. Only while Logic is stopped. It changes no knob.',
    effect: 'edits', // the selection, and windows
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      plugin: { type: 'string', minLength: 1, description: '"instrument", or the name of the instrument or effect as this tool lists it' },
      slot: { type: 'integer', minimum: 1, description: 'The place of the effect from the top, if the track has two of that name' },
    },
    required: ['track', 'name'],
    run: async ({ track: number, name, plugin, slot }: Asked, cancelled) => {
      const { state } = session().transport;
      if (state !== 'stopped') throw new Error(`${state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first'}. Nothing was read.`);
      const { after, confirmed } = await mixer.select({ number, name, cancelled }).catch((error: unknown) => { throw new Error(`${whyOf(error).replace(/\.?$/, '.')} Nothing was read.`); });
      if (!confirmed) throw new Error(`The track couldn't be selected${after ? `: track ${after.number} is` : ''}. Nothing was read.`);
      const seen = await ui.front(), why = notNow(seen);
      if (why) throw new Error(`${why}. Nothing was read.`);
      const strip = await ui.strip.look(seen);
      if (strip.name !== name) throw new Error(`The inspector shows ${quoted(strip.name, 60)}, not ${quoted(name, 60)}. Nothing was read.`);
      if (plugin === undefined && slot === undefined) return listed(number, strip);
      const effect = whichSlot(number, strip, plugin, slot);
      const holds = effect === undefined ? strip.instrument! : strip.effects[effect]!;
      if (cancelled.aborted) throw new Error('Cancelled. No window was opened.');
      const found = await ui.strip.knobs(seen, { track: strip.name, holds, ...effect !== undefined && { effect } });
      return knobsOf(`${quoted(holds, 60)}${effect === undefined ? '' : ` in slot ${effect + 1}`} on track ${number} ${quoted(name, 60)}`, found);
    },
  };
}

function listed(number: number, { name, instrument, effects }: Strip): string {
  const has = instrument === undefined ? 'It has no instrument slot' : `Instrument: ${instrument === null ? 'none' : quoted(instrument, 60)}`;
  return `Track ${number} ${quoted(name, 60)}. ${has}. Effects from the top: ${effects.map((effect, i) => `${i + 1} ${quoted(effect, 60)}`).join(', ') || 'none'}.`;
}

/** The place of the effect, or undefined for the instrument. */
function whichSlot(number: number, strip: Strip, plugin: string | undefined, slot: number | undefined): number | undefined {
  const { instrument, effects } = strip, says = `${listed(number, strip)} Nothing was read.`;
  if (slot !== undefined) {
    const there = effects[slot - 1];
    if (there === undefined || (plugin !== undefined && !same(there, plugin))) throw new Error(`Slot ${slot} ${there === undefined ? 'is empty' : `has ${quoted(there, 60)}, not ${quoted(plugin!, 60)}`}. ${says}`);
    return slot - 1;
  }
  const found = effects.flatMap((effect, i) => (same(effect, plugin!) ? [i] : []));
  const isInstrument = !!instrument && (same(plugin!, 'instrument') || same(instrument, plugin!));
  if (found.length + Number(isInstrument) > 1) throw new Error(`There are several of that name: say which with \`slot\`, or "instrument". ${says}`);
  if (!isInstrument && !found.length) throw new Error(`It has no ${quoted(plugin!, 60)}. ${says}`);
  return found[0];
}

const same = (one: string, other: string) => plain(one) === plain(other);
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

function knobsOf(whose: string, { knobs, missing }: PlugInKnobs): string {
  const lost = missing ? ` ${missing} more ${missing === 1 ? 'is' : 'are'} in Logic's list, but can't be read or ${missing === 1 ? 'has' : 'have'} no name.` : '';
  if (!knobs.length) throw new Error(`Logic lists no knob that can be read for ${whose}.${lost}`);
  const lines = knobs.flatMap((knob, i) => {
    const title = knob.under !== undefined && knob.under !== knobs[i - 1]?.under ? [`${printed(knob.under, 60)}:`] : [];
    return [...title, `"${called(knobs, i)}": ${says(knob)}`];
  });
  return [`${whose}, ${knobs.length} knob${knobs.length === 1 ? '' : 's'}.${lost}`, ...lines].join('\n');
}

/** A knob's name, with its number in the list if another has the same. */
function called(knobs: PlugInKnob[], i: number): string {
  const name = printed(knobs[i]!.name, 80);
  return knobs.filter((other) => same(printed(other.name, 80), name)).length > 1 ? `${name} (knob ${i + 1})` : name;
}

const printed = (text: string, width: number) => quoted(text, width).slice(1, -1);

function says({ kind, value, shows, choices, low, high, enabled }: PlugInKnob): string {
  const grey = enabled === false ? ' (greyed out)' : '';
  if (shows !== undefined) return `${printed(shows, 40)}${choices ? ` (of ${choices.map((one) => printed(one, 40)).join(', ')})` : ''}${grey}`;
  if (typeof value === 'boolean') return `${value ? 'on' : 'off'}${grey}`;
  if (typeof value === 'number' && low !== undefined && high !== undefined && high > low) return `at ${Math.round(((value - low) / (high - low)) * 100)} % of its range${grey}`;
  return `${value === undefined ? `Logic doesn't say (${kind})` : printed(String(value), 40)}${grey}`;
}
