/**
 * The way back: notes and curves as the text that parsePart takes.
 * What it can't say is named, never left out in silence.
 */
import { BEND, LIFT, messagesOf, RANGES, STEP } from './curves.js';
import type { Curve, Note, Part, Point, Shape } from './logic.js';
import type { Message, MidiTrack } from './midiread.js';
import { byTime, chordName, DRUMS, meter, parsePart, pitchName, ROLL, VELOCITY } from './notes.js';

/** The finest cells we write: so many to a beat. */
const FINE = 24;

export interface Style {
  /** A line for each pitch, for drums. */
  lanes?: boolean;
  /** Bb instead of A#, or never. If this isn't said, the notes tell their key. */
  flats?: boolean;
}

/** Notes and messages as a MIDI file has them, for some bars, in ticks from the first of them. */
export interface Heard extends Pick<Part, 'from' | 'bars' | 'time' | 'notes'> {
  messages: Told[];
  /** Notes of earlier bars that still sound in these. They aren't among `notes`. */
  before?: Note[];
  /** How many other notes the first bar has, if it is only there for one that comes early. */
  others?: number;
  /** Where the bars begin that were asked for: later than 0 if there is such a bar. */
  asked?: number;
}

/** `before`: it was sent earlier, and still holds. */
interface Told extends Message { before?: true }

/**
 * Some bars of a track, in ticks from the first of them, which begins at tick
 * `start`. A note belongs to the bar where a person would write it: played a
 * little before the bar line, it is the next bar's. Then the part begins with
 * a silent bar, because nothing can come before its beginning.
 */
export function heardIn({ notes, messages }: Pick<MidiTrack, 'notes' | 'messages'>, start: number, { from, bars, time }: Pick<Part, 'from' | 'bars' | 'time'>): Heard {
  const { bar } = meter(time);
  const over = bars * bar;
  const all = notes.map((n) => ({ ...n, start: n.start - start }));
  const mine = all.filter((n) => home(n.start) >= 0 && home(n.start) < over && n.start > -bar);
  const room = from > 1 && mine.some((n) => n.start < 0) ? 1 : 0;
  /** What a controller was at before is where it begins. */
  const before = new Map<string, Told>();
  for (const m of messages) if (m.at < start - room * bar) before.set(String(m.bytes[0] === 0xb0 ? m.bytes.slice(0, 2) : m.bytes[0]), { ...m, at: 0, before: true });
  const during = messages.filter(({ at }) => at >= start - room * bar && at < start + over).map((m) => ({ ...m, at: m.at - start + room * bar }));
  return {
    from: from - room, bars: bars + room, time,
    notes: mine.map((n) => ({ ...n, start: Math.max(0, n.start + room * bar) })),
    messages: [...before.values(), ...during],
    before: all.filter((n) => home(n.start) < 0 && n.start + n.length > 0).map((n) => ({ ...n, start: n.start + room * bar })),
    asked: room * bar,
    others: room ? all.filter((n) => home(n.start) < 0 && home(n.start) >= -bar).length : 0,
  };
}

export interface Read {
  text: string;
  /** Curves that are only nearly so. */
  about: string[];
  /** What the text can't say, in words. */
  left: string[];
  /** Notes that were put on the beat, and notes that sounded into the next one of their pitch and end there now. */
  moved: number;
  cut: number;
  /** By how many ticks at most they were moved. */
  off: number;
}

/**
 * What was played, as text. With `near`, notes that are so many ticks or less
 * beside a cell go onto it: what is played in live never comes to the tick.
 * What is further off was meant that way, and stays.
 */
export function textOf(heard: Heard, style: Style = {}, near = 0): Read {
  const { from, bars, time } = heard;
  const frame = { from, bars, time };
  const late = lateness(heard, near);
  const early = late ? heard.notes.map((n) => ({ ...n, start: Math.max(0, n.start - late) })) : heard.notes;
  const messages = late ? heard.messages.map((m) => ({ ...m, at: Math.max(0, m.at - late) })) : heard.messages;
  const { curves, about, left } = curvesOf(messages, frame);
  const look = { lanes: style.lanes ?? drums(early), flats: style.flats };
  const { notes, moved, cut, twice, off } = tidy(early, near, look.lanes);
  const part = { ...frame, notes, ...(curves.length && { curves }) };
  const swings = swung(part, early, look, late, near);
  const text = swings?.text ?? printPart(part, look, late);
  return { text, about, left: [...ringing(heard, look, near), ...(twice ? [`${twice === 1 ? 'one note that was' : `${twice} notes that were`} there twice at the same moment: the louder one is in the text`] : []), ...left], moved, cut, off: swings?.off ?? off };
}

/** What sounds here and isn't in the text, because it belongs to the bars before. */
function ringing({ from, time, notes, before = [], others = 0, asked = 0 }: Heard, { flats }: Style, near: number): string[] {
  const { beats, bar } = meter(time);
  const flat = flatsOf([...before, ...notes], flats);
  const until = new Map<string, string[]>();
  for (const n of [...before].sort((a, b) => a.start + a.length - b.start - b.length || a.pitch - b.pitch)) {
    const end = n.start + n.length;
    if (end <= asked + near) continue; // only just over the bar line
    const at = Math.max(60, Math.round(end / 60) * 60);
    const there = `bar ${from + Math.floor(at / bar)}${at % bar ? `, beat ${Number(((at % bar) / (bar / beats) + 1).toFixed(2))}` : ''}`;
    until.set(there, [...until.get(there) ?? [], pitchName(n.pitch, flat(n.pitch))]);
  }
  return [
    ...[...until].map(([end, names]) => `${names.join(', ')} from before, still sounding until ${end}`),
    ...(others ? [`${others === 1 ? 'one other note' : `${others} other notes`} in bar ${from}, which is only here because a note comes early`] : []),
  ];
}

