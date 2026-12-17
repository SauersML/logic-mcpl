/**
 * Tools that work in Logic, and with `song` in a closed copy of a song
 * instead: no window, no waiting, whatever Logic plays or records meanwhile.
 * Only a copy that logic_copy has made is ever changed.
 */
import { basename } from 'node:path';
import type { Tool } from '../server.js';
import { CantChange, levelOf } from '../song-files.js';
import type { AnyChange, AnyChanged, Change, Changed, SavedSong, SongFiles } from '../song-files.js';
import { isSong, songPath } from '../songs.js';
import { panned, quoted } from '../view.js';
import type { Front, UiWire } from '../wires.js';
import { reasonOf } from './bounce.js';

export interface Copies { folder: string; files: SongFiles; ui?: Pick<UiWire, 'front'> }

/** A song as its file says it is. */
export interface Sight { path: string; saved: SavedSong }
/** What is to be changed, and what there is to say once that is done, to go on after "In "Try": ". */
export interface Planned { changes: AnyChange[]; says(changed: AnyChanged[]): string }
/** What the arguments of a tool mean in a closed copy. Changes nothing, and rejects if they mean nothing there. */
export type Plan<Args extends object = any> = (args: Args, song: Sight) => Planned | Promise<Planned>;

/** Why nothing can be done, and in which step, from 0. */
export class CantStep extends Error {
  constructor(message: string, readonly step: number) {
    super(message);
  }
}

/** Plans, made one change of the file: all of it or nothing. */
export interface All {
  changes: AnyChange[];
  /** Which file they were made for. */
  file: string;
  /** A sentence for each plan. */
  says(changed: AnyChanged[]): string[];
  /** For what change() and rehearse() reject with: throws it again, and says which step it was, if that is known. */
  blame(error: unknown): never;
}

export async function planAll({ files }: Pick<Copies, 'files'>, path: string, steps: { plan: Plan; args: object }[]): Promise<All> {
  const saved = await files.read(path), planned: Planned[] = [];
  for (const [step, { plan, args }] of steps.entries()) {
    try {
      planned.push(await plan(args, { path, saved }));
    } catch (error) {
      throw new CantStep(reasonOf(error), step);
    }
  }
  const list = planned.flatMap(({ changes }, step) => changes.map((change) => ({ change, step })));
  // New names come last: until then each step knows its track by the old one.
  const inOrder = [false, true].flatMap((names) => list.filter(({ change }) => (change.set === 'name') === names));
  return {
    changes: inOrder.map(({ change }) => change),
    file: saved.file,
    says: (changed) => planned.map(({ says }, step) => says(changed.filter((_, i) => inOrder[i]?.step === step))),
    blame: (error) => {
      const which = error instanceof CantChange ? inOrder[error.at] : undefined;
      throw which ? new CantStep(reasonOf(error), which.step) : error;
    },
  };
}

/** As an answer, unless nobody knows how it ended. */
export const refused = (why: string) => new Error(why.startsWith('Unknown: ') ? `${why}.` : `${why}. Nothing was changed.`);

/** `more` are arguments that only make sense there, and `about` is what is different there. */
export function inCopy<Args extends object>(tool: Tool, copies: Copies, plan: Plan<Args>, { more = {}, about }: { more?: Tool['args']; about?: string } = {}): Tool {
  const { folder, files, ui } = copies;
  const nothing = (error: unknown): never => { throw refused(reasonOf(error)); };
  return {
    ...tool,
    description: `${tool.description} With song, it's done in a closed copy that logic_copy has made, and Logic isn't touched.${about ? ` ${about}` : ''}`,
    args: { ...more, ...tool.args, song: { type: 'string', minLength: 1, description: `Only for a copy that logic_copy has made and that isn't open in Logic: its name in ${folder}, or its whole path` } },
    duringTake: (args: Args & { song?: string }) => args.song !== undefined || !!tool.duringTake?.(args),
    run: async ({ song, ...args }: Args & { song?: string }, cancelled) => {
      if (song === undefined) return tool.run(args, cancelled);
      const path = songPath(folder, song), called = quoted(basename(path, '.logicx'), 100);
      const all = await planAll(copies, path, [{ plan, args }]).catch(nothing);
      if (await inLogic(path, called, ui)) {
        await files.rehearse(path, all.changes, all.file).catch(nothing); // for a song that isn't a copy, or a change that can't be done, closing it would be no help
        throw refused(`${called} is open in Logic, which would write over the change when it saves. logic_together closes it, changes it and opens it again`);
      }
      const { changed } = await files.change(path, all.changes, all.file).catch(nothing);
      return `In ${called}: ${all.says(changed)[0]} Nothing else in its file is different.`;
    },
  };
}

