/**
 * Whether what stands in Logic is what was meant: the notes of a track with
 * its pedal and pitch wheel, the lines of its knobs, and its sound. Each is the
 * same, different or unknown, and never "the same" because nobody has looked.
 */
import { wordsOf } from './automation.js';
import type { Lane } from './automation.js';
import { lyingOn, notesOn } from './event-list.js';
import type { Listed, Listing } from './event-list.js';
import type { Note } from './logic.js';
import { isSetting } from './midi-in.js';
import type { Message, MidiTrack } from './midiread.js';
import { near } from './movers.js';
import type { Mover, Seen } from './movers.js';
import { meter, pitchName } from './notes.js';
import { quoted } from './view.js';
import { isPlaceholder } from './weave.js';
import type { Clock, Front } from './wires.js';

export interface Found {
  /** "notes", "pedal", or a knob's name. */
  what: string;
  is: 'the same' | 'different' | 'unknown' | 'the same as far as this plug-in goes';
  /** How many, where the first differences are, or why nobody knows. */
  says: string;
  /** What Logic's list doesn't tell of what was compared here: "whether notes in it are muted". */
  untold?: string[];
}

/** In ticks from the beginning of the song. For a track that came out of a MIDI file, that is `track` of takeTrack(), and not all that the file has. */
type Meant = Pick<MidiTrack, 'notes' | 'messages'>;
type Shown = Pick<Listed, 'track' | 'others' | 'hidden' | 'untold' | 'mute' | 'beyond'>;

/** So many differences are named. */
const FEW = 3;
/** And so many knobs that a plug-in doesn't have, because nobody can tell from here which of them matter. */
const MANY = 12;
/** A note of the same pitch no further away than this is the same one, moved. */
const NEARBY = 120;

/** One line for a track. At its end it says what nobody could see. */
export const lineOf = (track: string, found: Found[]): string => linesOf([[track, found]], ' ');

/** A line for each track of a song, and at the end, once for all of them, what nobody could see. */
export function linesOf(tracks: [name: string, found: Found[]][], between = '\n'): string {
  const lines = tracks.map(([name, found]) => `${quoted(name, 60)}: ${found.map(({ what, is, says }) => `${what} ${is}${says && ` (${says})`}`).join('; ') || 'nothing was compared'}.`);
  const untold = [...new Set(tracks.flatMap(([, found]) => found.flatMap((one) => one.untold ?? [])))];
  return [...lines, ...(untold.length ? [`Logic's list doesn't tell ${untold.join(', or ')}.`] : [])].join(between);
}

/** Reads a track out of Logic's Event List and compares it. What keeps it from reading makes everything unknown; it doesn't throw. */
export async function notesThere(logic: { ui: Listing; clock: Clock }, home: Front, track: number, meant: Meant, time: string, busy: () => string | undefined, cancelled: AbortSignal): Promise<Found[]> {
  let shown: Listed;
  try {
    shown = await notesOn(logic, home, await lyingOn(logic.ui, home, track, time), time, busy, cancelled);
  } catch (error) {
    return [{ what: 'notes', is: 'unknown', says: reasonOf(error) }, ...kindsOf(meant.messages).map((kind) => ({ what: kind.name, is: 'unknown' as const, says: '' }))];
  }
  return compare(shown, meant, time);
}

export function compare({ track, ...rest }: Shown, meant: Meant, time: string): Found[] {
  const shown: Shown = { track: { ...track, messages: track.messages.filter((message) => !isPlaceholder(message)) }, ...rest };
  const kinds = [...new Map([...kindsOf(meant.messages), ...kindsOf(shown.track.messages.filter((one) => !rest.mute?.includes(one)))].map((kind) => [kind.name, kind])).values()];
  // What was neither meant nor read must not go unsaid either.
  const more = Object.entries(rest.others).filter(([name]) => !kinds.some((kind) => !kind.known && mayBe(name, kind.button)));
  const covered = rest.hidden.filter((name) => name !== NOTES && !kinds.some(({ button }) => mayBe(name, button)));
  const found = [
    notesFound(shown, meant.notes, time), ...kinds.map((kind) => movesFound(kind, shown, meant, time)),
    ...more.map(([name, count]): Found => ({ what: quoted(name, 40), is: 'different', says: `${count} in Logic, none meant` })),
    ...covered.map((name): Found => ({ what: quoted(name, 40), is: 'unknown', says: hiddenBy([name]) })),
  ];
  // Then what is missing is still there, and drawing the region longer brings it back.
  const { beyond } = rest, short = beyond && found.some(({ is }) => is === 'different');
  return short ? [...found, { what: 'region', is: 'different', says: `${beyond === 1 ? '1 event lies' : `${beyond} events lie`} beyond its borders, where Logic doesn't play ${beyond === 1 ? 'it' : 'them'}` }] : found;
}

