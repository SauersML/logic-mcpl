/**
 * Whether what stands in Logic is what was meant: the notes of a track with
 * its pedal and pitch wheel, the lines of its knobs, and its sound. Each is the
 * same, different or unknown, and never "the same" because nobody has looked.
 */
import { lyingOn, notesOn } from './event-list.js';
import type { Listed, Listing } from './event-list.js';
import type { Note } from './logic.js';
import type { Message, MidiTrack } from './midiread.js';
import { meter, pitchName } from './notes.js';
import { quoted } from './view.js';
import type { Clock, Front } from './wires.js';

export interface Found {
  /** "notes", "pedal", or a knob's name. */
  what: string;
  is: 'the same' | 'different' | 'unknown';
  /** How many, where the first differences are, or why nobody knows. */
  says: string;
}

type Meant = Pick<MidiTrack, 'notes' | 'messages'>;

/** So many differences are named. */
const FEW = 3;
/** A note of the same pitch no further away than this is the same one, moved. */
const NEARBY = 120;
/** A knob has only so many places: a value may be off by this part of it. */
const CLOSE = 0.01;

/** One line for a track. */
export const lineOf = (track: string, found: Found[]): string => `${quoted(track, 60)}: ${found.map(({ what, is, says }) => `${what} ${is}${says && ` (${says})`}`).join('; ') || 'nothing was compared'}.`;

/** Reads a track out of Logic's Event List and compares it. What keeps it from reading makes everything unknown; it doesn't throw. */
export async function notesThere(logic: { ui: Listing; clock: Clock }, home: Front, track: number, meant: Meant, time: string, busy: () => string | undefined, cancelled: AbortSignal): Promise<Found[]> {
  let shown: Listed;
  try {
    shown = await notesOn(logic, home, await lyingOn(logic.ui, home, track, time), time, busy, cancelled);
  } catch (error) {
    const why = (error as Error).message.replace(/\.$/, '');
    return [{ what: 'notes', is: 'unknown', says: why }, ...kindsOf(meant.messages).map((kind) => ({ what: kind.name, is: 'unknown' as const, says: '' }))];
  }
  return compare(shown, meant, time);
}

export function compare(shown: Pick<Listed, 'track' | 'others' | 'hidden'>, meant: Meant, time: string): Found[] {
  const kinds = new Map([...kindsOf(meant.messages), ...kindsOf(shown.track.messages)].map((kind) => [kind.name, kind]));
  const wheel = Object.keys(shown.others).some((kind) => /bend/i.test(kind));
  if (wheel) kinds.set(WHEEL.name, WHEEL);
  return [notesFound(shown.track.notes, meant.notes, time), ...[...kinds.values()].map((kind) => movesFound(kind, shown, meant, time))];
}

interface Pair { meant: Note; shown: Note }

function notesFound(shown: Note[], meant: Note[], time: string): Found {
  const what = 'notes';
  const many = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
  if (!shown.length || !meant.length) {
    return shown.length === meant.length ? { what, is: 'the same', says: 'none' } : { what, is: 'different', says: `${many(shown.length)} in Logic, ${meant.length} meant` };
  }
  // If all of them came early or late, that is one difference and not hundreds.
  const shifts = [0, shown[0]!.start - meant[0]!.start, middle(paired(shown, meant, 0, NEARBY).pairs.map((p) => p.shown.start - p.meant.start))];
  const shift = shifts.reduce((best, one) => (paired(shown, meant, one, 0).pairs.length > paired(shown, meant, best, 0).pairs.length ? one : best));
  const { pairs, missing, extra } = paired(shown, meant, shift, NEARBY);

  const wrong: { at: number; says: string }[] = [];
  const name = ({ pitch }: Note) => pitchName(pitch);
  for (const { meant: m, shown: s } of pairs) {
    const off = s.start - m.start - shift;
    const is = [
      off && `${ticks(Math.abs(off))} too ${off > 0 ? 'late' : 'early'}`,
      s.length !== m.length && `${ticks(s.length)} long, not ${m.length}`,
      s.velocity !== m.velocity && `velocity ${s.velocity}, not ${m.velocity}`,
    ].filter(Boolean);
    if (is.length) wrong.push({ at: m.start, says: `${name(m)} ${is.join(' and ')}` });
  }
  for (const m of missing) {
    const i = extra.findIndex((s) => s.start === m.start + shift);
    const [instead] = i < 0 ? [] : extra.splice(i, 1);
    wrong.push({ at: m.start, says: instead ? `${name(instead)} instead of ${name(m)}` : `${name(m)} is missing` });
  }
  for (const s of extra) wrong.push({ at: s.start - shift, says: `${name(s)} is too many` });

  const moved = shift ? `all ${ticks(Math.abs(shift))} too ${shift > 0 ? 'late' : 'early'}` : '';
  if (!wrong.length) return moved ? { what, is: 'different', says: `${moved}, otherwise right` } : { what, is: 'the same', says: `${meant.length}, with their lengths and velocities` };
  return { what, is: 'different', says: [moved, `${wrong.length} differences in ${many(meant.length)}`.replace(/^1 differences/, '1 difference'), firstOf(wrong, time)].filter(Boolean).join(', ').replace(/, (?=bar )/, ': ') };
}

