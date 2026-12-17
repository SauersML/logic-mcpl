/** What a line can move: a track's volume, its pan, or a knob of one of its plug-ins. */
import { knobScale, SCALES, type LineScale, type Moving } from './automation.js';
import { guessDb, guessFader, type Mixer } from './mixer.js';
import { read } from './readings.js';
import { quoted } from './view.js';
import type { Front, UiWire } from './wires.js';

interface Which { number: number; name: string; cancelled?: AbortSignal }

/** A value that Logic shows, and how far the real one may be from it. */
export interface Seen { value: number; within: number }

export interface Mover {
  /** In a sentence about it: `volume`, or `knob "Cutoff" (Retro Synth)`. */
  what: string;
  /** In a list: `volume`, or `"Cutoff"`. */
  short: string;
  /** Its name in the track's automation lane, and the plug-in it belongs to. */
  lane: string;
  plugin?: string;
  slot?: number;
  scale: LineScale;
  /** Nobody knows how far it goes, so its highest and lowest value are tried before anything is drawn. */
  tries?: true;
  /** How long after a jump of the playhead it may still show the place before. Missing: as long as a fader. */
  follows?: number;
  /** Where Logic shows it with the playhead where it is. Undefined if that can't be told. */
  read(which: Which, front: () => Promise<Front>): Promise<Seen | undefined>;
  /** How far from what was asked for it may stand, because it has only so many places. `span`: as below. */
  room(value: number, span?: number): number;
  /** Where a straight line of Logic's is, this part of the way from one value to the other. It is straight in the lane, and that isn't always so in numbers. Guess. */
  between(one: number, other: number, part: number): number;
  /** Puts it there, and says where Logic shows it then. Throws if that isn't what was asked for. `span`: how far the whole line goes, from its lowest to its highest value. */
  put(which: Which, value: number, span?: number): Promise<Seen>;
}

/**
 * The knobs of the plug-ins on the one selected track. Whatever turns them,
 * the plug-in's window or our script inside Logic, has these two.
 */
export interface Knobs {
  /** The knob with this name, and what it shows now, read again each time. `track` is the selected track's name, as a check. `slot` is the plug-in's place from the top, from 1, if the track has two of that name. Rejects if there is no such knob, or more than one. */
  find(track: string, name: string, plugin?: string, slot?: number): Promise<FoundKnob>;
  /** Turns it until it shows this. If it never does (`done` is false), it stays at the nearest value or goes back. `nearest`: the wish lies between two of its steps, and it stands at the closer one. `shows` is missing if Logic didn't answer, and then where the knob is now is unknown. `halted`: why it was left on its way there, as when somebody has begun to play. Rejects if nothing was turned. */
  set(knob: FoundKnob, wish: string, cancelled?: AbortSignal): Promise<{ done: boolean; shows?: string; nearest?: boolean; halted?: string }>;
  /** Keeps the plug-in's window open from the first look at a knob until `work` has ended, however it ends. If the person closes it meanwhile, `find` and `set` reject, and don't open it again. Missing where no window is needed. */
  during?<T>(work: () => Promise<T>): Promise<T>;
  /** Closes that window for now; the next look opens it again. Whether one was open and is closed. */
  rest?(): Promise<boolean>;
}

export interface FoundKnob {
  track: string;
  plugin: string;
  /** If two plug-ins on the track have the same name. */
  slot?: number;
  /** As the plug-in writes it. "Level (knob 14)" if it has several of that name. */
  name: string;
  shows: string;
  /** What it shows may be false. */
  doubtful?: true;
}

/** How far what the desk shows may be from what we wrote: its scale is only an estimate between known heights. */
const NEAR: Record<Moving, number> = { volume: 0.5, pan: 1 };
/** Guess. In a window that stays open, nothing else gives a knob the time to follow its line. An old value would hide an older line. */
const KNOB_FOLLOWS_MS = 1500;
/** A knob has only so many places. This part of the value, or of the way that the line goes, may lie between what was asked for and the nearest one. */
const CLOSE = 0.01;
/** Here only the part of the value counts: in a line from 20 Hz to 20 kHz, 220 Hz is not nearly 20. */
const BY_RATIO = ['hz', 's'];

const along = (one: number, other: number, part: number) => one + (other - one) * part;
/** The lane is as high as the fader. Below what a line can be written with is silence. */
const inHeights = (one: number, other: number, part: number) => {
  const db = guessDb(along(guessFader(one), guessFader(other), part));
  return db < -60 ? -Infinity : Number(db.toFixed(1));
};

