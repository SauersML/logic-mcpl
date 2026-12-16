/**
 * The instrument slot of the selected track, its menu, and the settings in the
 * instrument's window. The menu, and that it is all there at once, was
 * [measured] in Logic 13.0.1; the short names are from Logic's own program.
 * A new instrument begins with "Default Preset" [measured]. All times are a [guess].
 */
import { EFFECTS } from '../effects.js';
import { INSTRUMENTS, pathOf } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Clock, Front, Loaded, PlugInKnobs, PlugInSlot, Slot, Strip, StripUi } from '../wires.js';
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
  stubborn?: 'insert' | 'load';
  /** Logic asks this after an instrument was chosen, such as whether to download its sounds; or after a setting. */
  asks?: string;
  asksAfterSetting?: string;
  /** Which settings an instrument has besides. With --pretend it is what logic_find names, so that each of its lines can be chosen. */
  settings: (instrument: Instrument) => Setting[] = () => [];

  /** `check` rejects unless what was seen is still in front. `ask` opens a dialog, `show` tells the surface of a new name. */
  constructor(private readonly clock: Clock, private readonly check: (seen: Front) => void, private readonly selected: () => SimStrip, private readonly ask: (text: string) => void, private readonly show: () => void) {}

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
        Object.assign(track, { instrument: path.startsWith('AU ') ? says.slice(0, this.most).trim() : says, setting: 'Default Preset' });
        if (this.asks) this.ask(this.asks);
      });
    }
    return 'pressed';
  }

  /** One more, after those that are there [guess]. */
  async add(seen: Front, { track: name, effects }: { track: string; effects: string[] }, item: string[]): Promise<'pressed'> {
    this.check(seen);
    const track = this.selected();
    if (track.name !== name || track.effects.join() !== effects.join()) throw new Error(`The effects are ${track.effects.join(', ')}, not ${effects.join(', ')}. Nothing was chosen.`);
    const path = only("The effect slot's menu", EFFECT_MENU.map((one) => one.path), item);
    this.chosen.push(path);
    if (this.stubborn !== 'insert') {
      this.clock.after(800, () => {
        track.effects.push(EFFECT_MENU.find((one) => one.path === path)!.says);
        if (this.asks) this.ask(this.asks);
      });
    }
    return 'pressed';
  }

  async load(seen: Front, slot: Slot & { effect?: number }, item: string[]): Promise<Loaded> {
    if (slot.effect !== undefined) return this.loadEffect(seen, slot, slot.effect, item);
    const track = this.same(seen, slot), held = MENU.filter(({ says }) => track.instrument && says.startsWith(track.instrument));
    const offered = held.flatMap(({ instrument }) => [...SETTINGS[instrument.name] ?? [], ...this.own[instrument.name] ?? [], ...this.settings(instrument).map(({ place, name }) => [...place, name].join(' > '))]);
    const path = only('The settings menu', [...new Set(offered)], item);
    this.chosen.push(path);
    if (this.stubborn !== 'load') {
      const name = path.split(' > ').at(-1)!;
      Object.assign(track, { setting: name, ...track.unnamed && { name } });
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

  /** By what the slot says. The rows are shaped as others have measured them in Logic 12.3; ours nobody has seen yet. */
  readonly knobsOf: Record<string, PlugInKnobs> = {
    RetroSyn: { missing: 0, knobs: [
      { name: 'Oscillator 1 Shape', kind: 'Slider', value: 0, shows: '0 %', low: 0, high: 1, enabled: true }, { name: 'Oscillator 1 Shape', kind: 'Slider', value: 0.4, shows: '40 %', low: 0, high: 1, enabled: true },
      { name: 'Cutoff', under: 'Filter', kind: 'Slider', value: 0.5, shows: '640 Hz', low: 0, high: 1, enabled: true }, { name: 'Filter Type', under: 'Filter', kind: 'PopUpButton', value: 'LP 24dB Lush', shows: 'LP 24dB Lush' },
      { name: 'Mono', kind: 'CheckBox', value: true }, { name: 'Filter State', kind: 'RadioButton', value: 'Active', shows: 'Active', choices: ['Bypass', 'Active'] }, { name: 'Width', kind: 'Slider', value: 25, low: 0, high: 100 }, { name: 'Bend', kind: 'Slider', enabled: false }] },
  };

  async knobs(seen: Front, { track, holds, effect }: PlugInSlot): Promise<PlugInKnobs> {
    this.check(seen);
    const now = this.selected(), there = effect === undefined ? now.instrument : now.effects[effect];
    if (now.name !== track || there !== holds) throw new Error(`The slot shows ${there}, not ${holds}`);
    return this.knobsOf[holds] ?? { knobs: [], missing: 0 };
  }

  private same(seen: Front, { track, holds }: Slot): SimStrip {
    this.check(seen);
    const now = this.selected();
    if (now.name !== track || now.instrument !== holds) throw new Error(`The instrument slot shows ${now.instrument}, not ${holds}. Nothing was chosen.`);
    return now;
  }
}

function only(menu: string, paths: string[], item: string[]): string {
  const end = item.join(' > '), whole = paths.filter((path) => path === end), found = whole.length ? whole : paths.filter((path) => path.endsWith(` > ${end}`));
  if (found.length !== 1) throw new Error(`${menu} offers ${found.length ? 'more than one' : 'no'} '${end}'. Nothing was chosen.`);
  return found[0]!;
}
