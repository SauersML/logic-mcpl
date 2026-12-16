/**
 * Track automation in the simulated Logic: lines of points, one for each thing
 * that moves. That a fader follows its line when the playhead is only put
 * somewhere, that it can be moved away from it while Logic is stopped, and that
 * the new point takes the fader's place then, are each a [guess]. That a line
 * begins and ends level with its first and last point is one, too.
 */
export interface SimPoint { at: number; value: number }
export type Lane = 'Volume' | 'Pan';

interface Moved { volumeDb: number; pan: number }

export class SimAutomation<T extends Moved> {
  /** View > Show Automation. */
  shown = false;
  /** What each track's lane shows; "Volume" until someone chooses another [guess]. */
  readonly lanes = new Map<T, Lane>();
  private readonly drawn = new Map<T, Record<Lane, SimPoint[]>>();

  /** `up` and `down`: from dB to the height of a fader and back. A slope is straight in the lane, so in heights [guess]. */
  constructor(private readonly up: (db: number) => number, private readonly down: (height: number) => number) {}

  line(track: T, lane: Lane): SimPoint[] {
    if (!this.drawn.has(track)) this.drawn.set(track, { Volume: [], Pan: [] });
    return this.drawn.get(track)![lane];
  }

  /** Create 1 Automation Point for Visible Parameter. */
  point(track: T, at: number): void {
    const lane = this.lanes.get(track) ?? 'Volume';
    const line = this.line(track, lane);
    const old = line.findIndex((one) => one.at === at);
    if (old >= 0) line.splice(old, 1);
    line.push({ at, value: lane === 'Volume' ? track.volumeDb : track.pan });
    line.sort((a, b) => a.at - b.at);
  }

  /** Faders and pans go to where their lines are at this tick. */
  follow(tracks: T[], at: number): void {
    for (const track of tracks) Object.assign(track, this.at(track, at));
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
