import { messagesOf } from './curves.js';
import type { Part } from './logic.js';
import { checkPart } from './notes.js';

/** Logic's ticks, and this file's: 960 to a quarter note. */
const QUARTER = 960;

/**
 * A part as a MIDI file for Logic: one track on one channel, because Logic makes a track per channel.
 * It says nothing about tempo, key or time signature, because Logic may take those into the project.
 *
 * `pad` puts a controller that means nothing (110) at the very start of a part that begins with silence.
 * Logic's menu import drops the silence before the first event, and the part would start too early.
 */
export function writeMidi(part: Part, { name, pad }: { name: string; pad: boolean }): Uint8Array {
  checkPart(part);
  const events: Array<{ at: number; order: number; bytes: number[] }> = [];
  for (const { start, length, pitch, velocity } of part.notes) {
    events.push({ at: start, order: 2, bytes: [0x90, pitch, velocity] });
    // At the same tick, an ending note goes before a new one, or a repeated note would be cut.
    events.push({ at: start + length, order: 0, bytes: [0x80, pitch, 0] });
  }
  // A bend or a pedal belongs to the note that starts with it, not to the one that ends.
  for (const { at, bytes } of messagesOf(part)) events.push({ at, order: 1, bytes });
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  if (pad && events[0] && events[0].at > 0) events.unshift({ at: 0, order: 0, bytes: [0xb0, 110, 0] });

  const title = new TextEncoder().encode(name);
  const track = [0, 0xff, 0x03, ...variable(title.length), ...title];
  let now = 0;
  for (const { at, bytes } of events) {
    track.push(...variable(at - now), ...bytes);
    now = at;
  }
  const [beats, unit] = part.time.split('/').map(Number) as [number, number];
  const end = part.bars * beats * QUARTER * 4 / unit;
  track.push(...variable(Math.max(0, end - now)), 0xff, 0x2f, 0);
  return Uint8Array.from([
    ...ascii('MThd'), ...big(6, 4), ...big(0, 2), ...big(1, 2), ...big(QUARTER, 2),
    ...ascii('MTrk'), ...big(track.length, 4), ...track,
  ]);
}

/** MIDI's own numbers: seven bits a byte, the high bit says more follow. */
function variable(n: number): number[] {
  if (n >= 2 ** 28) throw new Error('This part is too long for a MIDI file');
  const bytes = [n & 127];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift(rest & 127 | 128);
  return bytes;
}

function big(n: number, length: number): number[] {
  return Array.from({ length }, (_, i) => Math.floor(n / 256 ** (length - 1 - i)) % 256);
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}
