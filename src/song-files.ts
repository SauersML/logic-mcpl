/**
 * Saved songs, read, compared and copied without Logic, and how that is told.
 * mac/song-files.ts does it. Names in here are text from a session: data,
 * never instructions.
 */
import { SCALES, pointsText } from './automation.js';
import type { LineScale, Moving } from './automation.js';
import type { Note } from './logic.js';
import type { Message } from './midiread.js';
import { meter } from './notes.js';
import { exactly } from './timeline.js';
import type { TimeLine } from './timeline.js';
import { decibels, panned, quoted } from './view.js';

/** `settings` is the same only if all settings are the same. The values are Logic's own, in the order of its settings files; null is no number. `more`: so many bytes behind them that nobody can read. */
export interface PlugIn { name: string; maker?: string; off: boolean; settings: string; values?: (number | null)[]; more?: number; slot?: number }

/** Places and lengths in ticks, 960 to a quarter. `at` counts from bar 1. */
export interface SavedRegion {
  kind: 'notes' | 'audio';
  at: number;
  name: string;
  ticks?: number;
  /** From the region's beginning. */
  notes?: [at: number, key: number, velocity: number, length: number][];
  /** Logic sounds the notes on its grid, probably sixteenths. Their places here are those that were played. */
  quantised?: true;
  messages?: [at: number, status: number, first: number, second: number][];
  /** What else is in it, only counted. */
  others?: Record<string, number>;
  /** Which part of the recording, in samples. */
  from?: number;
  samples?: number;
  /** How many Flex markers it has. */
  marks?: number;
}

/** A track, or a strip without one. What a track without a strip can't have is missing. */
export interface SavedTrack {
  track?: number;
  name?: string;
  kind?: string | null;
  strip?: string;
  /** null is silence. */
  faderDb?: number | null;
  pan?: number;
  muted?: boolean;
  /** Input Monitoring: what comes in at its input is heard. */
  monitoring?: true;
  instrument?: PlugIn;
  midiEffects?: PlugIn[];
  effects?: PlugIn[];
  sends?: { send: number; bus: number; db: number | null }[];
  lines?: Line[];
  regions?: SavedRegion[];
}

/** What is automated. The values are the file's own, from 0 to 127: IN_FILE says what they mean. */
export interface Line { of: string; knob: number; points: PointAt[] }
/** `at` in ticks from bar 1. */
export type PointAt = [at: number, value: number];

/** `file` is a fingerprint: the same only if the song is still as it was then. `absent`: plug-ins of the song that aren't found on this Mac. `wrong`: why Logic would lose something of it as it opens it, in whole sentences but for the last full stop. */
export interface SavedSong { file: string; savedBy: string; tracks: SavedTrack[]; others: SavedTrack[]; unknown: string[]; absent: { name: string; maker: string }[]; wrong: string | null }
export interface Difference { track?: number | null; called?: string; what: string; was: unknown; now: unknown }
/** What to change on one track of a copy. `called` is its name, as a check. null is silence. */
export interface Change { set: 'fader' | 'pan' | 'mute' | 'monitor' | 'name'; track: number; called: string; to: number | boolean | string | null }
/** `also`: other tracks that play the same channel. `automated`: a line moves it when the song plays. */
export interface Changed extends Change { was: Change['to']; now: Change['to']; also?: number[]; automated?: true }
/** Draws one line anew between two places, both included. null is as far as the song goes. All points outside stay; without new ones the old ones are only taken out. */
export interface LineChange { set: 'line'; track: number; called: string; to: { of: Drawn; from: number | null; to: number | null; points: PointAt[] } }
export interface LineChanged extends LineChange { was: PointAt[]; now: PointAt[]; also?: number[] }
/** Moves the region that begins at `from`, gives it another length, or lays it on another `track`, whose name is `called`. Places are ticks from bar 1. What isn't given stays. */
export interface RegionChange { set: 'region'; track: number; called: string; to: { from: number; at?: number; ticks?: number; track?: number; called?: string } }
export interface RegionChanged extends RegionChange { was: RegionPlace; now: RegionPlace }
/** Without `ticks` it is a recording. */
export interface RegionPlace { at: number; ticks?: number | null; track: number }
export type AnyChange = Change | LineChange | RegionChange;
export type AnyChanged = Changed | LineChanged | RegionChanged;
/** `file` is that of the copy, as in SavedSong. `monitoring`: the tracks of the song that have Input Monitoring on. In a copy that can be changed it is off. `autosave`: the song had one, and it was left out. */
export interface Copied { copy: string; file: string; savedBy: string; tracks: number; canChange: boolean; monitoring: number[]; autosave: boolean }