/** The same with a line for swing, if there is one and it says exactly this, and by how many ticks at most it moves a note. */
function swung(part: Part, played: Note[], style: Style, behind: number, near: number): { text: string; off: number } | undefined {
  // A rolled chord swings as a whole.
  const later = new Map(style.lanes ? [] : rollsOf(played, near).flatMap(({ notes, step }) => notes.slice(1).map((n, i) => [n, { first: notes[0]!, after: (i + 1) * step }] as const)));
  for (const step of [240, 480]) {
    const pair = 2 * step;
    const offbeats = played.filter((n) => !later.has(n) && n.start % pair > step - 20 && n.start % pair <= 1.5 * step + near);
    const second = offbeats.map(({ start }) => start % pair).sort((a, b) => a - b);
    const late = second[Math.floor(second.length / 2)];
    // One late chord is no swing.
    if (new Set(offbeats.map(({ start }) => Math.floor(start / pair))).size < 2 || late === undefined || late <= step + near || second.some((one) => Math.abs(one - late) > near)) continue;
    const percent = [0, 1, 2].map((digits) => Number(((late / pair) * 100).toFixed(digits))).find((p) => Math.abs(Math.round((p / 100) * pair) - late) <= near);
    if (percent === undefined || percent > 75) continue;
    const share = percent / 100;
    /** Where it would be without the swing. */
    const straight = (tick: number) => {
      const inPair = tick % pair;
      return tick - inPair + (inPair <= pair * share ? inPair / (2 * share) : step + (inPair - pair * share) / (2 * (1 - share)));
    };
    const settle = (tick: number) => (Math.abs(home(straight(tick)) - straight(tick)) <= Math.max(near, 1) ? home(straight(tick)) : straight(tick));
    const notes = played.map((n) => {
      const { first = n, after = 0 } = later.get(n) ?? {};
      const start = settle(first.start) + after;
      return { ...n, start, length: settle(n.start + n.length) - start };
    });
    if (!notes.every(({ start, length }) => Number.isInteger(start) && Number.isInteger(length) && length > 0)) continue;
    const text = printPart({ ...part, notes: notes.sort(byTime) }, style, behind, `swing ${percent} 1/${3840 / step}`);
    const back = readBack(text);
    const goal = [...played].sort(byTime).map((n) => ({ ...n, start: n.start + behind }));
    const at = (one: number, other: number) => Math.abs(one - other) <= near;
    const found = goal.map((n) => back?.notes.find((b) => b.pitch === n.pitch && b.velocity === n.velocity && at(b.start, n.start) && at(b.start + b.length, n.start + n.length)));
    const same = back?.notes.length === goal.length && found.every((b) => b);
    const off = Math.max(0, ...goal.flatMap((n, i) => { const b = found[i]; return b ? [Math.abs(b.start - n.start), Math.abs(b.start + b.length - n.start - n.length)] : []; }));
    // Curves swing with the notes. That is undone only for notes, so with a curve that it touches there is no such line.
    const sent = (one: Part) => messagesOf(one).map(({ at, bytes }) => `${at} ${bytes}`).join();
    if (same && (part.curves ? behind === 0 && sent(back) === sent(part) : true)) return { text, off };
  }
  return undefined;
}

function readBack(text: string): Part | undefined {
  try {
    return parsePart(text);
  } catch {
    return undefined;
  }
}

/** Kick and snare or hat, and nothing that isn't a drum. */
export function drums(notes: Note[]): boolean {
  const pitches = new Set(notes.map(({ pitch }) => pitch));
  const known = new Set(Object.values(DRUMS));
  return pitches.has(DRUMS.kick!) && (pitches.has(DRUMS.snare!) || pitches.has(DRUMS.hat!)) && [...pitches].every((pitch) => known.has(pitch));
}

/** Where a person would let a note end that ends here: rather with a beat than with a sixteenth. Undefined if nothing is `near`. */
function close(at: number, near: number): number | undefined {
  return nearest(at, [[960, 0], [480, 30], [240, 60], [320, 60], [160, 130], [120, 130]], near);
}

/** Where a person would write a note that begins here: on a sixteenth, unless a triplet or a thirty-second is clearly nearer. */
export function home(at: number): number {
  return nearest(at, [[240, 0], [160, 30], [120, 40]], 120)!; // a sixteenth is never further away than that
}

/** The nearest cell, where a kind of cell may have to be so much nearer than the others. */
function nearest(at: number, cells: Array<[length: number, handicap: number]>, near: number): number | undefined {
  const ways = cells.map(([length, handicap]) => {
    const there = Math.round(at / length) * length;
    return { there, off: Math.abs(there - at), handicap };
  });
  return ways.filter(({ off }) => off <= near).sort((a, b) => a.off + a.handicap - b.off - b.handicap)[0]?.there;
}

/** A part as text. parsePart makes the same notes of it, to the tick, and the same curves if their points are on its cells. With `late`, all of it is that much earlier than it should sound. */
export function printPart(part: Part, style: Style = {}, late = 0, ...settings: string[]): string {
  const usual = usualIn(part.notes, style);
  const lines = [...noteLines(part, style, usual), ...(part.curves ?? []).flatMap((curve) => curveLines(curve, part))];
  return [
    ...(part.time === '4/4' ? [] : [`time ${part.time}`]),
    ...(usual === VELOCITY ? [] : [`vel ${usual}`]),
    ...(late === 0 ? [] : [`late ${late}`]),
    ...settings,
    ...lines,
  ].join('\n');
}

/** The velocity to write once for all. Drums have theirs line by line: only if all lines agree. */
function usualIn(notes: Note[], { lanes }: Style): number {
  const lines = new Map<number, number[]>();
  for (const { pitch, velocity } of notes) lines.set(lanes ? pitch : 0, [...lines.get(lanes ? pitch : 0) ?? [], velocity]);
  const each = new Set([...lines.values()].map(mostCommon));
  return each.size === 1 ? [...each][0]! : VELOCITY;
}

