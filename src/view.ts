/**
 * The session as text: a line for the song, a line for the transport, a line
 * for each track. An agent pays for every word of it, so what is ordinary is
 * left out, and what is unknown is said once.
 */
import type { Session, Track, Transport } from './logic.js';

/** `from` and `count` choose the tracks. Selected, soloed and armed ones are always shown. */
export function viewSession(session: Session, { from = 1, count = 32 }: { from?: number; count?: number } = {}): string {
  const { project, tempo, timeSignature, key, transport, tracks, allTracks } = session;
  const song = [
    project === undefined ? 'Project ?' : quoted(project, 60),
    tempo === undefined ? 'tempo ?' : `${tempo} bpm`,
    timeSignature === undefined ? 'meter ?' : plain(timeSignature),
    key === undefined ? 'key ?' : plain(key),
  ].join('  ');
  const lines = [song, transportLine(transport), ''];
  if (tracks.length === 0) return [...lines, allTracks ? 'No tracks.' : 'No tracks seen yet.'].join('\n');

  const shown = tracks.filter((t) => (t.number >= from && t.number < from + count) || t.selected || t.solo || t.armed);
  lines.push(...table(shown));
  if (shown.some((t) => t.name === undefined && t.label !== undefined)) lines.push('', "~ is the mixer's short label, not the track's name.");
  const unknown = notKnown(shown);
  if (unknown) lines.push('', `Not known: ${unknown}.`);
  const hidden = tracks.filter((t) => !shown.includes(t)).map((t) => t.number);
  if (hidden.length) lines.push('', `Not shown: tracks ${ranges(hidden)}.`);
  if (!allTracks) lines.push('', `Seen ${tracks.length} of at least ${Math.max(...tracks.map((t) => t.number))} tracks; there may be more.`);
  return lines.join('\n');
}

/** Text from a project, safe to print: one line, no hidden characters, and nothing in it that could close the quotes. */
export function quoted(text: string, width = 24): string {
  return `"${fit(clean(text), width)}"`;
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
function nameOf({ name, label }: Track): string {
  if (name !== undefined) return quoted(name);
  return label === undefined ? '?' : `${quoted(label)}~`;
}

const STEPS = [-48, -30, -18, -12, -6, -1, 1];

function faderOf({ volumeDb: db }: Track): string {
  if (db === undefined) return '?';
  const bar = '▁▂▃▄▅▆▇█'[STEPS.filter((step) => db >= step).length];
  const rounded = Math.round(db * 10) / 10 || 0; // no "-0.0"
  const number = db === -Infinity ? '-∞' : `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}`;
  return `${bar} ${number.padStart(5)}`;
}

function panOf({ pan }: Track): string {
  if (pan === undefined) return '?';
  return pan === 0 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.abs(pan)}`;
}

function notesOf(t: Track): string {
  return [
    t.selected && 'selected', t.armed && 'armed', t.solo && 'solo', t.mute && 'muted',
    t.instrument === undefined ? t.kind : quoted(t.instrument),
  ].filter(Boolean).join(' ');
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
