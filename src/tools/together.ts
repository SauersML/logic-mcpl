/**
 * Several changes to a copy of a song in one call: all of them or none. If
 * the copy is open in Logic, it is closed for that and opened again, behind
 * everything, with the playhead where it was. But never while a person is in
 * it: then it is changed live beside them, track by track, or if that can't be
 * done, a new copy is made, and theirs stays open as it is.
 */
import { basename } from 'node:path';
import { doing } from '../doing.js';
import type { Desk } from '../desk.js';
import type { Transport } from '../logic.js';
import { placeFrom } from '../place.js';
import type { Tool } from '../server.js';
import { leftOut } from '../song-files.js';
import type { AnyChanged } from '../song-files.js';
import { makeWay, openFile, songPath } from '../songs.js';
import type { OurSongs, Stage } from '../songs.js';
import { quoted } from '../view.js';
import type { Front } from '../wires.js';
import { reasonOf } from './bounce.js';
import { CantStep, inLogic, planAll, refused } from './in-copy.js';
import type { Copies, Plan } from './in-copy.js';
import { canGo, putPlayhead } from './playhead.js';

/** Guess. As many as somebody can still follow in one answer. */
const MOST_STEPS = 40;

interface Step { tool: string; arguments: Record<string, unknown> }
interface Asked { song: string; as?: string; steps: Step[] }
/** What it takes to close a song in Logic and open it again. */
interface InLogic { stage: Stage; desk: Desk; ours: OurSongs; /** What is remembered of lines may be gone. */ forget(): void; /** Why the song has to stay open, if a person is in it. */ somebody(): Promise<string | undefined>;
  /** logic_set_track in this open song, with these arguments: what it can do beside a person, without a window, a text field or their playhead. */
  beside: { args: string[]; /** Also while Logic plays. */ playing: boolean; run(front: Front, args: object, cancelled: AbortSignal): Promise<string> } }

const calledAt = (path: string) => quoted(basename(path, '.logicx'), 100);
const unknown = (message: string) => message.startsWith('Unknown: ');
/** For the middle of a sentence: why the song stays open, or undefined if it stands still. */
const goesOn = ({ state }: Transport) => (state === 'stopped' ? undefined
  : state === 'playing' ? 'Logic is playing' : state === 'recording' ? 'a take is running' : "Logic hasn't said whether it is playing");