/** The major keys by their first note, those with the fewest signs first. */
const KEYS = [0, 7, 5, 2, 10, 9, 3, 4, 8, 11, 1, 6];
/**
 * Which black keys a person would write with a b: as in the key that has the
 * most of these notes. Another one is written so that it is near the notes
 * `beside` it, in fifths: in D major Bb with G and D, but A# with F# and C#.
 * A chord goes by its own notes. With none, a minor third and a seventh are flat and the rest sharp, like the
 * G# in A minor, which is only half a stranger there.
 */
function flatsOf(notes: Note[], flats?: boolean): (pitch: number, beside?: Note[]) => boolean {
  if (flats !== undefined) return () => flats;
  const inKey = (key: number, pitch: number) => [0, 2, 4, 5, 7, 9, 11].includes((pitch - key + 12) % 12);
  const strange = KEYS.map((key) => notes.reduce((sum, { pitch }) => sum + (inKey(key, pitch) ? 0 : (pitch - key + 12) % 12 === 8 ? 0.5 : 1), 0));
  const key = KEYS[strange.indexOf(Math.min(...strange))]!;
  /** Fifths up from the key's first note. Its own notes are -1 to 5; any other is 6 to 10 with a sharp, and 12 less with a flat. */
  const fifths = (pitch: number) => ((((pitch - key + 12) % 12) * 7 + 1) % 12) - 1;
  return (pitch, beside = []) => {
    if (inKey(key, pitch)) return [5, 10, 3, 8, 1].includes(key);
    const own = [...new Set(beside.filter((n) => inKey(key, n.pitch)).map((n) => fifths(n.pitch)))];
    const middle = own.length ? own.reduce((sum, one) => sum + one, 0) / own.length : 2;
    // Whichever is nearer. The leading note of the minor key needs more than that to be flat.
    return middle < (fifths(pitch) === 8 ? 1 : fifths(pitch) - 6);
  };
}

/** By how much every note is behind the sixteenths, if that is the same for all, or nearly. */
function lateness({ notes: all, bars, time }: Heard, near: number): number {
  const later = new Set(rollsOf(all, near).flatMap(({ notes }) => notes.slice(1)));
  const notes = all.filter((n) => !later.has(n));
  const off = ({ start }: Note) => start - Math.round(start / 240) * 240;
  const late = [...notes].map(off).sort((a, b) => a - b)[Math.floor(notes.length / 2)] ?? 0;
  const same = notes.length > 1 && Math.abs(late) > near && Math.abs(late) < 80 && notes.every((n) => Math.abs(off(n) - late) <= near && n.start - late < bars * meter(time).bar);
  return same ? late : 0;
}

/** How many cells a bar can have, from the fewest. */
function gridsOf(beats: number): number[] {
  return [1, 2, 3, 4, 5, 6, 7].filter((n) => n < beats && beats % n === 0).concat([1, 2, 3, 4, 6, 8, 12, FINE].map((k) => k * beats));
}

/** From note to note in a rolled chord, in ticks: less is a slip of the fingers, more is a tune. */
const ROLLS = { least: 15, most: 120 };
/** Two notes are sooner a late one than a roll. */
const TWO = 25;

/** Rolled chords: three notes or more, one after the other upwards or downwards in even steps, that end together. Each may be `near` ticks off that. */
function rollsOf(notes: Note[], near: number): { notes: Note[]; step: number }[] {
  const loose = Math.min(near, 40);
  const uneven = (step: number) => Math.min(loose, step / 2);
  const used = new Set<Note>();
  const sorted = [...notes].sort(byTime);
  return sorted.flatMap((first, i) => {
    if (used.has(first)) return [];
    const chord = [first];
    for (const n of sorted.slice(i + 1)) {
      const last = chord.at(-1)!;
      if (n.start - last.start > ROLLS.most + loose) break;
      if (used.has(n) || n.start === last.start || Math.abs(n.start + n.length - first.start - first.length) > loose) continue;
      if (chord.length > 1 && Math.sign(n.pitch - last.pitch) !== Math.sign(last.pitch - chord.at(-2)!.pitch)) break;
      chord.push(n);
    }
    const step = Math.round((chord.at(-1)!.start - first.start) / (chord.length - 1));
    if (chord.length < 3 || step < ROLLS.least || step > ROLLS.most || chord.some((n, k) => Math.abs(n.start - first.start - k * step) > uneven(step) || first.start + k * step >= first.start + first.length)) return [];
    for (const n of chord) used.add(n);
    return [{ notes: chord, step }];
  });
}

/** Notes that end together and begin at once, or nearly: what stands inside one ( ). In order of time. */
function chordsIn(notes: Note[]): Note[][] {
  const ends = new Map<number, Note[]>();
  for (const n of [...notes].sort(byTime)) ends.set(n.start + n.length, [...ends.get(n.start + n.length) ?? [], n]);
  const chords: Note[][] = [];
  for (const list of ends.values()) {
    for (let rest = list; rest.length;) {
      const upTo = (gap: number) => {
        const cut = rest.findIndex((n, i) => i > 0 && n.start - rest[i - 1]!.start > gap);
        return rest.slice(0, cut < 0 ? rest.length : cut);
      };
      const wide = upTo(ROLLS.most);
      const chord = stepOf(wide) ? wide : upTo(ROLLS.most - 1); // a thirty-second is a note of its own
      chords.push(chord);
      rest = rest.slice(chord.length);
    }
  }
  return chords.sort((a, b) => byTime(a[0]!, b[0]!));
}

/** From note to note, if that is always the same and long enough for a rolled chord. */
function stepOf(chord: Note[]): number | undefined {
  const step = (chord[1]?.start ?? 0) - chord[0]!.start;
  return step >= (chord.length > 2 ? ROLLS.least : TWO) && (chord.length > 2 || step < ROLLS.most) && chord.every((n, i) => n.start === chord[0]!.start + i * step) ? step : undefined;
}

/** A chord or note on its way to text. */
interface Shown {
  notes: Note[];
  start: number;
  length: number;
  /** In the finest cells. */
  cell: number;
  /** The cell where it ends, if that is a place `_` can reach. */
  until?: number;
}

