/**
 * The lines that logic_automate has drawn, each as Logic showed it then. Logic
 * tells nobody where its points are, so of a line that a person has drawn we
 * know nothing, and what isn't here may still move. It is forgotten when this
 * server ends.
 */
import type { Mark } from './automation.js';
import type { Track } from './logic.js';
import type { Seen } from './movers.js';
import { sameProject } from './tools/add-track.js';
import { songName } from './tracklist.js';
import type { Front } from './wires.js';

/** What moves, and on which track. The length of a bar belongs to it, because we count in ticks and Logic in bars. */
export interface Where { home: Front; number: number; name: string; lane: string; plugin?: string; slot?: number; bar: number; beat: number }
const SAME = ['number', 'name', 'lane', 'plugin', 'slot', 'bar', 'beat'] as const;

export class Lines {
  private readonly all: OurLine[] = [];

  /** The line there, with or without a point yet. If anything is another, even the track's number, it is a new one. `what`: how a list of what moves calls it. */
  at(where: Where, what: string): OurLine {
    let line = this.all.find((one) => sameProject(one.where.home, where.home) && SAME.every((key) => one.where[key] === where[key]));
    if (!line) this.all.push(line = new OurLine(where, what));
    return line;
  }

  /** Something was undone, or another song was in front: any of these lines may be gone. One that gets a new point is there again. */
  maybeGone(): void {
    for (const line of this.all) line.unsure = true;
  }

  /** What moves on this track, or with `unsure` what may do so still. A new track above it changes its number, so its name is enough here if no other has it. */
  of({ number, name }: Pick<Track, 'number' | 'name'>, { project, tracks }: { project?: string; tracks: Pick<Track, 'name'>[] }, unsure = false): string[] {
    const alone = tracks.filter((track) => track.name === name).length === 1;
    const mine = this.all.filter((line) => line.begun && line.unsure === unsure && songName(line.where.home) === project && line.where.name === name && (alone || line.where.number === number));
    return [...new Set(mine.map(({ what }) => what))].sort((a, b) => Number(b === 'volume') - Number(a === 'volume') || Number(b === 'pan') - Number(a === 'pan'));
  }
}

/** What Logic has shown at a place. With `asked`, a point of ours is there, and that was asked for. */
interface Shown extends Seen { asked?: number }

export class OurLine {
  /** It has got a point, even if nobody knows any more where. */
  begun = false;
  /** It may have been taken back since. */
  unsure = false;
  private readonly shown = new Map<number, Shown>();

  constructor(readonly where: Where, readonly what: string) {}

  /** A new point, in place of an old one if one is there. The way from it to its neighbours is another now. */
  point(at: number, { value, within }: Seen, asked: number): void {
    const points = this.corners().map((one) => one.at);
    const [before, after] = [points.findLast((one) => one < at) ?? -1, points.find((one) => one > at) ?? Infinity];
    for (const one of this.places()) if (one > before && one < after) this.shown.delete(one);
    this.shown.set(at, { value, within, asked });
    [this.begun, this.unsure] = [true, false];
  }

  /** What Logic shows there, with or without a point. */
  saw(at: number, { value, within }: Seen): void {
    if (this.shown.get(at)?.asked === undefined) this.shown.set(at, { value, within });
  }

  /** A point may have come or not. From now on this line is like one that somebody else has drawn. */
  doubt(): void {
    this.shown.clear();
    this.begun = true;
  }

  /** Everywhere that we know something about, in ticks. */
  places(from = 0, until = Infinity): number[] {
    return [...this.shown.keys()].filter((at) => at >= from && at < until).sort((a, b) => a - b);
  }

  /** What Logic has shown outside of these bars. Once a new line meets the old one at both ends, that is so again. */
  outside(bars: { from: number; until?: number }[]): [number, Seen][] {
    return [...this.shown].filter(([at]) => !bars.some(({ from, until = Infinity }) => at >= from && at < until));
  }

  /** Its points. */
  corners(from?: number, until?: number): Mark[] {
    return this.places(from, until).filter((at) => this.shown.get(at)!.asked !== undefined).map((at) => ({ at, value: this.shown.get(at)!.value }));
  }

  /** Whether we have drawn both before and after this place, or there. */
  spans(at: number): boolean {
    const all = this.places();
    return all.length > 0 && all[0]! <= at && at <= all.at(-1)!;
  }

  /** Its value there, or at the nearest place before that we know. Undefined if we know none. */
  about(at: number): number | undefined {
    return this.around(at)[0]?.value;
  }

  /** The first of these places where Logic shows something else now. Between two that we know, anything from the one to the other is as we left it. */
  stray(seen: Map<number, Seen>, places: number[]): number | undefined {
    return places.find((at) => {
      const { value, within } = seen.get(at)!, known = this.around(at);
      const values = known.map((one) => one.value), room = Math.max(within, ...known.map((one) => one.within));
      return !known.length || value < Math.min(...values) - room || value > Math.max(...values) + room;
    });
  }

  /** Whether each of these is a point of it already, in the words that `say` has for a value. */
  has(marks: Mark[], say: (value: number) => string): boolean {
    return marks.every(({ at, value }) => {
      const asked = this.shown.get(at)?.asked;
      return asked !== undefined && say(asked) === say(value);
    });
  }

  private around(at: number): Shown[] {
    const here = this.shown.get(at), all = this.places();
    if (here) return [here];
    return [all.findLast((one) => one < at), all.find((one) => one > at)].flatMap((one) => (one === undefined ? [] : [this.shown.get(one)!]));
  }
}