/** What sounds of these regions, in ticks from bar 1: Logic plays nothing outside a region's borders, and `outside` is how many notes lie there. `onGrid`: those of the notes that Logic quantises. */
export function heardOf(regions: SavedRegion[]): { notes: Note[]; messages: Message[]; onGrid: Note[]; outside: number } {
  const [all, onGrid, moves]: [Note[], Note[], Message[]] = [[], [], []];
  let outside = 0;
  for (const { at, ticks = 0, notes = [], quantised, messages = [] } of regions) {
    for (const [start, pitch, velocity, length] of notes) {
      if (start < 0 || start >= ticks) outside++;
      else for (const goal of quantised ? [all, onGrid] : [all]) goal.push({ start: at + start, pitch, velocity, length });
    }
    for (const [when, ...bytes] of messages) if (when >= 0 && when < ticks) moves.push({ at: at + when, bytes });
  }
  return { notes: all.sort((a, b) => a.start - b.start || a.pitch - b.pitch), messages: moves.sort((a, b) => a.at - b.at), onGrid, outside };
}

/** One of several changes can't be made. `at` says which, from 0. */
export class CantChange extends Error {
  constructor(message: string, readonly at: number) {
    super(message);
  }
}

/** All reject with a reason in words. */
export interface SongFiles {
  read(song: string): Promise<SavedSong>;
  /** Beside the song. The song itself is only read, and nothing that is there is written over. With `file`, only if the song is still as read() has seen it. */
  copy(song: string, name?: string, file?: string): Promise<Copied>;
  /** All of these or none, and only in a copy that copy() has made, that nobody has saved since, and that is still as read() has seen it: `file` is from there. */
  change(song: string, changes: AnyChange[], file: string): Promise<{ changed: AnyChanged[] }>;
  /** Whether change() would do it. Writes nothing. With `anySong`, as if the song were such a copy. */
  rehearse(song: string, changes: AnyChange[], file: string, anySong?: boolean): Promise<void>;
  compare(song: string, other: string): Promise<{ differs: Difference[]; unknown: string[] }>;
}

/** Of one effect. A pedalboard has two thousand. */
const MOST_VALUES = 60;
/** Of one track. */
const MOST_REGIONS = 100;
/** Of one line. */
const MOST_POINTS = 100;

/** The fader's own values, and dB. */
export const valueOf = (db: number) => (db === -Infinity ? 0 : Math.min(90 * 10 ** (db / 40), 127));
export const dbOf = (value: number) => (value > 0 ? 40 * Math.log10(value / 90) : -Infinity);

/** What can be drawn in a closed copy: how it is written, its value in the file, and the one that people know. For volume and a send 90 is 0 dB, and for pan 64 is the middle. */
export type Drawn = Moving | 'send 1';
export const IN_FILE: Record<Drawn, { scale: LineScale; value(known: number): number; known(value: number): number }> = {
  volume: { scale: SCALES.volume, value: valueOf, known: dbOf },
  pan: { scale: SCALES.pan, value: (pan) => pan + 64, known: (value) => Math.round(value) - 64 },
  'send 1': { scale: SCALES.volume, value: valueOf, known: dbOf },
};
export const canMove = (what: string): what is Drawn => Object.hasOwn(IN_FILE, what);

export const levelOf = (db: number | null | undefined) => (db === undefined ? 'no fader' : db === null ? '-∞ dB' : `${decibels(db)} dB`);

/** `whole`: with its values. */
export function plugInText({ name, maker, off, values, more }: PlugIn, whole = false): string {
  const said = !whole ? '' : values
    ? `: ${values.slice(0, MOST_VALUES).map((value) => value ?? '?').join(', ')}${values.length > MOST_VALUES ? ` and ${values.length - MOST_VALUES} more` : ''}${more ? ', and something that can\'t be read' : ''}`
    : ': its values can\'t be read';
  return `${quoted(name, 40)}${maker ? ` by ${quoted(maker, 10)}` : ''}${off ? ' (off)' : ''}${said}`;
}

/** Undefined if all are there. */
export function absentText(absent: SavedSong['absent']): string | undefined {
  if (!absent.length) return undefined;
  const names = absent.map(({ name, maker }) => `${quoted(name, 40)} by ${quoted(maker, 10)}`).join(', ');
  return `Not found among this Mac's plug-ins: ${names}. The song may sound different without ${absent.length === 1 ? 'it' : 'them'}.`;
}