function noteLines(part: Part, style: Style, usual: number): string[] {
  const { beats, bar } = meter(part.time);
  const fine = bar / beats / FINE;
  const wide = FINE * beats;
  const grids = gridsOf(beats);
  const flat = flatsOf(part.notes, style.flats);

  const groups = (style.lanes ? [...part.notes].sort(byTime).map((n) => [n]) : chordsIn(part.notes)).map((notes): Shown => {
    const { start, length } = notes[0]!;
    const cell = Math.min(Math.round(home(start) / fine), part.bars * wide - 1);
    const end = cell + length / fine;
    const reachable = (end % 3 === 0 || end % 4 === 0) && end <= part.bars * wide;
    return { notes, start, length, cell, until: reachable ? end : undefined };
  });

  // Notes that sound at different times over each other go on separate lines.
  const voices = new Map<string, Array<{ end: number; bars: Map<number, Shown[]> }>>();
  for (const g of groups) {
    const name = style.lanes ? laneName(g.notes[0]!.pitch, flat(g.notes[0]!.pitch)) : '';
    const lines = voices.get(name) ?? [];
    voices.set(name, lines);
    let line = lines.find((l) => l.end <= g.cell);
    if (!line) lines.push(line = { end: 0, bars: new Map() });
    line.end = g.until ?? g.cell + 1;
    for (let b = Math.floor(g.cell / wide); b * wide < line.end; b++) line.bars.set(b, [...(line.bars.get(b) ?? []), g]);
  }

  const barOf = (g: Shown) => Math.floor(g.cell / wide);
  const beside = new Map<number, Note[]>();
  for (const g of groups) beside.set(barOf(g), [...beside.get(barOf(g)) ?? [], ...g.notes]);
  /** By the key of four bars before and after, for a song may change its key. */
  const flats = new Map([...beside.keys()].map((b) => [b, flatsOf([...beside].flatMap(([other, notes]) => (Math.abs(other - b) <= 4 ? notes : [])), style.flats)]));

  const word = (g: Shown): string => {
    const flatHere = (pitch: number) => flats.get(barOf(g))!(pitch, g.notes.length > 2 ? g.notes : beside.get(barOf(g)));
    const same = g.notes.every((n) => n.velocity === g.notes[0]!.velocity);
    const vel = (v: number): string => (v === usual ? '' : `:${v}`);
    if (style.lanes) return `x${vel(g.notes[0]!.velocity)}`;
    const together = g.notes.every((n) => n.start === g.start);
    const chord = same && (together || stepOf(g.notes)) ? chordName(g.notes.map((n) => n.pitch), flatHere) : undefined;
    if (chord) return `{${chord}}${vel(g.notes[0]!.velocity)}`;
    const after = (n: Note): string => (n.start > g.start && !stepOf(g.notes) ? `+${n.start - g.start}` : '');
    const names = g.notes.map((n) => pitchName(n.pitch, flatHere(n.pitch)) + (same ? '' : vel(n.velocity)) + after(n));
    return (names.length > 1 ? `(${names.join(' ')})` : names[0]!) + (same ? vel(g.notes[0]!.velocity) : '');
  };

  /** One bar of one line on a grid of n cells, or nothing if it can't be written on that grid. */
  const draw = (b: number, shown: Shown[], n: number): { text: string; cost: number } | undefined => {
    const size = bar / n;
    const cells: Array<string | undefined> = Array(n).fill(undefined);
    let cost = 0;
    for (const g of shown) {
      const here = Math.floor(g.cell / wide) === b;
      const over = g.until !== undefined && g.until > (b + 1) * wide;
      const k = here ? (g.cell - b * wide) * fine / size : 0;
      if (!Number.isInteger(k)) return undefined;
      let to = k + 1;
      if (here) {
        const late = g.start - g.cell * fine;
        const end = k + g.length / size;
        let mark = '';
        if (over) to = n;
        else if (g.until !== undefined && Number.isInteger(end)) to = end;
        else if (g.length === Math.floor(size / 2)) mark = "'";
        else mark = `=${g.length}`;
        if (cells[k] !== undefined) return undefined;
        const step = stepOf(g.notes);
        const roll = step ? `~${step === ROLL ? '' : step}` : '';
        cells[k] = `${word(g)}${mark}${roll}${late > 0 ? '+' : ''}${late || ''}`;
        cost += (late ? 8 : 0) + (mark ? 5 : 0);
      } else {
        to = over ? n : (g.until! - b * wide) * fine / size;
        if (!Number.isInteger(to)) return undefined;
      }
      for (let c = here ? k + 1 : 0; c < to; c++) {
        if (cells[c] !== undefined) return undefined;
        cells[c] = '_';
      }
    }
    const text = cells.map((c) => c ?? '.').join(' ');
    return { text, cost: cost + text.length };
  };

  if (!voices.size) voices.set('', []);
  const played = new Set([...voices.values()].flatMap((lines) => lines.flatMap((l) => [...l.bars.keys()])));
  /** Drums always in the same order, whoever begins. */
  const place = (name: string) => (Object.keys(DRUMS).indexOf(name) + 1 || 99);
  return [...voices].sort(([a], [b]) => place(a) - place(b)).flatMap(([name, lines], i) => ranges(part, name, Array.from({ length: part.bars }, (_, b) => {
    // Its lines from the first to the last that has something in it.
    const used = lines.map((l) => l.bars.has(b)).lastIndexOf(true);
    if (used < 0) return played.has(b) || i > 0 ? [] : ['.']; // one line says that a bar is silent
    return lines.slice(0, used + 1).map((l) => {
      const ways = grids.flatMap((n) => draw(b, l.bars.get(b) ?? [], n) ?? []);
      return ways.reduce((x, y) => (y.cost < x.cost ? y : x)).text;
    });
  })));
}

