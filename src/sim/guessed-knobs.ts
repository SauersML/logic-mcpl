/**
 * Knobs that people like to ride, of effects and instruments whose windows
 * nobody here has opened yet. Names and sections are from Logic's own files.
 * For Retro Synth, 52 of the 66 names in the window were those of its file, and
 * the others nearly so [measured in 13.0.1]. How far each one goes, where it
 * begins and how its value is written are a [guess]. All of these have more
 * knobs than stand here.
 */
import type { PlugInKnob } from '../wires.js';

/** Logic's own knobs count in whole steps [measured with Retro Synth]. */
interface Scale { low: number; high: number; step(value: number): number; words(step: number): string }

const straight = (from: number, to: number, unit: string, digits = 0): Scale => {
  const times = 10 ** digits, step = (value: number) => Math.round(value * times);
  return { low: step(from), high: step(to), step, words: (at) => `${(at / times).toFixed(digits)}${unit}` };
};
/** A thousand steps, and each goes up by the same share. */
const curved = (from: number, to: number, write: (value: number) => string): Scale => ({
  low: 0, high: 1000, step: (value) => Math.round((1000 * Math.log(value / from)) / Math.log(to / from)), words: (at) => write(from * (to / from) ** (at / 1000)),
});

export const hertz = (hz: number) => (hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`);
/** "9.90 ms", "97.0 ms" and "10.0 s" are how Retro Synth writes it [measured]. */
const time = (ms: number): string => (ms < 1000 ? `${threeDigits(ms)} ms` : `${threeDigits(ms / 1000)} s`);
const threeDigits = (value: number) => value.toFixed(value < 9.995 ? 2 : value < 99.95 ? 1 : 0);

const pitch = curved(20, 20_000, hertz), percent = straight(0, 100, ' %'), part = straight(0, 1, '', 2), gain = straight(-24, 24, ' dB', 1);

type Guess = [under: string, name: string, scale: Scale, begins: number];
const band = (name: string, hz: number, q?: number): Guess[] => [
  [name, `${name} Gain`, gain, 0], [name, `${name} Frequency`, pitch, hz], ...(q === undefined ? [] : [[name, `${name} Q-Factor`, curved(0.1, 100, (value) => value.toFixed(2)), q] as Guess]),
];

/** By what the slot says. */
const GUESSES: Record<string, Guess[]> = {
  AutoFilter: [
    ['Filter', 'Cutoff', percent, 50], ['Filter', 'Resonance', percent, 20], ['Filter', 'Fatness', percent, 0], ['Filter', 'LFO Cutoff Mod', straight(-100, 100, ' %'), 0],
    ['LFO', 'LFO Rate', curved(0.1, 20, (hz) => `${hz.toFixed(2)} Hz`), 1],
  ],
  'Channel EQ': [
    ['Low Cut', 'Low Cut Frequency', pitch, 20], ...band('Low Shelf', 80), ...band('Peak 1', 200, 0.7), ...band('Peak 2', 500, 0.7), ...band('Peak 3', 1200, 0.7), ...band('Peak 4', 3500, 0.7),
    ...band('High Shelf', 10_000), ['High Cut', 'High Cut Frequency', pitch, 20_000], ['Output', 'Master Gain', gain, 0],
  ],
  'Tape Dly': [
    ['Delay', 'Delay Time', curved(5, 5000, time), 500], ['Character', 'Low Cut', pitch, 20], ['Character', 'High Cut', pitch, 20_000], ['Feedback', 'Feedback', percent, 30],
    ['Output', 'Dry', percent, 100], ['Output', 'Wet', percent, 25],
  ],
  ChromaVerb: [
    ['Main', 'Predelay', straight(0, 500, ' ms'), 10], ['Main', 'Decay Time', curved(300, 100_000, time), 2000], ['Main', 'Size', percent, 50], ['Main', 'Distance', percent, 50],
    ['Main', 'Dry', percent, 100], ['Main', 'Wet', percent, 100],
  ],
  // Its make-up is called "Gain", and so is one more in the side chain's filter, which isn't here.
  Compressor: [['Compressor', 'Compressor Threshold', straight(-50, 0, ' dB', 1), -20], ['Compressor', 'Gain', straight(-20, 50, ' dB', 1), 0], ['Output', 'Mix', percent, 100], ['Output', 'Output Gain', straight(-30, 30, ' dB', 1), 0]],
  ES2: [['Dual Filter', 'FilterBlend', straight(-1, 1, '', 2), 0], ['Dual Filter', 'MMF Cutoff', part, 1], ['Dual Filter', 'MMF Resonance', part, 0], ['Dual Filter', 'LPF Cutoff', part, 1], ['Dual Filter', 'LPF Resonance', part, 0]],
  Alchemy: [['Filter 1', 'Filter 1 Cutoff', pitch, 20_000], ['Filter 1', 'Filter 1 Res', percent, 0], ['Filter 2', 'Filter 2 Cutoff', pitch, 20_000], ['Filter 2', 'Filter 2 Res', percent, 0]],
};

/** New ones each time, because they are turned. */
export const guessedKnobs = (): Record<string, { missing: number; knobs: PlugInKnob[] }> => Object.fromEntries(Object.entries(GUESSES).map(([plugin, guesses]) => [plugin, {
  missing: 0,
  knobs: guesses.map(([under, name, { low, high, step, words }, begins]) => ({ name, under, kind: 'Slider', value: step(begins), shows: words(step(begins)), low, high, enabled: true })),
}]));

/** What each says at a step, by plug-in and name: "AutoFilter > Cutoff". */
export const guessedWords = (): Record<string, (step: number) => string> => Object.fromEntries(Object.entries(GUESSES).flatMap(([plugin, guesses]) => guesses.map(([, name, { words }]) => [`${plugin} > ${name}`, words])));
