/**
 * The knobs of a plug-in, read and turned in its own window. The window opens
 * for it, shows Logic's plain list instead of what the maker drew, and closes
 * again when the work is done. All of that only where the person has allowed
 * such windows.
 */
import { canBeOne } from './instruments.js';
import type { FoundKnob, Knobs } from './movers.js';
import { mayBeFalse, once } from './readings.js';
import { quoted } from './view.js';
import { fulfil, NotThisKnob, type Fulfilled, type Stand } from './wishes.js';
import type { Front, PlugInKnob, PlugInKnobs, PlugInSlot, Strip, StripUi, UiWire, Wires } from './wires.js';

export type Readable = UiWire & { strip: StripUi & Required<Pick<StripUi, 'knobs'>> };
export type Turnable = UiWire & { strip: StripUi & Required<Pick<StripUi, 'knobs' | 'turn' | 'still' | 'shut'>> };
export const canReadKnobs = (ui: UiWire | undefined): ui is Readable => !!ui?.strip?.knobs;
export const canTurnKnobs = (ui: UiWire | undefined): ui is Turnable => canReadKnobs(ui) && !!ui.strip.turn && !!ui.strip.still && !!ui.strip.shut;

export const hasStrip = (ui: UiWire | undefined): ui is UiWire & { strip: StripUi } => ui?.strip !== undefined;
/** Whether a plug-in's window may open. If not, nothing that needs one is in the wires, and a tool says so before it presses anything. */
export const opensWindows = (ui: UiWire | undefined): boolean => ui?.strip?.load !== undefined;

/** So it is unless the person sets it to 0 where the server is started. No tool has an argument for it, so no agent can allow it to itself. */
export const ALLOWS = 'LOGIC_MCPL_PLUGIN_WINDOWS=1';
/** `what` needs it: one thing, as the beginning of a sentence. It ends without a full stop. */
export const needsWindow = (what: string) => `${what} needs the plug-in's own window, and that would come up in front of whatever the person is doing. So it stays shut, unless they allow it by starting this server with ${ALLOWS}`;

/** The same wires without whatever opens a plug-in's window. What a strip shows by itself, and what its menus do, stays. */
export function windowsShut(wires: Wires): Wires {
  const { ui } = wires;
  if (!hasStrip(ui)) return wires;
  const { strip } = ui;
  return { ...wires, ui: { ...ui, strip: {
    look: (...what) => strip.look(...what), insert: (...what) => strip.insert(...what),
    ...strip.add && { add: (...what: Parameters<NonNullable<StripUi['add']>>) => strip.add!(...what) },
    ...strip.remove && { remove: (...what: Parameters<NonNullable<StripUi['remove']>>) => strip.remove!(...what) },
  } } };
}

type Standing = Stand & { knob: PlugInKnob };
export interface Turned extends Omit<Fulfilled<PlugInKnob>, 'before'> {
  before: PlugInKnob;
  /** What `before` shows may be false. */
  doubtful?: true;
}
export interface OpenPlugIn extends PlugInKnobs {
  /** Turns it until Logic shows this. Rejects if nothing was moved. */
  turn(knob: PlugInKnob, wish: string, cancelled?: AbortSignal): Promise<Turned>;
}

/** Why no knob may be turned now, as when somebody has begun to play. Asked before each turn, for one wish can take many. */
export type Halt = () => string | undefined;

/** Keeps the plug-in's window open for as long as `work` takes. `only`: just this knob is read, which is quicker. `listed` is called if the window will show its list the next time, too. */
export async function withPlugIn<T>(ui: Turnable, seen: Front, slot: PlugInSlot, halt: Halt, work: (open: OpenPlugIn) => Promise<T>, only?: Pick<PlugInKnob, 'name' | 'row'>, listed?: () => void): Promise<T> {
  const { drawn = false, ...found } = await ui.strip.knobs(seen, slot, { keep: true, only });
  try {
    return await work({ ...found, turn: (knob, wish, cancelled) => turned(ui, seen, slot.track, halt, knob, wish, cancelled) });
  } finally {
    if ((await ui.strip.shut(seen, slot.track, drawn).catch(() => undefined))?.listed) listed?.(); // or it stays open, and that harms nothing
  }
}

