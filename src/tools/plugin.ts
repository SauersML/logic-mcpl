import type { Desk } from '../desk.js';
import { whyOf } from '../mixer.js';
import type { Mixer } from '../mixer.js';
import type { LiveKnob, Panel, Panels, StripPlugins } from '../panel.js';
import type { LookAt } from '../picture.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import { fulfil } from '../wishes.js';
import type { Fulfilled } from '../wishes.js';

interface Asked { track: number; name: string; plugin?: string; slot?: number; set?: { knob: string; to: string }[] }

export function pluginTool(panels: Panels, mixer: Mixer, desk: Desk, lookAt: LookAt): Tool {
  return {
    name: 'logic_plugin',
    description: "A track's instrument and effects, and their knobs by name. Without `plugin` it lists what is on the track. With it, it lists that one's knobs and what each says now. "
      + 'With `set` it turns knobs until Logic shows what you asked for, and answers with the old and the new value of each. '
      + 'It selects the track, in place of the one the person had selected, and works only while Logic is stopped. It puts no plug-in on a track and takes none off.',
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list" },
      name: { type: 'string', minLength: 1, description: 'Its name, as a check: numbers change when tracks are moved' },
      plugin: { type: 'string', minLength: 1, description: '"instrument", or the name of the instrument or effect as this tool lists it' },
      slot: { type: 'integer', minimum: 1, maximum: 15, description: 'The place of the effect from the top, if the track has two of that name' },
      set: {
        type: 'array', minItems: 1, maxItems: 40, description: 'Knobs to set, in this order',
        items: {
          type: 'object', required: ['knob', 'to'], additionalProperties: false,
          properties: {
            knob: { type: 'string', minLength: 1, description: 'Its name as listed. Where two have one name, with the number behind it: "Level (knob 14)"' },
            to: { type: 'string', minLength: 1, description: 'As Logic writes it: "1.2 kHz", "-12 dB", "40 %", "Square". Or "25 % of its range", for a knob whose words say nothing' },
          },
        },
      },
    },
    required: ['track', 'name'],
    run: async ({ track: number, name, plugin, slot, set = [] }: Asked, cancelled) => {
      if (set.length && plugin === undefined && slot === undefined) throw new Error('Say with `plugin` whose knobs these are. Nothing was done.');
      const { state } = desk.transport;
      if (state !== 'stopped') throw new Error(`${state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first'}. Nothing was done.`);

      const { before, after, confirmed } = await mixer.select({ number, name, cancelled });
      if (!confirmed || !after) throw new Error("Unknown: select was pressed once, and the track list doesn't show this track as the selected one. No knob was touched. Look with logic_session before you try again.");
      const chosen = before === after ? '' : ` Track ${number} is the selected one now.`;
      try {
        const strip = await panels.strip();
        if (strip.track.number !== number || strip.track.name !== after.name?.trim()) {
          throw new Error(`The knobs in Logic belong to track ${strip.track.number} ${quoted(strip.track.name)}, not to ${number} ${quoted(after.name ?? name)}. Nothing was changed.`);
        }
        if (plugin === undefined && slot === undefined) return listed(strip);
        const panel = await panels.panel(whichSlot(strip, plugin, slot));
        if (!set.length) return knobsOf(panel);
        const said = await turned(panels, panel, set, cancelled);
        const { instrument, effects } = strip;
        return `${said}\n\n${await lookAt({ number, name: after.name }, { ...(instrument && { sound: { instrument } }), effects: effects.filter((effect) => effect !== undefined) })}`;
      } catch (error) {
        throw new Error(`${error instanceof Error ? error.message : String(error)}${chosen}`);
      }
    },
  };
}

function listed({ track, instrument, effects, automation }: StripPlugins): string {
  const slots = effects.flatMap((effect, i) => (effect ? [`${i + 1} ${quoted(effect, 60)}`] : []));
  return `Track ${track.number} ${quoted(track.name, 60)}. Instrument: ${instrument ? quoted(instrument, 60) : 'none'}. `
    + `Effects by slot: ${slots.join(', ') || 'none'}.${automation ? ` Automation: ${automation}.` : ''}`;
}

/** Undefined is the instrument. */
function whichSlot(strip: StripPlugins, plugin: string | undefined, slot: number | undefined): number | undefined {
  const { instrument, effects } = strip;
  const says = `${listed(strip)} Nothing was changed.`;
  if (slot !== undefined) {
    const there = effects[slot - 1];
    if (!there || (plugin !== undefined && !same(there, plugin))) throw new Error(`Slot ${slot} ${there ? `has ${quoted(there, 60)}, not ${quoted(plugin!, 60)}` : 'is empty'}. ${says}`);
    return slot - 1;
  }
  const found = effects.flatMap((effect, i) => (effect && same(effect, plugin!) ? [i] : []));
  const isInstrument = same(plugin!, 'instrument') || (instrument !== undefined && same(instrument, plugin!));
  if (found.length + (isInstrument ? 1 : 0) > 1) throw new Error(`There are several of that name: say which with \`slot\`. ${says}`);
  if (isInstrument && instrument) return undefined;
  if (found.length === 1) return found[0];
  throw new Error(`It has no ${quoted(plugin!, 60)}. ${says}`);
}

