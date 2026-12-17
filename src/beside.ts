/**
 * An edit happens at once, also while the person plays, records or works in the same Logic. What it takes from them for a moment, it
 * gives back right after: the selected track, the playhead, their playback. This remembers what they were at, stops playback for the
 * few edits that can't do without the playhead, and says how long each thing was gone.
 */
import { refused } from './desk.js';
import type { Desk } from './desk.js';
import type { Mixer } from './mixer.js';
import { playheadBack } from './tools/playhead.js';
import type { Clock, UiWire } from './wires.js';

/** Guess. Whoever has done nothing in Logic for so long isn't in the middle of something. */
export const GAP_S = 3;

const ONE_PLAYHEAD = 'A take is running, and this needs the playhead. Logic has only one, so it would end the take. If that is wanted, end it with logic_transport, stop and endTake: true, and call again';
const UNSEEN = "Logic's control surface doesn't say whether it plays, and not where the playhead is either, and this needs both; logic_session may tell why";

const COPY_AGAIN = 'If the person had copied something in Logic, they have to copy it again.';

export class Beside {
  private person?: string | undefined;
  /** Since when playback stands still for an edit, and whether the agent had started it. */
  private held?: { at: number; ours: boolean; stays?: string } | undefined;

  /** Whether this edit has asked for Logic at rest already. */
  private rested = false;
  /** Whether this edit has put something onto Logic's clipboard. */
  private copied = false;

  constructor(private readonly clock: Clock, private readonly desk: Desk, private readonly mixer: Mixer, private readonly ui: UiWire | undefined) {
    desk.rest = () => this.rest();
    desk.staysStill = (why) => { if (this.held) this.held.stays = why; };
    desk.takesClipboard = () => { this.copied = true; };
  }

  /** Right before an edit does anything. */
  async begins(): Promise<void> {
    await this.desk.speaks();
    const { state, ours } = this.desk.transport;
    [this.held, this.rested, this.copied] = [undefined, false, false];
    this.person = state === 'recording' ? (this.desk.takeIsOurs ? undefined : 'was recording')
      : state === 'playing' && !ours ? 'was playing'
        : await this.ui?.person?.(GAP_S).catch(() => false) ? 'was at work in Logic' : undefined;
  }

  /** Only the first time in an edit: if somebody starts playback after that, they want to hear it. */
  private async rest(): Promise<void> {
    if (this.rested) return;
    this.rested = true;
    const { state, ours } = this.desk.transport;
    if (state === 'stopped') return;
    if (state === undefined) throw refused(UNSEEN);
    if (state === 'recording') throw refused(ONE_PLAYHEAD);
    const at = this.clock.now(), { confirmed } = await this.desk.stop();
    if (!confirmed) throw new Error("Unknown: Logic was asked once to stand still for this, and it doesn't show that it does. Nothing else was done.");
    this.held = { at, ours: ours === true };
  }

  /** Right after it, however it went. Returns what there is to say. */
  async ends(): Promise<string | undefined> {
    const { person, held, desk } = this;
    [this.person, this.held] = [undefined, undefined];
    const track = await this.mixer.giveBack(), trackMs = this.mixer.goneMs;
    const since = desk.borrowedAt, playhead = await playheadBack(this.ui, desk, held !== undefined), playheadMs = since === undefined ? 0 : this.clock.now() - since;
    const playback = held && (held.stays ? `Playback was stopped for this, and wasn't started again, because ${held.stays}.` : await this.playsOn(held.ours, playhead === undefined));
    const gone = [
      ...(track === undefined && trackMs ? [`their selected track was another one for ${seconds(trackMs)}`] : []),
      // While playback stands still, the playhead is no loss of its own.
      ...(!held && playhead === undefined && playheadMs ? [`the playhead was elsewhere for ${seconds(playheadMs)}`] : []),
      ...(held && playback === undefined ? [`playback stood still for ${seconds(this.clock.now() - held.at)}`] : []),
    ];
    const beside = person || (held && !held.ours) ? `The person ${person ?? 'was playing'}${gone.length ? `: ${gone.join(', and ')}` : ''}.` : held && gone.length ? `For this, ${gone.at(-1)}.` : undefined;
    return [track, playhead, playback, beside, this.copied && COPY_AGAIN].filter(Boolean).join(' ') || undefined;
  }

  /** Undefined if it plays again, or if somebody has started it themselves. */
  private async playsOn(ours: boolean, isBack: boolean): Promise<string | undefined> {
    if (this.desk.transport.state !== 'stopped') return undefined;
    if (!isBack) return "Playback was stopped for this, and wasn't started again, because the playhead isn't where it was. Tell the person.";
    const { confirmed } = await this.desk.play(ours).catch(() => ({ confirmed: false }));
    return confirmed ? undefined : "Playback was stopped for this, and Logic doesn't show that it goes on. Tell the person.";
  }
}

/** To a tenth: the person notices whether it was one second or two. */
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
