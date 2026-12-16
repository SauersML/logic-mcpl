/** What shapes a part's sound while it plays: swells, bends, the wheel, the pedal. */
import type { Part, Point, Shape } from './logic.js';

const QUARTER = 960; // Logic's ticks
/** Ticks between two steps of a glide. At 120 bpm that is 8 ms, and a bend of a whole tone over a beat goes in steps of 3 cents. */
export const STEP = 15;
/** How long the pedal is up when it is pressed anew, in ticks: the old chord goes, the new one stays. */
export const LIFT = 90;
/** As far as most sounds are set to bend, in semitones. */
export const BEND = 2;

interface Control {
  low: number;
  high: number;
  /** Where it stands when nobody touches it. */
  rest: number;
  bytes(value: number): number[];
}

const controller = (number: number) => (value: number) => [0xb0, number, Math.round(value)];

/** Volume (7) and pan (10) are left out on purpose: in Logic they would move the track's own fader. */
const CONTROLS: Record<Shape, Control> = {
  expression: { low: 0, high: 127, rest: 127, bytes: controller(11) },
  mod: { low: 0, high: 127, rest: 0, bytes: controller(1) },
  pedal: { low: 0, high: 127, rest: 0, bytes: controller(64) },
  bend: {
    low: -BEND, high: BEND, rest: 0,
    bytes(value) {
      const wheel = Math.min(16383, Math.round(8192 + (value / BEND) * 8192));
      return [0xe0, wheel & 0x7f, wheel >> 7];
    },
  },
};

export const PEDAL_UP = CONTROLS.pedal.bytes(0);
/** What puts each of them back to rest. */
export const RESTS = Object.values(CONTROLS).map(({ rest, bytes }) => bytes(rest));

/** What a line can be called. A vibrato is sent as a bend that sways, and is written in cents. */
export type Line = Shape | 'vibrato';
export const RANGES: Record<Line, Pick<Control, 'low' | 'high' | 'rest'>> = { ...CONTROLS, vibrato: { low: 0, high: 100, rest: 0 } };
export const LINES = Object.keys(RANGES) as Line[];

/** One cell of a shape's line, with where it is in the song. */
export interface ShapeCell {
  text: string;
  start: number;
  end: number;
  /** The line it is written in. */
  line: number;
  /** For messages: "line 2, bar 9". */
  at: string;
}

function valueOf(shape: Line, text: string): number {
  const { low, high } = RANGES[shape];
  if (shape === 'pedal') {
    if (text === 'down' || text === 'up') return text === 'down' ? high : low;
    throw new Error(`"${text}" is not something a pedal does. Write down, up, or _ to leave it`);
  }
  const value = /^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (Number.isNaN(value)) throw new Error(`"${text}" is not a value for ${shape}. Write a number, ~ to glide to the next number, or _ to stay`);
  if (value < low || value > high) throw new Error(`${text} is outside ${low} to ${high}, which is what ${shape} can do`);
  if (shape === 'vibrato' && !Number.isInteger(value)) throw new Error(`vibrato is in whole cents, 100 to a semitone, so ${text} won't do. 30 is a singer's`);
  return value;
}

/** How the values of a line are read. */
export interface Scale {
  called: string;
  /** Throws if it isn't one. */
  read(text: string): number;
  /** Where it goes back to when its line ends. Without one, the points just end. */
  rest?: number;
}