/** The buttons above the Event List that show or hide its kinds [measured]. */
const NOTES = 'Notes';
const BUTTONS = [NOTES, 'Controller', 'Pitch Bend', 'Aftertouch', 'Poly Aftertouch', 'Progr. Change', 'Syst. Exclusive'];
/** Whether events that the list calls so may be of the kind with this button. A name that we don't know may be anything. */
const mayBe = (name: string, button: string) => name === button || !BUTTONS.includes(name);
const hiddenBy = (names: string[]) => `somebody has hidden ${names.map((one) => quoted(one, 40)).join(', ')} in Logic's Event List`;

interface Pair { meant: Note; shown: Note }

function notesFound({ track, hidden, untold, mute = [] }: Shown, meant: Note[], time: string): Found {
  const covered = hidden.filter((name) => mayBe(name, NOTES));
  if (covered.length) return { what: 'notes', is: 'unknown', says: hiddenBy(covered) };
  const found = notesLike(track.notes, meant, mute, time);
  return track.notes.length && untold.length ? { ...found, untold } : found;
}

function notesLike(shown: Note[], meant: Note[], mute: (Note | Message)[], time: string): Found {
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
      mute.includes(s) && 'muted',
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
  return { what, is: 'different', says: [moved, `${wrong.length} ${wrong.length === 1 ? 'difference' : 'differences'} in ${many(meant.length)}: ${firstOf(wrong, time)}`].filter(Boolean).join(', ') };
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
  /** The button above the Event List that shows or hides it. */
  button: string;
  /** What holds as long as nothing was sent. */
  rest?: number;
  /** The Event List tells its values in a way we know. */
  known?: true;
  /** Several messages that only mean something together. */
  together?: true;
}

const WHEEL: Kind = { name: 'pitch wheel', button: 'Pitch Bend', is: ([status]) => status === 0xe0, value: ([, low = 0, high = 0]) => low + high * 128 - 8192, rest: 0 };
/** How far the pitch wheel goes, and the like. */
const SETTINGS: Kind = { name: 'settings of the instrument', button: 'Controller', is: (bytes) => isSetting({ at: 0, bytes }), value: ([, , value = 0]) => value, known: true, together: true };
const NAMES: Record<number, [name: string, rest?: number]> = { 1: ['modulation', 0], 7: ['volume (controller 7)'], 10: ['pan (controller 10)'], 11: ['expression', 127], 64: ['pedal', 0] };

const OTHERS: Record<number, [name: string, button: string]> = { 0xa0: ['aftertouch for single notes', 'Poly Aftertouch'], 0xc0: ['program change', 'Progr. Change'], 0xd0: ['aftertouch', 'Aftertouch'] };

function kindsOf(messages: Message[]): Kind[] {
  const kinds = new Map<string, Kind>();
  for (const message of messages) {
    const { bytes: [status = 0, number = 0] } = message;
    if (status === 0xe0) kinds.set(WHEEL.name, WHEEL);
    else if (isSetting(message)) kinds.set(SETTINGS.name, SETTINGS);
    else if (status === 0xb0) {
      const [name, rest] = NAMES[number] ?? [`controller ${number}`];
      kinds.set(name, { name, button: 'Controller', rest, known: true, is: ([kind, which]) => kind === 0xb0 && which === number, value: ([, , value = 0]) => value });
    } else {
      const [name, button] = OTHERS[status] ?? ['other data', 'Syst. Exclusive'];
      kinds.set(name, { name, button, is: ([kind]) => kind === status, value: ([, a = 0, b = 0]) => a + b * 128 });
    }
  }
  return [...kinds.values()];
}

/**
 * Compares what holds from each change to the next, from the first note on: whether a value was sent twice, or when before that, makes
 * no difference. If some of it can't be seen, nothing is the same, and only a value that Logic's list does show can be a wrong one.
 */