/** The bars with their numbers. A pattern of 1, 2 or 4 bars that repeats is written once, and a bar without any text is left out. `alone`: the last bar must not depend on others in its line. */
function ranges(part: Part, name: string, drawn: string[][], alone = false): string[] {
  const out: string[] = [];
  const same = drawn.map((texts) => texts.join('|'));
  for (let b = 0; b < drawn.length;) {
    if (!drawn[b]!.length) {
      b++;
      continue;
    }
    let [span, times] = [1, 1];
    for (const p of [1, 2, 4]) {
      if (drawn.slice(b, b + p).some((texts) => !texts.length)) break;
      const end = drawn.length - (alone && p > 1 ? 1 : 0);
      let t = 1;
      while (b + (t + 1) * p <= end && same.slice(b, b + p).every((x, i) => x === same[b + t * p + i])) t++;
      if (t > 1 && t * p > span * times) [span, times] = [p, t];
    }
    const pattern = drawn.slice(b, b + span);
    const range = `${part.from + b}${span * times > 1 ? `-${part.from + b + span * times - 1}` : ''}${name && ` ${name}`}`;
    for (let i = 0; i < Math.max(...pattern.map((texts) => texts.length)); i++) {
      out.push(`${range} | ${pattern.map((texts) => texts[i] ?? '.').join(' | ')} |`);
    }
    b += span * times;
  }
  return out;
}

/** A curve's own lines. Points between the finest cells go to the nearest one. */
function curveLines({ shape, points }: Curve, part: Part): string[] {
  const { beats, bar } = meter(part.time);
  const fine = bar / beats / FINE;
  const wide = FINE * beats;
  const total = part.bars * wide;
  const { rest } = RANGES[shape];

  /** What each of the finest cells is: a number begins there, stays, or moves. */
  const row: Array<{ says?: string; value: number; moves: boolean }> = [];
  /** A pedal that is lifted and pressed again at once: one word, where it is lifted. */
  const anew = (p: Point | undefined, i: number) => shape === 'pedal' && p?.value === 0 && points[i - 1]?.value === 127 && points[i + 1]?.value === 127 && points[i + 1]!.at - p.at <= LIFT;
  const pressed = points.flatMap((p, i) => (anew(p, i) ? [] : anew(points[i - 1], i - 1) ? [{ ...p, at: points[i - 1]!.at }] : [p]));
  for (const [i, { at, value, glides }] of pressed.entries()) {
    const c = i === 0 ? 0 : Math.round(at / fine);
    if (c >= total) break;
    const next = pressed[i + 1] ? Math.min(total, Math.round(pressed[i + 1]!.at / fine)) : total;
    const before = row[c - 1];
    row.length = c;
    const goesOn = before && !before.moves && before.value === value && shape !== 'pedal';
    for (let k = c; k < next; k++) row.push({ value, moves: glides });
    if (!goesOn && row[c]) row[c].says = wordOf(shape, value);
  }
  const lands = pressed.at(-1);

  const drawn: string[][] = Array.from({ length: part.bars }, (_, b) => {
    const here = row.slice(b * wide, (b + 1) * wide);
    const next = row[(b + 1) * wide];
    const needed = row[b * wide - 1]?.moves || (next?.moves && next.says === undefined); // a glide ends or begins at its bar lines
    if (!needed && here.every(({ value, moves }) => !moves && value === rest)) return [];
    for (const n of gridsOf(beats)) {
      const size = wide / n;
      const cells = Array.from({ length: n }, (_, k) => {
        const first = here[k * size]!;
        const inside = here.slice(k * size + 1, (k + 1) * size);
        if (inside.some(({ says, moves }) => says !== undefined || moves !== first.moves)) return undefined;
        if (first.says === undefined) {
          // A bar says again what its first number is, except for a pedal: that would press it anew.
          return first.moves ? '~' : k > 0 || (shape === 'pedal' && first.value !== rest) ? '_' : wordOf(shape, first.value);
        }
        // A number needs a cell for itself. If a glide goes on from it at once, that begins a cell later.
        const crowded = first.moves && row[b * wide + (k + 1) * size]?.says !== undefined;
        return crowded && n < wide ? undefined : first.says;
      });
      if (cells.every((cell) => cell !== undefined)) return [cells.join(' ')];
    }
    throw new Error(`${shape} can't be written down`); // never: the finest cells hold everything
  });

  if (!drawn.some((texts) => texts.length)) return [`${part.from} ${shape} | ${wordOf(shape, rest)} |`];
  // At its very end a glide goes back to the first number of its line. To any other number it needs a cell.
  const cells = drawn.at(-1)![0]?.split(' ') ?? [];
  const glides = cells.at(-1) === '~';
  if (glides && lands && cells.find((cell) => cell !== '~' && cell !== '_') !== wordOf(shape, lands.value)) {
    cells[cells.length - 1] = wordOf(shape, lands.value);
    drawn[drawn.length - 1] = [cells.join(' ')];
  }
  return ranges(part, shape, drawn, glides);
}

function wordOf(shape: Shape, value: number, digits = 4): string {
  if (shape === 'pedal') return value >= 64 ? 'down' : 'up';
  return String(shape === 'bend' ? Number(value.toFixed(digits)) : Math.round(value));
}

/**
 * Notes on their cells, where those are near. Two hits of one drum in quick
 * succession, a flam, stay as they were if they would meet there. `cut`: notes
 * that sounded into the next one of their pitch, which text can't say. They end
 * there now. `twice`: notes that another one doubled. The louder one is left.
 * What was played as one chord begins and ends together, unless it goes onto
 * `lanes`, where each pitch has its own.
 */
