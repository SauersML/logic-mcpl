/** Values as a plug-in writes them, "1.2 kHz" or "45 %", as numbers and back. */

/** A value as Logic writes it, in the unit's own basic size: "1.2 kHz" is 1200 in "hz". */
export interface Reading {
  value: number;
  unit: string;
  /** Half of the last digit that is shown: nothing closer can be told from the words. */
  within: number;
}

const SIZES: Record<string, [unit: string, times: number]> = { khz: ['hz', 1000], ms: ['s', 0.001], sec: ['s', 1], msec: ['s', 0.001], ct: ['cent', 1], cents: ['cent', 1] };
const basic = (unit: string) => SIZES[unit.toLowerCase()]?.[0] ?? unit.toLowerCase();

/** Behind the words of another maker's plug-in Logic writes the unit again, as it calls it: "1.0 ms sec", "16 Hz Hz", "12.0 ct cent" [seen in Logic 13.0.1]. This is without the second one. */
export function once(shows: string): string {
  const [, words, own, again] = /^(.*[\d∞]\s*([a-z%µ°]+))\s+([a-z%µ°]+)$/i.exec(shows.trim()) ?? [];
  return words !== undefined && basic(own!) === basic(again!) ? words : shows;
}

/**
 * Whether Logic's list may show a slider wrongly until it is turned there: "446 Hz Hz" when the plug-in has 9000. If a plug-in calls a
 * knob logarithmic, the list takes its place evenly when it opens, and logarithmically once it is turned, and writes the words that
 * belong to the logarithmic one [measured in 13.0.1 with Patina, against the values in the saved song]. Which knobs those are, Logic
 * doesn't tell. All that we have seen count in Hz or seconds, and have their unit twice.
 */
export const mayBeFalse = (shows: string): boolean => once(shows) !== shows && ['hz', 's'].includes(read(shows)?.unit ?? '');

/** Undefined if it isn't a number with perhaps a unit behind it: "Square", "1/8", "2:1 Soft". */
export function read(shows: string): Reading | undefined {
  const text = once(shows).trim().replace(/[−–]/g, '-');
  if (/^-\s*(oo|∞|inf)\b|^-∞/i.test(text)) return { value: -Infinity, unit: 'db', within: 0 };
  const [, number, rest] = /^([+-]?\s*\d+(?:[.,]\d+)?)\s*(%|[a-zµ°]*(?:\s?\/\s?[a-z]+)?)$/i.exec(text) ?? [];
  if (number === undefined || rest === undefined) return undefined;
  const digits = number.replace(/\s/g, '').replace(',', '.');
  const [unit, times] = SIZES[rest.toLowerCase()] ?? [rest.toLowerCase(), 1];
  const decimals = digits.split('.')[1]?.length ?? 0;
  return { value: Number(digits) * times, unit, within: 0.5 * 10 ** -decimals * times };
}

/** Whether these words are what was wished for, as far as words can tell. A wish without a unit fits any. */
export function fits(shows: string, wish: string): boolean {
  if (plain(once(shows)) === plain(once(wish))) return true;
  const [now, then] = [read(shows), read(wish)];
  if (!now || !then || (then.unit && now.unit && then.unit !== now.unit)) return false;
  // Without a unit the wish is in the size that Logic writes.
  const size = then.unit ? 1 : (SIZES[/[a-z%]+$/i.exec(once(shows).trim())?.[0].toLowerCase() ?? '']?.[1] ?? 1);
  return now.value === then.value * size || Math.abs(now.value - then.value * size) <= now.within * 1.001;
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Units that go by the value. A knob that has a line follows the playhead, so the unit it shows only tells where that stands: "420 Hz" in bar 1, "2.0 kHz" in bar 4. */
const SUITS: Record<string, (value: number) => [unit: string, times: number]> = {
  hz: (value) => (Math.abs(value) < 1000 ? ['Hz', 1] : ['kHz', 1000]),
  s: (value) => (Math.abs(value) < 1 ? ['ms', 0.001] : ['s', 1]),
};

/** How values of a knob that shows these words are written, and how big a number without a unit is: after "1.2 kHz", 900 is "900 Hz", and a bare 2 is 2000. */
export function likeThese(shows: string): { size: number; say(value: number): string } {
  const [, gap = '', label = ''] = /(\s*)([a-z%µ°][a-z%µ°/ ]*)$/i.exec(once(shows).trim()) ?? [];
  const size = SIZES[label.toLowerCase()]?.[1] ?? 1, suits = SUITS[basic(label)];
  return {
    size,
    say(value) {
      const [unit, times] = suits?.(value) ?? [label, size];
      return `${value === -Infinity ? '-∞' : Number((value / times).toFixed(4))}${gap}${unit}`;
    },
  };
}
