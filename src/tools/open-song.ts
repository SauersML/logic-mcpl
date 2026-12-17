import { basename } from 'node:path';
import type { Desk } from '../desk.js';
import { absentText, microphoneText } from '../song-files.js';
import type { SongFiles } from '../song-files.js';
import type { Tool } from '../server.js';
import { isSong, makeWay, openFile, openNow, songPath, tracksOf } from '../songs.js';
import type { OurSongs } from '../songs.js';
import { SURE, endsPlayback } from '../sure.js';
import { duration, quoted } from '../view.js';
import type { Clock, UiWire } from '../wires.js';
import type { Saw } from './add-track.js';
import { reasonOf } from './bounce.js';
import type { Saved, Shelf } from './new-song.js';

type List = Awaited<ReturnType<UiWire['tracks']>>;

/** Opens a song that is there already. What it says of the song is from Logic's window and from the song's own file. */
export function openSongTool({ ui, clock }: { ui: UiWire; clock: Clock }, desk: Desk, { folder, copies, shelf, files, ours, saw, told, knows, forget }: {
  /** Where songs lie that are asked for by their name alone. */
  folder: string;
  shelf: Shelf;
  /** Reads the song's file before Logic does. */
  files?: Pick<SongFiles, 'read'>;
  ours: OurSongs;
  saw: Saw;
  /** Hears what the saved song says about itself. */
  told(saved: Saved): void;
  /** Whether a tool is there that works in a copy of a song that isn't open. */
  copies(): boolean;
  /** What is remembered of lines may be gone: a song comes as it was saved, whoever closed it. */
  forget(): void;
  /** Whether a line or a track in it is known to be ours. Left out: what no tool here could do anything with. */
  knows(list: List): { line?: boolean; track?: boolean };
}): Tool {
  const stage = { ui, clock, disk: shelf };

  return {
    name: 'logic_open_song',
    description: 'Open a song that is there already: one of your own that you go on with, or one that the person has asked for. '
      + 'The open song is closed first, and only if it has nothing unsaved, or else nothing happens. If it plays, this asks first. If the song needs plug-ins that this Mac doesn\'t have, the answer names them; logic_read_song names them before. '
      + 'A song whose file is so wrong that Logic would lose tracks of it isn\'t opened.',
    effect: 'edits',
    busy: 'A song is being opened',
    checksItself: true,
    song: 'opens',
    args: {
      song: { type: 'string', minLength: 1, description: `The name of a song in ${folder}, or the whole path of one that lies elsewhere` },
      again: { type: 'boolean', description: 'true closes the song and opens it anew, if it is the one that is open. So you see it as it was saved' },
      ...(files && { anyway: { type: 'boolean' as const, description: 'true opens it although Logic would lose something of it, if this tool has said so' } }),
      ...SURE,
    },
    required: ['song'],
    run: async ({ song, again, anyway, sure }: { song: string; again?: boolean; anyway?: boolean; sure?: boolean }, cancelled) => {
      const untouched = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was done.`); };
      const path = songPath(folder, song), called = quoted(basename(path, '.logicx'), 100);
      const file = await shelf.times(path).catch(untouched);
      if (!file) throw new Error(`There is no song at ${quoted(path, 300)}. The person knows what it is called and where it lies. Nothing was done.`);

      let seen = await ui.front().catch(untouched);
      const old = openNow(seen), same = isSong(seen, path);
      if (same && !again) return `${called} is open already, and was left as it is. With again: true it is closed and opened anew.`;
      // A file that can't be read here is Logic's to judge.
      const inFile = await files?.read(path).catch(() => undefined);
      if (inFile?.wrong && !anyway) throw new Error(`${called} wasn't opened. ${inFile.wrong}. If the song were saved then, what is lost would stay lost. With anyway: true it is opened all the same. Nothing was done.`);
      /** What is different by now, whatever comes next. */
      let closed = '';
      if (old !== null) {
        const front = seen, copy = !same && copies() ? `. Without that, logic_together with "as" can put changes into a copy of ${called}` : '';
        seen = await endsPlayback(desk, { loses: `this closes ${quoted(old, 100)}${copy}`, sure }, () => makeWay(stage, front, ours, cancelled, 'Nothing was opened.'));
        closed = ` ${quoted(old, 100)} ${same ? 'was closed first' : 'is closed'}. It had nothing unsaved.`;
      }
      forget();
      const { missing } = await openFile(stage, path, seen, cancelled).catch(({ message }: Error): never => {
        if (!closed) throw new Error(message);
        throw new Error(/^Unknown: /.test(message) ? `${message}${closed}` : `Only in part:${closed} But ${called} isn't open: ${reasonOf(message)}.`);
      });

      const list = await tracksOf(stage, path, saw, false, cancelled);
      // Logic never tells us a song's tempo. Its file does.
      const saved = await shelf.read(path, []).catch(() => undefined), moves = (saved?.tempos?.length ?? 1) > 1;
      if (saved) told(moves ? { ...saved, tempo: undefined } : saved); // no single tempo is right for the song then
      const frame = [moves ? 'its tempo changes on the way' : saved?.tempo !== undefined && `${Math.round(saved.tempo * 100) / 100} bpm`, saved?.time].filter(Boolean).join(', ');
      const { line, track } = list ? knows(list) : {};
      const lacks = missing || absentText(inFile?.absent ?? []), hears = microphoneText((inFile?.tracks ?? []).flatMap(({ track, monitoring }) => (monitoring && track ? [track] : [])));
      return [
        `${called} is open${file.written ? `, as it was saved ${duration(Math.max(0, shelf.now() - file.written))} ago` : ''}${frame && `: ${frame}`}.${closed}`,
        list ? `Logic shows ${list.tracks.length === 1 ? 'one track' : `${list.tracks.length} tracks`} in it${list.more ? ', and there may be more below' : ''}.` : "Its tracks couldn't be read yet; logic_session shows them.",
        ...(lacks ? [lacks] : []),
        ...(hears ? [hears] : []),
        ...(line === false ? ['No line in it is known here as one of yours. So logic_automate draws nothing where something moves already, also if you have drawn that before this server started.'] : []),
        ...(track === false ? ['None of its tracks is known here as one of yours, so logic_remove_track takes none of them away.'] : []),
      ].join('\n');
    },
  };
}
