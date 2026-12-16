/** Reads which sounds this Mac has from the Logic Pro on it. Logic itself isn't asked, and nothing is kept on disk. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readTags } from '../sounds.js';
import type { Sound } from '../sounds.js';

/** How the lists in the patches begin when they mean Apple's sound library. */
const LIBRARY = /^(?:LOGIC_CONTENT|\/Library\/Application Support\/com\.apple\.musicapps\.content)\//;

/** Where that library may be [guess: seen only on a Mac that has none of it]. */
const FOLDERS = ['/Library/Application Support/com.apple.musicapps.content', join(homedir(), 'Music/Logic Pro Library.bundle')];

/**
 * Every instrument patch that comes with Logic. The single drums that go into
 * a kit are left out. `here` only if the patch lists what it needs, and all of
 * that is on this Mac. A missing echo room counts too: whether Logic would play
 * the sound without it, or ask for a download, nobody has seen yet.
 */
export function readSounds(app = '/Applications/Logic Pro.app', folders = FOLDERS): Sound[] {
  if (!existsSync(app)) throw new Error(`There is no ${app} on this computer, so nobody can look up its sounds.`);
  const there = (file: string) => existsSync(file) || (LIBRARY.test(file) && folders.some((folder) => existsSync(join(folder, file.replace(LIBRARY, '')))));
  const sounds = new Map<string, Sound>();
  const walk = (folder: string, place: string[]) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || /^z\d/.test(entry.name)) continue;
      const path = join(folder, entry.name);
      if (!entry.name.endsWith('.patch')) { walk(path, [...place, entry.name.replace(/^z_/, '')]); continue; }
      const tags = join(path, 'com.apple.musicapps.tags.plist');
      const { needs, ...rest } = existsSync(tags) ? readTags(readFileSync(tags, 'utf8')) : { words: [], plugIns: [], stack: false };
      const name = entry.name.slice(0, -'.patch'.length);
      const here = needs?.every(there) ?? false;
      sounds.set([...place, name].join('/'), { name, place, here, ...rest });
    }
  };
  try {
    for (const root of ['Library.bundle/Patches/Instrument', 'UniversalPatches/Instrument']) walk(join(app, 'Contents/Resources', root), []);
  } catch (error) {
    throw new Error(`Logic's sounds can't be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  return [...sounds.values()];
}
