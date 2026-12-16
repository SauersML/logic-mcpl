import type { Desk } from '../desk.js';
import type { Tool } from '../server.js';

/** One press for each call, so that there is never half an answer. */
const ACTIONS = {
  play: ['Playing', (desk: Desk) => desk.play()],
  stop: ['Stopped', (desk: Desk) => desk.stop()],
  'to start': ['At bar 1', (desk: Desk) => desk.toStart()],
  'cycle on': ['Cycle on', (desk: Desk) => desk.setCycle(true)],
  'cycle off': ['Cycle off', (desk: Desk) => desk.setCycle(false)],
  'click on': ['Click on', (desk: Desk) => desk.setClick(true)],
  'click off': ['Click off', (desk: Desk) => desk.setClick(false)],
} as const;

export function transportTool(desk: Desk): Tool {
  return {
    name: 'logic_transport',
    description: 'Play or stop, and switch the cycle or the metronome click on and off. Plays from where the playhead stands; "to start" puts it at bar 1. '
      + 'What is so already is left alone. It never records, and it does not stop a take. '
      + 'If someone else stops what you started, you get an event for it, provided your client takes events.',
    effect: 'edits',
    args: { action: { enum: Object.keys(ACTIONS) } },
    required: ['action'],
    duringTake: ({ action }) => action === 'stop', // doesn't wait for other edits; the desk refuses to end a take
    async run({ action }: { action: keyof typeof ACTIONS }) {
      const [done, press] = ACTIONS[action];
      const { before, after, confirmed } = await press(desk);
      if (!confirmed) {
        return `Unknown: "${action}" was pressed once, and Logic hasn't shown that it happened. It still may. Look with logic_session before you try again.`;
      }
      const { position } = desk.transport;
      const where = action === 'stop' && position !== undefined ? ` at ${position}` : '';
      return before === after ? `${done} already${where}. Nothing was pressed.` : `${done}${where}.`;
    },
  };
}
