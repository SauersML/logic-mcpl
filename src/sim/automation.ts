/**
 * Track automation in the simulated Logic: lines of points, one for each thing
 * that moves. That a fader follows its line when the playhead is only put
 * somewhere, that it can be moved away from it while Logic is stopped, and that
 * the new point takes the fader's place then, are each a [guess]. That a line
 * begins and ends level with its first and last point is one, too. And so is
 * that a knob's line has the name that its plug-in shows.
 */
export interface SimPoint { at: number; value: number }
/** "Volume", "Pan", or a plug-in and its knob: "Retro Synth > Cutoff", or "Compressor 2 > Mix" with its slot. */
export type Lane = string;
export const laneOf = ({ plugin, slot, name }: Pick<SimKnob, 'plugin' | 'slot' | 'name'>): Lane => `${plugin}${slot === undefined ? '' : ` ${slot}`} > ${name}`;

/** A knob of a plug-in; with `slot` if the track has two of that name. `effect` is its place among the effects, from 0. `place` runs from 0 to 1, and `shows` is what the plug-in writes for a place. */
export interface SimKnob { plugin: string; slot?: number; effect?: number; name: string; place: number; shows(place: number): string }
interface Moved { volumeDb: number; pan: number }

export class SimAutomation<T extends Moved & { knobs?: SimKnob[] }> {
  /** View > Show Automation. */
  shown = false;
  /** What each track's lane shows; "Volume" until someone chooses another [guess]. */
  readonly lanes = new Map<T, Lane>();
  private readonly drawn = new Map<T, Map<Lane, SimPoint[]>>();

  /** `up` and `down`: from dB to the height of a fader and back. A slope is straight in the lane, so in heights [guess]. */
  constructor(private readonly up: (db: number) => number, private readonly down: (height: number) => number) {}

  line(track: T, lane: Lane): SimPoint[] {
    if (!this.drawn.has(track)) this.drawn.set(track, new Map());
    const lines = this.drawn.get(track)!;
    if (!lines.has(lane)) lines.set(lane, []);
    return lines.get(lane)!;
  }

  /** A knob gets its slot's number once the track has two plug-ins of that name, and loses it when only one is left. Its line stays what it was [guess]. */
  number(track: T, knob: SimKnob, slot: number | undefined): void {
    const before = laneOf(knob), lines = this.drawn.get(track), line = lines?.get(before);
    knob.slot = slot;
    if (lines && line) {
      lines.delete(before);
      lines.set(laneOf(knob), line);
    }
    if (this.lanes.get(track) === before) this.lanes.set(track, laneOf(knob));
  }

  /** The knob has gone with its plug-in. That its line goes, too, and that the lane shows the volume then, is a [guess]: nobody has measured it. */
  drop(track: T, knob: SimKnob): void {
    const lane = laneOf(knob);
    this.drawn.get(track)?.delete(lane);
    if (this.lanes.get(track) === lane) this.lanes.delete(track);
  }

  /** All lines as they are now. What this returns brings them back, as often as it is asked. */
  remember(): () => void {
    const copy = (all: Map<T, Map<Lane, SimPoint[]>>) => new Map([...all].map(([track, lines]) => [track, new Map([...lines].map(([lane, line]) => [lane, line.map((point) => ({ ...point }))]))]));
    const was = copy(this.drawn);
    return () => {
      this.drawn.clear();
      for (const [track, lines] of copy(was)) this.drawn.set(track, lines);
    };
  }

  /** Create 1 Automation Point for Visible Parameter. */
  point(track: T, at: number): void {
    const lane = this.lanes.get(track) ?? 'Volume';
    const line = this.line(track, lane);
    const old = line.findIndex((one) => one.at === at);
    if (old >= 0) line.splice(old, 1);
    line.push({ at, value: lane === 'Volume' ? track.volumeDb : lane === 'Pan' ? track.pan : track.knobs!.find((knob) => laneOf(knob) === lane)!.place });
    line.sort((a, b) => a.at - b.at);
  }

  /** Faders, pans and knobs go to where their lines are at this tick. */
  follow(tracks: T[], at: number): void {
    for (const track of tracks) {
      Object.assign(track, this.at(track, at));
      for (const knob of track.knobs ?? []) knob.place = this.height(this.line(track, laneOf(knob)), at, (place) => place) ?? knob.place;
    }
  }

  /** Where a track's fader and pan are at this tick. What has no line stays where it is. */
  at(track: T, tick: number): Moved {
    const [volume, pan] = [this.height(this.line(track, 'Volume'), tick, this.up), this.height(this.line(track, 'Pan'), tick, (value) => value)];
    return { volumeDb: volume === undefined ? track.volumeDb : this.down(Math.round(volume)), pan: pan === undefined ? track.pan : Math.round(pan) };
  }

  private height(line: SimPoint[], at: number, scale: (value: number) => number): number | undefined {
    const next = line.findIndex((one) => one.at > at);
    const [a, b] = next < 0 ? [line.at(-1), undefined] : [line[next - 1] ?? line[next], line[next]];
    if (!a) return undefined;
    if (!b || a === b) return scale(a.value);
    return scale(a.value) + ((scale(b.value) - scale(a.value)) * (at - a.at)) / (b.at - a.at);
  }
}
