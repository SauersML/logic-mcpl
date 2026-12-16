/** Which bars of the song a tool should take. It is said the same way everywhere, so that nobody has to work out where the last one ends. */

import { quoted } from './view.js';

export interface Bars { from: number; to: number }

/** `first` is the first bar that makes sense there: a song with a pickup begins before bar 1. */
export function rangeOf(bars: string, first = 1): Bars {
  const said = /^\s*(?:bars?\s*)?(-?\d+)(?:\s*(?:-|–|to)\s*(-?\d+))?\s*$/i.exec(bars);
  if (!said) throw new Error(`bars: ${quoted(bars, 40)} can't be read. Write it like "9-16", or "9" for one bar. Nothing was done.`);
  const [from, to] = [Number(said[1]), Number(said[2] ?? said[1])];
  if (from < first || to < from) throw new Error(`Bars ${from} to ${to} make no sense; the first bar is ${first}. Nothing was done.`);
  return { from, to };
}

export const rangeText = ({ from, to }: Bars) => (from === to ? `bar ${from}` : `bars ${from}-${to}`);
