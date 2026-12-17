/**
 * What the tools know about Logic, in a musician's units. The tools use only
 * this file; how a thing is done (control surface, menus, files) stays behind it.
 *
 * Anything Logic has not told us is `undefined`, and is shown as "?".
 */

/** A place in the song as Logic writes it: "9", "9.1", "9 3 2 1". Bars and beats count from 1. */
export type Position = string;

export type TrackKind = 'instrument' | 'audio' | 'drummer' | 'external' | 'aux' | 'bus' | 'master' | 'stereo-out';

export interface Track {
  /** Number in Logic's track list, from 1. It changes when tracks are moved: pass the name as well where it matters. */
  number: number;
  /** The full name, only when Logic has shown it in full. */
  name?: string;
  /** The six letters a control surface shows ("DelCls" for "Deluxe Classic"). Many tracks can share one: never pick a track by it. */
  label?: string;
  kind?: TrackKind;
  instrument?: string;
  /** Fader in dB; -Infinity is all the way down. */
  volumeDb?: number;
  /** `volumeDb` is our own estimate from where the fader stands: Logic hasn't written it. */
  volumeAbout?: boolean;
  /** In place of `volumeDb`: the fader stands lower than where Logic has this volume, and nobody knows how much. */
  volumeUnder?: number;
  /** The same, but higher. */
  volumeOver?: number;
  /** -64 (left) to +63 (right), as Logic shows it. */
  pan?: number;
  mute?: boolean;
  solo?: boolean;
  armed?: boolean;
  /** Input monitoring: what comes in is heard, also while nothing is recorded. */
  monitor?: boolean;
  selected?: boolean;
  /** How long ago fader and pan were seen, in ms. Missing if that is from right now. */
  levelAge?: number;
  /** What follows a line that we have drawn. A person's own lines aren't in it. */
  moves?: string[];
  /** What we have drawn a line for that may be gone by now. */
  mayMove?: string[];
}

export interface Transport {
  state?: 'stopped' | 'playing' | 'recording';
  /** Only while it plays: we have started that, and it hasn't stopped since. Missing if it may be the person's. */
  ours?: true;
  position?: Position;
  cycle?: boolean;
  click?: boolean;
}

/** What logic_transport switches on and off. The person may have set either. */
export type CycleOrClick = 'cycle' | 'click';

export interface Session {
  project?: string;
  tempo?: number;
  /** How long ago the tempo was seen, in ms. Missing if it is from right now. */
  tempoAge?: number;
  /** The tempo where the playhead stands now. A song can have others elsewhere. */
  tempoHere?: number;
  timeSignature?: string;
  key?: string;
  transport: Transport;
  /** The tracks we have seen, by number. Logic shows long lists only in part. */
  tracks: Track[];
  /** True only when `tracks` is known to be every track there is. */
  allTracksSeen?: boolean;
}

/** Why nothing may be edited now, or undefined if it may. Not knowing is a reason too. */
export function whyNoEdits({ transport }: Session): string | undefined {
  if (transport.state === 'recording') return TAKE;
  if (transport.state === undefined) return unsaid('it is recording');
  return undefined;
}

/** Nobody hears here how a take is ended: that may be the person's best one. */
const TAKE = 'A take is running: somebody is recording, so wait until that has ended';

/** For what Logic's control surface should have told us by now. logic_session says so if it has never told us anything. */
export const unsaid = (what: string): string => `Logic hasn't said whether ${what}; logic_session may tell why`;

export const PLAYING = 'The person is playing; ';

/**
 * Why something has to wait until Logic stands still, or undefined if it does. It says whose playback it is, because nobody stops
 * a person's for a change of ours. In doubt it is theirs.
 */
export function notAtRest({ state, ours }: Transport): string | undefined {
  if (state === 'stopped') return undefined;
  if (state === undefined) return unsaid('it is playing');
  if (state === 'recording') return TAKE;
  return ours ? 'You started playback; stop it with logic_transport first' : `${PLAYING}wait until they have stopped, and don't stop it for this`;
}

/** What to do about cycle or the click where a tool needs it off and can't switch it on again itself. `ours`: you switched it on, not the person. */
export const offFirst = (ours: boolean): string => (ours ? 'turn it off with logic_transport first'
  : 'ask the person first if they set it, turn it off with logic_transport, and switch it on again afterwards');

/** A note in a part. Time is in Logic's ticks, 960 to a quarter note: a triplet has no exact length in beats. */
export interface Note {
  /** Ticks from the start of the part's first bar. */
  start: number;
  /** Length in ticks. */
  length: number;
  /** MIDI note number. Logic calls 60 "C3". */
  pitch: number;
  /** 1 to 127. */
  velocity: number;
}

/** Notes for one track, in one time signature. */
export interface Part {
  /** The bar of the song it starts in. */
  from: number;
  /** How many bars it covers, silence included. */
  bars: number;
  /** "4/4", "6/8". */
  time: string;
  notes: Note[];
  /** At most one for each shape. */
  curves?: Curve[];
}

/** What can move while the notes sound. */
export type Shape = 'expression' | 'mod' | 'pedal' | 'bend';

export interface Point {
  /** Ticks from the start of the part's first bar. */
  at: number;
  /** In semitones for a bend, otherwise 0 to 127. */
  value: number;
  /** On to the next point in a straight line, instead of staying until then. */
  glides: boolean;
  /** Nobody wrote it: a line that begins later than its part is at rest before. */
  implied?: true;
}

export interface Curve {
  shape: Shape;
  /** What it was written as, if that isn't its shape: "vibrato". */
  called?: string;
  points: Point[];
}

/** What an edit did. `confirmed` is true only when Logic itself showed the new value. */
export interface Change<T> {
  before?: T;
  after?: T;
  confirmed: boolean;
}
