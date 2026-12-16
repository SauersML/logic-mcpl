/**
 * The instrument slot of the selected track, its menu, and the settings in the
 * instrument's window. The menu, and that it is all there at once, was
 * [measured] in Logic 13.0.1; the short names are from Logic's own program.
 * A new instrument begins with "Default Preset" [measured]. All times are a [guess].
 */
import { EFFECTS } from '../effects.js';
import { INSTRUMENTS, pathOf } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Clock, Front, Loaded, PlugInKnob, PlugInKnobs, PlugInLook, PlugInSlot, Slot, Strip, StripUi } from '../wires.js';
import type { SimKnob } from './automation.js';
import { guessedKnobs, guessedWords, hertz } from './guessed-knobs.js';
import type { Strip as SimStrip } from './logic.js';

const SHORT: Record<string, string> = { 'Drum Synth': 'DrumSynth', 'Retro Synth': 'RetroSyn' };
/** All of Logic's own, and two Audio Units. A slot whose short name nobody knows says the whole name [guess]. */
const MENU = [...INSTRUMENTS, ...['Patina', 'Patina Test'].map((name): Instrument => ({ name, menu: 'AU Instruments > Sauers' }))]
  .map((instrument) => ({ instrument, path: pathOf(instrument).join(' > '), says: SHORT[instrument.name] ?? instrument.label ?? instrument.name }));
/** The effect slot's menu. "Tape Dly" is how others have seen Tape Delay in a slot; the rest say their whole name [guess]. */
const EFFECT_MENU = EFFECTS.map((effect) => ({ effect, path: pathOf(effect).join(' > '), says: effect.name === 'Tape Delay' ? 'Tape Dly' : effect.name }));
/** These are always there. */
const SETTINGS: Record<string, string[]> = {
  Sculpture: ['08 Plucked Instruments > Nylon Fingered Guitar', '08 Plucked Instruments > Tiny Plucks', '09 Bowed Instruments > Solo Cello', '14 Surround Synth > Tiny Plucks'],
  'Retro Synth': ['04 Synth Strings > Simple Analog Strings'], 'Vintage Electric Piano': ['Deluxe Classic', 'Suitcase Mk II'],
  ChromaVerb: ['Ambiences > Small Ambience', 'Ambiences > Large Ambience', 'Halls > Dark Hall'], 'Tape Delay': ['1/8 Note Dotted'],
  'Patina Test': ['Factory Presets > Warehouse', 'logic-mcpl > Clocks > pad'], // where an Audio Unit's stand is a [guess]
};

export class SimSlots implements StripUi {
  /** Settings that somebody has put on the disk, by instrument. */
  private readonly own: Record<string, string[]> = {};
  /** What was chosen in a menu, in order. */
  readonly chosen: string[] = [];
  /** An Audio Unit's slot shows no more than so many letters of its name. How many, nobody has seen. */
  most = 20;
  /** This doesn't happen, although it was pressed. */
  stubborn?: 'insert' | 'load' | 'turn';
  /** An instrument or a setting gives its track another name, even one that somebody has named [asked for; nobody has seen that yet]. */
  renames = false;
  /** Logic asks this after an instrument was chosen, such as whether to download its sounds; or after a setting. */
  asks?: string;
  asksAfterSetting?: string;
  /** Which settings an instrument has besides. With --pretend it is what logic_find names, so that each of its lines can be chosen. */
  settings: (instrument: Instrument) => Setting[] = () => [];

  /** `check` rejects unless what was seen is still in front. `ask` opens a dialog, `show` tells the surface of a new name, `number` gives a knob its slot's number or takes it away, `drop` takes the line of one that has gone. */
  constructor(private readonly clock: Clock, private readonly check: (seen: Front) => void, private readonly selected: () => SimStrip, private readonly ask: (text: string) => void, private readonly show: () => void, private readonly number: (track: SimStrip, knob: SimKnob, slot: number | undefined) => void, private readonly drop: (track: SimStrip, knob: SimKnob) => void) {}

  async look(seen: Front): Promise<Strip> {
    this.check(seen);
    const { name, instrument, effects } = this.selected();
    return { name, effects: [...effects], ...instrument !== undefined && { instrument } };
  }

  async insert(seen: Front, slot: Slot, item: string[]): Promise<'pressed'> {
    const track = this.same(seen, slot), path = only("The instrument slot's menu", MENU.map((one) => one.path), item);
    const { says } = MENU.find((one) => one.path === path)!;
    this.chosen.push(path);
    if (this.stubborn !== 'insert') {
      this.clock.after(800, () => {
        const instrument = path.startsWith('AU ') ? says.slice(0, this.most).trim() : says;
        Object.assign(track, { instrument, setting: 'Default Preset', knobs: [...this.fresh(instrument), ...(track.knobs ?? []).filter(({ effect }) => effect !== undefined)] });
        if (this.renames) {
          track.name = 'Deluxe Classic';
          this.show();
        }
        if (this.asks) this.ask(this.asks);
      });
    }
    return 'pressed';
  }

