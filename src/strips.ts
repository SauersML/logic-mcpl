/**
 * Which strip of the desk is which track? The desk shows six letters, and many
 * tracks can share them. So this doesn't go by the name but by the order: the
 * strips are the tracks in the order of Logic's list (seen in Logic 12.3), and
 * then the outputs. It looks for pins, strips that can only be one track.
 * Between two pins, if there are as many strips as track numbers, each strip is
 * the track in its place, twins too. If two tracks share a strip, or one is
 * hidden in Logic's window, the count disagrees and nothing is said.
 *
 * In a long song the desk can stand at any bank, and tracks that the list
 * doesn't have can bear the same names as those it has. There the only sure pin
 * is the one selected track, and what hangs together with it.
 *
 * What it can't notice: two such things between the same two pins that make up
 * for each other.
 */
import type { Track } from './logic.js';

export interface SeenStrip {
  label: string;
  selected?: boolean;
}

/** `alone`: the selected one, certain without a pin on either side. */
interface Pin { strip: number; number: number; alone?: boolean }

/**
 * The track number of each strip, or undefined where it isn't certain.
 * `tracks` must be the whole list that Logic's window shows, and `strips` some
 * that stand side by side. `whole`: they begin with the first of all, and no
 * track comes after them, whether the list has it or not.
 *
 * Both must be from the same moment. If somebody selects another track after
 * the list was read, the light can make one twin look like the other.
 */
export function numbersOf(strips: SeenStrip[], tracks: Track[], whole: boolean): (number | undefined)[] {
  const certain: (number | undefined)[] = strips.map(() => undefined);
  const byNumber = new Map(tracks.map((track) => [track.number, track]));
  let pins = findPins(strips, tracks, whole);

  /** As many strips as numbers from one pin to the next, and all that can be compared agrees. */
  const agree = (a: Pin | undefined, b: Pin | undefined): boolean => {
    if (!a || !b || b.strip - a.strip !== b.number - a.number) return false;
    const letters = new Map<string, string>();
    for (let i = 1; i < b.strip - a.strip; i++) {
      const [strip, track] = [strips[a.strip + i], byNumber.get(a.number + i)];
      if (!strip || !track || !couldBe(strip, track)) return false;
      if (track.name === undefined) continue;
      if ((letters.get(track.name) ?? strip.label) !== strip.label) return false; // one name, two ways to write it
      letters.set(track.name, strip.label);
    }
    return true;
  };

  const lit = pins.findIndex((pin) => pin.alone);
  const litStrip = pins[lit]?.strip;
  if (!whole) {
    let [from, to] = [lit, lit];
    while (agree(pins[from - 1], pins[from])) from--;
    while (agree(pins[to], pins[to + 1])) to++;
    pins = lit < 0 ? [] : pins.slice(from, to + 1);
  }
  for (const [i, pin] of pins.entries()) {
    const next = pins[i + 1];
    const right = agree(pin, next);
    // Letters of its own and the right distance from the light: that is as good as a pin on either side.
    const held = pin.alone || !whole || (right && agree(pins[i - 1], pin));
    if (held && byNumber.has(pin.number)) certain[pin.strip] = pin.number;
    if (right && next) for (let k = 1; k < next.strip - pin.strip; k++) certain[pin.strip + k] = pin.number + k;
  }
  // A track called "Master" could be the Master itself. Only the light tells them apart.
  return certain.map((number, i) => (i !== litStrip && OUTPUT.test(strips[i]!.label.trim()) ? undefined : number));
}

/**
 * The one strip that could be this track and no other in the list, or -1. This is no proof: a track that the list doesn't
 * have can look the same. So it is only for what does no harm and can be checked afterwards.
 */
export function likelyStrip(strips: SeenStrip[], tracks: Track[], number: number): number {
  const found = strips.flatMap((strip, i) => {
    const could = tracks.filter((track) => couldBe(strip, track));
    // "Bass" could be short for "Brass". But if there is a track "Bass", that's the one to try.
    const called = could.some((track) => isCalled(strip.label, track)) ? could.filter((track) => track.name === undefined || isCalled(strip.label, track)) : could;
    return called.length === 1 && called[0]!.number === number ? [i] : [];
  });
  return found.length === 1 ? found[0]! : -1;
}

