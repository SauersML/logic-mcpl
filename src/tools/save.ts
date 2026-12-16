import type { Session } from '../logic.js';
import type { Tool } from '../server.js';
import { neverSaved, saveSong, songIn } from '../songs.js';
import type { OurSongs, Stage } from '../songs.js';
import { duration, quoted } from '../view.js';
import { reasonOf } from './bounce.js';

/** Saves the open song into its own file, and nowhere else. */
export function saveTool(stage: Stage, session: () => Session, ours: OurSongs): Tool {
  return {
    name: 'logic_save',
    description: 'Save the open song where it already is. A song made with logic_new_song since this server started needs nothing more. '
      + "Any other is somebody's own, and this writes over what they saved last: only if they have asked for it, and with the song's name. "
      + "Logic must be stopped. A song that has never been saved can't be saved from here yet.",
    effect: 'edits',
    args: { name: { type: 'string', minLength: 1, description: 'The name of the open song, as a check. Only for one that was not made from here' } },
    run: async ({ name }: { name?: string }, cancelled) => {
      const { state } = session().transport;
      if (state !== 'stopped') throw new Error(`${state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is playing; stop it first'}. Nothing was done.`);
      const seen = await stage.ui.front().catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); });
      const open = songIn(seen);
      if (open && !neverSaved(seen)) {
        const called = quoted(open, 100);
        if (name !== undefined && quoted(name.replace(/\.logicx$/, ''), 100) !== called) throw new Error(`The open song is ${called}, not ${quoted(name, 100)}. Nothing was done.`);
        if (name === undefined && !ours.has(seen)) {
          throw new Error(`The open song is ${called}, and it wasn't made from here. If the person wants it saved, call again with name: ${called}. Nothing was done.`);
        }
      }
      const { path, before, written } = await saveSong(stage, seen, cancelled);
      const ago = (at: number) => `${duration(Math.max(0, stage.disk.now() - at))} ago`;
      return `Saved ${quoted(open!, 100)} where it was, ${quoted(path, 300)}. Its file was written ${ago(written)}, and the time before that ${ago(before)}.`;
    },
  };
}
