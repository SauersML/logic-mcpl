/**
 * The instrument slot of the selected track, its menu, and the settings in the
 * instrument's window. The menu, and that it is all there at once, was
 * [measured] in Logic 13.0.1; the short names are from Logic's own program.
 * A new instrument begins with "Default Preset" [measured]. All times are a [guess].
 */
import { INSTRUMENTS, pathOf } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Clock, Front, Loaded, PlugInKnob, PlugInKnobs, PlugInLook, PlugInSlot, Slot, Strip, StripUi } from '../wires.js';
import type { Strip as SimStrip } from './logic.js';

const SHORT: Record<string, string> = { 'Drum Synth': 'DrumSynth', 'Retro Synth': 'RetroSyn' };
/** All of Logic's own, and two Audio Units. A slot whose short name nobody knows says the whole name [guess]. */
const MENU = [...INSTRUMENTS, ...['Patina', 'Patina Test'].map((name): Instrument => ({ name, menu: 'AU Instruments > Sauers' }))]
  .map((instrument) => ({ instrument, path: pathOf(instrument).join(' > '), says: SHORT[instrument.name] ?? instrument.label ?? instrument.name }));
/** These are always there. */
const SETTINGS: Record<string, string[]> = {
  Sculpture: ['08 Plucked Instruments > Nylon Fingered Guitar', '08 Plucked Instruments > Tiny Plucks', '09 Bowed Instruments > Solo Cello', '14 Surround Synth > Tiny Plucks'],
  'Retro Synth': ['04 Synth Strings > Simple Analog Strings'], 'Vintage Electric Piano': ['Deluxe Classic', 'Suitcase Mk II'],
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

  async load(seen: Front, slot: Slot, item: string[]): Promise<Loaded> {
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

  /** From now on the instrument's menu has this one too. */
  offer(instrument: string, setting: string): void {
    this.own[instrument] = [...new Set([...this.own[instrument] ?? [], setting])];
  }

  /** The track whose plug-in window is open, and what is in it. */
  window?: { track: string; holds: string };
  /** Every value that a knob was moved to. */
  readonly moves: (number | string | boolean)[] = [];
  /** What a number says. Output Volume is measured at four places, in between it is a [guess]. */
  readonly wordsOf: Record<string, (value: number) => string> = {
    Cutoff: (value) => (value / 500).toFixed(3), 'Output Volume': (value) => decibels(value), 'Oscillator 1 Shape': (value) => (value / 1000).toFixed(3),
  };
  /** By what the slot says. Some of Retro Synth's 70 knobs, as its list shows them in 13.0.1; two of one name is a [guess]. */
  readonly knobsOf: Record<string, PlugInKnobs> = {
    RetroSyn: { missing: 0, knobs: [
      { name: 'Oscillator 1 Shape', kind: 'Slider', value: 0, shows: '0.000', low: 0, high: 1000, enabled: true }, { name: 'Oscillator 1 Shape', kind: 'Slider', value: 400, shows: '0.400', low: 0, high: 1000, enabled: true },
      { name: 'Output Volume', under: 'Global', kind: 'Slider', value: 47, shows: '-6.5 dB', low: 0, high: 84, enabled: true },
      { name: 'Cutoff', under: 'Filter', kind: 'Slider', value: 242, shows: '0.484', low: 0, high: 500, enabled: true }, { name: 'Filter Type', under: 'Filter', kind: 'PopUpButton', value: 'LP 24dB Lush', shows: 'LP 24dB Lush' },
      { name: 'Mono', kind: 'CheckBox', value: true }, { name: 'Filter State', kind: 'RadioButton', value: 'Active', shows: 'Active', choices: ['Bypass', 'Active'] }, { name: 'Width', kind: 'Slider', value: 25, low: 0, high: 100 }, { name: 'Bend', kind: 'Slider', enabled: false }] },
  };

  async knobs(seen: Front, { track, holds, effect }: PlugInSlot, { only, keep }: PlugInLook = {}): Promise<PlugInKnobs> {
    this.check(seen);
    const now = this.selected(), there = effect === undefined ? now.instrument : now.effects[effect];
    if (now.name !== track || there !== holds) throw new Error(`The slot shows ${there}, not ${holds}`);
    const { knobs, missing } = this.knobsOf[holds] ?? { knobs: [], missing: 0 }, rows = knobs.map((knob, row) => ({ ...knob, row }));
    if (keep) this.window = { track, holds };
    const one = rows.filter(({ name, row }) => name === only?.name && row === only.row);
    return { missing, knobs: !only ? rows : one.length ? one : rows.filter(({ name }) => name === only.name), ...keep && { drawn: true } };
  }

  async turn(seen: Front, track: string, { name, row }: { name: string; row: number }, to: number | string | boolean): Promise<{ knob?: PlugInKnob }> {
    this.check(seen);
    if (this.window?.track !== track) throw new Error("The plug-in's window isn't open any more. Nothing was turned.");
    const knob = this.knobsOf[this.window.holds]!.knobs[row];
    if (knob?.name !== name) throw new Error(`'${name}' isn't in its row any more. Nothing was turned.`);
    if (knob.enabled === false) throw new Error(`'${name}' is greyed out. Nothing was turned.`);
    this.moves.push(to);
    if (this.stubborn === 'turn') return {};
    knob.value = to;
    if (typeof to !== 'boolean' && knob.shows !== undefined) knob.shows = typeof to === 'number' ? (this.wordsOf[name] ?? String)(to) : to;
    return { knob: { ...knob, row } };
  }

  async shut(seen: Front, track: string): Promise<void> {
    this.check(seen);
    if (this.window?.track === track) this.window = undefined;
  }

  private same(seen: Front, { track, holds }: Slot): SimStrip {
    this.check(seen);
    const now = this.selected();
    if (now.name !== track || now.instrument !== holds) throw new Error(`The instrument slot shows ${now.instrument}, not ${holds}. Nothing was chosen.`);
    return now;
  }
}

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