async function turned(ui: Turnable, seen: Front, track: string, halt: Halt, knob: PlugInKnob, wish: string, cancelled?: AbortSignal): Promise<Turned> {
  if (knob.row === undefined) throw new NotThisKnob('This knob has no row in the list. Nothing was turned.');
  const at = { name: knob.name, row: knob.row };
  const to = async (what: number | string | boolean) => (await ui.strip.turn(seen, track, at, what)).knob;
  const { kind, low, high, value } = knob;
  if (kind !== 'Slider') {
    const why = halt();
    if (why) throw new Error(why);
    const after = await to(kind === 'CheckBox' ? onOrOff(wish) : knob.choices?.find((one) => same(one, wish)) ?? wish);
    return { before: knob, after, done: after !== undefined && same(says(after), kind === 'CheckBox' ? says({ ...knob, value: onOrOff(wish) }) : wish), ...after === undefined && { unknown: true }, saw: [] };
  }
  if (typeof value !== 'number' || low === undefined || high === undefined || !(high > low)) throw new NotThisKnob(`Logic doesn't say how far ${quoted(knob.name, 60)} goes. Nothing was turned.`);
  // Logic's own knobs count in whole steps, Output Volume from 0 to 84 [measured]. One of another maker can stand on a whole number by chance.
  const whole = [value, low, high].every(Number.isInteger) && high - low > 1;
  const stand = (one: PlugInKnob): Standing => ({ knob: one, shows: once(one.shows ?? String(one.value)), place: ((one.value as number) - low) / (high - low) });
  const doubtful = isDoubtful(knob);
  const { before, after, ...rest } = await fulfil<Standing>({
    now: stand(knob), doubtful, ...whole && { step: 1 / (high - low) },
    async turn(place) {
      const there = low + place * (high - low), step = Math.round(there), now = await to(Math.abs(there - step) < 1e-6 ? step : there);
      return now && stand(now);
    },
    halt,
  }, wish, cancelled);
  return { ...rest, before: before.knob, ...after && { after: after.knob }, ...doubtful && { doubtful } };
}

function onOrOff(wish: string): boolean {
  const word = plain(wish);
  if (!['on', 'off', 'true', 'false'].includes(word)) throw new NotThisKnob(`This is a switch: "on" or "off", not ${quoted(wish, 40)}. Nothing was turned.`);
  return word === 'on' || word === 'true';
}