/** What is in front in Logic, if it is this song. Rejects if that can't be seen: what Logic has open it would save over ours. */
export async function inLogic(path: string, called: string, ui?: Pick<UiWire, 'front'>): Promise<Front | undefined> {
  const front = await ui?.front().catch((error: unknown) => {
    if (/isn't running/.test(reasonOf(error))) return undefined;
    throw refused(`Whether ${called} is open in Logic can't be seen: ${reasonOf(error)}`);
  });
  return front && isSong(front, path) ? front : undefined;
}

function changedText(all: AnyChanged[]): string {
  const changed = all.filter((one): one is Changed => one.set !== 'line' && one.set !== 'region'), [first] = changed;
  const also = first?.also?.length ? ` ${first.also.length > 1 ? `Tracks ${first.also.join(', ')} play` : `Track ${first.also[0]} plays`} the same channel, so it holds there, too.` : '';
  const moved = changed.filter(({ automated }) => automated).map(({ set }) => (set === 'fader' ? 'volume' : set));
  return `track ${first?.track} ${quoted(first?.called ?? '?', 60)}: ${changed.map(oneText).join(', ')}.${also}`
    + (moved.length ? ` Its ${moved.join(' and ')} ${moved.length > 1 ? 'are' : 'is'} automated: when the song plays, that counts, and not what was set now.` : '');
}

function oneText({ set, was, now }: Changed): string {
  const say = (value: Changed['now']) => (set === 'fader' ? levelOf(value as number | null) : set === 'pan' ? panned(value as number) : set === 'mute' ? (value ? 'muted' : 'not muted') : set === 'monitor' ? (value ? 'on' : 'off') : quoted(String(value), 100));
  const what = { fader: 'volume ', pan: 'pan ', mute: '', monitor: 'Input Monitoring ', name: 'called ' }[set];
  return `${what}${say(now)}${was === now ? ' already' : ` (was ${say(was)})`}`;
}

interface TrackArgs { track?: number; name?: string; tracks?: unknown; all?: true; select?: true; volumeDb?: number; pan?: number; mute?: boolean; solo?: boolean; arm?: boolean; monitor?: boolean; newName?: string }

/** For logic_set_track. */
export const trackPlan: Plan<TrackArgs> = (args) => ({ changes: trackChanges(args), says: changedText });

function trackChanges({ track, name, tracks, all: every, select, volumeDb, pan, mute, solo, arm, monitor, newName }: TrackArgs): Change[] {
  if (select || [solo, arm].some((one) => one !== undefined)) throw new Error('In a closed copy nothing can be selected, soloed or armed: give volumeDb, pan, mute, monitor or newName. Nothing was changed.');
  if (tracks || every || track === undefined || name === undefined) throw new Error('In a closed copy each call is for one track: give track and name. logic_together takes many of them. Nothing was changed.');
  const at = { track, called: name };
  const all: Change[] = [
    ...(volumeDb === undefined ? [] : [{ set: 'fader' as const, ...at, to: volumeDb }]),
    ...(pan === undefined ? [] : [{ set: 'pan' as const, ...at, to: pan }]),
    ...(mute === undefined ? [] : [{ set: 'mute' as const, ...at, to: mute }]),
    ...(monitor === undefined ? [] : [{ set: 'monitor' as const, ...at, to: monitor }]),
    ...(newName === undefined ? [] : [{ set: 'name' as const, ...at, to: newName.trim() }]), // last: until then the old name is the check
  ];
  if (!all.length) throw new Error('Give at least one of volumeDb, pan, mute, monitor and newName. Nothing was changed.');
  return all;
}

/** What logic_set_track can do in a copy, whether or not it can do it in the open song. */
export const ONLY_IN_COPY: Tool['args'] = {
  monitor: { type: 'boolean', description: 'Input Monitoring: while the song is open in Logic, what comes in from a microphone is heard. It is off in every new copy. Only with song' },
  newName: { type: 'string', minLength: 1, maxLength: 100, description: 'What the track is called from now on. Only with song' },
};
