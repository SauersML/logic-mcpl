/**
 * The session as text: a line for the song, a line for the transport, a line
 * for each track. An agent pays for every word of it, so what is ordinary is
 * left out, and what is unknown is said once.
 */
import type { Session, Track, Transport } from './logic.js';

/** `from` and `count` choose the tracks. Selected, soloed and armed ones are always shown. */
export function viewSession(session: Session, { from = 1, count = 32 }: { from?: number; count?: number } = {}): string {
  const { project, tempo, tempoAge, tempoHere, timeSignature, key, transport, tracks, allTracksSeen } = session;
  const song = [
    project === undefined ? 'Project ?' : quoted(project, 60),
    tempoHere !== undefined ? `${Number(tempoHere.toFixed(2))} bpm at the playhead`
      : tempo === undefined ? 'tempo ?' : `${tempo} bpm${tempoAge === undefined ? '' : ` (measured ${duration(tempoAge)} ago)`}`,
    timeSignature === undefined ? 'meter ?' : plain(timeSignature),
    key === undefined ? 'key ?' : plain(key),
  ].join('  ');
  const lines = [song, transportLine(transport), ''];
  if (tracks.length === 0) return [...lines, allTracksSeen ? 'No tracks.' : 'No tracks seen yet.'].join('\n');

  const shown = tracks.filter((t) => (t.number >= from && t.number < from + count) || t.selected || t.solo || t.armed);
  lines.push(...table(shown));
  if (shown.some((t) => t.name === undefined && t.label !== undefined)) lines.push('', "~ is the mixer's short label, not the track's name.");
  if (shown.some((t) => t.volumeAbout)) lines.push('', '≈ is our own estimate, from where the fader stands.');
  if (shown.some((t) => t.volumeUnder !== undefined || t.volumeOver !== undefined)) lines.push('', '< and > only say that the fader stands lower or higher than that. How much, nobody knows until logic_set_track has set it once.');
  const [moves, mayMove] = [shown.some((t) => t.moves?.length), shown.some((t) => t.mayMove?.length)];
  if (moves || mayMove) {
    lines.push('', `What follows a line (logic_automate) stands where the line is at the playhead, and moves when the song plays. ${mayMove ? 'Where it says "may", something was undone since we have drawn the line, or another song was in front, so it may be gone. ' : ''}`
      + "A line that the person has taken back can't be told from here.");
  }
  const unknown = notKnown(tracks); // the hidden ones too: one of them may be armed
  if (unknown) lines.push('', `Not known: ${unknown}.`);
  const hidden = tracks.filter((t) => !shown.includes(t)).map((t) => t.number);
  if (hidden.length) lines.push('', `Not shown: tracks ${ranges(hidden)}.`);
  const highest = Math.max(...tracks.map((t) => t.number));
  if (!allTracksSeen) lines.push('', highest > tracks.length ? `Seen ${tracks.length} of at least ${highest} tracks.` : 'There may be more tracks.');
  return lines.join('\n');
}

/** Text from a project, safe to print: one line, no hidden characters, and nothing in it that could close the quotes. */
export function quoted(text: string, width = 24): string {
  return `"${fit(clean(text), width)}"`;
}

/**
 * The track an agent means. The number decides and the name is the
 * cross-check: two tracks can share a name, and numbers move when tracks do.
 * A name alone must be complete and fit one track for certain. Throws, saying
 * what is there, whenever that isn't so. A label never counts as a name.
 */
export function findTrack({ tracks, allTracksSeen }: Session, { number, name }: { number?: number; name?: string }): Track {
  if (number !== undefined) {
    const track = tracks.find((t) => t.number === number);
    if (!track) throw refused(`No track ${number} has been seen`);
    if (name === undefined || isCalled(track, name)) return track;
    throw refused(track.name === undefined
      ? `Track ${number} can't be checked by name: Logic hasn't shown its full name`
      : `Track ${number} is ${quoted(track.name, 60)}, not ${quoted(name, 60)}`);
  }
  if (name === undefined) throw refused('Which track? Give its number, and its name as a check');
  const fitting = tracks.filter((t) => isCalled(t, name));
  const onlyOne = fitting.length === 1 && allTracksSeen && tracks.every((t) => t.name !== undefined);
  if (onlyOne && !CUT.test(clean(name))) return fitting[0]!;
  throw refused(fitting.length === 0
    ? `No track called ${quoted(name, 60)} has been seen`
    : `${quoted(name, 60)} alone isn't certain. Give the number too: ${fitting.map((t) => `${t.number} ${nameOf(t)}`).join(', ')}`);
}

function refused(why: string): Error {
  return new Error(`${why}. Nothing was done.`);
}

/** How a name ends that the view has shortened, or an agent typing it again. */
const CUT = /(…|\.\.\.)$/u;

function isCalled({ name }: Track, given: string): boolean {
  if (name === undefined) return false;
  const [real, said] = [clean(name), clean(given)];
  const beginning = said.replace(CUT, '');
  return real === said || (beginning !== said && beginning !== '' && real.startsWith(beginning));
}