export const near = (one: number, other: number, within: number) => one === other || Math.abs(one - other) <= within;

export function onTheStrip(what: Moving, mixer: Pick<Mixer, 'levels' | 'setVolume' | 'setPan'>, ui: Pick<UiWire, 'tracks'>): Mover {
  const { say } = SCALES[what];
  const within = NEAR[what];
  return {
    what, short: what, lane: { volume: 'Volume', pan: 'Pan' }[what], scale: SCALES[what],
    room: () => within,
    between: what === 'volume' ? inHeights : (...way) => Math.round(along(...way)),
    async read({ number }, front) {
      const levels = mixer.levels(true);
      const level = (await levels(await ui.tracks(await front()))).find((one) => one.number === number);
      const value = what === 'volume' ? level?.volumeDb : level?.pan;
      return value === undefined ? undefined : { value, within };
    },
    async put(which, value) {
      const went = (now: number | undefined, why?: string) => new Error(`The ${what} went to ${now === undefined ? 'a place that Logic hasn\'t shown' : say(now)}, not to ${say(value)}${why ? `. ${why}` : ''}`);
      if (what === 'pan') {
        const { after, confirmed, why } = await mixer.setPan({ ...which, atRest: true }, value);
        if (!confirmed || after !== value) throw went(after, why);
      } else {
        const { after, about, confirmed, why } = await mixer.setVolume({ ...which, atRest: true }, value);
        const now = after ?? about;
        if (!confirmed || now === undefined || !near(now, value, within)) throw went(now, why);
      }
      return { value, within };
    },
  };
}

/** Rejects if there is no such knob, or if it shows words and not a number. The track must be selected. */
export async function theKnob(knobs: Knobs, track: string, called: string, plugin?: string, slot?: number): Promise<Mover> {
  const knob = await knobs.find(track, called, plugin, slot);
  // We tell whether a line is right by what its knob shows along the way. Whether that can be read of such a knob, nobody has tried.
  if (knob.doubtful) throw new Error(`Logic's list can show ${quoted(knob.name, 60)} wrongly: it writes ${quoted(knob.shows, 40)} now, and the plug-in may have something else. So nobody could tell whether a line on it is right, and this tool draws none yet. The person can draw it. Knobs in %, dB, st or plain numbers can move`);
  let last = knob.shows; // each look may take seconds
  const scale = knobScale(knob.name, knob.shows);
  const straight = !BY_RATIO.includes(read(knob.shows)!.unit); // that it is a number, knobScale has made sure
  const room = (value: number, span = 0) => (Number.isFinite(value) ? Math.max(Math.abs(value), straight ? span : 0) * CLOSE : 0);
  const place = knob.slot === undefined ? '' : `slot ${knob.slot}`;
  const what = `knob ${quoted(knob.name, 60)} (${[quoted(knob.plugin, 60), place].filter(Boolean).join(', ')})`;
  return {
    what, short: `${quoted(knob.name, 60)}${place && ` (${place})`}`, lane: knob.name, plugin: knob.plugin, slot: knob.slot, scale, room, between: (one, other, part) => (straight || one <= 0 || other <= 0 ? along(one, other, part) : one * (other / one) ** part), tries: true, ...knobs.during && { follows: KNOB_FOLLOWS_MS },
    async read() {
      last = (await knobs.find(track, knob.name, knob.plugin, knob.slot)).shows;
      return read(last);
    },
    async put({ cancelled }, value, span = 0) {
      const before = last;
      const { done, shows, nearest, halted } = await knobs.set(knob, scale.say(value), cancelled);
      if (shows === undefined) throw new Error(`Logic didn't answer when the ${what} was turned to ${scale.say(value)}, so where it stands is unknown`);
      const now = read(shows);
      last = shows;
      if (halted) throw new Error(`${halted}. The ${what} was on its way to ${scale.say(value)} then, and stands at ${quoted(shows, 60)}`);
      if (now && done) return { value, within: now.within }; // as exactly as its words can tell
      if (now && nearest) return now; // it can't come any closer, and the answer says where it stands
      if (now && near(now.value, value, room(value, span))) return now;
      if (shows !== before) last = (await knobs.set(knob, before).catch(() => undefined))?.shows ?? before;
      if (cancelled?.aborted) throw new Error('Cancelled');
      throw new Error(shows === before
        ? `The ${what} didn't get to ${scale.say(value)}: it shows ${quoted(shows, 60)}, as before`
        : `The ${what} doesn't go to ${scale.say(value)}. The nearest it shows is ${quoted(shows, 60)}`);
    },
  };
}
