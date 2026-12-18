/**
 * The regions of the pretended Logic, which of them are selected, and its
 * List Editors, made after a printout of Logic 13.0.1 (16 December 2026).
 */
import type { EventList, EventPiece, EventRow, Front, Region } from '../wires.js';
import type { HandClock } from './clock.js';
import type { Strip } from './logic.js';

const QUARTER = 960;

/** In bars of the song. One that was cut inside a bar has only a part of it, in whole beats. */
export interface SimRegion { name: string; bar: number; bars: number }
/** `it` is what makes it this region: its place and its name may change, and another can have the same. */
interface Lying extends SimRegion { on: Strip; it: object }
/** A region that was brought in, with what was laid onto its track for it. */
interface Placed extends SimRegion { on: Strip; laid?: object[] }

/** How the song is counted, in ticks: a bar, and a division of it. */
type Count = () => { bar: number; division: number };

const KINDS: Record<number, string> = { 0xb0: 'Control', 0xe0: 'Pitch Bend', 0xd0: 'Aftertouch', 0xa0: 'Poly Aftertouch', 0xc0: 'Progr. Change' }; // "Control" is [measured], the others are a [guess]

export class SimList {
  /** What is selected. A person may change it. */
  picked: Lying[] = [];
  /** Which of the four lists is in front. */
  front = 'Event';
  /** The kinds that somebody has hidden with the buttons above the list. */
  hidden: string[] = [];
  /** Whether the list tells a bend's two numbers in a way that we know. [guess] */
  bends = true;
  /** Whatever begins at these ticks of the song is muted. How the real list says that is a [guess]. */
  muted: number[] = [];
  /** Logic tells of no more rows than this. Nobody has seen yet what it does with a long part. */
  most = Infinity;
  /** How long the list still shows what was selected before. [guess] */
  lagsMs = 200;
  /** How long Logic takes to tell one row, in ms. [guess] A long part takes minutes, and a lot can happen in between. */
  rowMs = 20;
  /** Regions that can't be selected directly. */
  stiff = false;
  private shown: Lying[] = [];

  constructor(private readonly clock: HandClock, private readonly tracks: () => Strip[], private readonly count: Count, private readonly audio: () => Placed[] = () => [], private readonly scores: () => Placed[] = () => [],
    /** That Logic is silent about regions beside a track that is out of sight is a [guess]. */
    private readonly inSight: (on: Strip) => boolean = () => true) {}

  /** What was recorded live on a track is one region with the track's name, in whole bars, unless a test has put others there. A note may be a little early or late. [guess] */
  private lying(on: Strip): Lying[] {
    const lie = ({ name, bar, bars }: SimRegion, it: object): Lying => ({ name, bar, bars, on, it });
    const brought = [...this.audio(), ...this.scores()].filter((one) => one.on === on).map((one) => lie(one, one));
    if (on.regions) return [...brought, ...on.regions.map((one) => lie(one, one))];
    const { bar } = this.count();
    const { notes, controls } = this.live(on);
    const all = notes.length ? notes.map(({ at, length }) => [at, at + length]) : controls.map(({ at }) => [at, at + 1]);
    if (!all.length) return brought;
    const from = Math.floor(Math.min(...all.map(([at]) => at!)) / bar + 0.1);
    return [...brought, lie({ name: on.name, bar: from + 1, bars: Math.max(1, Math.ceil(Math.max(...all.map(([, end]) => end!)) / bar - 0.1) - from) }, on)];
  }

  /** What is on a track and in none of the regions that were brought in. */
  private live({ notes, controls }: Strip): Pick<Strip, 'notes' | 'controls'> {
    const laid = new Set(this.scores().flatMap(({ laid = [] }) => laid));
    return { notes: notes.filter((one) => !laid.has(one)), controls: controls.filter((one) => !laid.has(one)) };
  }

