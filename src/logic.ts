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
  name?: string;
  kind?: TrackKind;
  instrument?: string;
  /** Fader in dB; -Infinity is all the way down. */
  volumeDb?: number;
  /** -64 (left) to +63 (right), as Logic shows it. */
  pan?: number;
  mute?: boolean;
  solo?: boolean;
  armed?: boolean;
  selected?: boolean;
}

export interface Transport {
  state?: 'stopped' | 'playing' | 'recording';
  position?: Position;
  cycle?: boolean;
  click?: boolean;
}

export interface Session {
  project?: string;
  tempo?: number;
  timeSignature?: string;
  key?: string;
  transport: Transport;
  tracks: Track[];
}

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
}

/** What an edit did. `confirmed` is true only when Logic itself showed the new value. */
export interface Change<T> {
  before?: T;
  after?: T;
  confirmed: boolean;
}
