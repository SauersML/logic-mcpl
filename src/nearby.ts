/**
 * Logic's window for bringing in a file can only be led down from the folder it
 * shows, or to one that its pop-up offers, and it says no more of a folder than
 * its last name [measured]. So what we bring in all lies in one folder of ours,
 * next to Logic's songs, and the window can stay there.
 */
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { HAND } from './tools/place-part.js';
import { quoted } from './view.js';

/**
 * Puts a copy of a file there under this name, and says its whole path. If the
 * same is there already, that will do. Another file is never written over.
 */
export type Near = (file: string, name: string) => Promise<string>;

export function nearIn(folder: string): Near {
  return async (file, name) => {
    if (basename(name) !== name) throw new Error(`A file can't be called ${quoted(name, 100)}`); // it comes from song.json, and must not lead out of our folder
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, HAND), '', { flag: 'wx' }).catch(() => {}); // the notes go over this file, and Logic has to see it at its first look, which may be for a sound
    const path = join(folder, name);
    try {
      await copyFile(file, path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); // on one disk a clone, which takes no room
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!await same(file, path)) throw new Error(`There is another file ${quoted(name, 100)} already in ${quoted(folder, 300)}, and it stays as it is. The person can move it away`);
    }
    return path;
  };
}

async function same(one: string, other: string): Promise<boolean> {
  const [{ size }, there] = await Promise.all([stat(one), stat(other)]);
  return there.isFile() && there.size === size && await printOf(one) === await printOf(other);
}

async function printOf(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}
