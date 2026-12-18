import type { Desk } from '../desk.js';
import { notAtRest } from '../logic.js';
import type { TimeLine } from '../timeline.js';
import type { Tool } from '../server.js';
import type { UiWire } from '../wires.js';
import { notNow } from './add-track.js';
import { neverSaved } from '../songs.js';
import { reasonOf } from './place-part.js';

type Turning = UiWire & Required<Pick<UiWire, 'tempo' | 'setTempo'>>;
export const canTurn = (ui: UiWire | undefined): ui is Turning => !!ui?.tempo && !!ui.setTempo;

/** Two tempos that nobody can tell apart. */
const alike = (one: number, other: number) => Math.abs(one - other) < 0.01;

/** `heard`: what Logic shows afterwards. `line`: what a saved song's file says about its tempos. */
export function tempoTool(ui: Turning, desk: Desk, heard: (tempo: number) => void, line?: (path: string) => Promise<TimeLine>): Tool {
  return {
    name: 'logic_set_tempo',
    description: 'Make the open song faster or slower, all of it. Notes, automation, markers and whatever else counts in bars go along. Recorded audio keeps its own speed unless Flex Time is on for it, so in a song with a voice or a guitar in it, ask the person first. '
      + "Only for a song with one tempo: it can't make one that changes on the way.",
    effect: 'edits',
    args: { tempo: { type: 'number', minimum: 5, maximum: 990, description: 'In bpm. logic_session shows the one it has' } },
    required: ['tempo'],
    async run({ tempo }: { tempo: number }, cancelled) {
      const nothing = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was done.`); };
      await desk.rest();
      const running = notAtRest(desk.transport);
      if (running) nothing(running);
      const front = await ui.front().catch(nothing), why = notNow(front);
      if (why) nothing(why);
      const before = await ui.tempo(front).catch(nothing);
      const saved = neverSaved(front) ? undefined : await line?.(front.project!.replace(/\/$/, '')).catch(() => undefined);
      const others = saved?.tempos?.length ?? 0;
      if (others > 1) nothing(`The song's file has ${others} tempos on the way, and nobody knows which of them this would change. The person sees them with Track > Global Tracks > Show Tempo Track, and can move them there`);
      if (alike(before, tempo)) return `The song is at ${said(before)} bpm already. Nothing was changed.`;
      if (cancelled.aborted) nothing('Cancelled');

      await ui.setTempo(front, tempo);
      const now = await ui.front().then((there) => { const why = notNow(there); if (why) throw new Error(why); return ui.tempo(there); })
        .catch((error) => { throw new Error(`Unknown: the tempo was turned from ${said(before)} to ${said(tempo)} once, and what it is now can't be seen: ${reasonOf(error)}. Look with logic_session before you try again.`); });
      heard(now);
      if (!alike(now, tempo)) throw new Error(`The song is at ${said(now)} bpm now, and not at ${said(tempo)}. It was at ${said(before)}. Somebody may have changed it at the same moment.`);
      return [
        `The song is at ${said(now)} bpm now. It was at ${said(before)}, and the same call with that takes it back.`,
        'If anything recorded is in it, that has kept its own speed unless Flex Time is on for it, and is out of step now.',
        others ? '' : "Whether it has other tempos further on can't be seen, because it has no file yet that says so.",
      ].filter(Boolean).join(' ');
    },
  };
}

const said = (bpm: number) => String(Math.round(bpm * 100) / 100);
