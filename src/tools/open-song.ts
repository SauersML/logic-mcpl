import { basename, isAbsolute, join } from 'node:path';
import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import type { Tool } from '../server.js';
import { isSong, makeWay, openFile, openNow, until } from '../songs.js';
import type { OurSongs } from '../songs.js';
import { duration, quoted } from '../view.js';
import type { Clock, UiWire } from '../wires.js';
import type { Saw } from './add-track.js';
import { reasonOf } from './bounce.js';
import type { Saved, Shelf } from './new-song.js';

/** Guess. How long after a song is open its tracks may still be missing. */
const LISTS_MS = 5000;

type List = Awaited<ReturnType<UiWire['tracks']>>;

/** Opens a song that is there already. What it says of the song is from Logic's window and from the song's own file. */
export function openSongTool({ ui, clock }: { ui: UiWire; clock: Clock }, session: () => Session, { folder, shelf, ours, saw, told, knows, forget }: {
  /** Where songs lie that are asked for by their name alone. */
  folder: string;
  shelf: Shelf;
  ours: OurSongs;
  saw: Saw;
  /** Hears what the saved song says about itself. */
  told(saved: Saved): void;
  /** What is remembered of lines may be gone: a song comes as it was saved, whoever closed it. */
  forget(): void;
  /** Whether a line or a track in it is known to be ours. Left out: what no tool here could do anything with. */
  knows(list: List): { line?: boolean; track?: boolean };
}): Tool {
  const stage = { ui, clock, disk: shelf };

  const pathOf = (song: string): string => {
    const given = song.trim().replace(/\/+$/, '');
    if (isAbsolute(given)) {
      if (!given.endsWith('.logicx')) throw new Error(`${quoted(given, 300)} is no song of Logic's: their names end in .logicx. Nothing was done.`);
      return given;
    }
    if (given.includes('/')) throw new Error('Give the name of a song alone, or its whole path. Nothing was done.');
    return join(folder, `${given.replace(/\.logicx$/i, '')}.logicx`);
  };

  return {
    name: 'logic_open_song',
    description: 'Open a song that is there already: one of your own that you go on with, or one that the person has asked for. '
      + 'The open song is closed first, and only if it has nothing unsaved, or else nothing happens. Logic must be stopped.',
    effect: 'edits',
    busy: 'A song is being opened',
    checksItself: true,
    args: {
      song: { type: 'string', minLength: 1, description: `The name of a song in ${folder}, or the whole path of one that lies elsewhere` },
      again: { type: 'boolean', description: 'true closes the song and opens it anew, if it is the one that is open. So you see it as it was saved' },
    },
    required: ['song'],
    run: async ({ song, again }: { song: string; again?: boolean }, cancelled) => {
      const untouched = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was done.`); };
      const path = pathOf(song), called = quoted(basename(path, '.logicx'), 100);
      const file = await shelf.times(path).catch(untouched);
      if (!file) throw new Error(`There is no song at ${quoted(path, 300)}. The person knows what it is called and where it lies. Nothing was done.`);

      let seen = await ui.front().catch(untouched);
      const old = openNow(seen), same = isSong(seen, path);
      if (same && !again) return `${called} is open already, and was left as it is. With again: true it is closed and opened anew.`;
      /** What is different by now, whatever comes next. */
      let closed = '';
      if (old !== null) {
        const running = notAtRest(session().transport);
        if (running) throw new Error(`${running}. Nothing was done.`);
        seen = await makeWay(stage, seen, ours, cancelled, 'Nothing was opened.');
        closed = ` ${quoted(old, 100)} ${same ? 'was closed first' : 'is closed'}. It had nothing unsaved.`;
      }
      forget();
      await openFile(stage, path, seen, cancelled).catch(({ message }: Error) => {
        if (!closed) throw new Error(message);
        throw new Error(/^Unknown: /.test(message) ? `${message}${closed}` : `Only in part:${closed} But ${called} isn't open: ${reasonOf(message)}.`);
      });

      const list = await until(clock, LISTS_MS, cancelled, async () => {
        const front = await ui.front(), now = isSong(front, path) ? await ui.tracks(front) : undefined;
        if (!now?.all || !now.tracks.length) return undefined;
        saw(front, now, false);
        return now;
      });
      // Logic never tells us a song's tempo. Its file does.
      const saved = await shelf.read(path, []).catch(() => undefined), moves = (saved?.tempos?.length ?? 1) > 1;
      if (saved) told(moves ? { ...saved, tempo: undefined } : saved); // no single tempo is right for the song then
      const frame = [moves ? 'its tempo changes on the way' : saved?.tempo !== undefined && `${Math.round(saved.tempo * 100) / 100} bpm`, saved?.time].filter(Boolean).join(', ');
      const { line, track } = list ? knows(list) : {};
      return [
        `${called} is open${file.written ? `, as it was saved ${duration(Math.max(0, shelf.now() - file.written))} ago` : ''}${frame && `: ${frame}`}.${closed}`,
        list ? `Logic shows ${list.tracks.length === 1 ? 'one track' : `${list.tracks.length} tracks`} in it${list.more ? ', and there may be more below' : ''}.` : "Its tracks couldn't be read yet; logic_session shows them.",
        ...(line === false ? ['No line in it is known here as one of yours. So logic_automate draws nothing where something moves already, also if you have drawn that before this server started.'] : []),
        ...(track === false ? ['None of its tracks is known here as one of yours, so logic_remove_part takes none of them away.'] : []),
      ].join('\n');
    },
  };
}