/** The desk leaves spaces out where it must: "Audio1" is "Audio 1" [measured], though it could be short for "Audio 10" too. */
const bare = (text: string) => text.replace(/\s/g, '').toLowerCase();
const isCalled = (label: string, { name }: Track) => name !== undefined && bare(name) === bare(label);

function findPins(strips: SeenStrip[], tracks: Track[], whole: boolean): Pin[] {
  // Nothing comes before track 1. If the desk stands at another bank, the count disagrees.
  const pins: Pin[] = [{ strip: -1, number: 0 }];
  const oneLit = strips.filter((strip) => strip.selected).length === 1;
  const behindLast = Math.max(0, ...tracks.map((track) => track.number)) + 1;
  for (const [i, strip] of strips.entries()) {
    const could = tracks.filter((track) => couldBe(strip, track));
    const [only] = could.length === 1 ? could : [];
    if (only) pins.push({ strip: i, number: only.number, alone: oneLit && strip.selected && only.selected });
    // An output, or a track that isn't in the list. The count agrees only for the first output.
    else if (!tracks.some((track) => fits(strip.label, track.name))) pins.push({ strip: i, number: behindLast });
  }
  // With as many tracks as strips there is no output in view. But what comes after the last strip comes after the last track.
  if (whole && strips.length === behindLast - 1) pins.push({ strip: strips.length, number: behindLast });
  // No track has two strips. Where one seems to, at least one of them is something else.
  const claims = (number: number) => pins.filter((pin) => pin.number === number).length;
  return pins.filter((pin) => pin.alone || pin.number === behindLast || claims(pin.number) === 1);
}

/**
 * Where the desk stands after a step to another bank: the number of the track under its first strip. All strips have to fit
 * the list there, and nowhere else from `from` to `to`; or else nobody can tell, and it is undefined. What stands behind the
 * last track must be something that the list doesn't have. `tracks` must be without gaps.
 */
export function placeOf(strips: SeenStrip[], tracks: Track[], from: number, to: number): number | undefined {
  const byNumber = new Map(tracks.map((track) => [track.number, track]));
  const last = Math.max(...byNumber.keys());
  const places: number[] = [];
  for (let first = Math.max(1, from); first <= Math.min(to, last); first++) {
    const fit = strips.every((strip, i) => {
      const track = byNumber.get(first + i);
      return track ? couldBe(strip, track) : !tracks.some(({ name }) => fits(strip.label, name));
    });
    if (fit) places.push(first);
  }
  return places.length === 1 ? places[0] : undefined;
}

function couldBe(strip: SeenStrip, track: Track): boolean {
  const sameLight = strip.selected === undefined || track.selected === undefined || strip.selected === track.selected;
  return sameLight && fits(strip.label, track.name);
}

/** Spelled as the desk's 7-bit letters do it: "ä" becomes "ae" (manual). */
const SPELLED: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ø: 'oe', œ: 'oe', ß: 'ss' };
/** The outputs, as the desk writes them (seen in Logic 12 and 13), and as they are called. */
const [OUTPUT, OUTPUT_NAME] = [/^(master|st ?out)$/i, /^(master|st out|stereo out)$/i];

/**
 * Whether these letters can stand for that name. How Logic shortens a name is
 * not known. In all we have seen, the letters stand in the name in the same
 * order: "TrckNm" for "My very long track name". Where we can't say, they can.
 * But "Master" is not taken for "Master Keys": it would be the main volume that
 * we turn down.
 */
export function fits(label: string, name: string | undefined): boolean {
  if (!label) return false;
  if (name === undefined) return true;
  if (OUTPUT.test(label.trim())) return OUTPUT_NAME.test(name.trim());
  const letters = name.normalize('NFC').toLowerCase().replace(/[äöüøœß]/g, (letter) => SPELLED[letter]!).normalize('NFD').replace(/\p{M}/gu, '');
  if (/[^\x20-\x7e]/.test(letters)) return true;
  let from = 0;
  for (const letter of label.toLowerCase().replace(/\s/g, '')) {
    from = letters.indexOf(letter, from) + 1;
    if (from === 0) return false;
  }
  return true;
}