  /** What is in one region. */
  private within({ on, it, bar, bars }: Lying): Pick<Strip, 'notes' | 'controls'> {
    const score = this.scores().find((one) => one === it);
    if (score) return { notes: on.notes.filter((one) => score.laid?.includes(one)), controls: on.controls.filter((one) => score.laid?.includes(one)) };
    if (this.audio().some((one) => one === it)) return { notes: [], controls: [] };
    const { notes, controls } = this.live(on), whole = this.count().bar;
    const inside = ({ at }: { at: number }) => !on.regions || on.regions.length < 2 || (at >= (bar - 1) * whole && at < (bar - 1 + bars) * whole);
    return { notes: notes.filter(inside), controls: controls.filter(inside) };
  }

  /** The selected ones, with what is in them. */
  isolate(): (Pick<Lying, 'on' | 'it'> & Pick<Strip, 'notes' | 'controls'>)[] {
    return this.tracks().flatMap((on) => this.lying(on)).filter((one) => this.picked.some((other) => same(other, one))).map((one) => ({ on: one.on, it: one.it, ...this.within(one) }));
  }

  regions(track?: number): Region[] {
    const tracks = this.tracks();
    const row = track === undefined ? undefined : tracks[track - 1];
    if (track !== undefined && !(row && this.inSight(row))) throw new Error(`the tracks area shows no row for track ${track}`);
    return tracks.flatMap((on, i) => ((row ?? on) === on && this.inSight(on) ? this.lying(on) : []).map((one) => told(one, i + 1, this.picked.some((other) => same(other, one)), this.count().bar)));
  }

  /** Its regions are selected along with a track [measured]. */
  withTrack(on: Strip): void {
    this.pick(this.lying(on));
  }

  /** These of the regions that were brought in, and no others. */
  pickOnly(brought: object[]): void {
    this.pick(this.tracks().flatMap((on) => this.lying(on)).filter(({ it }) => brought.includes(it)));
  }

  isPicked(one: object): boolean {
    return this.picked.some(({ it }) => it === one);
  }

  pick(regions: Lying[]): void {
    this.picked = regions;
    this.clock.after(this.lagsMs, () => { this.shown = this.picked; });
  }

  choose(region: Region): void {
    const tracks = this.tracks();
    const fits = tracks.flatMap((on, i) => this.lying(on).filter((one) => matches(told(one, i + 1, false, this.count().bar), region)));
    if (fits.length !== 1) throw new Error(`${fits.length ? 'More than one region is' : 'No region is'} where this one was seen. Nothing was pressed.`);
    if (!this.stiff) this.pick([...this.picked, ...fits]); // the others stay selected [guess]
  }

  /** These and no others. */
  repick(wanted: Region[]): void {
    const all = this.tracks().flatMap((on, i) => this.lying(on).map((one) => ({ one, said: told(one, i + 1, false, this.count().bar) })));
    const fits = wanted.map((region) => all.filter(({ said }) => matches(said, region)));
    if (fits.some(({ length }) => length !== 1)) throw new Error("A region that was selected isn't where it was, or there are two of it. Nothing was pressed.");
    if (!this.stiff) this.pick(fits.map(([fit]) => fit!.one));
  }