const same = (one: string, other: string) => plain(one) === plain(other);
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** A knob's name as we print it and take it back, with its number if another has the same. */
function called({ knobs }: Panel, { index, name }: LiveKnob): string {
  const shown = printed(name, 80);
  return knobs.filter((other) => same(printed(other.name, 80), shown)).length > 1 ? `${shown} (knob ${index + 1})` : shown;
}

const printed = (text: string, width: number) => quoted(text, width).slice(1, -1);

function knobsOf(panel: Panel): string {
  const { track, plugin, slot, knobs, outOf } = panel;
  const count = outOf ? `the first ${knobs.length} of ${outOf} knobs; the others can't be reached from here` : `${knobs.length} knobs`;
  return [
    `${quoted(plugin, 60)}${slot === undefined ? '' : ` in slot ${slot + 1}`} on track ${track.number} ${quoted(track.name, 60)}, ${count}:`,
    ...knobs.map((knob) => `"${called(panel, knob)}": ${says(knob)}`),
  ].join('\n');
}

const says = ({ shows, place }: LiveKnob) => (shows ? printed(shows, 40) : `at ${Math.round(place * 100)} % of its range`);

function find(panel: Panel, said: string): LiveKnob {
  const { knobs, plugin } = panel;
  const found = knobs.filter((knob) => same(called(panel, knob), said));
  if (found.length === 1) return found[0]!;
  const alike = knobs.filter((knob) => same(printed(knob.name, 80), said));
  if (alike.length) throw new Error(`${quoted(plugin, 60)} has ${alike.length} knobs of that name: ${alike.map((knob) => `"${called(panel, knob)}" (${says(knob)})`).join(', ')}. Nothing was changed.`);
  const words = plain(said).split(' ');
  const near = knobs.filter(({ name }) => words.some((word) => word.length > 2 && plain(name).includes(word))).slice(0, 8);
  throw new Error(`${quoted(plugin, 60)} has no knob ${quoted(said, 80)}.${near.length ? ` It has ${near.map((knob) => `"${called(panel, knob)}"`).join(', ')}.` : ' Call without `set` to see all.'} Nothing was changed.`);
}

async function turned(panels: Panels, panel: Panel, set: { knob: string; to: string }[], cancelled: AbortSignal): Promise<string> {
  const wishes = set.map(({ knob, to }) => ({ knob: find(panel, knob), to })); // all of them, before the first one moves
  const where = `${quoted(panel.plugin, 60)} on track ${panel.track.number} ${quoted(panel.track.name, 60)}`;
  const said: string[] = [];
  for (const [i, { knob, to }] of wishes.entries()) {
    const name = `"${called(panel, knob)}"`;
    const left = (from: number) => {
      const names = wishes.slice(from).map(({ knob: one }) => `"${called(panel, one)}"`);
      return names.length ? ` Not tried: ${names.join(', ')}.` : '';
    };
    const done = said.length ? `${where}: ${said.join(', ')}. ` : '';
    if (cancelled.aborted) throw new Error(`${done}Cancelled.${left(i)}`);
    let result: Fulfilled;
    try {
      result = await fulfil(panels, panel, knob.index, to, cancelled);
    } catch (error) {
      throw new Error(`${done}${done ? whyOf(error).replace(/ Nothing was changed\.$/, '') : whyOf(error)}${left(i)}`);
    }
    if (!result.done) throw new Error(`${done}${notDone(name, to, result)}${left(i + 1)}`);
    said.push(`${name} ${says(result.after!)}${result.after === result.before ? ' already' : ` (was ${says(result.before)})`}`);
  }
  return `${where}: ${said.join(', ')}.`;
}

function notDone(name: string, to: string, { before, after, back, unknown, saw }: Fulfilled): string {
  if (unknown) {
    return `Unknown: ${name} was being turned, and Logic hasn't said where it is now. Before, it was at ${says(before)}. Look with this tool before you try again.`;
  }
  const words = [...new Set(saw.filter(Boolean))].slice(0, 24).map((text) => quoted(text, 40));
  return `${name} never showed ${quoted(to, 40)}. It is ${back ? 'back ' : ''}at ${after ? says(after) : '?'}${back ? '' : `, the nearest it has (was ${says(before)})`}.`
    + (back && words.length ? ` On the way it showed ${words.join(', ')}.` : '');
}