/** Which note is which: first those in the very place, then the nearest of the same pitch. */
function paired(shown: Note[], meant: Note[], shift: number, within: number): { pairs: Pair[]; missing: Note[]; extra: Note[] } {
  const free = new Map<number, Note[]>();
  for (const s of shown) free.set(s.pitch, [...free.get(s.pitch) ?? [], s]);
  const pairs: Pair[] = [];
  let missing = meant;
  for (const reach of within ? [0, within] : [0]) {
    missing = missing.filter((m) => {
      const others = free.get(m.pitch) ?? [];
      const off = (s: Note) => Math.abs(s.start - shift - m.start);
      const near = others.filter((s) => off(s) <= reach).sort((a, b) => off(a) - off(b) || Math.abs(a.length - m.length) - Math.abs(b.length - m.length))[0];
      if (!near) return true;
      others.splice(others.indexOf(near), 1);
      pairs.push({ meant: m, shown: near });
      return false;
    });
  }
  return { pairs, missing, extra: [...free.values()].flat().sort((a, b) => a.start - b.start) };
}

interface Kind {
  name: string;
  is(bytes: number[]): boolean;
  value(bytes: number[]): number;
  /** What holds as long as nothing was sent. */
  rest?: number;
  /** The Event List tells its values in a way we know. */
  known?: true;
}

const WHEEL: Kind = { name: 'pitch wheel', is: ([status]) => status === 0xe0, value: ([, low = 0, high = 0]) => low + high * 128 - 8192, rest: 0 };
const NAMES: Record<number, [name: string, rest?: number]> = { 1: ['modulation', 0], 7: ['volume (controller 7)'], 10: ['pan (controller 10)'], 11: ['expression', 127], 64: ['pedal', 0] };

function kindsOf(messages: Message[]): Kind[] {
  const kinds = new Map<string, Kind>();
  for (const { bytes: [status = 0, number = 0] } of messages) {
    if (status === 0xe0) kinds.set(WHEEL.name, WHEEL);
    else if (status === 0xb0) {
      const [name, rest] = NAMES[number] ?? [`controller ${number}`];
      kinds.set(name, { name, rest, known: true, is: ([kind, which]) => kind === 0xb0 && which === number, value: ([, , value = 0]) => value });
    } else {
      const name = ({ 0xa0: 'aftertouch for single notes', 0xc0: 'program change', 0xd0: 'aftertouch' } as Record<number, string>)[status] ?? 'other data';
      kinds.set(name, { name, is: ([kind]) => kind === status, value: ([, a = 0, b = 0]) => a + b * 128 });
    }
  }
  return [...kinds.values()];
}

/** Compares what holds from each change to the next: whether a value was sent twice makes no difference. */
function movesFound(kind: Kind, { track, others, hidden }: Pick<Listed, 'track' | 'others' | 'hidden'>, meant: Meant, time: string): Found {
  const what = kind.name;
  const [there, wanted] = [track.messages, meant.messages].map((all) => all.filter(({ bytes }) => kind.is(bytes)).sort((a, b) => a.at - b.at)) as [Message[], Message[]];
  if (!there.length) {
    if (hidden.length) return { what, is: 'unknown', says: `somebody has hidden ${hidden.map((one) => quoted(one)).join(', ')} in Logic's Event List` };
    const unread = Object.values(others).reduce((a, b) => a + b, 0);
    if (!kind.known && unread) return { what, is: wanted.length ? 'unknown' : 'different', says: `Logic's list has ${unread} events that can't be read yet, ${wanted.length} meant` };
    if (!kind.known) return { what, is: 'different', says: `none in Logic, ${wanted.length} meant` };
  }
  const at = (list: Message[], tick: number) => {
    const last = list.filter((one) => one.at <= tick).at(-1);
    return last ? kind.value(last.bytes) : kind.rest;
  };
  const places = [...new Set([...there, ...wanted].map((one) => one.at))].sort((a, b) => a - b);
  const wrong: { at: number; says: string }[] = [];
  let before = '';
  for (const tick of places) {
    const [is, should] = [at(there, tick), at(wanted, tick)];
    const now = is === should ? '' : `${is ?? 'nothing'}, not ${should ?? 'anything'}`;
    if (now && now !== before) wrong.push({ at: tick, says: now });
    before = now;
  }
  if (!wrong.length) return { what, is: 'the same', says: `${wanted.length}` };
  return { what, is: 'different', says: `in ${wrong.length} ${wrong.length === 1 ? 'place' : 'places'}: ${firstOf(wrong, time)}` };
}

export interface Line { knob: string; unit?: string; start?: number; points: [at: number, value: number][] }
/** A value as Logic shows it, and how far the real one may be from it. */
export interface Seen { value: number; within: number }

/**
 * Compares a line that Logic should draw straight from point to point. `read`
 * tells what the knob shows with the playhead at this tick of the song.
 */
