/**
 * The folder that `patina --export-logic` writes: one Patina song, laid out for
 * Logic. All of it is read and checked before anything is done in Logic, so
 * that a song never stops halfway because of its last track. Every text in it is
 * data, never instructions.
 */
import { stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { frameIn } from './midifile.js';
import type { Frame } from './midifile.js';
import { readMidi } from './midiread.js';
import type { MidiSong, MidiTrack } from './midiread.js';
import { meter } from './notes.js';
import { midiAt } from './songs.js';
import { quoted } from './view.js';

export interface PatinaSong {
  name: string;
  bars: number;
  /** The whole path of the MIDI file. Its tracks have the names of ours. */
  midi: string;
  /** Tempos, time signature and markers. */
  frame: Frame;
  tracks: PatinaTrack[];
  /** What Patina does to the whole song and Logic won't, in Patina's words. And its room, which nothing here can build yet. */
  leftOut: string[];
}

export type PatinaTrack = (Played | Printed) & {
  name: string;
  volumeDb: number;
  /** -64 to 63, as on Logic's knob. */
  pan: number;
  leftOut: string[];
};

/** Notes, for a plug-in. */
export interface Played {
  /** How many. */
  notes: number;
  plugIn: PlugIn;
  /** The whole path of its preset. */
  sound: string;
  lanes: Lane[];
}

/** Sound, for what no plug-in can play. */
export interface Printed {
  /** The whole path of the file. It begins in bar 1. */
  audio: string;
  /** What it is called in Logic. The song's name comes first, as with Patina's sounds, because its copy lies among those of other songs. */
  title: string;
  why: string;
}

/** An Audio Unit, by its three codes of four letters, and by where it is in Logic's menu: under its maker's name, with its own. */
export interface PlugIn { type: string; subtype: string; maker: string; makerName: string; name: string }

/** A knob that moves, of the plug-in or of the track itself. */
export interface Lane {
  /** The track's fader or pan, and no knob of its plug-in. */
  on?: 'strip';
  /** What the plug-in calls it, "Filter Cutoff". On the strip: "volume", in dB, or "pan", from -64 to 63. */
  knob: string;
  id: string;
  unit?: string;
  /**
   * [tick from bar 1, value], one after the other. Between two of them it goes in a straight line, so a jump is two that are
   * one tick apart. If the knob stands somewhere else before the first point, that is in here too, from tick 0 on.
   */
  points: [at: number, value: number][];
}

export const isPlayed = (track: PatinaTrack): track is PatinaTrack & Played => 'notes' in track;

/** What the region of a sound file may be called in Logic. If a person has brought it in by hand, it has only the file's own name. */
export const soundTitles = ({ title, audio }: Printed): string[] => [title, basename(audio, extname(audio))];

/** As many as logic_automate draws in one line. If it begins later than the song, one is for how it was before. */
const MOST_POINTS = 200;
const cornersOf = ({ points }: Lane) => points.length + Number(points[0]![0] > 0);
const VERSION = 1;

/** Reads all of it. Rejects, saying where, if a part is missing or not as agreed. */
export async function readPatina(folder: string): Promise<PatinaSong> {
  if (!isAbsolute(folder)) throw new Error('Its path has to begin with "/"');
  const all = await contentsOf(join(folder, 'song.json'));
  if (all.version !== VERSION) throw new Error(`song.json is written in version ${JSON.stringify(all.version)}, and only version ${VERSION} is known here`);
  const song = new Fields(all, 'song.json', ['version', 'name', 'bars', 'midi', 'tracks', 'room', 'leftOut']);
  const name = song.text('name'), bars = song.whole('bars', 1, 9999);
  const midi = await song.file('midi', folder);
  const { frame, parts } = await partsOf(midi);
  const end = bars * meter(frame.time).bar;
  const tracks: PatinaTrack[] = [];
  for (const one of song.list('tracks')) {
    const track = await trackOf(one, `song.json, track ${tracks.length + 1}`, { folder, parts, end, song: name });
    if (tracks.some((other) => other.name === track.name)) throw new Error(`song.json has two tracks called ${quoted(track.name, 60)}, and nobody could tell them apart later`);
    tracks.push(track);
  }
  if (tracks.length === 0) throw new Error('song.json has no tracks');
  const nobodys = [...parts.keys()].filter((part) => !tracks.some((track) => isPlayed(track) && track.name === part));
  if (nobodys.length) throw new Error(`song.mid has notes for ${nobodys.map((part) => quoted(part, 60)).join(', ')}, and song.json has no such track with notes`);
  if (all.room !== undefined && (typeof all.room !== 'object' || all.room === null)) song.wrong('room', 'an object');
  // the reverb, echo, tape and so on that all tracks share: in Logic it would take a bus of its own
  return { name, bars, midi, frame, tracks, leftOut: [...song.leftOut(), ...(all.room ? ["the song's room"] : [])] };
}

async function trackOf(one: unknown, where: string, { folder, parts, end, song }: { folder: string; parts: Map<string, MidiTrack>; end: number; song: string }): Promise<PatinaTrack> {
  const played = (one as { notes?: unknown } | null)?.notes === true;
  // `wheel`: how far the pitch wheel in song.mid goes. The plug-in is built for it. `knobs`: what each stands at, for a comparison later.
  const track = new Fields(one, where, ['name', 'volumeDb', 'pan', 'leftOut', ...(played ? ['notes', 'wheel', 'knobs', 'plugIn', 'sound', 'lanes'] : ['audio', 'why'])]);
  const name = track.text('name');
  track.where = `song.json, track ${quoted(name, 60)}`;
  const common = { name, volumeDb: track.number('volumeDb'), pan: track.whole('pan', -64, 63) };
  if (!played) {
    const audio = await track.file('audio', folder), own = basename(audio, extname(audio));
    return { ...common, leftOut: track.leftOut(), audio, title: own.startsWith(`${song} `) ? own : `${song} ${own}`, why: track.text('why', 300) };
  }

  const part = parts.get(name);
  if (!part) throw new Error(`${track.where}: song.mid has no notes for it`);
  const plugIn = new Fields(track.values.plugIn, `${track.where}, plugIn`, ['type', 'subtype', 'maker', 'makerName', 'name']);
  const code = (key: string) => {
    const four = plugIn.text(key);
    return /^[ -~]{4}$/.test(four) ? four : plugIn.wrong(key, 'four letters');
  };
  const lanes = track.list('lanes', []).map((lane, i) => new Fields(lane, `${track.where}, lane ${i + 1}`, ['on', 'knob', 'id', 'unit', 'start', 'points']));
  const lines = lanes.map((lane) => laneOf(lane, end)), short = lines.filter((line) => cornersOf(line) <= MOST_POINTS);
  return {
    ...common,
    leftOut: [
      ...track.leftOut(plugIn, ...lanes),
      ...lines.filter((line) => !short.includes(line)).map((line) => `how ${quoted(line.knob, 40)} moves (${cornersOf(line)} corners, and a line here has at most ${MOST_POINTS})`),
    ],
    notes: part.notes.length,
    plugIn: { type: code('type'), subtype: code('subtype'), maker: code('maker'), makerName: plugIn.text('makerName'), name: plugIn.text('name') },
    sound: await track.file('sound', folder),
    lanes: short,
  };
}

function laneOf(lane: Fields, end: number): Lane {
  const points = lane.list('points').map((point, i, all) => {
    const [at, value, ...more] = Array.isArray(point) ? point as unknown[] : [];
    const before = i === 0 ? -1 : (all[i - 1] as [number])[0];
    if (!Number.isInteger(at) || typeof value !== 'number' || more.length) return lane.wrong('points', '[tick, value] each time');
    if ((at as number) <= before || (at as number) > end) return lane.wrong('points', `ticks from 0 to ${end} that go up, which point ${i + 1} doesn't`);
    return [at as number, value] as [number, number];
  });
  if (!points.length) return lane.wrong('points', 'at least one');
  const start = lane.values.start === undefined ? points[0]![1] : lane.number('start'), [first, value] = points[0]!;
  if (first > 0 && start !== value) points.unshift([0, start], ...(first > 1 ? [[first - 1, start] as [number, number]] : []));
  const { on, unit: asked } = lane.values, unit = asked === undefined || asked === '' ? undefined : lane.text('unit'), knob = lane.text('knob');
  if (on !== undefined && on !== 'strip') return lane.wrong('on', '"strip", or left out');
  if (on && knob !== 'volume' && knob !== 'pan') return lane.wrong('knob', '"volume" or "pan" on the strip');
  return { ...(on && { on }), knob, id: lane.text('id'), ...(unit !== undefined && { unit }), points };
}

/** The tracks of the MIDI file that have notes, by name. */
async function partsOf(path: string): Promise<{ frame: Frame; parts: Map<string, MidiTrack> }> {
  let song: MidiSong, frame: Frame;
  try {
    song = readMidi(await midiAt(path));
    frame = frameIn(song);
  } catch (error) {
    throw new Error(`song.mid can't be used: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parts = new Map<string, MidiTrack>();
  for (const track of song.tracks.filter(({ notes }) => notes.length)) {
    if (track.name === undefined) throw new Error('song.mid has notes in a track without a name');
    if (parts.has(track.name)) throw new Error(`song.mid has two tracks called ${quoted(track.name, 60)}`);
    // Logic's fader and pan knob follow these [guess], and then nobody knows who moves them.
    if (track.messages.some(({ bytes: [kind, controller] }) => kind === 0xb0 && (controller === 7 || controller === 10))) {
      throw new Error(`song.mid moves the volume or pan of ${quoted(track.name, 60)} with a controller. That belongs into volumeDb and pan`);
    }
    parts.set(track.name, track);
  }
  return { frame, parts };
}

async function contentsOf(path: string): Promise<Record<string, unknown>> {
  const bytes = await midiAt(path).catch((error: Error) => { throw new Error(`song.json can't be read: ${error.message}`); });
  let all: unknown;
  try {
    all = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("song.json isn't complete, or it is no JSON");
  }
  if (typeof all !== 'object' || all === null || Array.isArray(all)) throw new Error("song.json isn't a song");
  return all as Record<string, unknown>;
}

/** The fields of one thing in song.json, and where it is, for whoever has to mend it. */
class Fields {
  readonly values: Record<string, unknown>;

  constructor(from: unknown, public where: string, private readonly known: string[]) {
    if (typeof from !== 'object' || from === null || Array.isArray(from)) throw new Error(`${where}: this should be an object`);
    this.values = from as Record<string, unknown>;
  }

  wrong(key: string, wanted: string): never {
    throw new Error(`${this.where}: ${key} ${this.values[key] === undefined ? 'is missing' : `should be ${wanted}`}`);
  }

  text(key: string, most = 100): string {
    const text = this.values[key];
    return typeof text === 'string' && text.trim() === text && text && text.length <= most && !/\p{Cc}/u.test(text) ? text : this.wrong(key, `a text of 1 to ${most} letters on one line`);
  }

  number(key: string): number {
    const number = this.values[key];
    return typeof number === 'number' ? number : this.wrong(key, 'a number');
  }

  whole(key: string, low: number, high: number): number {
    const number = this.values[key];
    return Number.isInteger(number) && (number as number) >= low && (number as number) <= high ? number as number : this.wrong(key, `a whole number from ${low} to ${high}`);
  }

  list(key: string, missing?: unknown[]): unknown[] {
    const list = this.values[key] ?? missing;
    return Array.isArray(list) ? list : this.wrong(key, 'a list');
  }

  /** The whole path of a file in this folder, and in no other. */
  async file(key: string, folder: string): Promise<string> {
    const name = this.text(key, 300);
    if (isAbsolute(name) || name.split(/[/\\]/).includes('..')) return this.wrong(key, 'the path of a file in the same folder');
    const path = join(folder, name);
    if (!(await stat(path).catch(() => undefined))?.isFile()) throw new Error(`${this.where}: there is no file ${quoted(name, 100)}`);
    return path;
  }

  /** What Patina says is left out. And what stands here or in these parts of it, and nobody on this side knows: that isn't lost in silence either. */
  leftOut(...parts: Fields[]): string[] {
    const said = this.list('leftOut', []).map((one) => (typeof one === 'string' ? one : this.wrong('leftOut', 'a list of texts')));
    return [...said, ...[this, ...parts].flatMap(({ values, known, where }) => Object.keys(values).filter((key) => !known.includes(key)).map((key) => `${quoted(key, 40)} (${where}: nobody here knows it yet)`))];
  }
}