/** `plans` are the tools that work in a closed copy, by name, and `wrong` says what is wrong with the arguments for one of them. */
export function togetherTool(copies: Copies, plans: Record<string, Plan>, wrong: (tool: string, args: object) => string | null | undefined, logic?: InLogic): Tool {
  const { folder, files, ui } = copies, names = Object.keys(plans);

  return {
    name: 'logic_together',
    description: `Several changes to a copy of a song in one call: all of them or none. Each step is a call of ${names.join(' or ')}, as you would make it with song, but song is said only once. `
      + 'If the copy is open in Logic, it is closed, changed and opened again behind all other programs, with the playhead where it was. For that it must have nothing unsaved. '
      + 'While the person is in it, it stays open: volume, pan, mute and input monitoring are then changed live beside them, one after the other. For anything else' + (logic?.beside.playing ? '' : ', or while it plays') + ', the changes go into a new copy, and theirs stays untouched. '
      + 'With as, too, whatever is open in Logic stays open. The answer says what each step has done. If one of them can\'t be done, it says which and why, and the song stays as it was.',
    effect: 'edits',
    beside: () => true, // it looks itself whether somebody is in the song, and leaves it open then
    busy: 'A song is being changed',
    checksItself: true,
    song: 'file',
    args: {
      song: { type: 'string', minLength: 1, description: `A copy that logic_copy has made: its name in ${folder}, or its whole path. With as it can be any song, and so it can while the person is in it` },
      as: { type: 'string', minLength: 1, maxLength: 100, description: 'Makes a new copy with this name first, changes that one, and leaves song as it is. A song that Logic itself has saved is changed only this way' },
      steps: {
        type: 'array', minItems: 1, maxItems: MOST_STEPS,
        description: 'In the order in which the answer tells them. In all of them a track has the name that it has now, also if one of them gives it a new one',
        items: { type: 'object', properties: { tool: { enum: names }, arguments: { type: 'object', description: 'What that tool takes, without song' } }, required: ['tool', 'arguments'], additionalProperties: false },
      },
    },
    required: ['song', 'steps'],
    run: async ({ song, as, steps }: Asked, cancelled) => {
      const path = songPath(folder, song), called = calledAt(path);
      const cant = (step: number, why: string) => refused(steps.length === 1 ? why : `Step ${step + 1}, ${steps[step]!.tool}: ${why}. So none of the ${steps.length} steps was done`);
      const nothing = (error: unknown): never => {
        const why = reasonOf(error);
        if (error instanceof CantStep) throw cant(error.step, why);
        throw refused(as === undefined && /Make a copy of it/.test(why) ? `${why}. With as, this tool does that in the same call` : why);
      };
      steps.forEach(({ tool, arguments: args }, i) => {
        const why = 'song' in args ? 'song is said once, for all steps' : wrong(tool, args);
        if (why) throw cant(i, reasonOf(why));
      });

      const all = await planAll(copies, path, steps.map(({ tool, arguments: args }) => ({ plan: plans[tool]!, args }))).catch(nothing);
      const blamed = (error: unknown): never => { try { return all.blame(error); } catch (why) { return nothing(why); } };
      const front = await inLogic(path, called, ui);
      if (front && !logic && as === undefined) throw refused(`${called} is open in Logic, and can't be closed from here`);
      const plays = () => logic && goesOn(logic.desk.transport);
      const stays = async () => (front && logic && as === undefined ? plays() ?? await logic.somebody() : undefined);
      let theirs = await stays(); // why their song stays open, and a new copy is made
      // Before anything is closed or copied it is certain that all of it can be done.
      await files.rehearse(path, all.changes, all.file, as !== undefined || theirs !== undefined).catch(blamed);
      if (cancelled.aborted) throw refused('Cancelled');
      theirs ??= await stays(); // that took a while

      if (theirs !== undefined && front && logic && (!plays() || (logic.beside.playing && logic.desk.transport.state === 'playing'))) {
        const alone = steps.findIndex(({ tool, arguments: args }) => tool !== 'logic_set_track' || Object.keys(args).some((key) => !logic.beside.args.includes(key)));
        if (alone >= 0) theirs += `, and step ${alone + 1}, ${steps[alone]!.tool}, can't be done beside them in the open song`;
        // Only a copy that was made here is changed under its own name.
        else if (await files.rehearse(path, all.changes, all.file).then(() => true, () => false)) return live(logic, front, called, theirs, steps, cancelled);
      }

      let goal = path, { file } = all, without = '';
      const work = async (): Promise<string> => {
        if (as !== undefined || theirs !== undefined) {
          const made = await files.copy(path, as, all.file);
          [goal, file, without] = [made.copy, made.file, leftOut(made)]; // its file is another one if a microphone was on in the song
        }
        const { changed } = await files.change(goal, all.changes, file).catch((error: unknown) => {
          if (goal === path || unknown(reasonOf(error))) throw error;
          throw new Error(`${reasonOf(error)}. ${calledAt(goal)} was made before that, a copy with nothing changed in it`);
        });
        return told(changed);
      };
      const told = (changed: AnyChanged[]) => [
        `${goal === path ? '' : `${calledAt(goal)} is a new copy of ${called}.${without} `}In ${calledAt(goal)}, ${steps.length === 1 ? 'the step is' : `all ${steps.length} steps are`} done:`,
        ...all.says(changed).map((said, i) => `${i + 1}. ${said}`),
        'Nothing else in its file is different.',
      ].join('\n');
      if (front && (as !== undefined || theirs !== undefined)) { // the copy is another file, so nothing has to be closed for it
        const done = await work().catch(blamed);
        return `${done}\n${called} is open in Logic and was left alone${theirs === undefined ? '' : `: ${theirs}`}. What isn't saved there isn't in the copy. logic_open_song opens ${calledAt(goal)}${theirs === undefined ? '' : ' once they have finished'}.`;
      }
      if (!front || !logic) return work().catch(blamed);

      const { stage, desk, ours, forget } = logic, { position } = desk.transport;
      const seen = await makeWay(stage, front, ours, cancelled, 'Nothing was changed.');
      forget();
      // From here on nothing breaks this off: half of it would be a song that is closed.
      const done = await doing(`changing ${called}`, work).catch((error: unknown) => {
        try { return blamed(error); } catch (why) { return why as Error; }
      });
      const failed = done instanceof Error;
      const opened = await openFile(stage, path, seen).catch((error: Error) => error);
      if (opened instanceof Error) {
        const so = failed ? done.message : done;
        throw new Error(unknown(opened.message) ? `${opened.message}\nBefore that, ${called} was closed. ${so}`
          : `Only in part: ${called} was closed, and isn't open: ${reasonOf(opened)}. logic_open_song opens it. ${so}`);
      }
      if (failed) throw new Error(`${done.message} ${called} was closed for this and is open again${unknown(done.message) ? '' : ', as it was'}.`);
      return [
        done,
        `${called} was open in Logic and was closed for this. It is open again. ${await putBack(logic, opened.now, position)}`,
        ...(opened.missing ? [opened.missing] : []),
      ].join('\n');
    },
  };
}