  events(open: boolean, { from, most }: EventPiece = { from: 0, most: Infinity }): EventList | null {
    if (!open) return null;
    const nothing: EventList = { list: this.front, region: '', count: 0, rows: [], hidden: [] };
    const there = this.tracks().flatMap((on) => this.lying(on)).filter((one) => this.shown.some((other) => same(other, one)));
    if (this.front !== 'Event' || there.length !== 1) return nothing; // with none or several it shows something else [guess]
    const [shown] = there as [Lying];
    if (this.audio().some((one) => one === shown.it)) return nothing; // audio has no events [guess]
    const { name } = shown, mine = this.within(shown);
    const rows: (EventRow & { tick: number })[] = [
      ...mine.controls.map(({ at, bytes: [status = 0, number = 0, value = 0] }) => ({
        tick: at, kind: KINDS[status & 0xf0] ?? '?', at: this.place(at), ...((status & 0xf0) === 0xb0 && { channel: 1, number, value }), ...((status & 0xf0) === 0xe0 && this.bends && { number, value }),
      })),
      ...mine.notes.map(({ at, length, pitch, velocity }) => ({ tick: at, kind: 'Note', at: this.place(at), channel: 1, number: pitch, value: velocity, length: this.parts(length) })),
    ];
    const seen = rows.filter(({ kind }) => !this.hidden.includes(`${kind}s`) && !(kind === 'Control' && this.hidden.includes('Controller')))
      .sort((a, b) => a.tick - b.tick).map(({ tick, ...row }): EventRow => (this.muted.includes(tick) ? { ...row, muted: true } : row));
    return { list: 'Event', region: name, count: seen.length, rows: seen.slice(0, this.most).slice(from, from + most), hidden: [...this.hidden] };
  }

  /** Bars, beats, divisions and ticks from 0. */
  private parts(ticks: number): number[] {
    const { bar, division } = this.count();
    const inBar = ((ticks % bar) + bar) % bar;
    return [Math.floor(ticks / bar), Math.floor(inBar / QUARTER), Math.floor((inBar % QUARTER) / division), (inBar % QUARTER) % division];
  }

  /** Where a tick is, as the lists write it. */
  place(tick: number): number[] {
    return this.parts(tick).map((one) => one + 1);
  }
}

/** "1 bar", "71 bars" [measured]. "28 bars 3 beats" is said so of notes [measured], and of regions it is a [guess]. */
const words = (bar: number, whole: number) => {
  const full = Math.floor(bar), beats = Math.round(((bar - full) * whole) / QUARTER);
  return `${full} ${full === 1 ? 'bar' : 'bars'}${beats ? ` ${beats + 1} beats` : ''}`;
};
const told = ({ name, bar, bars: long }: Lying, track: number, selected: boolean, whole: number): Region => ({ name, start: words(bar, whole), end: words(bar + long, whole), track, selected });
const same = (one: Lying, other: Lying) => one.it === other.it && one.on === other.on;
const matches = (one: Region, other: Region) => one.name === other.name && one.track === other.track && one.start === other.start && one.end === other.end;

const COVERED = "Automation is shown over the tracks, and then Logic doesn't tell what lies there";

/** What `ui` of the simulator does with it. `covered`: automation is shown, and then Logic doesn't tell the regions [measured]. */
export const listWires = (list: SimList, open: () => boolean, may: (seen: Front) => void, clock: HandClock, covered: () => boolean) => ({
  regions: async (seen: Front, track?: number) => {
    may(seen);
    if (covered()) throw new Error(COVERED);
    return list.regions(track);
  },
  events: async (seen: Front, piece?: EventPiece) => {
    may(seen);
    const told = list.events(open(), piece), rows = told?.rows.length ?? 0;
    if (rows) {
      await new Promise<void>((resolve) => clock.after(rows * list.rowMs, resolve));
      may(seen); // the helper, too, looks up from time to time
    }
    return told;
  },
  tab: async (seen: Front, name: string) => {
    may(seen);
    if (!open()) throw new Error("The List Editors aren't open. Nothing was pressed.");
    clock.after(100, () => { list.front = name; });
    return 'pressed' as const;
  },
  choose: async (seen: Front, region: Region) => {
    may(seen);
    if (covered()) throw new Error(`${COVERED}. Nothing was pressed.`);
    list.choose(region);
    return 'pressed' as const;
  },
  repick: async (seen: Front, regions: Region[]) => {
    may(seen);
    if (covered()) throw new Error(`${COVERED}. Nothing was pressed.`);
    list.repick(regions);
    return 'pressed' as const;
  },
});
