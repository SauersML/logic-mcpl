/**
 * For a Logic that an agent has to itself, on a Mac where nothing may sound
 * unasked. If Logic begins to play and nobody here has pressed for it, Stop is
 * pressed once. This is only on if somebody switches it on: normally it is the
 * person who plays their song.
 */
import type { Desk } from './desk.js';
import type { Transport } from './logic.js';
import { messageOf } from './server.js';
import type { Clock } from './wires.js';

/** Guess. Whoever starts it again so soon after our stop means it. */
const MEANT_MS = 60_000;

export function stopStrays({ desk, clock, person, busy, tell }: {
  desk: Desk;
  clock: Clock;
  /** Whether a person is at work in Logic right now. */
  person?(): Promise<boolean>;
  /** Whether Logic does something for minutes that we asked for. A bounce may light PLAY, too [guess]. */
  busy(): boolean;
  tell(text: string): void;
}): void {
  let before: Transport['state'];
  let stopped = -Infinity;
  const stop = async () => {
    if (await person?.().catch(() => false)) return;
    if (desk.transport.state !== 'playing') return;
    if (clock.now() - stopped < MEANT_MS) return tell("Logic plays again. It was stopped a moment ago, so this time it's left alone.");
    stopped = clock.now();
    const what = 'Logic began to play, and nobody here had asked for it.';
    try {
      const { confirmed } = await desk.stop();
      tell(`${what} ${confirmed ? 'It was stopped.' : "Stop was pressed once, but it can't be seen that it stopped."}`);
    } catch (error) {
      tell(`${what} It wasn't stopped: ${messageOf(error)}`);
    }
  };
  desk.onTransport(({ state }, ours) => {
    if (state === undefined) return; // something else changed, or a dialog hides it
    // Not after a take: whoever recorded it is still there.
    const stray = state === 'playing' && before === 'stopped' && !ours && !busy();
    before = state;
    if (stray) void stop();
  });
}