/** One step after the other in the song that the person is in. They see and hear it, so it stops at the first that doesn't work. */
async function live({ beside }: InLogic, front: Front, called: string, theirs: string, steps: Step[], cancelled: AbortSignal): Promise<string> {
  const said: string[] = [];
  const done = () => said.map((one, i) => `\n${i + 1}. ${one}`).join('');
  for (const [i, { arguments: args }] of steps.entries()) {
    const step = steps.length === 1 ? '' : `Step ${i + 1}: `;
    try {
      if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');
      said.push(await beside.run(front, args, cancelled));
    } catch (error) {
      const why = reasonOf(error), left = steps.length - i - 1;
      if (!i && error instanceof Error && / Nothing was done\.$/.test(error.message)) throw new Error(`${step}${why}. Nothing was done.${left ? ' Nor was any other step.' : ''} The person is in ${called}, so it was to be changed live. With as, all of it goes into a new copy instead.`);
      throw new Error(`${/\bUnknown: /.test(why) ? 'Unknown' : 'Only in part'}: ${step}${why.replace(/\bUnknown: /, '')}.${left ? ` The ${left === 1 ? 'step' : `${left} steps`} after it ${left === 1 ? 'was' : 'were'} not tried.` : ''}`
        + (i ? ` Done before that, live in ${called}:${done()}` : ''));
    }
  }
  return `The person is in ${called} (${theirs}), so it stayed open, and ${steps.length === 1 ? 'this was' : `all ${steps.length} steps were`} done live in it. They see and hear it. It isn't saved yet:${done()}`;
}

/** The playhead goes back to where it was. It is sent there whatever the display shows, because that may still be from before. */
async function putBack({ stage: { ui }, desk }: InLogic, now: Front, was?: string): Promise<string> {
  if (was === undefined) return "Where the playhead was before couldn't be read.";
  if (!canGo(ui)) return `The playhead was at ${was} before, and can't be put there from here yet.`;
  const why = await (async () => putPlayhead(ui, desk, now, placeFrom(was)))().catch(reasonOf);
  return why === undefined ? `The playhead is at ${was}, as before.` : `The playhead was at ${was} before, and may be elsewhere now: ${why}.`;
}
