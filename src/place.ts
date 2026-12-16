/** A place in the song as an agent writes it and Logic's display shows it: "148 3 1 1" is bar, beat, division and tick, each from 1. */
import { quoted } from './view.js';

export type Place = [bar: number, beat: number, division: number, tick: number];

export const PLACE_NOTATION = 'Bar, beat, division and tick, each from 1, as Logic\'s display shows them: "148 3 1 1". What is left out at the end is 1, so "148" is the beginning of bar 148';

export function placeFrom(at: string): Place {
  const numbers = at.trim().split(/[\s.]+/);
  if (numbers.length > 4 || !numbers.every((one) => /^[1-9]\d{0,4}$/.test(one))) {
    throw new Error(`${quoted(at, 40)} is no place in the song. It takes one to four numbers, each from 1: "148", or "148 3 1 1" for bar, beat, division and tick. Nothing was done.`);
  }
  const [bar = 1, beat = 1, division = 1, tick = 1] = numbers.map(Number);
  return [bar, beat, division, tick];
}