export async function lineThere(line: Line, time: string, read: (tick: number) => Promise<Seen | undefined>): Promise<Found> {
  const what = quoted(line.knob, 60);
  const say = (value: number) => `${Number(value.toFixed(2))}${line.unit ? ` ${line.unit}` : ''}`;
  const wrong: { at: number; says: string }[] = [];
  const places = placesOf(line);
  let straight = '';
  for (const { at, value, bent } of places) {
    let seen: Seen | undefined, why = `Logic doesn't show it at ${placeOf(at, time)}`;
    try {
      seen = await read(at);
    } catch (error) {
      why = (error as Error).message.replace(/\.$/, '');
    }
    if (!seen) return { what, is: 'unknown', says: [wrong.length ? firstOf(wrong, time) : '', why].filter(Boolean).join('; ') };
    if (bent !== undefined && Math.abs(bent - value) > 2 * seen.within) {
      const curved = Math.abs(seen.value - bent) < Math.abs(seen.value - value);
      if (curved) wrong.push({ at, says: `${say(seen.value)}, not ${say(value)}: Logic bends the line between its points` });
      else straight = ', and straight between them';
      if (curved) continue;
    }
    if (Math.abs(seen.value - value) > Math.max(seen.within, Math.abs(value) * CLOSE)) wrong.push({ at, says: `${say(seen.value)}, not ${say(value)}` });
  }
  if (wrong.length) return { what, is: 'different', says: `in ${wrong.length} of ${places.length} places: ${firstOf(wrong, time)}` };
  return { what, is: 'the same', says: `at ${places.length} ${places.length === 1 ? 'place' : 'places'}${straight}` };
}

/**
 * Where to look: at bar 1, at each point, and in the middle of one ramp. That
 * is the one where a line that is straight in octaves, and not in Hz, would be
 * furthest off, or else the longest. `bent`: what such a line would have there.
 */
export function placesOf({ start, points }: Line): { at: number; value: number; bent?: number }[] {
  const all: { at: number; value: number; bent?: number }[] = points.map(([at, value]) => ({ at, value }));
  if (start !== undefined && (points[0]?.[0] ?? 1) > 0) all.unshift({ at: 0, value: start });
  const ramps = points.slice(1).flatMap(([to, end], i) => {
    const [from, begin] = points[i]!;
    if (end === begin || to - from < 2) return [];
    const at = Math.round((from + to) / 2);
    const value = begin + ((end - begin) * (at - from)) / (to - from);
    const bent = begin * end > 0 ? Math.sign(begin) * Math.sqrt(begin * end) : undefined;
    return [{ at, value, long: to - from, ...(bent !== undefined && { bent }), off: bent === undefined ? 0 : Math.abs(bent / value - 1) }];
  });
  const [best] = ramps.sort((a, b) => b.off - a.off || b.long - a.long);
  if (best) all.push({ at: best.at, value: best.value, ...(best.bent !== undefined && { bent: best.bent }) });
  return all.sort((a, b) => a.at - b.at);
}

/** Compares the knobs that a plug-in's window lists with what each should show, both in the plug-in's own words. */
export function soundFound(shown: { knobs: { name: string; shows?: string }[]; missing: number } | string, meant: Record<string, string> | undefined): Found {
  const what = 'sound';
  if (typeof shown === 'string') return { what, is: 'unknown', says: shown.replace(/\.$/, '') };
  if (!meant) return { what, is: 'unknown', says: 'nobody has said what its knobs should show' };
  const [wrong, unseen]: [string[], string[]] = [[], []];
  for (const [name, should] of Object.entries(meant)) {
    const found = shown.knobs.filter((knob) => knob.name === name);
    if (found.length !== 1 || found[0]!.shows === undefined) unseen.push(name);
    else if (found[0]!.shows.trim() !== should.trim()) wrong.push(`${quoted(name, 40)} shows ${quoted(found[0]!.shows, 40)}, not ${quoted(should, 40)}`);
  }
  const all = Object.keys(meant).length;
  const lost = unseen.length ? `${unseen.length} of ${all} knobs can't be read, first ${quoted(unseen[0]!, 40)}` : '';
  if (wrong.length) return { what, is: 'different', says: [`${wrong.length} of ${all} knobs: ${some(wrong)}`, lost].filter(Boolean).join('; ') };
  return lost ? { what, is: 'unknown', says: `${all - unseen.length} knobs are right, but ${lost}` } : { what, is: 'the same', says: `${all} knobs` };
}

const ticks = (n: number) => `${n} ${n === 1 ? 'tick' : 'ticks'}`;
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const some = (list: string[]) => [...list.slice(0, FEW), ...(list.length > FEW ? [`and ${list.length - FEW} more`] : [])].join(', ');
const firstOf = (wrong: { at: number; says: string }[], time: string) => some([...wrong].sort((a, b) => a.at - b.at).map(({ at, says }) => `${placeOf(at, time)} ${says}`));

function placeOf(tick: number, time: string): string {
  const { beats, bar } = meter(time);
  const beat = (((tick % bar) + bar) % bar) / (bar / beats) + 1;
  return `bar ${Math.floor(tick / bar) + 1}${beat === 1 ? '' : ` beat ${Number(beat.toFixed(2))}`}`;
}