/** `Knobs` for logic_automate. A plug-in's names are remembered, so that only the first look reads all of them. `front` rejects while someone is typing or a dialog is open. Reading goes on while `halt` has a reason, turning doesn't. */
export function knobsInWindows(ui: Turnable, front: () => Promise<Front>, halt: Halt): Knobs {
  const known = new Map<string, PlugInKnob[]>();
  /** Why nobody could look at the knobs of these. */
  const unseen = new Map<string, string>();
  const here = async (track: string) => {
    const seen = await front(), strip = await ui.strip.look(seen);
    if (strip.name !== track) throw new Error(`The inspector shows ${quoted(strip.name, 60)}, not ${quoted(track, 60)}`);
    return { seen, strip };
  };
  /** Only while a whole line is drawn: the window that stays open for it, once there is one. */
  let line: { open?: { slot: PlugInSlot; drawn: boolean; seen: Front } } | undefined;
  const rest = async (): Promise<boolean> => {
    if (!line?.open) return false;
    const { slot, drawn, seen } = line.open;
    const closed = await ui.strip.shut(await ui.front().catch(() => seen), slot.track, drawn).then(() => true, () => false);
    if (closed) line.open = undefined;
    return closed;
  };
  /** One knob again, by its row. If the list has changed since, all of it is read. `stays`: only this plug-in can be meant, so for a line its window stays open. */
  const again = async (seen: Front, slot: PlugInSlot, name: string, stays: boolean): Promise<PlugInKnob | undefined> => {
    const names = known.get(slot.holds), before = names && pick(names, name)[0];
    const open = line?.open;
    if (open && stays && before?.row !== undefined && open.slot.holds === slot.holds && open.slot.effect === slot.effect) {
      return (await ui.strip.still(seen, slot.track, { name: before.name, row: before.row })).knob;
    }
    await rest(); // opening one closes whatever is open under this track's name
    const look = async (only?: Pick<PlugInKnob, 'name' | 'row'>): Promise<PlugInKnobs> => {
      if (!line || !stays) return ui.strip.knobs(seen, slot, { only });
      const { drawn = false, ...found } = await ui.strip.knobs(seen, slot, { keep: true, only });
      line.open = { slot, drawn: drawn || line.open?.drawn === true, seen };
      return found;
    };
    if (before) {
      const [one, ...more] = (await look({ name: before.name, row: before.row })).knobs;
      if (one && !more.length && one.row === before.row) return one;
      known.delete(slot.holds);
    }
    const { knobs, why } = await look();
    known.set(slot.holds, knobs);
    if (why) unseen.set(slot.holds, why);
    return pick(knobs, name)[0];
  };
  return {
    async find(track, name, plugin, slot) {
      const { seen, strip } = await here(track), found: FoundKnob[] = [], places = slotsOf(strip, plugin, slot);
      for (const { holds, effect, twin } of places) {
        const where = { track, holds, ...effect !== undefined && { effect } };
        const names = known.get(holds);
        if (names && !pick(names, name).length) continue;
        const knob = await again(seen, where, name, places.length === 1);
        if (!knob) continue;
        if (pick(known.get(holds)!, name).length > 1) throw new Error(`${quoted(holds, 60)} has several knobs called ${quoted(name, 60)}: ${pick(known.get(holds)!, name).map((one) => `"${called(known.get(holds)!, one)}"`).join(', ')}`);
        found.push({ track, plugin: holds, ...twin && effect !== undefined && { slot: effect + 1 }, name: called(known.get(holds)!, knob), shows: says(knob), ...isDoubtful(knob) && { doubtful: true } });
      }
      if (found.length > 1) throw new Error(`Several plug-ins have a knob called ${quoted(name, 60)}: ${found.map((one) => quoted(one.plugin, 60) + (one.slot ? ` in slot ${one.slot}` : '')).join(', ')}`);
      if (!found.length) {
        const near = places.flatMap(({ holds }) => alike(known.get(holds) ?? [], name)).slice(0, 8);
        const where = plugin === undefined ? ' on this track' : ` in ${quoted(plugin, 60)}`, why = places.map(({ holds }) => unseen.get(holds)).find(Boolean);
        if (why && !near.length) throw new Error(`Whether a knob is called ${quoted(name, 60)}${where}, nobody can say here. ${why}. That says nothing about the real Logic`);
        throw new Error(`No knob is called ${quoted(name, 60)}${where}. ${near.length ? `There is ${near.join(', ')}` : 'logic_plugin lists them'}`);
      }
      return found[0]!;
    },
    async set({ track, plugin, slot, name }, wish, cancelled) {
      const { seen, strip } = await here(track), [place] = slotsOf(strip, plugin, slot);
      const where = { track, holds: place!.holds, ...place!.effect !== undefined && { effect: place!.effect } };
      const turnIt = async (knob: PlugInKnob | undefined, turn: OpenPlugIn['turn']) => {
        if (!knob) throw new Error(`${quoted(plugin, 60)} has no knob ${quoted(name, 60)} any more. Nothing was turned.`);
        const { done, after, back, left, unknown, halted } = await turn(knob, wish, cancelled);
        // `nearest`: what was asked for lies between two steps, and this is the closer one. Without it the knob doesn't go that far, or was put back.
        const how = { done, ...after && { shows: says(after) }, ...halted ? { halted } : !done && !back && !left && !unknown && knob.kind === 'Slider' && { nearest: true } };
        return how;
      };
      if (line) return turnIt(await again(seen, where, name, true), (...what) => turned(ui, seen, track, halt, ...what));
      const names = known.get(plugin), one = names && pick(names, name)[0];
      return withPlugIn(ui, seen, where, halt, ({ knobs, turn }) => turnIt((one ? knobs : pick(knobs, name))[0], turn), one && { name: one.name, row: one.row });
    },
    async during(work) {
      if (line) return work();
      line = {};
      try {
        return await work();
      } finally {
        await rest(); // if that fails, it stays open, and that harms nothing
        line = undefined;
      }
    },
    rest,
  };
}

