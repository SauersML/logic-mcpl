import type { Tool } from '../server.js';
import type { Condition } from '../wires.js';

const SETUP = 'Logic Pro > Control Surfaces > Setup';

/** `look` reads the list of tracks, and says what was in the way or is out of sight. `knobs`: whether our script in Logic answers, if somebody has put it in. */
export function checkTool(check: () => Promise<Condition | string>, look: () => Promise<string | undefined> = async () => undefined, knobs?: () => boolean): Tool {
  return {
    name: 'logic_check',
    description: 'Which ways into Logic are open, and how the person can open the rest. For when something doesn\'t work, or everything shows "?". It changes nothing.',
    effect: 'reads',
    run: async () => {
      const now = await check();
      if (typeof now === 'string') return now; // Logic can't be reached at all
      const { running, greeted, locked, allowed, lowered } = now;
      const lines: string[] = [];
      lines.push(running === 1 ? 'Logic Pro is running.' : running ? `${running} Logic Pros are running. Only one may.` : 'Logic Pro isn\'t running.');
      if (running) {
        lines.push(greeted
          ? 'Play, record and faders: open. Logic has greeted our control surface.'
          : `Play, record and faders: closed. Logic hasn't greeted our control surface. In ${SETUP} there should be one Mackie Control, with "logic-mcpl" as its Output Port and Input Port.`);
        lines.push(`Track names and menus: ${await windows(locked, allowed)}`);
        if (knobs) {
          lines.push(`Knobs of plug-ins: ${knobs() ? 'open.' : `closed. Our script is in Logic's folder, but it hasn't said anything. In ${SETUP} there should be a device "logic-mcpl Knobs", with "logic-mcpl knobs" as its Output Port and Input Port. If it isn't there: New > Install, there.`}`);
        }
      }
      if (running && greeted) {
        lines.push(`Can't be seen from here: whether that Mackie Control has "logic-mcpl" as its Input Port. A newly added one has "Any", and then notes that we play could press buttons. One look in ${SETUP} tells.`);
      }
      if (lowered.length) {
        lines.push(`Slow: something on this Mac has put ${list(lowered)} behind all other programs. The sound can drop out, and what we play can come late.`);
      }
      return lines.join('\n');
    },
  };

  async function windows(locked: boolean, allowed: boolean): Promise<string> {
    if (!allowed) {
      return 'closed. The person can allow Accessibility for the app that started this server, in System Settings > Privacy & Security > Accessibility, and then start it again.';
    }
    if (locked) return 'closed while the screen is locked.';
    return await look() ?? 'open.';
  }
}

const list = (names: string[]) => names.join(', ').replace(/, ([^,]*)$/, ' and $1');