function movesFound(kind: Kind, { track, others, hidden, mute = [] }: Shown, meant: Meant, time: string): Found {
  const what = kind.name;
  const [all, wanted] = [track.messages, meant.messages].map((list) => list.filter(({ bytes }) => kind.is(bytes)).sort((a, b) => a.at - b.at)) as [Message[], Message[]];
  const there = all.filter((one) => !mute.includes(one)); // Logic doesn't play the others
  const different = (says: string): Found => ({ what, is: 'different', says: [says, all.length > there.length ? `${all.length - there.length} muted` : '', unseen].filter(Boolean).join('; ') });
  const covered = hidden.filter((name) => mayBe(name, kind.button));
  const unread = kind.known ? 0 : Object.entries(others).reduce((sum, [name, count]) => sum + (mayBe(name, kind.button) ? count : 0), 0);
  const unseen = covered.length ? hiddenBy(covered) : unread ? `Logic's list has ${unread} ${unread === 1 ? 'event' : 'events'} that can't be read yet, ${wanted.length} meant` : '';
  if (unseen && (!there.length || kind.together)) return { what, is: 'unknown', says: unseen };
  if (!there.length && !kind.known) return different(`none in Logic, ${wanted.length} meant`);
  if (kind.together) {
    // Logic's list may show what was sent at the same tick in another order [guess], so the order isn't compared.
    const [sent, asked] = [there, wanted].map((list) => list.map(({ bytes: [, number, value] }) => `${number} ${value}`).sort().join());
    if (sent === asked) return { what, is: 'the same', says: `${wanted.length}` };
    return different(there.length === wanted.length ? `${there.length}, but not those that were meant` : `${there.length} in Logic, ${wanted.length} meant`);
  }
  const at = (list: Message[], tick: number) => {
    const last = list.filter((one) => one.at <= tick).at(-1);
    return last ? kind.value(last.bytes) : kind.rest;
  };
  const begins = [...track.notes, ...meant.notes].reduce((first, { start }) => Math.min(first, start), Infinity);
  const places = [...new Set([...there, ...wanted].map((one) => (begins < Infinity ? Math.max(one.at, begins) : one.at)))].sort((a, b) => a - b);
  const wrong: { at: number; says: string }[] = [];
  let before = '';
  for (const tick of places) {
    const [is, should] = [at(there, tick), at(wanted, tick)];
    const sure = !unseen || there.some((one) => one.at === tick);
    const now = is === should || !sure ? '' : `${is ?? 'nothing'}, not ${should ?? 'anything'}`;
    if (now && now !== before) wrong.push({ at: tick, says: now });
    before = now;
  }
  if (wrong.length) return different(`in ${wrong.length} ${wrong.length === 1 ? 'place' : 'places'}: ${firstOf(wrong, time)}`);
  return unseen ? { what, is: 'unknown', says: unseen } : { what, is: 'the same', says: `${wanted.length}` };
}

/**
 * Compares a line that was on the track already with the one that was meant.
 * One that logic_automate has just drawn doesn't need this: it looks at its own.
 * `thing` is what moves, as theKnob() or onTheStrip() finds it, and `read` tells
 * where Logic shows it with the playhead at this tick of the song.
 */
export async function lineThere(lane: Lane, time: string, thing: Pick<Mover, 'scale' | 'room'>, read: (tick: number) => Promise<Seen | undefined>): Promise<Found> {
  const what = quoted(lane.knob, 60), { scale } = thing;
  const unknown = (...why: string[]): Found => ({ what, is: 'unknown', says: why.filter(Boolean).join('; ') });
  let points: [at: number, value: number][];
  try {
    const say = wordsOf(lane);
    points = lane.points.map(([at, value]) => [at, scale.read(say(value))]); // "120 ms" may be 0.12 there
  } catch (error) {
    return unknown(reasonOf(error));
  }
  const heights = points.map(([, value]) => value).filter(Number.isFinite);
  const span = heights.length ? Math.max(...heights) - Math.min(...heights) : 0;
  const wrong: { at: number; says: string }[] = [];
  const places = placesOf(points, lane.on !== 'strip'); // a fader's line isn't straight in dB
  let straight = '';
  for (const { at, value, bent } of places) {
    let seen: Seen | undefined, why = `Logic doesn't show it at ${placeOf(at, time)}`;
    try {
      seen = await read(at);
    } catch (error) {
      why = reasonOf(error);
    }
    if (!seen) return unknown(wrong.length ? firstOf(wrong, time) : '', why);
    const most = Math.max(seen.within, thing.room(value, span));
    if (bent !== undefined && Math.abs(bent - value) > 2 * most) {
      if (Math.abs(seen.value - bent) < Math.abs(seen.value - value)) {
        wrong.push({ at, says: `${scale.say(seen.value)}, not ${scale.say(value)}: Logic bends the line between its points` });
        continue;
      }
      straight = ', and straight between them';
    }
    if (!near(seen.value, value, most)) wrong.push({ at, says: `${scale.say(seen.value)}, not ${scale.say(value)}` });
  }
  if (wrong.length) return { what, is: 'different', says: `in ${wrong.length} of ${places.length} places: ${firstOf(wrong, time)}` };
  return { what, is: 'the same', says: `at ${places.length} ${places.length === 1 ? 'place' : 'places'}${straight}` };
}