  /** One more, after those that are there [guess]. */
  async add(seen: Front, slot: { track: string; effects: string[] }, item: string[]): Promise<'pressed'> {
    const track = this.withEffects(seen, slot);
    const path = only("The effect slot's menu", EFFECT_MENU.map((one) => one.path), item);
    this.chosen.push(path);
    if (this.stubborn !== 'insert') {
      this.clock.after(800, () => {
        const { says } = EFFECT_MENU.find((one) => one.path === path)!, effect = track.effects.push(says) - 1;
        track.knobs = [...track.knobs ?? [], ...this.fresh(says, effect)];
        const same = track.knobs.filter(({ plugin }) => plugin === says);
        if (new Set(same.map((knob) => knob.effect)).size > 1) for (const knob of same) if (knob.effect !== undefined) this.number(track, knob, knob.effect + 1);
        if (this.asks) this.ask(this.asks);
      });
    }
    return 'pressed';
  }

  /** Those below it move up [guess]. */
  async remove(seen: Front, slot: { track: string; effects: string[]; at: number }): Promise<'pressed'> {
    const track = this.withEffects(seen, slot);
    if (track.effects[slot.at] === undefined) throw new Error(`There is no effect ${slot.at + 1}. Nothing was chosen.`);
    this.chosen.push('No Plug-in');
    if (this.stubborn !== 'insert') this.clock.after(800, () => this.takeOut(track, slot.at));
    return 'pressed';
  }

  /** Its knobs go with it. Those of the effects below it belong to the slot above now, and only where two have one name do they say its number [guess]. */
  private takeOut(track: SimStrip, at: number): void {
    track.effects.splice(at, 1);
    const all = track.knobs ?? [];
    for (const knob of all) if (knob.effect === at) this.drop(track, knob);
    track.knobs = all.filter(({ effect }) => effect !== at);
    // From the top down: a line can only take a name that the one above it has given up.
    for (const knob of [...track.knobs].sort((a, b) => (a.effect ?? -1) - (b.effect ?? -1))) {
      if (knob.effect === undefined) continue; // the instrument's
      if (knob.effect > at) knob.effect -= 1;
      if (knob.slot !== undefined) this.number(track, knob, track.effects.filter((says) => says === knob.plugin).length > 1 ? knob.effect + 1 : undefined);
    }
    const open = this.window?.track === track.name ? this.window.effect : undefined;
    if (open === at) this.window = undefined;
    else if (this.window && open !== undefined && open > at) this.window.effect = open - 1;
  }

  private withEffects(seen: Front, { track: name, effects }: { track: string; effects: string[] }): SimStrip {
    this.check(seen);
    const track = this.selected();
    if (track.name !== name || track.effects.join() !== effects.join()) throw new Error(`The effects are ${track.effects.join(', ')}, not ${effects.join(', ')}. Nothing was chosen.`);
    return track;
  }

  async load(seen: Front, slot: Slot & { effect?: number }, item: string[]): Promise<Loaded> {
    if (slot.effect !== undefined) return this.loadEffect(seen, slot, slot.effect, item);
    const track = this.same(seen, slot), held = MENU.filter(({ says }) => track.instrument && says.startsWith(track.instrument));
    const offered = held.flatMap(({ instrument }) => [...SETTINGS[instrument.name] ?? [], ...this.own[instrument.name] ?? [], ...this.settings(instrument).map(({ place, name }) => [...place, name].join(' > '))]);
    const path = only('The settings menu', [...new Set(offered)], item);
    this.chosen.push(path);
    if (this.stubborn !== 'load') {
      const name = path.split(' > ').at(-1)!;
      Object.assign(track, { setting: name, ...(track.unnamed || this.renames) && { name } });
      this.show();
      if (this.asksAfterSetting) this.ask(this.asksAfterSetting);
    }
    return { took: 'pressed', shows: track.setting ?? 'Default Preset' };
  }

  private async loadEffect(seen: Front, { track, holds }: Slot, at: number, item: string[]): Promise<Loaded> {
    this.check(seen);
    const now = this.selected(), of = EFFECT_MENU.find(({ says }) => says === holds)?.effect;
    if (now.name !== track || now.effects[at] !== holds || !of) throw new Error(`Effect ${at + 1} is ${now.effects[at]}, not ${holds}. Nothing was chosen.`);
    const path = only('The settings menu', [...new Set([...SETTINGS[of.name] ?? [], ...this.settings(of).map(({ place, name }) => [...place, name].join(' > '))])], item);
    this.chosen.push(path);
    if (this.stubborn === 'load') return { took: 'pressed', shows: 'Default Preset' };
    if (this.asksAfterSetting) this.ask(this.asksAfterSetting);
    return { took: 'pressed', shows: path.split(' > ').at(-1)! };
  }

