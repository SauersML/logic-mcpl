/**
 * The real disk for logic_new_song: a MIDI file for Logic, and what a saved
 * song says about itself.
 *
 * A song is a folder. Its tempo and time signature stand in a property list,
 * which macOS's own plutil can read. Its markers are in ProjectData, a format
 * of Logic's own, each as a small piece of rich text [measured in 13.0.1].
 * Only those pieces are read: "Solo" is in every song, as part of "Solo Vox".
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { songDisk } from '../songs.js';
import type { Shelf } from '../tools/new-song.js';

export const shelf: Shelf = {
  ...songDisk,

  list: (folder) => readdir(folder),

  async lay(name, file) {
    const path = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), `${name}.mid`);
    await writeFile(path, file, { flag: 'wx' });
    return path;
  },

  /** Only this file, and its folder if that is empty then. */
  async clear(path) {
    await unlink(path);
    await rmdir(dirname(path));
  },

  async read(path, markers) {
    const inside = join(path, 'Alternatives', '000'); // a new song has only this one
    let facts: Record<string, unknown>;
    let data: Buffer;
    try {
      data = await readFile(join(inside, 'ProjectData'));
      const { stdout } = await promisify(execFile)('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(inside, 'MetaData.plist')], { timeout: 5000 });
      facts = JSON.parse(stdout) as typeof facts;
    } catch {
      return undefined; // not there yet, or only half written
    }
    const { BeatsPerMinute: tempo, SongSignatureNumerator: beats, SongSignatureDenominator: unit } = facts;
    const there = new Set(richTexts(data));
    return {
      ...(typeof tempo === 'number' && { tempo }),
      ...(typeof beats === 'number' && typeof unit === 'number' && { time: `${beats}/${unit}` }),
      missing: markers.filter((name) => !there.has(name.normalize('NFC'))),
    };
  },
};

/** What the pieces of rich text in here say, without fonts and colors. */
export function richTexts(data: Buffer): string[] {
  return data.toString('latin1').split('{\\rtf1').slice(1).flatMap((piece) => {
    const [, said] = /\\pard[^\n]*\n+((?:\\[^]|[^\\}])*)\}/.exec(piece.slice(0, 5000)) ?? [];
    return said === undefined ? [] : [plain(said).normalize('NFC')];
  });
}

/** Letters that ASCII doesn't have are written as \'e4 or as \uc0\u228 . */
function plain(rich: string): string {
  return rich.replace(/\\'([0-9a-f]{2})|\\u(-?\d+) ?|\\([\\{}])|\\[a-z]+-?\d* ?|[\r\n]/gi, (_, byte?: string, unit?: string, sign?: string) => {
    if (byte) return new TextDecoder('windows-1252').decode(Uint8Array.of(parseInt(byte, 16)));
    return unit ? String.fromCharCode(Number(unit) & 0xffff) : sign ?? '';
  });
}
