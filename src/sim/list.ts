/**
 * The regions of the pretended Logic, which of them are selected, and its
 * List Editors, made after a printout of Logic 13.0.1 (16 December 2026).
 */
import type { EventList, EventRow, Front, Region } from '../wires.js';
import type { HandClock } from './clock.js';
import type { Strip } from './logic.js';

const QUARTER = 960;

/** In whole bars of the song. */
export interface SimRegion { name: string; bar: number; bars: number }
interface Lying extends SimRegion { on: Strip }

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
  /** Logic tells of no more rows than this. Nobody has seen yet what it does with a long part. */
  most = Infinity;
  /** How long the list still shows what was selected before. [guess] */
  lagsMs = 200;
  /** Regions that can't be selected directly. */
  stiff = false;
  private shown: Lying[] = [];

  constructor(private readonly clock: HandClock, private readonly tracks: () => Strip[], private readonly count: Count, private readonly audio: () => Lying[] = () => []) {}

  /** What was recorded on a track is one region with the track's name, in whole bars, unless a test has put others there. A note may be a little early or late. [guess] */
  private lying(on: Strip): Lying[] {
    const sound = this.audio().filter((one) => one.on === on);
    if (on.regions) return [...sound, ...on.regions.map((one) => ({ ...one, on }))];
    const { bar } = this.count();
    const all = on.notes.length ? on.notes.map(({ at, length }) => [at, at + length]) : on.controls.map(({ at }) => [at, at + 1]);
    if (!all.length) return sound;
    const from = Math.floor(Math.min(...all.map(([at]) => at!)) / bar + 0.1);
    return [...sound, { name: on.name, bar: from + 1, bars: Math.max(1, Math.ceil(Math.max(...all.map(([, end]) => end!)) / bar - 0.1) - from), on }];
  }

  regions(track?: number): Region[] {
    const tracks = this.tracks();
    if (track !== undefined && !tracks[track - 1]) throw new Error(`the tracks area shows no row for track ${track}`);
    return tracks.flatMap((on, i) => (track === undefined || track === i + 1 ? this.lying(on) : []).map((one) => told(one, i + 1, this.picked.some((other) => same(other, one)))));
  }

  /** Its regions are selected along with a track [measured]. */
  withTrack(on: Strip): void {
    this.pick(this.lying(on));
  }

  pick(regions: Lying[]): void {
    this.picked = regions;
    this.clock.after(this.lagsMs, () => { this.shown = this.picked; });
  }

  choose(region: Region): void {
    const tracks = this.tracks();
    const fits = tracks.flatMap((on, i) => this.lying(on).filter((one) => matches(told(one, i + 1, false), region)));
    if (fits.length !== 1) throw new Error(`${fits.length ? 'More than one region is' : 'No region is'} where this one was seen. Nothing was pressed.`);
    if (!this.stiff) this.pick([...this.picked, ...fits]); // the others stay selected [guess]
  }

  events(open: boolean): EventList | null {
    if (!open) return null;
    const nothing: EventList = { list: this.front, region: '', count: 0, rows: [], hidden: [] };
    if (this.front !== 'Event' || this.shown.length !== 1) return nothing; // with none or several it shows something else [guess]
    const [{ on, name, bar, bars }] = this.shown as [Lying];
    if (this.audio().some((one) => same(one, this.shown[0]!))) return nothing; // audio has no events [guess]
    const whole = this.count().bar;
    const [from, to] = [(bar - 1) * whole, (bar - 1 + bars) * whole];
    const mine = on.regions && on.regions.length > 1 ? ({ at }: { at: number }) => at >= from && at < to : () => true;
    const rows: (EventRow & { tick: number })[] = [
      ...on.controls.filter(mine).map(({ at, bytes: [status = 0, number = 0, value = 0] }) => ({
        tick: at, kind: KINDS[status & 0xf0] ?? '?', at: this.place(at), ...((status & 0xf0) === 0xb0 && { channel: 1, number, value }),
      })),
      ...on.notes.filter(mine).map(({ at, length, pitch, velocity }) => ({ tick: at, kind: 'Note', at: this.place(at), channel: 1, number: pitch, value: velocity, length: this.parts(length) })),
    ];
    const seen = rows.filter(({ kind }) => !this.hidden.includes(`${kind}s`) && !(kind === 'Control' && this.hidden.includes('Controller')))
      .sort((a, b) => a.tick - b.tick).map(({ tick: _, ...row }) => row);
    return { list: 'Event', region: name, count: seen.length, rows: seen.slice(0, this.most), hidden: [...this.hidden] };
  }

  /** Bars, beats, divisions and ticks from 0. */
  private parts(ticks: number): number[] {
    const { bar, division } = this.count();
    const inBar = ((ticks % bar) + bar) % bar;
    return [Math.floor(ticks / bar), Math.floor(inBar / QUARTER), Math.floor((inBar % QUARTER) / division), (inBar % QUARTER) % division];
  }

  private place(tick: number): number[] {
    return this.parts(tick).map((one) => one + 1);
  }
}

const bars = (bar: number) => `${bar} ${bar === 1 ? 'bar' : 'bars'}`; // [measured]
const told = ({ name, bar, bars: long }: Lying, track: number, selected: boolean): Region => ({ name, start: bars(bar), end: bars(bar + long), track, selected });
/** By its place: a region that gets another name, as with its track, stays selected. */
const same = (one: Lying, other: Lying) => one.on === other.on && one.bar === other.bar && one.bars === other.bars;
const matches = (one: Region, other: Region) => one.name === other.name && one.track === other.track && one.start === other.start && one.end === other.end;

/** What `ui` of the simulator does with it. */
export const listWires = (list: SimList, open: () => boolean, may: (seen: Front) => void, clock: HandClock) => ({
  regions: async (seen: Front, track?: number) => {
    may(seen);
    return list.regions(track);
  },
  events: async (seen: Front) => {
    may(seen);
    return list.events(open());
  },
  tab: async (seen: Front, name: string) => {
    may(seen);
    if (!open()) throw new Error("The List Editors aren't open. Nothing was pressed.");
    clock.after(100, () => { list.front = name; });
    return 'pressed' as const;
  },
  choose: async (seen: Front, region: Region) => {
    may(seen);
    list.choose(region);
    return 'pressed' as const;
  },
});
