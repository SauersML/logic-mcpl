/**
 * Tools that work in Logic, and with `song` in a closed copy of a song
 * instead: no window, no waiting, whatever Logic plays or records meanwhile.
 * Only a copy that logic_copy has made is ever changed.
 */
import { basename } from 'node:path';
import type { Tool } from '../server.js';
import { levelOf } from '../song-files.js';
import type { Change, Changed, SongFiles } from '../song-files.js';
import { isSong, songPath } from '../songs.js';
import { panned, quoted } from '../view.js';
import type { UiWire } from '../wires.js';
import { reasonOf } from './bounce.js';

export interface Copies { folder: string; files: SongFiles; ui?: Pick<UiWire, 'front'> }

/** Does it in the song at this path, and says what has changed, to go on after "In "Try": ". `ready` comes right before the change: it rejects if Logic has that song open. */
export type InCopy<Args> = (args: Args, path: string, ready: () => Promise<void>) => Promise<string>;

/** For a tool whose arguments say already what is to be changed: `changes` makes that of them, or throws. */
export function alsoInCopy<Args extends object>(tool: Tool, copies: Copies, changes: (args: Args) => Change[], more: Tool['args'] = {}): Tool {
  return inCopy<Args>(tool, copies, async (args, path, ready) => {
    const wanted = changes(args);
    await ready();
    const { changed } = await copies.files.change(path, wanted).catch((error: unknown) => { throw refused(reasonOf(error)); });
    return changedText(changed);
  }, { more });
}

/** As an answer, unless nobody knows how it ended. */
export const refused = (why: string) => new Error(why.startsWith('Unknown: ') ? `${why}.` : `${why}. Nothing was changed.`);

/** `more` are arguments that only make sense there, and `about` is what is different there. */
export function inCopy<Args extends object>(tool: Tool, { folder, ui }: Copies, work: InCopy<Args>, { more = {}, about }: { more?: Tool['args']; about?: string } = {}): Tool {
  return {
    ...tool,
    description: `${tool.description} With song, it's done in a closed copy that logic_copy has made, and Logic isn't touched.${about ? ` ${about}` : ''}`,
    args: { ...more, ...tool.args, song: { type: 'string', minLength: 1, description: `Only for a copy that logic_copy has made and that isn't open in Logic: its name in ${folder}, or its whole path` } },
    duringTake: (args: Args & { song?: string }) => args.song !== undefined || !!tool.duringTake?.(args),
    run: async ({ song, ...args }: Args & { song?: string }, cancelled) => {
      if (song === undefined) return tool.run(args, cancelled);
      const path = songPath(folder, song), called = quoted(basename(path, '.logicx'), 100);
      return `In ${called}: ${await work(args as Args, path, () => closed(path, called, ui))} Nothing else in its file is different.`;
    },
  };
}

/** What Logic has open it would save over ours. Rejects unless the song certainly isn't in front there. */
async function closed(path: string, called: string, ui?: Pick<UiWire, 'front'>): Promise<void> {
  if (!ui) return;
  const front = await ui.front().catch((error: unknown) => {
    if (/isn't running/.test(reasonOf(error))) return undefined;
    throw new Error(`Whether ${called} is open in Logic can't be seen: ${reasonOf(error)}. Nothing was changed.`);
  });
  if (front && isSong(front, path)) throw new Error(`${called} is open in Logic, which would write over the change when it saves. Work in Logic, without song, or let the song be closed first. Nothing was changed.`);
}

function changedText(changed: Changed[]): string {
  const [first] = changed;
  const also = first?.also?.length ? ` ${first.also.length > 1 ? `Tracks ${first.also.join(', ')} play` : `Track ${first.also[0]} plays`} the same channel, so it holds there, too.` : '';
  const moved = changed.filter(({ automated }) => automated).map(({ set }) => (set === 'fader' ? 'volume' : set));
  return `track ${first?.track} ${quoted(first?.called ?? '?', 60)}: ${changed.map(oneText).join(', ')}.${also}`
    + (moved.length ? ` Its ${moved.join(' and ')} ${moved.length > 1 ? 'are' : 'is'} automated: when the song plays, that counts, and not what was set now.` : '');
}

function oneText({ set, was, now }: Changed): string {
  const say = (value: Changed['now']) => (set === 'fader' ? levelOf(value as number | null) : set === 'pan' ? panned(value as number) : set === 'mute' ? (value ? 'muted' : 'not muted') : quoted(String(value), 100));
  const what = { fader: 'volume ', pan: 'pan ', mute: '', name: 'called ' }[set];
  return `${what}${say(now)}${was === now ? ' already' : ` (was ${say(was)})`}`;
}

interface TrackArgs { track: number; name: string; select?: true; volumeDb?: number; pan?: number; mute?: boolean; solo?: boolean; newName?: string }

/** For logic_set_track. */
export function trackChanges({ track, name, select, volumeDb, pan, mute, solo, newName }: TrackArgs): Change[] {
  if (select || solo !== undefined) throw new Error('In a closed copy nothing can be selected or soloed: give volumeDb, pan, mute or newName. Nothing was changed.');
  const at = { track, called: name };
  const all: Change[] = [
    ...(volumeDb === undefined ? [] : [{ set: 'fader' as const, ...at, to: volumeDb }]),
    ...(pan === undefined ? [] : [{ set: 'pan' as const, ...at, to: pan }]),
    ...(mute === undefined ? [] : [{ set: 'mute' as const, ...at, to: mute }]),
    ...(newName === undefined ? [] : [{ set: 'name' as const, ...at, to: newName.trim() }]), // last: until then the old name is the check
  ];
  if (!all.length) throw new Error('Give at least one of volumeDb, pan, mute and newName. Nothing was changed.');
  return all;
}

export const NEW_NAME: Tool['args'] = { newName: { type: 'string', minLength: 1, maxLength: 100, description: 'What the track is called from now on. Only with song' } };