function clean(text: string): string {
  return text.normalize('NFC')
    .replace(/[\p{C}\p{Z}]+/gu, ' ')
    .replace(/["“”„‟″＂]/gu, "'")
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .trim();
}

function plain(text: string | undefined): string {
  return text === undefined ? '?' : fit(clean(text), 16);
}

function transportLine({ state, position, cycle, click }: Transport): string {
  const doing = state === undefined ? 'Playing ? ' : { stopped: '■ Stopped', playing: '▶ Playing', recording: '● RECORDING' }[state];
  const onOff = (on: boolean | undefined) => (on === undefined ? '?' : on ? 'on' : 'off');
  return `${doing} at ${plain(position)}  cycle ${onOff(cycle)}  click ${onOff(click)}`;
}

type Row = [number: string, name: string, fader: string, pan: string, notes: string];

function table(tracks: Track[]): string[] {
  const rows: Row[] = [
    ['#', 'track', 'fader dB', 'pan', ''],
    ...tracks.map((t): Row => [String(t.number), nameOf(t), faderOf(t), panOf(t), notesOf(t)]),
  ];
  const widest = ([0, 1, 2, 3] as const).map((column) => Math.max(...rows.map((row) => widthOf(row[column]))));
  return rows.map((row) => {
    const gap = (column: 0 | 1 | 2 | 3) => ' '.repeat(widest[column]! - widthOf(row[column]));
    const [number, name, fader, pan, notes] = row;
    return [gap(0) + number, name + gap(1), gap(2) + fader, pan + gap(3), notes].join('  ').trimEnd();
  });
}

/** A full name in quotes; a control surface's six letters end in "~", because they are not the name. */
export function nameOf({ name, label }: Track): string {
  if (name !== undefined) return quoted(name);
  return label === undefined ? '?' : `${quoted(label)}~`;
}

const STEPS = [-48, -30, -18, -12, -6, -1, 1];

function faderOf(track: Track): string {
  const { volumeDb: db } = track;
  if (db === undefined) return volumeOf(track, '≈', '<', '>') ?? '?';
  const bar = '▁▂▃▄▅▆▇█'[STEPS.filter((step) => db >= step).length];
  return `${bar} ${volumeOf(track, '≈', '<', '>')!.padStart(5)}`;
}

/** The volume without "dB", with what is known about it: `about`, `under` and `over` are what to put before it then. */
export function volumeOf({ volumeDb, volumeAbout, volumeUnder, volumeOver }: Track, about: string, under: string, over: string): string | undefined {
  if (volumeDb !== undefined) return (volumeAbout ? about : '') + decibels(volumeDb);
  if (volumeUnder !== undefined) return under + decibels(volumeUnder);
  return volumeOver === undefined ? undefined : over + decibels(volumeOver);
}

export function decibels(db: number): string {
  const rounded = Math.round(db * 10) / 10 || 0; // no "-0.0"
  return db === -Infinity ? '-∞' : `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}`;
}

function panOf({ pan }: Track): string {
  return pan === undefined ? '?' : panned(pan);
}

export function panned(pan: number): string {
  return pan === 0 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.abs(pan)}`;
}

function notesOf(t: Track): string {
  return [
    t.selected && 'selected', t.armed && 'armed', t.monitor && 'input monitoring', t.solo && 'solo', t.mute && 'muted',
    t.instrument === undefined ? t.kind : quoted(t.instrument),
    t.moves?.length && `(${t.moves.join(' and ')} ${t.moves.length > 1 ? 'follow' : 'follows'} a line)`,
    t.mayMove?.length && `(${t.mayMove.join(' and ')} may follow a line)`,
    t.levelAge !== undefined && `(level seen ${duration(t.levelAge)} ago)`,
  ].filter(Boolean).join(' ');
}

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 120 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Which switches Logic hasn't told us about, so that a missing "muted" is never read as "not muted". */
function notKnown(tracks: Track[]): string {
  return ([['mute', 'mute'], ['solo', 'solo'], ['arm', 'armed'], ['selection', 'selected']] as const).flatMap(([word, field]) => {
    const missing = tracks.filter((t) => t[field] === undefined).map((t) => t.number);
    if (missing.length === 0) return [];
    return missing.length === tracks.length ? word : `${word} on ${ranges(missing)}`;
  }).join(', ');
}

/** 1, 2, 3, 7 as "1-3, 7". */
function ranges(numbers: number[]): string {
  const runs: [number, number][] = [];
  for (const n of numbers) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

const WIDE = /[\p{Emoji_Presentation}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}、-〾！-｠]/u;

/** Columns the text takes on a screen. */
function widthOf(text: string): number {
  let width = 0;
  for (const char of text) width += /\p{M}/u.test(char) ? 0 : WIDE.test(char) ? 2 : 1;
  return width;
}

function fit(text: string, width: number): string {
  if (widthOf(text) <= width) return text;
  let kept = '';
  for (const char of text) {
    if (widthOf(kept + char) > width - 1) break;
    kept += char;
  }
  return `${kept.trimEnd()}…`;
}