export function tidy(notes: Note[], near: number, lanes = false): { notes: Note[]; moved: number; cut: number; twice: number; off: number } {
  let [moved, cut, off] = [0, 0, 0];
  const single = new Map<string, Note>();
  for (const n of [...notes].sort(byTime)) {
    const other = single.get(`${n.start} ${n.pitch}`);
    single.set(`${n.start} ${n.pitch}`, other ? { ...n, length: Math.max(n.length, other.length), velocity: Math.max(n.velocity, other.velocity) } : n);
  }
  const played = [...single.values()].sort(byTime);
  const stays = new Set<Note>();
  /** Where a person would write it, if that is near. */
  const placed = (at: number) => (Math.abs(home(at) - at) <= near ? home(at) : at);
  /** A rolled chord goes to its cell as a whole, in even steps, and ends together. */
  const rolled = new Map((lanes ? [] : rollsOf(played, near)).flatMap((roll) => {
    const end = Math.max(...roll.notes.map((n) => n.start + n.length));
    return roll.notes.map((n, i) => [n, { start: placed(roll.notes[0]!.start) + i * roll.step, end }] as const);
  }));
  const begin = (n: Note) => (stays.has(n) ? n.start : rolled.get(n)?.start ?? placed(n.start));
  for (let before = -1; before < stays.size;) {
    before = stays.size;
    const last = new Map<number, Note>();
    for (const n of played) {
      const one = last.get(n.pitch);
      if (one && begin(one) >= begin(n)) stays.add(one).add(n);
      last.set(n.pitch, n);
    }
  }
  const last = new Map<number, Note>();
  const loose = lanes ? 0 : Math.min(near, 40);
  const places = new Map<Note, { start: number; end: number }>();
  const begun = new Map<number, number>();
  let chord: { start: number; end: number }[] = [];
  for (const n of played) {
    const over = rolled.get(n)?.end ?? n.start + n.length;
    const own = { start: begin(n), end: close(over, near) ?? over };
    if (chord[0] && own.start - chord[0].start > loose) chord = [];
    const with_ = rolled.has(n) || stays.has(n) ? undefined : chord.find(({ start, end }) => Math.abs(start - own.start) <= loose && Math.abs(end - own.end) <= loose && start > (begun.get(n.pitch) ?? -1));
    if (!with_ && !rolled.has(n)) chord.push(own);
    places.set(n, with_ ?? own);
    begun.set(n.pitch, own.start);
  }
  const all = played.map((n) => {
    const { start, end } = places.get(n)!;
    const now = { ...n, start, length: Math.max(1, (end > start ? end : n.start + n.length) - start) };
    if (now.start !== n.start || now.length !== n.length) moved++;
    off = Math.max(off, Math.abs(now.start - n.start), Math.abs(now.start + now.length - n.start - n.length));
    const before = last.get(n.pitch);
    if (before && before.start + before.length > now.start && before.start < now.start) {
      before.length = now.start - before.start;
      cut++;
    }
    last.set(n.pitch, now);
    return now;
  });
  return { notes: all.sort(byTime), moved, cut, twice: notes.length - played.length, off };
}

/** What a shape is made of: how its messages begin, and its numbers as the messages have them. */
const SENT: Array<{ shape: Shape; is: (bytes: number[]) => boolean; cent: number }> = [
  { shape: 'expression', is: ([kind, number]) => kind === 0xb0 && number === 11, cent: 1 },
  { shape: 'mod', is: ([kind, number]) => kind === 0xb0 && number === 1, cent: 1 },
  { shape: 'pedal', is: ([kind, number]) => kind === 0xb0 && number === 64, cent: 1 },
  { shape: 'bend', is: ([kind]) => kind === 0xe0, cent: 41 }, // of a semitone
];
/** For a curve that somebody played: how far off its glides may be, in steps of the wheel or cents, and how many points of it one can read in a bar. */
const LOOSE = [1, 2, 4, 8];
const ENOUGH = 12;
/** So many ticks late a message may come if it was played in live. */
const LAG = 12;
/** And how far off it may be on average before it would be another curve. */
const OFF = { bend: 2, other: 6 }; // cents, and steps of the 127
/** Of all that are not farther off than this, the one with the fewest points is the best. */
const CLOSE = 3;

/**
 * The curves behind a part's messages, for `messages` in ticks from its first
 * bar. `about`: which of them are only nearly so. `left`: what isn't a curve
 * of ours, in words, for the person who reads the text.
 */
export function curvesOf(messages: Told[], part: Pick<Part, 'from' | 'bars' | 'time'>): { curves: Curve[]; about: string[]; left: string[] } {
  const [curves, about, left]: [Curve[], string[], string[]] = [[], [], []];
  const { bar } = meter(part.time);
  const where = (list: Message[]) => {
    const [a, b] = [list[0]!, list.at(-1)!].map(({ at }) => part.from + Math.min(part.bars - 1, Math.floor(at / bar)));
    return a === b ? `bar ${a}` : `bars ${a} to ${b}`;
  };
  /** A pedal that is neither up nor down. */
  const half = (list: Message[]) => list.some(({ bytes: [kind, number, value] }) => kind === 0xb0 && number === 64 && value !== 0 && value !== 127);
  for (const { shape, is, cent } of SENT) {
    const mine = messages.filter(({ bytes }) => is(bytes));
    // A pedal that was up before and goes down with the first beat isn't lifted there: it only came a little late.
    if (shape === 'pedal' && mine[0]?.before && mine[0].bytes[2]! < 64 && mine[1] && mine[1].at <= LAG && mine[1].bytes[2]! >= 64) mine.shift();
    if (!mine.length) continue;
    const steps = stepsOf(shape, mine);
    /** How far the text for these points is from what we have heard, on average, in steps of the wheel or cents. */
    const off = (points: Point[]) => apart(shape, steps, written(shape, points, part), part) / cent;
    const ours = trace(shape, steps, 0, FINE, part);
    if (ours.exact && off(ours.points) === 0) {
      curves.push({ shape, points: ours.points });
      if (half(mine)) about.push(shape);
      continue;
    }
    // Somebody played or drew it. Then its rough shape on coarse cells says more than each of its points.
    const ways = (shape === 'pedal' ? [8] : [4, 8]).flatMap((cells) => LOOSE.map((loose) => {
      const round = trace(shape, steps, loose * cent, cells, part).points.map((p) => ({ ...p, value: Number(p.value.toFixed(2)) }));
      const drawn = round.map((p, i) => (p.glides && round[i + 1]?.value === p.value ? { ...p, glides: false } : p));
      const points = standing(drawn, meter(part.time).bar / meter(part.time).beats / cells);
      return { points, off: off(points) };
    })).filter(({ points }) => shape === 'pedal' || points.length <= ENOUGH * part.bars);
    const close = ways.filter(({ off }) => off <= CLOSE).sort((a, b) => a.points.length - b.points.length);
    const best = close[0] ?? ways.sort((a, b) => a.off - b.off)[0];
    if (best && (shape === 'pedal' || best.off <= OFF[shape === 'bend' ? 'bend' : 'other'])) {
      curves.push({ shape, points: best.points });
      // A live take is a few ticks off, and that is not worth a word.
      if (best.off > 1 || half(mine)) about.push(shape);
      continue;
    }
    const values = steps.map(({ raw }) => valueOf(shape, raw));
    left.push(`${shape}, which moves too finely for text: ${steps.length} steps between ${wordOf(shape, Math.min(...values), 2)} and ${wordOf(shape, Math.max(...values), 2)} in ${where(mine)}`);
  }
  const others = new Map<string, Told[]>();
  for (const message of messages) {
    if (SENT.some(({ is }) => is(message.bytes))) continue;
    const name = nameOf(message.bytes);
    if (name) others.set(name, [...others.get(name) ?? [], message]);
  }
  for (const [name, list] of others) {
    const here = list.filter(({ before }) => !before);
    const once = here.length === 1 ? 'once' : `${here.length} times`;
    left.push(`${name}: ${here.length ? `${once} in ${where(here)}${here.length < list.length ? ', and before' : ''}` : `set before bar ${part.from}`}`);
  }
  return { curves, about, left };
}