  /** From now on the instrument's menu has this one too. */
  offer(instrument: string, setting: string): void {
    this.own[instrument] = [...new Set([...this.own[instrument] ?? [], setting])];
  }

  /** The track whose plug-in window is open, and what is in it. */
  window?: { track: string; holds: string; effect?: number };
  /** Every value that a knob was moved to. */
  readonly moves: (number | string | boolean)[] = [];
  /** What a number says, by the knob's name, or by its plug-in and its name. Output Volume is measured at four places, in between it is a [guess]. */
  readonly wordsOf: Record<string, (value: number) => string> = {
    Cutoff: (value) => (value / 500).toFixed(3), 'Output Volume': (value) => decibels(value), 'Oscillator 1 Shape': (value) => (value / 1000).toFixed(3),
    'Filter Cutoff': (value) => hertz(20 * 1000 ** value), 'Filter Resonance': (value) => (value * 4).toFixed(2),
    'Oscillator 3 Level': (value) => `${Math.round(value * 100)}%`, // so in its source
    ...guessedWords(),
  };
  /** By what the slot says. A track where one was put in has its own `knobs` for those that a line can move. Some of Retro Synth's 70 knobs, as its list shows them in 13.0.1; two of one name is a [guess]. */
  readonly knobsOf: Record<string, PlugInKnobs> = {
    RetroSyn: { missing: 0, knobs: [
      { name: 'Oscillator 1 Shape', kind: 'Slider', value: 0, shows: '0.000', low: 0, high: 1000, enabled: true }, { name: 'Oscillator 1 Shape', kind: 'Slider', value: 400, shows: '0.400', low: 0, high: 1000, enabled: true },
      { name: 'Output Volume', under: 'Global', kind: 'Slider', value: 47, shows: '-6.5 dB', low: 0, high: 84, enabled: true },
      { name: 'Cutoff', under: 'Filter', kind: 'Slider', value: 242, shows: '0.484', low: 0, high: 500, enabled: true }, { name: 'Filter Type', under: 'Filter', kind: 'PopUpButton', value: 'LP 24dB Lush', shows: 'LP 24dB Lush' },
      { name: 'Mono', kind: 'CheckBox', value: true }, { name: 'Filter State', kind: 'RadioButton', value: 'Active', shows: 'Active', choices: ['Bypass', 'Active'] }, { name: 'Width', kind: 'Slider', value: 25, low: 0, high: 100 }, { name: 'Bend', kind: 'Slider', enabled: false }] },
    Patina: patina(), 'Patina Test': patina(),
    ...guessedKnobs(),
  };

  async knobs(seen: Front, { track, holds, effect }: PlugInSlot, { only, keep }: PlugInLook = {}): Promise<PlugInKnobs> {
    this.check(seen);
    const now = this.selected(), there = effect === undefined ? now.instrument : now.effects[effect];
    if (now.name !== track || there !== holds) throw new Error(`The slot shows ${there}, not ${holds}`);
    const known = this.knobsOf[holds], { missing } = known ?? { missing: 0 }, rows = this.rowsOf(now, holds, effect);
    const why = !known && { why: `This pretended Logic knows only the knobs of ${Object.keys(this.knobsOf).join(', ')}` };
    if (keep) this.window = { track, holds, effect };
    const one = rows.filter(({ name, row }) => name === only?.name && row === only.row);
    return { missing, knobs: !only ? rows : one.length ? one : rows.filter(({ name }) => name === only.name), ...why, ...keep && { drawn: true } };
  }

  async turn(seen: Front, track: string, { name, row }: { name: string; row: number }, to: number | string | boolean): Promise<{ knob?: PlugInKnob }> {
    const { holds, effect, knob } = this.inTheWindow(seen, track, { name, row }, ' Nothing was turned.'), now = this.selected();
    if (knob.enabled === false) throw new Error(`'${name}' is greyed out. Nothing was turned.`);
    this.moves.push(to);
    if (this.stubborn === 'turn') return {};
    const own = ownOf(now, holds, name, effect), { low = 0, high = 1 } = knob;
    if (typeof to === 'number') to = valueAt((to - low) / (high - low), low, high);
    if (own && typeof to === 'number') own.place = (to - low) / (high - low);
    else {
      knob.value = to;
      if (typeof to !== 'boolean' && knob.shows !== undefined) knob.shows = typeof to === 'number' ? this.words(holds, name, to) : to;
    }
    return { knob: this.rowsOf(now, holds, effect)[row]! };
  }

