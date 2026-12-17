/**
 * An edit is done at once. Only what would end or lose something of the person's for good, or for minutes, is asked about: once, in
 * plain words, and with `sure: true` it is done.
 */
import type { Desk } from './desk.js';
import { notAtRest } from './logic.js';

/** For the arguments of a tool that asks. */
export const SURE = { sure: { type: 'boolean' as const, description: 'true once this tool has asked: what it says would end or be lost may be' } };

/** The question. `loses`: what would happen, without a full stop. */
export const asksFirst = (loses: string): Error => new Error(`${loses}. If that is all right, call again with sure: true. Nothing was done.`);

/** For what needs Logic at rest for a long time. Playback stands still from here on, and goes on when the tool is done. `loses`: what that means for whoever listens. */
export async function takesPlayback(desk: Pick<Desk, 'transport' | 'rest'>, loses: string, sure = false): Promise<void> {
  const { state, ours } = desk.transport;
  if (state === 'playing' && !ours && !sure) throw asksFirst(`The person is playing, and ${loses}`);
  await desk.rest();
  const running = notAtRest(desk.transport);
  if (running) throw new Error(`${running}. Nothing was done.`);
}

/**
 * For what closes the open song, and playback with it. `close` does that; if it rejects, the song is still there, and plays on.
 * A take isn't ended from here, however sure somebody is: it isn't saved yet, so it would be gone with the song.
 */
export async function endsPlayback<T>(desk: Pick<Desk, 'transport' | 'stop' | 'play'>, { loses, sure = false }: { loses: string; sure?: boolean | undefined }, close: () => Promise<T>): Promise<T> {
  const { state, ours } = desk.transport;
  if (state === 'recording') {
    throw new Error(`A take is running, and ${loses}. The take isn't saved yet, so it would be lost. If it may end, end it with logic_transport, stop and endTake: true, save it with logic_save, and call again. Nothing was done.`);
  }
  if (state === undefined && !sure) throw asksFirst(`Logic doesn't show whether it plays or records, and ${loses}. If a take is running, it would be lost`);
  if (state === 'playing' && !ours && !sure) throw asksFirst(`The person is playing, and ${loses}`);
  if (state !== 'playing') return close();
  if (!(await desk.stop()).confirmed) throw new Error("Unknown: stop was pressed once, and Logic hasn't shown that it stopped. The song is still open, and nothing else was done.");
  return close().catch(async (error: unknown) => {
    const goesOn = await desk.play(ours === true).then(({ confirmed }) => confirmed, () => false);
    throw new Error(`${error instanceof Error ? error.message : String(error)} ${goesOn ? 'Playback stood still for this, and goes on.' : "Playback was stopped for this, and Logic doesn't show that it goes on."}`);
  });
}
