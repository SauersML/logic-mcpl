import { ALLOWS } from '../plug-in.js';
import type { Tool } from '../server.js';
import type { Track } from '../logic.js';
import { quoted } from '../view.js';
import type { Condition, Front } from '../wires.js';

/** With 142 programs for 18 processors, one look at Logic took over a minute, and ten bars took two [measured]. From where on it hurts is a guess. */
const CROWDED = 4;
/** A rule of the person's and no fault, so it stands apart from what is still closed. */
const SHUT = `Plug-in windows: shut, because they would come up in front of whatever the person is doing. So from here nobody can choose a setting of an instrument or effect, or read and turn its knobs. The person can do that, or allow it by starting this server with ${ALLOWS}. Whether a setting can be chosen without that window isn't known yet.`;
const SETUP = 'Logic Pro > Control Surfaces > Setup';

/** `look` reads the list of tracks, and says what was in the way or is out of sight. `inputs`: the tracks it has shown, and whether logic_set_track can switch what is on there. `closed`: what this version can't do in the real Logic yet, a sentence for each. `shut`: plug-in windows aren't allowed. `atWork`: what an edit is at right now. `front`: what Logic's windows are called. */
export function checkTool(check: () => Promise<Condition | string>, look: () => Promise<string | undefined> = async () => undefined, closed: string[] = [], shut = false, atWork: () => string | undefined = () => undefined, front?: () => Promise<Front>, inputs: { tracks(): Track[]; canArm: boolean } = { tracks: () => [], canArm: false }): Tool {
  return {
    name: 'logic_check',
    description: 'Which ways into Logic are open, how the person can open the rest, which tools are still closed, and which windows on the screen are Logic\'s. For when something doesn\'t work, everything shows "?", or a window has come up and the person asks whose it is. While a call is at work, it says what that is at and for how long, also if your client has given it up. It changes nothing.',
    effect: 'reads',
    run: async () => {
      const busy = atWork();
      const now = await check();
      if (typeof now === 'string') return now; // Logic can't be reached at all
      const { running, greeted, locked, allowed, lowered, crowd = 0, screen } = now;
      const lines: string[] = [];
      if (busy) lines.push(`At work: ${busy} Don't send that call again before it is done.`);
      lines.push(running === 1 ? 'Logic Pro is running.' : running ? `${running} Logic Pros are running. Only one may.` : 'Logic Pro isn\'t running.');
      if (running) {
        lines.push(greeted
          ? 'Play, record and faders: open. Logic has greeted our control surface.'
          : `Play, record and faders: closed. Logic hasn't greeted our control surface. In ${SETUP} there should be one Mackie Control, with "logic-mcpl" as its Output Port and Input Port.`);
        lines.push(`Track names and menus: ${await windows(locked, allowed)}`);
        lines.push(...openInputs(inputs.tracks(), inputs.canArm));
        if (screen) lines.push(await onScreen(screen, allowed && !busy));
      }
      if (running && greeted) {
        lines.push(`Can't be seen from here: whether that Mackie Control has "logic-mcpl" as its Input Port. A newly added one has "Any", and then notes that we play could press buttons. One look in ${SETUP} tells.`);
      }
      if (lowered.length) {
        lines.push(`Slow: something on this Mac gives ${list(lowered)} less computing time than all other programs. The sound can drop out, and what we play can come late.`);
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

  async function onScreen({ windows: shown, front: first }: NonNullable<Condition['screen']>, ask: boolean): Promise<string> {
    if (!shown) return "On the screen: no window of Logic's. What has come up there is from another program or from macOS. This server has no windows of its own.";
    const { title, plugIn, dialog }: Front = ask && front ? await front().catch(() => ({})) : {};
    const known = [title && `the one called ${quoted(title, 100)}`, plugIn && "a plug-in's", dialog && `one that says ${quoted(dialog, 300)}`].filter((one) => typeof one === 'string' && one !== '') as string[];
    return `On the screen: ${shown === 1 ? 'one window' : `${shown} windows`} of Logic's${known.length ? `, ${shown > known.length ? 'among them ' : ''}${list(known)}` : ''}. Logic is ${first ? 'in front of the other programs' : 'behind another program'}. `
      + 'All other windows are from other programs or from macOS. This server has none of its own.';
  }

  async function windows(locked: boolean, allowed: boolean): Promise<string> {
    if (!allowed) {
      return 'closed. The person can allow Accessibility for the app that started this server, in System Settings > Privacy & Security > Accessibility, and then start it again.';
    }
    if (locked) return 'closed while the screen is locked.';
    return await look() ?? 'open.';
  }
}

/** Nobody should find out by a whistle that a microphone is open, or by a take on the wrong track that one was armed. But somebody may be singing there. */
function openInputs(tracks: Track[], canArm: boolean): string[] {
  const named = (some: Track[]) => list(some.map(({ number, name }) => `${number} ${quoted(name ?? '?', 60)}`));
  const [heard, armed] = [tracks.filter(({ monitor }) => monitor), tracks.filter((one) => one.armed)];
  const off = (arg: string, button: string) => (canArm
    ? `If it wasn't you who switched it on, ask the person first: they may need it now. logic_set_track with all: true and ${arg}: false switches it off everywhere.`
    : `The person can switch it off, with the ${button} button in the track's header.`);
  return [
    ...(heard.length ? [`Input monitoring is on at ${named(heard)}: what comes in there is heard at once. ${off('monitor', 'I')}`] : []),
    ...(armed.length ? [`Record enable is on at ${named(armed)}: a take would go there, too. ${off('arm', 'R')}`] : []),
  ];
}

const list = (names: string[]) => names.join(', ').replace(/, ([^,]*)$/, ' and $1');