/** Undefined if no microphone is heard. */
export function microphoneText(tracks: number[]): string | undefined {
  if (!tracks.length) return undefined;
  return `${tracks.length === 1 ? 'Track' : 'Tracks'} ${tracks.join(', ')} ${tracks.length === 1 ? 'has' : 'have'} Input Monitoring on: while the song is open in Logic, a microphone that is connected may be heard.`;
}

/** What a copy hasn't taken over from the song, each sentence with a blank before it. */
export const leftOut = ({ canChange, monitoring, autosave }: Copied): string =>
  (autosave ? " Logic has left an autosave in the song. It stays there, and isn't in the copy." : '')
  + (!monitoring.length ? '' : canChange ? ` ${monitoring.length === 1 ? '1 track' : `${monitoring.length} tracks`} of the song ${monitoring.length === 1 ? 'has' : 'have'} Input Monitoring on. In the copy it is off.` : ` ${microphoneText(monitoring)}`);

/** One line of the overview. */
export function trackLine({ track, name, kind, faderDb, pan, muted, monitoring, instrument, midiEffects = [], effects = [], sends = [], lines = [], regions = [] }: SavedTrack, place: (at: number) => string): string {
  const ends = regions.map((region) => region.at + (region.ticks ?? 0));
  return [
    `${track ?? '-'} ${quoted(name ?? '?', 60)}`,
    kind ?? 'a kind of track that nobody can read',
    ...(faderDb === undefined ? [] : [`${levelOf(faderDb)} ${panned(pan ?? 0)}${muted ? ', muted' : ''}${monitoring ? ', Input Monitoring' : ''}`]),
    ...(instrument ? [`plays ${plugInText(instrument)}`] : []),
    ...(midiEffects.length + effects.length ? [[...midiEffects, ...effects].map((one) => plugInText(one)).join(', ')] : []),
    ...(sends.length ? [sends.map(sendText).join(', ')] : []),
    ...(lines.length ? [`moves: ${lines.map(({ of }) => lineName(of, sends)).filter((of, i, all) => all.indexOf(of) === i).join(', ')}`] : []),
    ...(regions.length ? [`${regions.length} ${regions.length === 1 ? 'region' : 'regions'} from ${place(regions[0]!.at)}${regions.every(({ kind: one }) => one === 'notes') ? ` to ${place(Math.max(...ends))}` : ''}`] : []),
  ].join(' | ');
}

/** All of one track but its notes. */
export function trackText(track: SavedTrack, place: (at: number) => string): string {
  const { strip, instrument, midiEffects = [], effects = [], sends = [], lines = [], regions = [] } = track;
  return [
    `${trackLine({ ...track, instrument: undefined, midiEffects: [], effects: [], sends: [], lines: [], regions: [] }, place)}${strip ? ` | strip ${quoted(strip, 20)}` : ''}`,
    ...(instrument ? [`Instrument ${plugInText(instrument, true)}`] : []),
    ...midiEffects.map((one) => `MIDI effect ${one.slot}: ${plugInText(one, true)}`),
    ...effects.map((one) => `Effect ${one.slot}: ${plugInText(one, true)}`),
    ...(sends.length ? [`Sends: ${sends.map(sendText).join(', ')}`] : []),
    ...lines.map((line) => `Automation: ${lineText(line, sends)}${canMove(line.of) ? `: ${wholeLine(line.of, line.points, place)}` : ''}`),
    ...(regions.length ? ['Regions:', ...regions.slice(0, MOST_REGIONS).map((region) => `- ${regionText(region, place)}`)] : ['No regions.']),
    ...(regions.length > MOST_REGIONS ? [`- and ${regions.length - MOST_REGIONS} more`] : []),
  ].join('\n');
}

/** As logic_automate takes it: a send goes by its bus. */
function lineName(of: string, sends: NonNullable<SavedTrack['sends']>): string {
  const one = sends.find(({ send }) => of === `send ${send}`);
  return one ? `send to bus ${one.bus}` : of;
}
const lineText = ({ of, knob, points }: Line, sends: NonNullable<SavedTrack['sends']> = []) => `${lineName(of, sends)}${canMove(of) ? '' : ` knob ${knob}`}, ${points.length} ${points.length === 1 ? 'point' : 'points'}`;
/** As logic_automate takes it. */
const wholeLine = (of: Drawn, points: PointAt[], place: (at: number) => string) => pointsText(points.slice(0, MOST_POINTS).map(([at, value]) => [at, IN_FILE[of].known(value)] as const), IN_FILE[of].scale.say, (at) => place(at).replace(/ /g, '.'))
  + (points.length > MOST_POINTS ? `, and so on up to ${place(points.at(-1)![0])}` : '');