/**
 * Where to look: at bar 1, at each point, and with `between` in the middle of
 * one ramp. That is the one where a line that is straight in octaves, and not
 * in Hz, would be furthest off, or else the longest. `bent`: what such a line
 * would have there.
 */
export function placesOf(points: Lane['points'], between = true): { at: number; value: number; bent?: number }[] {
  const all: { at: number; value: number; bent?: number }[] = points.map(([at, value]) => ({ at, value }));
  if (all[0] && all[0].at > 0) all.unshift({ at: 0, value: all[0].value }); // it stands there from the beginning
  const ramps = !between ? [] : points.slice(1).flatMap(([to, end], i) => {
    const [from, begin] = points[i]!;
    if (end === begin || to - from < 2 || !Number.isFinite(begin) || !Number.isFinite(end)) return [];
    const at = Math.round((from + to) / 2);
    const value = begin + ((end - begin) * (at - from)) / (to - from);
    const bent = begin * end > 0 ? Math.sign(begin) * Math.sqrt(begin * end) : undefined;
    return [{ at, value, long: to - from, bent, off: bent === undefined ? 0 : Math.abs(bent / value - 1) }];
  });
  const [best] = ramps.sort((a, b) => b.off - a.off || b.long - a.long);
  if (best) all.push({ at: best.at, value: best.value, bent: best.bent });
  return all.sort((a, b) => a.at - b.at);
}

/**
 * Compares the knobs that a plug-in's window lists with what each should show,
 * both in the plug-in's own words. A knob that isn't in a list which can be read
 * to its end is one that this plug-in doesn't have. That may matter or not, so
 * those are named.
 */
export function soundFound(shown: { knobs: { name: string; shows?: string }[]; missing: number } | string, meant: Record<string, string> | undefined): Found {
  const what = 'sound';
  if (typeof shown === 'string') return { what, is: 'unknown', says: shown.replace(/\.$/, '') };
  if (!meant) return { what, is: 'unknown', says: 'nobody has said what its knobs should show' };
  const [wrong, unseen, lacks]: [string[], string[], string[]] = [[], [], []];
  for (const [name, should] of Object.entries(meant)) {
    const found = shown.knobs.filter((knob) => knob.name === name);
    if (!found.length && !shown.missing && shown.knobs.length) lacks.push(name);
    else if (found.length !== 1 || found[0]!.shows === undefined) unseen.push(name);
    else if (found[0]!.shows.trim() !== should.trim()) wrong.push(`${quoted(name, 40)} shows ${quoted(found[0]!.shows, 40)}, not ${quoted(should, 40)}`);
  }
  const all = Object.keys(meant).length;
  const lost = unseen.length ? `${unseen.length} of ${all} knobs can't be read, first ${quoted(unseen[0]!, 40)}` : '';
  const without = lacks.length ? `it doesn't have ${lacks.length} that Patina names: ${some(lacks.map((name) => quoted(name, 40)), MANY)}` : '';
  const right = all - wrong.length - unseen.length - lacks.length;
  if (wrong.length) return { what, is: 'different', says: [`${wrong.length} of ${all} knobs: ${some(wrong)}`, lost, without].filter(Boolean).join('; ') };
  if (lost || !right) return { what, is: 'unknown', says: [`${right} knobs are right`, lost, without].filter(Boolean).join('; ') };
  return without ? { what, is: 'the same as far as this plug-in goes', says: `${right} knobs; ${without}` } : { what, is: 'the same', says: `${right} knobs` };
}

const ticks = (n: number) => `${n} ${n === 1 ? 'tick' : 'ticks'}`;
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const some = (list: string[], few = FEW) => [...list.slice(0, few), ...(list.length > few ? [`and ${list.length - few} more`] : [])].join(', ');
const firstOf = (wrong: { at: number; says: string }[], time: string) => some([...wrong].sort((a, b) => a.at - b.at).map(({ at, says }) => `${placeOf(at, time)} ${says}`));

/** "bar 2 beat 3.5". A tick or two beside a beat is said as such, because a line jumps there. */
export function placeOf(tick: number, time: string): string {
  const { beats, bar } = meter(time);
  const beat = (((tick % bar) + bar) % bar) / (bar / beats) + 1, rounded = Number(beat.toFixed(2));
  const beside = rounded === beat || !Number.isInteger(rounded) ? '' : beat < rounded ? 'just before ' : 'just after ';
  const next = rounded >= beats + 1, number = Math.floor(tick / bar) + 1 + (next ? 1 : 0), inBar = next ? 1 : rounded;
  return `${beside}bar ${number}${inBar === 1 ? '' : ` beat ${inBar}`}`;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
