import type { Desk } from '../desk.js';
import { notAtRest } from '../logic.js';
import { MOVES_MS } from '../panes.js';
import { PLACE_NOTATION, placeFrom } from '../place.js';
import type { Place } from '../place.js';
import type { Tool } from '../server.js';
import type { Front, UiWire } from '../wires.js';
import { notNow } from './add-track.js';

type Going = UiWire & Required<Pick<UiWire, 'playhead'>>;
export const canGo = (ui: UiWire | undefined): ui is Going => !!ui?.playhead;

/** Sends it there once. Undefined if Logic's display shows it there then, or else what it shows. Rejects if nothing was pressed. */
export async function putPlayhead(ui: Going, desk: Desk, front: Front, place: Place): Promise<string | undefined> {
  const there = place.join(' ');
  await ui.playhead(front, ...place);
  if (await desk.shown(() => desk.transport.position === there, MOVES_MS)) return undefined;
  const { position } = desk.transport;
  return `Logic's display ${position === undefined ? "doesn't show a place that can be read. It has to show bars and beats"
    : `shows it at ${position}. Perhaps that bar has fewer beats, or somebody has moved it`}`;
}

/** Puts the playhead somewhere, and believes only Logic's own display that it is there. */
export function playheadTool(ui: Going, desk: Desk): Tool {
  return {
    name: 'logic_playhead',
    description: 'Put the playhead at a bar and a beat. Logic plays from there, pastes there, and splits regions there. Only while Logic is stopped. The answer says where its display shows the playhead afterwards.',
    effect: 'edits',
    args: { at: { type: 'string', minLength: 1, description: PLACE_NOTATION } },
    required: ['at'],
    async run({ at }: { at: string }, cancelled) {
      const place = placeFrom(at), there = place.join(' ');
      const running = notAtRest(desk.transport);
      if (running) throw new Error(`${running}. Nothing was done.`);
      if (desk.transport.position === there) return `The playhead is at ${there} already. Nothing was pressed.`;
      const front = await ui.front();
      const why = cancelled.aborted ? 'Cancelled' : notNow(front);
      if (why) throw new Error(`${why}. Nothing was done.`);
      const shows = await putPlayhead(ui, desk, front, place);
      if (shows === undefined) return `The playhead is at ${there}.`;
      throw new Error(`Unknown: the playhead was sent to ${there} once, and ${shows}. Don't paste, split or record before you know where it is.`);
    },
  };
}
