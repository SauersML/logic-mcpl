import { ALLOWS } from '../plug-in.js';
import type { Tool } from '../server.js';
import type { Condition } from '../wires.js';

/** With 142 programs for 18 processors, one look at Logic took over a minute, and ten bars took two [measured]. From where on it hurts is a guess. */
const CROWDED = 4;
/** A rule of the person's and no fault, so it stands apart from what is still closed. */
const SHUT = `Plug-in windows: shut, because they would come up in front of whatever the person is doing. So from here nobody can choose a setting of an instrument or effect, or read and turn its knobs. The person can do that, or allow it by starting this server with ${ALLOWS}. Whether a setting can be chosen without that window isn't known yet.`;
const SETUP = 'Logic Pro > Control Surfaces > Setup';

/** `look` reads the list of tracks, and says what was in the way or is out of sight. `closed`: what this version can't do in the real Logic yet, a sentence for each. `shut`: plug-in windows aren't allowed. `atWork`: what an edit is at right now. */
export function checkTool(check: () => Promise<Condition | string>, look: () => Promise<string | undefined> = async () => undefined, closed: string[] = [], shut = false, atWork: () => string | undefined = () => undefined): Tool {
  return {
    name: 'logic_check',
    description: 'Which ways into Logic are open, how the person can open the rest, and which tools are still closed. For when something doesn\'t work, or everything shows "?". While a call is at work, it says what that is at and for how long, also if your client has given it up. It changes nothing.',
    effect: 'reads',
    run: async () => {
      const busy = atWork();
      const now = await check();
      if (typeof now === 'string') return now; // Logic can't be reached at all
      const { running, greeted, locked, allowed, lowered, crowd = 0 } = now;
      const lines: string[] = [];
      if (busy) lines.push(`At work: ${busy} Don't send that call again before it is done.`);
      lines.push(running === 1 ? 'Logic Pro is running.' : running ? `${running} Logic Pros are running. Only one may.` : 'Logic Pro isn\'t running.');
      if (running) {
        lines.push(greeted
          ? 'Play, record and faders: open. Logic has greeted our control surface.'
          : `Play, record and faders: closed. Logic hasn't greeted our control surface. In ${SETUP} there should be one Mackie Control, with "logic-mcpl" as its Output Port and Input Port.`);
        lines.push(`Track names and menus: ${await windows(locked, allowed)}`);
      }
      if (running && greeted) {
        lines.push(`Can't be seen from here: whether that Mackie Control has "logic-mcpl" as its Input Port. A newly added one has "Any", and then notes that we play could press buttons. One look in ${SETUP} tells.`);
      }
      if (lowered.length) {
        lines.push(`Slow: something on this Mac has put ${list(lowered)} behind all other programs. The sound can drop out, and what we play can come late.`);
      }
      if (crowd > CROWDED) {
        lines.push(`Slow: this Mac has far more to do than it can, about ${Math.round(crowd)} programs for each processor. One look at Logic can take over a minute then, and playback crawls. It is better to wait, or the person can stop something else.`);
      }
      if (shut) lines.push(SHUT);
      if (closed.length) {
        lines.push("\nStill closed, because nobody has seen these work in the real Logic yet. Until then:", ...closed.map((one) => `- ${one}`));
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
