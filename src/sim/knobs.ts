/**
 * The knobs of the plug-ins on the selected track, for whoever turns them.
 * What a knob shows and how many places it has is a [guess], except that a new
 * Patina's filter stands at 9 kHz [measured]. So is the time it takes.
 */
import type { FoundKnob, Knobs } from '../movers.js';
import { fits, read } from '../readings.js';
import type { Clock } from '../wires.js';
import type { SimKnob } from './automation.js';
import type { Strip } from './logic.js';

const PLACES = 16384;
const LOOK_MS = 100;
const TURN_MS = 200;

const hertz = (place: number) => {
  const hz = 20 * 1000 ** place;
  return hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`;
};
const percent = (place: number) => `${Math.round(place * 100)} %`;
const placeOf = (hz: number) => Math.log(hz / 20) / Math.log(1000);

const PATINA = { 'Filter Cutoff': [placeOf(9000), hertz], 'Filter Resonance': [0.1, percent] } as const;
/** By what the instrument's slot says. Only those that somebody has needed. */
const NEW: Record<string, Record<string, readonly [place: number, shows: SimKnob['shows']]>> = { Patina: PATINA, 'Patina Test': PATINA, RetroSyn: { Cutoff: [placeOf(640), hertz] } };

/** What a plug-in has when it is new. */
export const newKnobs = (plugin: string): SimKnob[] => Object.entries(NEW[plugin] ?? {}).map(([name, [place, shows]]) => ({ plugin, name, place, shows }));

export class SimKnobs implements Knobs {
  /** What was wished for, in order. */
  readonly turned: string[] = [];
  /** How many places each knob has. */
  places = PLACES;

  constructor(private readonly clock: Clock, private readonly selected: () => Strip) {}

  find = async (track: string, name: string, plugin?: string, slot?: number): Promise<FoundKnob> => {
    await this.takes(LOOK_MS);
    const { place, shows, ...one } = this.the(track, name, plugin, slot);
    return { track, plugin: one.plugin, ...(one.slot !== undefined && { slot: one.slot }), name, shows: shows(place) };
  };

  set = async ({ track, name, plugin, slot }: FoundKnob, wish: string, cancelled?: AbortSignal): Promise<{ done: boolean; shows: string }> => {
    const one = this.the(track, name, plugin, slot), goal = read(wish)?.value;
    if (goal === undefined) throw new Error(`"${wish}" is not a number. Nothing was turned`);
    await this.takes(TURN_MS);
    if (!cancelled?.aborted) {
      this.turned.push(wish);
      const off = (place: number) => Math.abs(read(one.shows(place))!.value - goal);
      if (off(one.place) > 0) one.place = Array.from({ length: this.places + 1 }, (_, i) => i / this.places).reduce((best, place) => (off(place) < off(best) ? place : best));
    }
    const shows = one.shows(one.place);
    return { done: fits(shows, wish), shows };
  };

  private the(track: string, name: string, plugin?: string, slot?: number): SimKnob {
    const now = this.selected();
    if (now.name !== track) throw new Error(`Track "${now.name}" is selected now, not "${track}"`);
    const found = (now.knobs ?? []).filter((one) => one.name === name && (plugin === undefined || one.plugin === plugin) && (slot === undefined || one.slot === slot));
    if (found.length > 1) throw new Error(`Several plug-ins have a knob "${name}": ${found.map((one) => one.plugin).join(', ')}. Say which with plugin`);
    if (!found[0]) throw new Error(`No plug-in on this track has a knob "${name}"`);
    return found[0];
  }

  private takes = (ms: number) => new Promise<void>((resolve) => this.clock.after(ms, resolve));
}
