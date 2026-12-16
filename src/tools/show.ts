import type { Session } from '../logic.js';
import { MOVES_MS } from '../panes.js';
import type { LookAt } from '../picture.js';
import type { Tool } from '../server.js';
import { until } from '../songs.js';
import { viewSession } from '../view.js';
import type { Clock, Front, Pane, UiWire, View } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import { reasonOf } from './bounce.js';

type Looking = UiWire & Required<Pick<UiWire, 'panes' | 'views' | 'pane'>>;
type Part = Pane | View;
type Seen = Partial<Record<Part, boolean>>;

/** The switch for each, and how to speak of it at the beginning of a sentence. */
const PARTS = {
  'piano roll': { which: 'Editors', name: 'The piano roll', many: false, words: ['open', 'closed'] },
  mixer: { which: 'Mixer', name: 'The Mixer', many: false, words: ['open', 'closed'] },
  'smart controls': { which: 'Smart Controls', name: 'The Smart Controls', many: true, words: ['open', 'closed'] },
  automation: { which: 'Automation', name: 'Automation', many: false, words: ['shown', 'hidden'] },
} as const;
const BACK = 'as it was';
type What = keyof typeof PARTS | typeof BACK;

const CALLED: Record<Part, string> = { Mixer: 'the Mixer', Editors: 'the editor', 'List Editors': 'the lists', 'Smart Controls': 'the Smart Controls', Automation: 'the automation', 'Piano Roll': 'the piano roll' };
const ALL = Object.keys(CALLED) as Part[];

export function canShow(ui: UiWire | undefined): ui is Looking {
  return !!(ui?.panes && ui.views && ui.pane);
}

/**
 * Opens a part of Logic's window, leaves it so, and says what is there: the
 * person is to see it, and so is the agent. `refresh` reads tracks and faders,
 * and says what is wrong with that.
 */