interface Place { holds: string; effect?: number; /** Another one here has the same name. */ twin: boolean }

/** The plug-ins that are meant, of those on the track: all of them if none is named. By what its slot says, or by its name in Logic's menu. Rejects if there is none, or if one is named and several can be meant. */
export function slotsOf({ instrument, effects }: Strip, plugin?: string, slot?: number): Place[] {
  const all: Omit<Place, 'twin'>[] = [...instrument ? [{ holds: instrument }] : [], ...effects.map((holds, effect) => ({ holds, effect }))];
  const places = all.map((one) => ({ ...one, twin: all.filter(({ holds }) => same(holds, one.holds)).length > 1 }));
  if (slot !== undefined) {
    const there = places.find(({ effect }) => effect === slot - 1);
    if (!there || (plugin !== undefined && !same(there.holds, plugin) && !canBeOne(there.holds, plugin))) throw new Error(`Slot ${slot} ${there ? `has ${quoted(there.holds, 60)}, not ${quoted(plugin!, 60)}` : 'is empty'}`);
    return [there];
  }
  if (plugin === undefined) return places;
  const named = places.filter(({ holds, effect }) => same(holds, plugin) || (effect === undefined && same(plugin, 'instrument')));
  const found = named.length ? named : places.filter(({ holds }) => canBeOne(holds, plugin));
  if (found.length > 1) {
    const each = found.map(({ holds, effect }) => (effect === undefined ? `the instrument ${quoted(holds, 60)}` : `${quoted(holds, 60)} in slot ${effect + 1}`));
    throw new Error(`${quoted(plugin, 60)} can be ${each.join(' or ')}: say which with \`slot\`${found[0]!.effect === undefined ? ', or with `plugin`: "instrument"' : ''}`);
  }
  if (!found.length) throw new Error(`It has no ${quoted(plugin, 60)}`);
  return found;
}

/** The knobs that are meant by this name, as `called` gives it, or by the bare name. */
export function pick(knobs: PlugInKnob[], name: string): PlugInKnob[] {
  const one = knobs.filter((knob) => same(called(knobs, knob), name));
  return one.length ? one : knobs.filter((knob) => same(printed(knob.name, 80), name));
}

/** The names that share a word with this one, in quotes. */
export function alike(knobs: PlugInKnob[], name: string): string[] {
  const words = plain(name).split(' ').filter((word) => word.length > 2);
  return knobs.filter((knob) => words.some((word) => plain(knob.name).includes(word))).map((knob) => `"${called(knobs, knob)}"`);
}

/** A knob's name, with its number in the list if another has the same. */
export function called(knobs: PlugInKnob[], knob: PlugInKnob): string {
  const name = printed(knob.name, 80), alike = knobs.filter((other) => same(printed(other.name, 80), name));
  const at = knobs.findIndex((one) => one === knob || (one.row !== undefined && one.row === knob.row));
  return alike.length > 1 ? `${name} (knob ${at + 1})` : name;
}

export const printed = (text: string, width: number) => quoted(text, width).slice(1, -1);

/** How far a slider has come from the low end of its range to the high one, "48 %". What it would say at the ends, Logic doesn't tell before it is turned there. */
export function placeOf({ value, low, high }: PlugInKnob): string | undefined {
  return typeof value === 'number' && low !== undefined && high !== undefined && high > low ? `${Math.round(((value - low) / (high - low)) * 100)} %` : undefined;
}

/** Whether what it says may be false, as long as it isn't turned in this window. */
export const isDoubtful = ({ kind, shows }: PlugInKnob): boolean => kind === 'Slider' && shows !== undefined && mayBeFalse(shows);

/** What it says, in Logic's words as far as it has any. */
export function says(knob: PlugInKnob): string {
  const { kind, value, shows } = knob, place = placeOf(knob);
  if (shows !== undefined) return printed(once(shows), 40);
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (place !== undefined) return `at ${place} of its range`;
  return value === undefined ? `Logic doesn't say (${kind})` : printed(String(value), 40);
}

export const same = (one: string, other: string) => plain(one) === plain(other);
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
