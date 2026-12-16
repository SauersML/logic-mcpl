/**
 * The front of a Mackie Control, and the messages Logic sends to draw it.
 * Numbers from the Logic Control manual, chapter 13; order and values from a
 * recording of Logic 12.3 greeting a surface.
 */

export interface Face {
  /** Every light by its number; on or off. */
  lights: Map<number, boolean>;
  /** Fader positions, 0 to 16383: eight strips, then the master. */
  faders: number[];
  /** Rings around the eight knobs, as the byte that draws them. */
  rings: number[];
  /** Two rows of 56 characters. */
  text: string;
  /** The time display from right to left, then the two mode letters. */
  digits: number[];
}

export const sysex = (...body: number[]) => Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, ...body, 0xf7);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const letters = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0));
const light = (id: number, on: boolean | undefined) => Uint8Array.of(0x90, id, on ? 0x7f : 0);
const fader = (strip: number, value: number) => Uint8Array.of(0xe0 + strip, value & 0x7f, value >> 7);

/** The lights Logic draws, in its order [measured]. */
const LIGHTS = [...range(0x00, 0x2d), 0x32, 0x33, ...range(0x4a, 0x51), ...range(0x54, 0x5f), 0x64, 0x65, ...range(0x71, 0x73)];
/** The time display from left to right, then the two mode letters [measured]. */
const DIGITS = [...range(0, 9).reverse(), 11, 10];

/**
 * Everything Logic sends to a surface it knows [measured, message by message].
 * The recording goes on with a search for other models, which is left out here,
 * and ends with "e0 00 40", first fader to the middle, which nobody has explained.
 */
export function greeting(face: Face): Uint8Array[] {
  return [
    sysex(0x00), // who are you?
    ...range(0, 7).flatMap((strip) => [Uint8Array.of(0xd0, strip << 4), ...(strip === 0 ? [sysex(0x21, 1)] : []), sysex(0x20, strip, 7)]), // meters
    sysex(0x0a, 1), // buttons click
    ...range(0, 8).map((strip) => sysex(0x0e, strip, 3)), // how lightly a fader feels a touch
    sysex(0x0c, 0), // only touched faders report
    sysex(0x0b, 15), // display light, minutes
    sysex(0x12, 0, ...letters(face.text.slice(0, 111))), // the very last place stays unsent
    ...DIGITS.map((i) => Uint8Array.of(0xb0, 0x40 + i, face.digits[i] ?? 0)),
    ...LIGHTS.map((id) => light(id, face.lights.get(id))),
    sysex(0x72, 2, 2, 2, 2, 2, 2, 2, 2), // not in the manual
    ...face.faders.map((value, strip) => fader(strip, value)),
    fader(9, 0), // a tenth fader no surface has
    ...face.rings.map((value, strip) => Uint8Array.of(0xb0, 0x30 + strip, value)),
  ];
}

/** What arrives together: the text and the time, or everything else. */
export type Part = 'display' | 'lights';

/**
 * Only what differs [measured for the lights: pressing play sends the play and
 * the stop light, nothing else]. How Logic cuts up a changed row, and the
 * order, are a [guess].
 */
export function changes(before: Face, after: Face): Record<Part, Uint8Array[]> {
  const display: Uint8Array[] = [];
  const lights: Uint8Array[] = [];
  for (const row of [0, 56]) {
    const changed = range(row, row + 55).filter((i) => before.text[i] !== after.text[i]);
    const from = changed[0];
    if (from !== undefined) display.push(sysex(0x12, from, ...letters(after.text.slice(from, (changed.at(-1) ?? from) + 1))));
  }
  for (const i of DIGITS) if (before.digits[i] !== after.digits[i]) display.push(Uint8Array.of(0xb0, 0x40 + i, after.digits[i] ?? 0));
  for (const id of LIGHTS) if (Boolean(before.lights.get(id)) !== Boolean(after.lights.get(id))) lights.push(light(id, after.lights.get(id)));
  after.faders.forEach((value, strip) => {
    if (before.faders[strip] !== value) lights.push(fader(strip, value));
  });
  after.rings.forEach((value, strip) => {
    if (before.rings[strip] !== value) lights.push(Uint8Array.of(0xb0, 0x30 + strip, value));
  });
  return { display, lights };
}
