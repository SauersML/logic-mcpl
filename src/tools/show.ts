import { MOVES_MS } from '../panes.js';
import type { LookAt } from '../picture.js';
import type { Tool } from '../server.js';
import { until } from '../songs.js';
import type { Clock, Pane, UiWire, View } from '../wires.js';
import { notNow } from './add-track.js';
import type { Saw } from './add-track.js';
import { reasonOf } from './bounce.js';

type Looking = UiWire & Required<Pick<UiWire, 'panes' | 'views' | 'pane'>>;
type What = 'piano roll' | 'mixer' | 'smart controls' | 'automation';

/** What it is called at the beginning of a sentence, now and before, and the words for open and closed. */
const CALLED: Record<What, [what: string, is: string, was: string, open: string, closed: string]> = {
  'piano roll': ['The piano roll', 'is', 'was', 'open', 'closed'], mixer: ['The Mixer', 'is', 'was', 'open', 'closed'],
  'smart controls': ['The Smart Controls', 'are', 'were', 'open', 'closed'], automation: ['Automation', 'is', 'was', 'shown', 'hidden'],
};
const PANES: Pane[] = ['Mixer', 'Editors', 'Smart Controls'];
const PARTS: Record<Pane | View, string> = { Mixer: 'the Mixer', Editors: 'the editor', 'Smart Controls': 'the Smart Controls', Automation: 'the automation', 'Piano Roll': 'the piano roll' };

export function canShow(ui: UiWire | undefined): ui is Looking {
  return !!(ui?.panes && ui.views && ui.pane);
}

/** Opens a part of Logic's window and leaves it so. The person is to see it, and so is the agent. */
export function showTool({ ui, clock }: { ui: Looking; clock: Clock }, saw: Saw, lookAt: LookAt): Tool {
  const look = async (): Promise<Partial<Record<Pane | View, boolean>>> => {
    const front = await ui.front();
    // The Mixer needn't wait for a switch elsewhere that can't be read.
    return { ...await ui.panes(front), ...await ui.views(front).catch(() => ({})) };
  };

  /** Presses at most once. Returns whether it had to. */
  const turn = async (which: Pane | View, shown: boolean): Promise<boolean> => {
    const now = (await look())[which];
    if (now === shown) return false;
    if (now === undefined) throw new Error(`It can't be told for certain which switch in Logic's window is for ${PARTS[which]}`);
    await ui.pane(await ui.front(), which, shown);
    if (!await until(clock, MOVES_MS, undefined, async () => ((await look())[which] === shown ? true : undefined))) {
      throw new Error(`Unknown: Logic was asked once to ${shown ? 'show' : 'close'} ${PARTS[which]}, and it can't be seen that it did. Look with logic_look before you try again.`);
    }
    return true;
  };

  /** The piano roll is one tab of the editor, and only there for notes. */
  const pianoRoll = async (): Promise<boolean> => {
    const opened = await turn('Editors', true);
    const tab = await until(clock, MOVES_MS, undefined, async () => (await look())['Piano Roll']);
    const so = opened ? 'Only in part: the editor is open now' : 'The editor was open already and stays so';
    if (tab === undefined) throw new Error(`${so}, but it has no piano roll for what is selected. It has one for a region with notes: select such a track first, with logic_set_track.`);
    const turned = await turn('Piano Roll', true).catch((error) => {
      if (reasonOf(error).startsWith('Unknown: ')) throw error;
      throw new Error(`${so}, but not at the piano roll: ${reasonOf(error)}.`);
    });
    return opened || turned;
  };

  /** What there is to see of the one selected track. */
  const track = async (): Promise<string> => {
    try {
      const front = await ui.front();
      const list = await ui.tracks(front);
      saw(front, list, false);
      const [selected, ...more] = list.tracks.filter((one) => one.selected);
      return selected && !more.length ? await lookAt(selected) : 'Not exactly one track is selected, so it may be empty.';
    } catch (error) {
      return `What it shows can't be read: ${reasonOf(error)}.`;
    }
  };

  return {
    name: 'logic_show',
    description: "Open or close a part of Logic's window: the piano roll with the notes of the selected track, the Mixer, the Smart Controls of its instrument, or the automation lines on the tracks. "
      + 'The person sees it, and logic_look does too. It stays that way, and nothing in the song changes. Logic may close one part to make room for another, and the answer says so.',
    effect: 'edits',
    args: {
      what: { enum: Object.keys(CALLED) },
      open: { type: 'boolean', description: 'false closes it. true if left out' },
    },
    required: ['what'],
    run: async ({ what, open = true }: { what: What; open?: boolean }) => {
      const nothing = (error: unknown): never => {
        const { message } = error as Error;
        throw new Error(/^(Unknown|Only in part): /.test(message) || message.startsWith('The editor was') ? message : `${reasonOf(error)}. Nothing was done.`);
      };
      const why = notNow(await ui.front().catch(nothing));
      if (why) throw new Error(`${why}. Nothing was done.`);
      const before = await look().catch(nothing);
      if (what === 'piano roll' && !open && before.Editors && before['Piano Roll'] !== true) return "The piano roll isn't open. The editor shows something else, and that was left alone.";

      const which = ({ 'piano roll': 'Editors', mixer: 'Mixer', 'smart controls': 'Smart Controls', automation: 'Automation' } as const)[what];
      const pressed = await (what === 'piano roll' && open ? pianoRoll() : turn(which, open)).catch(nothing);
      const after = await look().catch(() => undefined);
      const gone = PANES.filter((one) => one !== which && before[one] && after?.[one] === false).map((one) => PARTS[one]);
      const [name, is, was, shown, shut] = CALLED[what];
      const so = open ? shown : shut;
      return [
        `${name} ${pressed ? `${is} ${so} now` : `${was} ${so} already`}.${gone.length ? ` Logic has closed ${gone.join(' and ')} for that.` : ''}`,
        ...(what === 'piano roll' && open ? [await track()] : []),
      ].join('\n\n');
    },
  };
}