function nameOf([kind = 0, number = 0, value]: number[]): string | undefined {
  if (kind === 0xb0) {
    if (number === 110 && value === 0) return undefined; // our own, and it means nothing
    const known: Record<number, string> = { 2: 'breath', 7: 'volume', 10: 'pan', 66: 'sostenuto', 67: 'soft pedal', 74: 'brightness' };
    return `controller ${number}${known[number] ? ` (${known[number]})` : ''}`;
  }
  return { 0xa0: 'aftertouch for single notes', 0xc0: 'program change', 0xd0: 'aftertouch' }[kind] ?? 'system exclusive data';
}

interface Step { at: number; raw: number }

/** The messages' own numbers, one for each change. */
function stepsOf(shape: Shape, messages: Message[]): Step[] {
  const steps: Step[] = [];
  for (const { at, bytes: [, low = 0, high = 0] } of messages) {
    const raw = shape === 'bend' ? low + high * 128 : shape === 'pedal' ? (high >= 64 ? 127 : 0) : high;
    if (steps.at(-1)?.at === at) steps.pop();
    if (steps.at(-1)?.raw !== raw) steps.push({ at, raw });
  }
  return steps;
}

/** What comes of these points once they are written down and read again. */
function written(shape: Shape, points: Point[], part: Pick<Part, 'from' | 'bars' | 'time'>): Point[] {
  const note = { start: 0, length: meter(part.time).bar, pitch: 60, velocity: 90 };
  const { curves } = parsePart(printPart({ ...part, notes: [note], curves: [{ shape, points }] }));
  return curves?.[0]?.points ?? [{ at: 0, value: RANGES[shape].rest, glides: false }];
}

/** The same with a cell for each number to stand on before it glides on, as text needs it. */
function standing(points: Point[], cell: number): Point[] {
  return points.flatMap((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    if (!p.glides || !after || (before && !before.glides && before.value === p.value)) return [p];
    const still = { ...p, glides: false };
    return after.at - p.at > cell ? [still, { ...p, at: p.at + cell }] : [still];
  });
}

/** How far these points are from the steps they stand for, on average, for as long as anything moves. A step may be a little late. */
function apart(shape: Shape, steps: Step[], points: Point[], { bars, time }: Pick<Part, 'bars' | 'time'>): number {
  const drawn = stepsOf(shape, messagesOf({ from: 1, bars, time, notes: [], curves: [{ shape, points }] }));
  const over = Math.min(bars * meter(time).bar, Math.max(steps.at(-1)!.at, drawn.at(-1)!.at) + STEP);
  let [i, k, first, sum, count] = [0, 0, 0, 0, 0];
  for (let at = steps[0]!.at; at < over; at += STEP) {
    while (steps[i + 1] && steps[i + 1]!.at <= at) i++;
    while (drawn[k + 1] && drawn[k + 1]!.at <= at) k++;
    while (drawn[first + 1] && drawn[first + 1]!.at <= at - LAG) first++;
    const [heard, lately] = [steps[i]!.raw, drawn.slice(first, k + 1).map(({ raw }) => raw)];
    sum += Math.max(0, heard - Math.max(...lately), Math.min(...lately) - heard);
    count++;
  }
  return sum / count;
}

/** A bend's number is 8192 when nobody bends, and goes up to 16383. */
const rawOf = (shape: Shape, value: number) => (shape === 'bend' ? 8192 + (value / BEND) * 8192 : value);
/** In semitones with no more digits than it takes. */
function valueOf(shape: Shape, raw: number): number {
  if (shape !== 'bend') return raw;
  const value = ((raw - 8192) / 8192) * BEND;
  const short = [0, 1, 2, 3].map((digits) => Number(value.toFixed(digits))).find((v) => Math.min(16383, Math.round(rawOf(shape, v))) === raw);
  return short ?? value;
}

/** The numbers near this one that a person would write, the roundest first. */
function roundOnes(shape: Shape, raw: number): number[] {
  if (shape === 'bend') return [0, 1, 2].map((digits) => Number((((raw - 8192) / 8192) * BEND).toFixed(digits)));
  return [Math.round(raw / 10) * 10, Math.round(raw / 5) * 5, Math.round(raw)].filter((value) => value >= 0 && value <= 127);
}

