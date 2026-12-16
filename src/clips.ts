/**
 * Whether the output clipped while the person played. The strip on the right in
 * the inspector tells its peak and its clip light. It is read only while Logic
 * is at rest: once after each stop, and when the agent looks.
 */
import type { News } from './events.js';
import type { Transport } from './logic.js';
import type { State } from './state.js';
import { notNow, sameProject } from './tools/add-track.js';
import { decibels, quoted } from './view.js';
import type { Clock, Front, Peak, UiWire } from './wires.js';

type Ready = UiWire & { output: NonNullable<UiWire['output']> };
export const canHearClips = (ui: UiWire | undefined): ui is Ready => ui?.output !== undefined;

/** When to look after a stop, in ms. Someone may be typing at first, or an edit may be under way. */
const LOOKS = [500, 3000, 10_000];

interface Look { front: Front; output: Peak }

export class Clips {
  /** What the output showed at rest. Unknown again as soon as something plays. */
  private last?: Look;
  /** The same, from just before what was played last. */
  private before?: Look;
  /** What it shows since that has stopped. */
  private after?: Promise<Look | undefined>;
  /** How often Logic has begun to play or to record. */
  private runs = 0;

  /** `between` runs a look between two edits, and gives nothing while one is under way. */
  constructor(
    private readonly ui: Ready,
    private readonly clock: Clock,
    private readonly desk: { readonly transport: Transport },
    state: State,
    private readonly between: (look: () => Promise<Look | undefined>) => Promise<Look | undefined>,
  ) {
    state.onChange(({ place, field, after }) => {
      if (place !== 'transport' || field !== 'state') return;
      if (after === 'stopped') {
        this.after = this.rest();
        return;
      }
      this.runs++;
      this.before = this.last;
      this.last = this.after = undefined;
    });
  }

  /** Looks once, if Logic is at rest. What can't be seen stays unknown: nobody has asked for it. */
  async look(): Promise<Look | undefined> {
    const run = this.runs;
    const still = () => run === this.runs && this.desk.transport.state === 'stopped';
    if (!still()) return undefined;
    try {
      const front = await this.ui.front();
      if (notNow(front) || !still()) return undefined;
      const seen = { front, output: await this.ui.output(front) };
      if (!still()) return undefined; // it may be from what plays now
      this.last = seen;
      return seen;
    } catch {
      return undefined; // such as a closed inspector
    }
  }

  private async rest(): Promise<Look | undefined> {
    const run = this.runs;
    for (const wait of LOOKS) {
      await new Promise<void>((resolve) => this.clock.after(wait, resolve));
      if (run !== this.runs) return undefined;
      const seen = await this.between(() => this.look());
      if (seen) return seen;
    }
    return undefined;
  }

  /**
   * The person has ended a playback, and `where` says what was played. Returns
   * what is worth telling; where in it the output clipped, nobody knows. The
   * peak begins anew with each start [seen in Logic 13]. Whether the light goes
   * out then, nobody has seen, so it counts only with a peak that can have lit
   * it: one that is there, that isn't below 0, and that isn't the same as
   * before. If nobody knows what was there before, it may be an old light, too.
   */
  async ended(where: string): Promise<News | undefined> {
    const { before } = this;
    const now = await this.after;
    if (!before || !now?.output.clipped || (now.output.db ?? -Infinity) < 0) return undefined; // 0.0 can be a little more, rounded
    const [{ output: old }, { output }] = [before, now];
    if (!sameProject(before.front, now.front) || old.name !== output.name || (old.clipped && old.db === output.db)) return undefined;
    const who = output.name === 'Stereo Out' ? 'The output' : `The output ${quoted(output.name, 60)}`;
    const how = [`: peak ${decibels(output.db!)} dB`, where && ` (played: ${where})`].filter(Boolean).join('');
    return { text: `${who} clipped${how}.`, tags: ['logic:clip'], level: 'companion' };
  }
}