  async still(seen: Front, track: string, at: { name: string; row: number }): Promise<{ knob: PlugInKnob }> {
    const { holds, effect } = this.inTheWindow(seen, track, at, '');
    return { knob: this.rowsOf(this.selected(), holds, effect)[at.row]! };
  }

  private inTheWindow(seen: Front, track: string, { name, row }: { name: string; row: number }, nothing: string) {
    this.check(seen);
    if (this.window?.track !== track) throw new Error(`The plug-in's window isn't open any more.${nothing}`);
    const knob = this.knobsOf[this.window.holds]!.knobs[row];
    if (knob?.name !== name) throw new Error(`'${name}' isn't in its row any more.${nothing}`);
    return { ...this.window, knob };
  }

  private words(plugin: string, name: string, value: number): string {
    return (this.wordsOf[`${plugin} > ${name}`] ?? this.wordsOf[name] ?? String)(value);
  }

  /** The knobs of a new one that a line can move: those that say a number, and share their name with no other. */
  private fresh(plugin: string, effect?: number): SimKnob[] {
    const all = this.knobsOf[plugin]?.knobs ?? [];
    return all.flatMap(({ name, value, shows, low, high }) => (typeof value === 'number' && shows !== undefined && low !== undefined && high !== undefined && all.filter((one) => one.name === name).length === 1
      ? [{ plugin, ...effect !== undefined && { effect }, name, place: (value - low) / (high - low), shows: (place: number) => this.words(plugin, name, valueAt(place, low, high)) }]
      : []));
  }

  /** The list as it stands on this track. */
  private rowsOf(track: SimStrip, plugin: string, effect?: number): (PlugInKnob & { row: number })[] {
    return (this.knobsOf[plugin]?.knobs ?? []).map((knob, row) => {
      const own = ownOf(track, plugin, knob.name, effect);
      return { ...knob, row, ...own && { value: valueAt(own.place, knob.low!, knob.high!), shows: own.shows(own.place) } };
    });
  }

  async shut(seen: Front, track: string): Promise<Pick<PlugInKnobs, 'listed'>> {
    this.check(seen);
    if (this.window?.track === track) this.window = undefined;
    return {};
  }

  private same(seen: Front, { track, holds }: Slot): SimStrip {
    this.check(seen);
    const now = this.selected();
    if (now.name !== track || now.instrument !== holds) throw new Error(`The instrument slot shows ${now.instrument}, not ${holds}. Nothing was chosen.`);
    return now;
  }
}

const ownOf = ({ knobs }: SimStrip, plugin: string, name: string, effect?: number) => knobs?.find((one) => one.plugin === plugin && one.name === name && one.effect === effect);

/** Logic's own knobs count in whole steps [measured]. That one from 0 to 1 doesn't is a [guess]. */
function valueAt(place: number, low: number, high: number): number {
  const value = low + place * (high - low);
  return high - low > 1 ? Math.round(value) : value;
}

/** Some of an Audio Unit's knobs. Their words are from Apple's auval [measured]; that the list in Logic has them from 0 to 1 is a [guess]. */
const patina = (): PlugInKnobs => ({ missing: 0, knobs: [
  { name: 'Filter Cutoff', kind: 'Slider', value: Math.log(9000 / 20) / Math.log(1000), shows: '9.0 kHz', low: 0, high: 1, enabled: true },
  { name: 'Filter Resonance', kind: 'Slider', value: 0.05, shows: '0.20', low: 0, high: 1, enabled: true },
  { name: 'Oscillator 3 Level', kind: 'Slider', value: 0, shows: '0%', low: 0, high: 1, enabled: true },
] });

/** 23 is -38 dB, 34 is -16, 38 is -11, 47 is -6.5 [measured with Retro Synth]. */
function decibels(value: number): string {
  const known = [[0, -96], [23, -38], [34, -16], [38, -11], [47, -6.5], [84, 12]] as const, i = Math.max(1, known.findIndex(([at]) => at >= value));
  const [[from, low], [until, high]] = [known[i - 1]!, known[i]!];
  return `${(low + ((value - from) / (until - from)) * (high - low)).toFixed(1)} dB`;
}

function only(menu: string, paths: string[], item: string[]): string {
  const end = item.join(' > '), whole = paths.filter((path) => path === end), found = whole.length ? whole : paths.filter((path) => path.endsWith(` > ${end}`));
  if (found.length !== 1) throw new Error(`${menu} offers ${found.length ? 'more than one' : 'no'} '${end}'. Nothing was chosen.`);
  return found[0]!;
}
