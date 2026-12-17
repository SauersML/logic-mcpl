import type { Desk } from '../desk.js';
import { notAtRest } from '../logic.js';
import { whyOf } from '../mixer.js';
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

/**
 * After a tool: the playhead goes back to where the person had it, if a step of ours has moved it and nobody has since. Returns what
 * to say if it isn't there. While something plays, it is on its way for somebody, and stays with them. `toTheBeat`: playback goes on
 * from there, and it is sooner at the beginning of that beat than at the very tick.
 */
export async function playheadBack(ui: UiWire | undefined, desk: Desk, toTheBeat = false): Promise<string | undefined> {
  const lent = desk.takesBack(), { state, position } = desk.transport;
  if (!lent || state === 'playing' || state === 'recording') return undefined;
  const { theirs, ours } = lent;
  if (state && position !== ours) return undefined;
  if (theirs === undefined) return `The playhead ${position === undefined ? 'may have moved' : `is at ${position} now`}, and where it was before this couldn't be read.`;
  if (theirs === ours) return undefined;
  const why = state ? await back(ui, desk, toTheBeat ? theirs.split(' ').slice(0, 2).join(' ') : theirs).catch(whyOf)
    : await ui?.front().then(notNow).catch(whyOf) ?? "Logic doesn't say now what it does";
  if (why === undefined) return undefined;
  // The dialog's own words can be long, and mostly the answer has them already.
  return `The playhead was at ${theirs} before this, and it couldn't be put back${why.startsWith('A dialog is open') ? ' while the dialog is open' : `: ${why.replace(/\.$/, '')}`}.`;
}

/** Undefined once it is there, or else why it isn't. */
async function back(ui: UiWire | undefined, desk: Desk, place: string): Promise<string | undefined> {
  const [bar, ...rest] = placeFrom(place);
  if (canGo(ui)) {
    const front = await ui.front();
    return notNow(front) ?? putPlayhead(ui, desk, front, [bar, ...rest]);
  }
  if (bar !== 1 || rest.some((one) => one !== 1)) return 'nothing here can move it there yet';
  const { confirmed } = await desk.toStart();
  desk.takesBack(); // that was no loan
  return confirmed ? undefined : "stop was pressed once for that, and Logic hasn't shown it at bar 1";
}

/** Puts the playhead somewhere, and believes only Logic's own display that it is there. */
export function playheadTool(ui: Going, desk: Desk): Tool {
  return {
    name: 'logic_playhead',
    description: 'Put the playhead at a bar and a beat. Logic plays from there, pastes there, and splits regions there. If it plays, it plays on from there. The answer says where its display shows the playhead afterwards.',
    effect: 'edits',
    args: { at: { type: 'string', minLength: 1, description: PLACE_NOTATION } },
    required: ['at'],
    async run({ at }: { at: string }, cancelled) {
      const place = placeFrom(at), there = place.join(' ');
      await desk.rest();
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