/** The cells of all lines of one shape, as the points of a curve for a part from `origin` to `over`, in ticks of the song. In a part that is late, `origin` is that much earlier. Throws with every mistake, one a line. */
export function pointsOf(line: Line | Scale, cells: ShapeCell[], origin: number, over: number): Point[] {
  const { called: shape, read, rest }: Scale = typeof line === 'string' ? { called: line, read: (text) => valueOf(line, text), rest: RANGES[line].rest } : line;
  const { low, high } = CONTROLS.pedal;
  /** Each mistake with the place where it comes first. In a range of bars, every bar has it. */
  const wrong = new Map<string, string>();
  const points: Point[] = [];
  const add = (at: number, value: number, glides = false) => void points.push({ at: Math.max(0, at - origin), value, glides });
  const inOrder = [...cells].sort((a, b) => a.start - b.start);
  /** The first number of the line we are in. */
  let first: number | undefined;
  let gliding = false;

  for (const [i, cell] of inOrder.entries()) {
    const [before, after] = [inOrder[i - 1], inOrder[i + 1]];
    const { text, start, end, line, at } = cell;
    try {
      if (before && before.end > start) throw new Error(`there is a second line for ${shape} here, and it can only do one thing at a time`);
      if (before?.line !== line) first = undefined;
      const last = points.at(-1);
      if (text === '~') {
        if (shape === 'pedal') throw new Error('a pedal is down or up, it can\'t glide');
        if (!last || before?.end !== start) throw new Error('the ~ has no number before it to glide from');
        if (!gliding) add(start, last.value, true); // it moves in the ~ cells and nowhere else
        gliding = true;
        if (after?.start !== end) { // nothing follows: back to where the line began
          if (first === undefined) throw new Error('the ~ has no number after it to glide to');
          if (first === last.value) throw new Error(`nothing follows the ~, so it glides back to where its line began, and that is ${first} too: nothing moves. End the line on the number it should reach`);
          add(end, first);
          gliding = false;
        }
      } else if (text === '_') {
        if (gliding) throw new Error('there is a _ after a ~. Write the number that the ~ glides to');
        if (!last || before?.end !== start) throw new Error('the _ has nothing before it to stay on');
      } else {
        const value = read(text);
        first ??= value;
        if (gliding && value === last?.value) throw new Error(`the ~ before this glides from ${value} to ${value}, so nothing moves. Put the number it should reach after it`);
        gliding = false;
        if (shape === 'pedal' && value === high && last?.value === high) {
          add(start, low);
          add(Math.min(end, start + LIFT), high);
        } else add(start, value);
      }
      // Like a note, a value ends with its line. At the end of the part it stays, or the last note's tail would jump.
      if (rest !== undefined && after?.start !== end && end < over) add(end, rest);
    } catch (e) {
      const { message } = e as Error;
      if (!wrong.has(`${line} ${message}`)) wrong.set(`${line} ${message}`, `${at}: ${message}`);
      gliding = false;
    }
  }
  if (wrong.size) throw new Error([...wrong.values()].join('\n'));
  // Whoever starts the song here again must not find what the end of the part has left behind.
  if (rest !== undefined && points[0] && points[0].at > 0) points.unshift({ at: 0, value: rest, glides: false, implied: true });
  return points;
}

/** Reads a curve from front to back: no time asked for may be before the last one. */
function reader(points: Point[]): (at: number) => number {
  let i = 0;
  return (at) => {
    while (points[i + 1] && points[i + 1]!.at <= at) i++;
    const [now, next] = [points[i]!, points[i + 1]];
    return now.glides && next ? now.value + ((next.value - now.value) * (at - now.at)) / (next.at - now.at) : now.value;
  };
}

/** A bend with a vibrato on it, until `end`: `depth` is in cents, `waves` how many there are in a quarter note. Each vibrato begins in the middle of a wave, on the note itself, and where it comes in slowly, that is the start of the glide. */
export function swaying(bend: Point[], depth: Point[], waves: number, end: number): Point[] {
  const steps = Array.from({ length: Math.ceil(end / STEP) }, (_, i) => i * STEP);
  const times = [...new Set([...steps, ...[...bend, ...depth].map(({ at }) => at)])].filter((at) => at < end).sort((a, b) => a - b);
  const [bent, deep] = [reader(bend), reader(depth)];
  const comesIn = new Set(depth.filter(({ glides }) => glides).map(({ at }) => at));
  let began: number | undefined;
  const points = times.map((at) => {
    const cents = deep(at);
    if (cents === 0) began = comesIn.has(at) ? at : undefined;
    else began ??= at;
    const sway = began === undefined ? 0 : (cents / 100) * Math.sin((2 * Math.PI * waves * (at - began)) / QUARTER);
    return { at, value: bent(at) + sway, glides: false };
  });
  return [...points, { at: end, value: bent(end), glides: false }];
}

/** A part's curves as MIDI on channel 1, in ticks from its first bar. */
export function messagesOf({ curves = [], bars, time }: Part): Array<{ at: number; bytes: number[] }> {
  const [beats = 4, unit = 4] = time.split('/').map(Number);
  const end = (bars * beats * QUARTER * 4) / unit;
  return curves.flatMap(({ shape, points }) => {
    const { bytes, rest } = CONTROLS[shape];
    const sent: Array<{ at: number; bytes: number[] }> = [];
    const send = (at: number, value: number) => {
      const message = bytes(value);
      if (String(sent.at(-1)?.bytes) !== String(message)) sent.push({ at, bytes: message });
    };
    for (const [i, { at, value, glides }] of points.entries()) {
      send(at, value);
      const next = points[i + 1];
      if (!glides || !next) continue;
      for (let t = at + STEP; t < next.at; t += STEP) send(t, value + ((next.value - value) * (t - at)) / (next.at - at));
    }
    // A pedal left down would ring for ever. The others stay: a jump back would be heard in the last note's tail.
    if (shape === 'pedal') send(Math.max(end, points.at(-1)?.at ?? 0), rest); // in a late part, it may only just have gone down
    return sent;
  }).sort((a, b) => a.at - b.at);
}

/** What puts everything the part has moved back to rest. For after the take, or the instrument stays bent under the person's hands. */
export function backToRest({ curves = [] }: Part): number[][] {
  return curves.map(({ shape }) => CONTROLS[shape].bytes(CONTROLS[shape].rest));
}