export function showTool({ ui, clock }: { ui: Looking; clock: Clock }, session: () => Session, refresh: () => Promise<string | undefined>, lookAt: LookAt): Tool {
  /** What is different because of this tool, and how it was before, in this song. */
  const changed = new Map<Part, boolean>();
  let home: Front | undefined;

  const look = async (): Promise<Seen> => {
    const front = await ui.front();
    // The Mixer needn't wait for a switch elsewhere that can't be read.
    return { ...await ui.panes(front), ...await ui.views(front).catch(() => ({})) };
  };

  /** Presses at most once. Returns whether it had to. */
  const turn = async (which: Part, shown: boolean): Promise<boolean> => {
    const now = (await look())[which];
    if (now === shown) return false;
    if (now === undefined) throw new Error(`It can't be told for certain which switch in Logic's window is for ${CALLED[which]}, so only the person can press it`);
    await ui.pane(await ui.front(), which, shown);
    if (!await until(clock, MOVES_MS, undefined, async () => ((await look())[which] === shown ? true : undefined))) {
      throw new Error(`Unknown: Logic was asked once to ${shown ? 'show' : 'close'} ${CALLED[which]}, and it can't be seen that it did. Look with logic_look before you try again.`);
    }
    return true;
  };

  /** The piano roll is one tab of the editor, and only there for notes. */
  const pianoRoll = async (): Promise<boolean> => {
    const opened = await turn('Editors', true);
    const tab = await until(clock, MOVES_MS, undefined, async () => (await look())['Piano Roll']);
    const so = opened ? 'Only in part: the editor is open now' : 'The editor is open';
    if (tab === undefined) throw new Error(`${so}, but it has no piano roll for what is selected. It has one for a region with notes: select such a track first, with logic_set_track.`);
    const turned = await turn('Piano Roll', true).catch((error) => {
      if (reasonOf(error).startsWith('Unknown: ')) throw error;
      throw new Error(`${so}, but not at the piano roll: ${reasonOf(error)}.`);
    });
    return opened || turned;
  };

  /** What can be read there. */
  const contents = async (what: keyof typeof PARTS): Promise<string> => {
    const problem = await refresh();
    const picture = ui.photo ? ' logic_look with picture: true shows them.' : '';
    const [selected, ...more] = session().tracks.filter((track) => track.selected);
    return [
      what === 'mixer' ? viewSession(session())
        : selected && !more.length ? await lookAt(selected)
        : 'Not exactly one track is selected, so there may be nothing to see. logic_set_track selects one.',
      what === 'smart controls' && `The knobs can't be read in words yet.${picture}`,
      what === 'automation' && `The lines can't be read in words yet.${picture}`,
      problem,
    ].filter(Boolean).join('\n\n');
  };

  /** Only what is still as this tool left it. What the person has changed since stays. */
  const back = async (): Promise<string> => {
    // First what has to go, or there may be no room for what comes back.
    for (const [which, before] of [...changed].sort(([, one], [, other]) => Number(one) - Number(other))) {
      if (which !== 'Piano Roll') await turn(which, before); // no tab closes by itself
    }
    const now = await look();
    const other = changed.get('Piano Roll') === false && now['Piano Roll'] === true;
    changed.clear();
    return `The window is as it was before.${other ? ' Only the editor is still at the piano roll; it showed something else.' : ''}`;
  };

  const go = async (what: keyof typeof PARTS, shown: boolean, before: Seen): Promise<string> => {
    const { which, name, many, words } = PARTS[what];
    if (what === 'piano roll' && !shown && before.Editors && before['Piano Roll'] !== true) return "The piano roll isn't open. The editor shows something else, and that was left alone.";
    const pressed = await (what === 'piano roll' && shown ? pianoRoll() : turn(which, shown));
    const after = await look().catch((): Seen => ({}));
    const gone = ALL.filter((one) => one !== which && one !== 'Piano Roll' && before[one] && after[one] === false).map((one) => CALLED[one]);
    const so = words[shown ? 0 : 1];
    return [
      `${name} ${pressed ? `${many ? 'are' : 'is'} ${so} now` : `${many ? 'were' : 'was'} ${so} already`}.${gone.length ? ` Logic has closed ${gone.join(' and ')} for that.` : ''}`,
      ...(shown ? [await contents(what).catch((error) => `What is there can't be read: ${reasonOf(error)}.`)] : []),
    ].join('\n\n');
  };

  return {
    name: 'logic_show',
    description: "Open a part of Logic's window for the person, and read what is there: the piano roll with the notes of the selected track, the Mixer with all faders, the Smart Controls of its instrument, or the automation on the tracks. "
      + (ui.regions ? 'If only you want to look, take logic_look. ' : '')
      + `It stays open, and nothing in the song changes. Logic may close one part to make room for another, and the answer says so. "${BACK}" puts back what these calls have changed.`,
    effect: 'edits',
    args: {
      what: { enum: [...Object.keys(PARTS), BACK] },
      shown: { type: 'boolean', description: 'false closes it. true if left out' },
    },
    required: ['what'],
    run: async ({ what, shown = true }: { what: What; shown?: boolean }) => {
      const nothing = (error: unknown): never => {
        const { message } = error as Error;
        throw new Error(/^(Unknown|Only in part): /.test(message) ? message : `${reasonOf(error)}. Nothing was done.`);
      };
      const front = await ui.front().catch(nothing);
      const why = notNow(front);
      if (why) throw new Error(`${why}. Nothing was done.`);
      if (home && !sameProject(front, home)) changed.clear(); // another song has a window of its own
      home = front;
      if (what === BACK) return changed.size ? back().catch((error) => { throw new Error(`Only in part: something is still different. ${reasonOf(error)}.`); }) : 'There is nothing to put back.';

      const before = await look().catch(nothing);
      try {
        return await go(what, shown, before).catch(nothing);
      } finally {
        const after = await look().catch((): Seen => ({}));
        for (const one of ALL) {
          const [was, now] = [before[one], after[one]];
          if (was === undefined || now === undefined || was === now) continue;
          if (changed.get(one) === now) changed.delete(one);
          else if (!changed.has(one)) changed.set(one, was);
        }
      }
    },
  };
}
