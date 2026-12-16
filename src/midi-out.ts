/**
 * The notes of the song, as Logic itself writes them into a MIDI file: all
 * tracks at once, so nothing has to be selected, and nothing in the song
 * changes. The file has a name of ours, and goes away again once it is read.
 */
import { randomUUID } from 'node:crypto';
import { readFile, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { readMidi } from './midiread.js';
import type { MidiSong } from './midiread.js';
import { notNow, sameProject } from './tools/add-track.js';
import { quoted } from './view.js';
import type { Clock, Control, DialogUi, UiWire } from './wires.js';

/**
 * All that only the real Logic can tell. The menu item is in Logic 13.0.1's
 * own files. The window is a [guess]: like the one after a bounce, which was
 * measured by MongLong0214/logic-pro-mcp in Logic 13.0.
 */
const LOGIC = {
  menu: ['File', 'Export', 'All MIDI Tracks as MIDI File…'],
  nameField: { id: 'saveAsNameTextField' },
  /** It shows only the last name of the folder. */
  where: { id: 'where popup' },
  save: { id: 'OKButton' },
  cancel: { kind: 'Button', name: 'Cancel' },
};
/** When to look for the window, and then for the file, in ms. Guess. */
const LOOKS = [500, 1000, 2000];
const WRITES = [300, 500, 1000, 2000, 4000];
/** Guess. How long Logic needs to show a change in its window. */
const SETTLE_MS = 300;

/** Where Logic may put the file, and how we get at it. */
export interface Exports {
  /** Folders whose names Logic's window may show, the best one first. */
  folders: string[];
  /** Undefined if nothing is there. */
  read(path: string): Promise<Uint8Array | undefined>;
  /** Takes this one file away. */
  clear(path: string): Promise<void>;
}

const ifThere = (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
};

export const exportsIn = (folders: string[]): Exports => ({
  folders,
  read: async (path) => ((await stat(path).catch(ifThere)) ? readFile(path) : undefined),
  clear: unlink,
});

/** Reads the whole song once. Throws, with its window closed again if that is possible, and says if it isn't. */
export async function songAsMidi(ui: UiWire & { dialog: DialogUi }, clock: Clock, exports: Exports, cancelled: AbortSignal): Promise<MidiSong> {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
  const { dialog } = ui;
  const home = await ui.front();
  const wait = notNow(home);
  if (wait) throw new Error(wait);
  if (cancelled.aborted) throw new Error('Cancelled');
  const name = `logic-mcpl ${randomUUID().slice(0, 8)}`;
  // A song in a folder of its own may have its window there.
  const folders = [...exports.folders, ...(home.project ? [dirname(home.project)] : [])];
  const paths = (where: unknown) => [...new Set(folders.filter((folder) => basename(folder) === where).map((folder) => join(folder, `${name}.mid`)))];

  await ui.menu(LOGIC.menu, home); // it rejects if nothing was pressed; the window tells the rest
  /** The window, if it is ours and still open. */
  const window = async (): Promise<Control[] | undefined> => {
    const list = await dialog.controls().catch(() => undefined);
    return list && one(list, LOGIC.nameField) !== undefined ? list : undefined;
  };
  const change = async (seen: Control[], like: Partial<Control>, to: string): Promise<Control[]> => {
    await dialog.set(seen, one(seen, like)!, to);
    await pause(SETTLE_MS);
    const now = await window();
    if (!now) throw new Error("Logic's window for the MIDI file has closed while we worked in it");
    return now;
  };
  let where: Control['value'];
  try {
    let seen: Control[] | undefined;
    for (const wait of LOOKS) if (!seen) seen = await pause(wait).then(window);
    if (!seen) throw new Error("Logic's window for the MIDI file was asked for once, and it can't be seen");
    const shown = () => seen![one(seen!, LOGIC.where) ?? -1]?.value;
    if (!paths(shown()).length) seen = await change(seen, LOGIC.where, basename(folders[0]!)).catch(() => seen);
    where = shown();
    if (!paths(where).length) throw new Error(`Logic would put the MIDI file into ${typeof where === 'string' ? quoted(where, 100) : 'a folder that we can\'t read'}, and we don't know where that is. If the person saves one there once, into ${quoted(folders[0]!, 200)}, Logic may stay with that folder`);
    seen = await change(seen!, LOGIC.nameField, name);
    const now = seen[one(seen, LOGIC.nameField)!]?.value;
    if ((now !== name && now !== `${name}.mid`) || shown() !== where) throw new Error("Logic's window for the MIDI file doesn't take the name we give it");
    const save = one(seen, LOGIC.save);
    if (save === undefined || seen[save]!.enabled === false) throw new Error("Logic's window for the MIDI file has no button to save it");
    if (cancelled.aborted) throw new Error('Cancelled');
    await dialog.press(seen, save);
  } catch (error) {
    const left = await window();
    const cancel = left && one(left, LOGIC.cancel);
    if (cancel !== undefined) await dialog.press(left!, cancel).catch(() => {});
    await pause(SETTLE_MS);
    const open = await ui.front().then(({ dialog }) => dialog !== null, () => true);
    throw new Error(`${(error as Error).message.replace(/\.?( Nothing was \w+)?\.?$/, '')}. ${open ? 'The window may still be open, and until someone presses Cancel there, nothing else works in Logic' : 'The window is closed again'}`);
  }

  let why = 'Logic has written no file that we can find';
  for (const wait of WRITES) {
    await pause(wait);
    for (const path of paths(where)) {
      const song = await exports.read(path).then((bytes) => bytes && readMidi(bytes)).catch((error: Error) => {
        why = `The MIDI file that Logic wrote can't be read: ${error.message}`; // it may not be finished yet
      });
      if (!song) continue;
      await exports.clear(path).catch(() => {}); // if it stays, its name says whose it is
      if (!sameProject(await ui.front(), home)) throw new Error('Another project is in front now, so perhaps these are its notes');
      return song;
    }
  }
  throw new Error(`${why}. If it still comes, it is called ${quoted(`${name}.mid`, 60)} and can be thrown away`);
}

/** Where the only one like this is. */
function one(list: Control[], like: Partial<Control>): number | undefined {
  const fits = [...list.keys()].filter((i) => (Object.keys(like) as (keyof Control)[]).every((key) => list[i]![key] === like[key]));
  return fits.length === 1 ? fits[0] : undefined;
}