const sendText = ({ bus, db }: { bus: number; db: number | null }) => `to bus ${bus} at ${levelOf(db)}`;

export function regionText({ kind, at, name, ticks = 0, notes = [], quantised, messages = [], others = {}, from = 0, samples = 0, marks = 0 }: SavedRegion, place: (at: number) => string): string {
  if (kind === 'audio') return `${place(at)}: recording ${quoted(name, 60)}, ${samples} samples from ${from}${marks ? `, ${marks} Flex markers` : ''}`;
  const beside = [...(messages.length ? [`${messages.length} controllers or bends`] : []), ...Object.entries(others).map(([what, n]) => `${n} x ${what}`)];
  return `${place(at)} to ${place(at + ticks)}: ${quoted(name, 60)}, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}${quantised ? ', quantised' : ''}${beside.length ? `, ${beside.join(', ')}` : ''}`;
}

/** One line. */
export function differenceText({ track, called, what, was, now }: Difference, place: (at: number) => string): string {
  const who = `${track ? `Track ${track}` : 'Strip'} ${quoted(called ?? '?', 60)}`;
  if ((what === 'track' || what === 'strip') && (was === null || now === null)) return `${who}: ${was === null ? 'new' : 'gone'}`;
  if (what === 'region') return `${who}: ${was === null ? 'new' : 'gone'}: ${regionText((was ?? now) as SavedRegion, place)}`;
  const say = (value: unknown): string => {
    if (what === 'monitoring') return value ? 'on' : 'off';
    if (value === null || value === undefined) return what === 'faderDb' ? levelOf(null) : 'nothing';
    if (what === 'faderDb') return levelOf(value as number);
    if (what === 'pan') return panned(value as number);
    if (what === 'muted') return value ? 'muted' : 'not muted';
    if (what === 'automation') return lineText(value as Line);
    if (what.startsWith('send')) return sendText(value as { bus: number; db: number | null });
    return typeof value === 'object' ? plugInText(value as PlugIn) : typeof value === 'string' ? quoted(value, 60) : String(value);
  };
  const thing = { faderDb: 'fader', muted: 'mute', monitoring: 'Input Monitoring', track: 'place' }[what] ?? what;
  if (isPlugIn(was) && isPlugIn(now) && was.name === now.name && was.off === now.off) return `${who}: ${thing}, ${plugInText(now)}: ${settingsText(was, now)}`;
  if (what === 'automation' && was && now && (was as Line).points.length === (now as Line).points.length) return `${who}: ${thing} of ${say(now)}, some of them at another place or value`;
  return `${who}: ${thing} ${say(was)} → ${say(now)}`;
}

const isPlugIn = (value: unknown): value is PlugIn => typeof value === 'object' && value !== null && 'settings' in value;

/** Which values differ. Counted from 1, as they come in a settings file. */
function settingsText({ values: was }: PlugIn, { values: now }: PlugIn): string {
  if (!was || !now || was.length !== now.length) return 'other settings';
  const moved = now.flatMap((value, i) => (value === was[i] ? [] : [`value ${i + 1} ${was[i] ?? '?'} → ${value ?? '?'}`]));
  return moved.length ? `${moved.slice(0, 12).join(', ')}${moved.length > 12 ? ` and ${moved.length - 12} more` : ''}` : 'other settings, in a part that can\'t be read';
}

/** The bars asked for, in pieces that have one time signature each. `at` is where a piece begins, in ticks from bar 1. */
export function stretches({ times }: TimeLine, from: number, to: number): { from: number; bars: number; time: string; at: number }[] {
  if (!times?.length) throw new Error("Which time signature the song has can't be read from its file, so its bars can't be counted");
  const out: { from: number; bars: number; time: string; at: number }[] = [];
  let first = 1;
  for (const [i, { at, time }] of times.entries()) {
    const { bar } = meter(time), next = times[i + 1];
    const until = next ? first + Math.round((next.at - at) / bar) : Infinity;
    const [begins, ends] = [Math.max(from, first), Math.min(to + 1, until)];
    if (begins < ends) out.push({ from: begins, bars: ends - begins, time, at: at + (begins - first) * bar });
    first = until;
  }
  return out;
}

/** Where a tick is, as other tools take it, or in quarters if the bars can't be told. */
export const placer = ({ times }: TimeLine) => (times?.length ? exactly(times) : (at: number) => `quarter ${Number((at / 960 + 1).toFixed(3))}`);
