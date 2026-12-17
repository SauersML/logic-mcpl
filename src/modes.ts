/**
 * A person in Logic is nearly always playing something. A fader that is moved then can end up in their song for good: on Touch, Latch
 * or Write, Logic takes it down as automation. On Read it only plays what is there [manual]. So while Logic plays, a track's volume, pan,
 * mute and solo are changed only if Logic's window says "Read" for it. What can't be seen counts as if it were written.
 */
import type { Track } from './logic.js';
import type { Modes } from './wires.js';

const READ = 'Read';

/** What to do instead, for every refusal of this kind. */
export const LATER = "It works once playback has stopped, but don't stop the person's for it";

/** Why what is changed on this track now could be written down, or undefined if it can't be. */
export function writes({ number, name }: { number: number; name?: string | undefined }, tracks: Track[], { headers, strip, mixer }: Modes): string | undefined {
  const [selected, ...more] = tracks.filter((one) => one.selected);
  // The strip in the inspector is the selected track's. In the Mixer there are only names, so there all tracks of that name have to be in sight.
  const inspected = strip && strip.name === name && !more.length && selected?.number === number;
  const called = mixer.filter((one) => one.name === name);
  const strips = inspected ? [strip] : called.length >= tracks.filter((one) => one.name === name).length ? called : [];
  const modes = [...headers.filter((one) => one.number === number && one.name === name), ...strips].map(({ mode }) => mode);
  const other = modes.find((mode) => mode !== READ);
  if (other !== undefined) return `its automation is on ${other}, and what is changed now would be written into it`;
  if (!modes.length) return "Logic's window doesn't show what its automation is on, so what is changed now could be written into it";
  // A group moves together, and each track in it writes for itself.
  const alone = (strips.length > 0 && strips.every((one) => one.alone)) || tracks.every((one) => headers.some((header) => header.number === one.number && header.mode === READ));
  return alone ? undefined : "it may belong to a group, and what the automation of the others in it is on can't be told";
}