/**
 * Holds and straight glides that send these steps, each off by `tolerance` at
 * most. A glide's first and last tick can't be seen in its messages, only that
 * it moves in between: they go to the coarsest cells that explain them all,
 * and to none that is finer than `cells` to a beat.
 */
function trace(shape: Shape, steps: Step[], tolerance: number, cells: number, { bars, time }: Pick<Part, 'bars' | 'time'>): { points: Point[]; exact: boolean } {
  const { beats, bar } = meter(time);
  const fine = bar / beats / cells;
  const over = bars * bar;
  const nice = (at: number) => Math.min(over, Math.round(at / fine) * fine);
  /** 0 on a beat, more on finer cells. */
  const level = (at: number) => [1, 2, 3, 4, 6, 8, 12, 24].findIndex((parts) => Number.isInteger(at * parts * beats / bar));
  const begins = steps[0]!.at <= (tolerance > 0 ? fine / 2 : 0);
  const points: Point[] = [{ at: 0, value: begins ? valueOf(shape, steps[0]!.raw) : RANGES[shape].rest, glides: false }];
  let exact = tolerance === 0;

  /** The best place where a glide from here can end, with how many steps it explains. */
  const reach = (from: number, value: number, next: number) => {
    let best: { at: number; value: number; steps: number; level: number } | undefined;
    let [low, high] = [-Infinity, Infinity];
    let [i, raw] = [next, Math.min(16383, Math.round(rawOf(shape, value)))];
    const start = rawOf(shape, value);
    let end = nice(from) + fine;
    for (let tick = from + STEP; low <= high && end <= over; tick += STEP) {
      for (; end <= tick && end <= over; end += fine) {
        for (const lag of tolerance > 0 ? [0, LAG] : [0]) {
          let [k, there] = [i, raw];
          while (steps[k] && steps[k]!.at <= end + lag) there = steps[k++]!.raw;
          // At the very end of the part the last step is never heard: where it was going tells.
          const seen = steps[k - 1];
          const going = end === over && k > next && seen!.at > from ? start + ((there - start) * (end - from)) / (seen!.at - from) : undefined;
          const fits = (goal: number) => (rawOf(shape, goal) - start) / (end - from) >= low && (rawOf(shape, goal) - start) / (end - from) < high;
          const goal = going === undefined ? valueOf(shape, there) : roundOnes(shape, going).find(fits) ?? valueOf(shape, there);
          const slope = (rawOf(shape, goal) - start) / (end - from);
          // Text needs a cell between one glide and the next.
          const tight = (steps[k] && end + fine >= steps[k]!.at ? 50 : 0) + (end === over ? 5 : 0); // and no number can stand after the last cell
          const found = { at: end, value: goal, steps: k - next, level: level(end) + tight };
          if (slope >= low && slope < high && slope !== 0 && (!best || found.steps > best.steps || (found.steps === best.steps && found.level < best.level))) best = found;
        }
      }
      while (steps[i] && steps[i]!.at <= tick) raw = steps[i++]!.raw;
      let soon = raw; // played in live, a step may still be on its way
      for (let k = i; tolerance > 0 && steps[k] && steps[k]!.at <= tick + LAG; k++) soon = steps[k]!.raw;
      low = Math.max(low, (Math.min(raw, soon) - 0.5 - tolerance - start) / (tick - from));
      high = Math.min(high, (Math.max(raw, soon) + 0.5 + tolerance - start) / (tick - from));
    }
    return best;
  };

  for (let i = begins ? 1 : 0; steps[i];) {
    const { at, raw } = steps[i]!;
    const last = points.at(-1)!;
    const gap = Math.max(steps[i + 1] ? steps[i + 1]!.at - at : 0, STEP);
    /** The glide that explains the most steps, on the coarsest cells. One or two steps are a jump, unless only a glide explains when they come. */
    const best = (froms: number[]) => froms.flatMap((from) => {
      const to = reach(from, last.value, i);
      return to && (to.steps > 2 || nice(at) !== at) ? [{ from, to, rank: to.steps * 100 - level(from) - to.level }] : [];
    }).sort((a, b) => b.rank - a.rank)[0];
    const froms: number[] = [];
    for (let from = Math.max(last.at + fine, nice(at - gap - STEP)); from < at; from += fine) froms.push(from);
    // Of a slow glide with only one step, one sees no more than its middle.
    const anywhere = () => (tolerance > 0 || nice(at) === at ? undefined : best(Array.from({ length: Math.ceil((at - last.at) / fine) - 1 }, (_, k) => last.at + (k + 1) * fine)));
    const glide = shape === 'pedal' ? undefined : best(froms) ?? best([last.at]) ?? anywhere();
    if (glide) {
      const { from, to } = glide;
      if (from === last.at) {
        last.glides = true;
        if (points.at(-2)?.glides) exact = false; // from one glide right into the next: text needs a cell between them
      } else points.push({ at: from, value: last.value, glides: true });
      points.push({ at: to.at, value: to.value, glides: false });
      i += to.steps;
      continue;
    }
    const lifts = shape === 'pedal' && raw === 127 && last.value === 0 && at - last.at <= LIFT + (tolerance > 0 ? fine / 2 : 0);
    const to = lifts ? last.at + LIFT : nice(at);
    if (to !== at) exact = false;
    if (to <= last.at && points.length > 1) points.pop();
    points.push({ at: Math.max(to, points.at(-1)!.at), value: valueOf(shape, raw), glides: false });
    i++;
  }
  // What came at the very end is only there so that nothing keeps ringing.
  while (points.length > 1 && points.at(-1)!.at >= over && !points.at(-2)!.glides) points.pop();
  return { points, exact };
}

/** The drum's name for a pitch, or the note's. */
function laneName(pitch: number, flats?: boolean): string {
  return Object.keys(DRUMS).find((name) => DRUMS[name] === pitch) ?? pitchName(pitch, flats);
}

function mostCommon(values: number[]): number | undefined {
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}
