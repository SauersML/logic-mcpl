import type { Desk } from '../desk.js';
import { thisCall } from '../doing.js';
import type { Call } from '../doing.js';
import type { Change, Session, Transport } from '../logic.js';
import type { Tool } from '../server.js';
import type { TrackList } from '../tracklist.js';
import { nameOf } from '../view.js';

type Press = (desk: Desk, endTake: boolean) => Promise<Change<Transport[keyof Transport]>>;

/** One press for each call, so that there is never half an answer. */
const ACTIONS = {
  play: ['Playing', (desk) => desk.play()],
  stop: ['Stopped', (desk, endTake) => desk.stop({ endTake })],
  record: ['Recording', (desk) => desk.record()],
  'to start': ['At bar 1', (desk) => desk.toStart().finally(() => desk.takesBack())], // it is meant to stay there
  'cycle on': ['Cycle on', (desk) => desk.setCycle(true)],
  'cycle off': ['Cycle off', (desk) => desk.setCycle(false)],
  'click on': ['Click on', (desk) => desk.setClick(true)],
  'click off': ['Click off', (desk) => desk.setClick(false)],
} satisfies Record<string, [done: string, press: Press]>;

interface Args { action: keyof typeof ACTIONS; endTake?: boolean }

/** `canArm`: logic_set_track can disarm a track. */
export function transportTool(desk: Desk, list: TrackList, session: () => Session, canArm = false): Tool {
  /** How often stop was asked for. It doesn't wait for a record that is still reading the list, so record has to look. */
  let stops = 0;
  /** The last call that asked for stop. Whatever was to start and was asked for before that may have waited for its turn. */
  let stop: Call | undefined;
  return {
    name: 'logic_transport',
    description: 'Play, stop or record, and switch the cycle or the metronome click on and off. Plays from where the playhead stands; "to start" puts it at bar 1, and this tool can put it nowhere else. '
      + 'record begins a take on the selected track, and only there: use it when the person asked for a recording. '
      + "If that track already has something at that place, Logic's own settings decide what becomes of it, and it can't be seen from here: ask the person, or add a track first. "
      + 'stop does not end a take, unless you add endTake. '
      + 'If someone else stops what you started, an event tells you, or else logic_session.',
    effect: 'edits',
    args: {
      action: { enum: Object.keys(ACTIONS) },
      endTake: { type: 'boolean', description: 'Only with stop: also end a take that is running, whoever began it. For when the person wants the take to end' },
    },
    required: ['action'],
    duringTake: ({ action }: Args) => action === 'stop', // doesn't wait for other edits; the desk refuses to end a take
    beside: ({ action }: Args) => action === 'play' && desk.transport.state === 'playing', // it only says so
    async run({ action, endTake = false }: Args, cancelled) {
      const call = thisCall();
      if (action === 'stop') [stops, stop] = [stops + 1, call];
      const earlier = stops, starts = action === 'play' || action === 'record';
      const onto = action === 'record' ? await onlyTrack(desk, list, session, canArm) : undefined;
      if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');
      if (stops !== earlier || (starts && call && stop && stop.began > call.began)) throw new Error('Stopped before it began. Nothing was done.');
      const { position: from } = desk.transport;

      const [done, press]: [string, Press] = ACTIONS[action];
      const { before, after, confirmed } = await press(desk, endTake);
      if (!confirmed) {
        // As an error, so that nobody reads it as done.
        throw new Error(`Unknown: "${action}" was pressed once, and Logic hasn't shown that it happened. It still may. Look with logic_session before you try again.`
          + (onto ? ' If a take is running then, only stop with endTake: true ends it.' : ''));
      }
      const { position, cycle } = desk.transport;
      if (onto) {
        const place = cycle === false && from !== undefined ? ` from ${from}` : '';
        const round = cycle === false ? '' : ` Cycle ${cycle ? 'is' : 'may be'} on: then the take can go round, and needn't begin at the playhead.`;
        return `Recording on ${onto}${place}.${round} It goes on until someone stops it, or you do with endTake: true.`;
      }
      const where = action === 'stop' && position !== undefined ? ` at ${position}` : '';
      if (before === after) return `${done} already${where}. Nothing was pressed.`;
      return `${done}${where}.${before === 'recording' ? ' The take has ended.' : ''}`;
    },
  };
}

/**
 * The one track a take would go to. The desk sees only eight, so this looks at
 * them all, in Logic's window, and last: so little time is left for a change.
 */
async function onlyTrack(desk: Desk, list: TrackList, session: () => Session, canArm: boolean): Promise<string> {
  await desk.readyToRecord();
  const problem = await list.read();
  if (problem) throw new Error(`${problem} Another track may be armed, and would be recorded too, so try again when that can be seen. Nothing was done.`);
  const { tracks } = session();
  const [selected, ...more] = tracks.filter((t) => t.selected);
  if (!selected || more.length) throw new Error('A take needs exactly one selected track; logic_set_track with select: true makes it one. Nothing was done.');
  const others = tracks.filter((t) => t !== selected && t.armed !== false);
  if (others.length) {
    const names = others.slice(0, 5).map((t) => `${t.number} ${nameOf(t)}${t.armed ? '' : ' (not known)'}`).join(', ');
    throw new Error(`Other tracks are armed, and would be recorded too: ${names}${others.length > 5 ? ` and ${others.length - 5} more` : ''}. ${canArm ? 'logic_set_track with arm: false disarms one; if the person has armed it, ask them first' : 'No tool here disarms a track: the person can, with its R button'}. Nothing was done.`);
  }
  return `${selected.number} ${nameOf(selected)}`;
}
