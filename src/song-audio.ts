/**
 * The audio files that a song keeps for itself, and how new sounds get into
 * them while it is closed. Seen in Logic 13.0.1 on 16 Dec 2026: Logic copies a
 * WAVE file into the song as it imports it. Eight of them were written over
 * while the song was closed, with others of the same length and format. Logic
 * opened it again without a question, and every region was where it had been.
 * Its copies aren't the same files, though: it adds its own pictures of the
 * sound at their end. So only the sound tells which is which.
 */
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { fingerprint } from './sound.js';
import type { Print } from './sound.js';
import { quoted } from './view.js';

/** Where a song that is one package keeps its audio [measured]. */
const AUDIO = 'Media/Audio Files';

/** `old` is a file on the disk that sounds exactly like one in the song. So nobody loses that sound when `new` takes its place. */
export interface Wish { old: string; new: string }

/** One file in the song that can be written over. */
export interface Swap extends Wish {
  target: string;
  was: Print;
  becomes: Print;
}

export interface Plan {
  swaps: Swap[];
  /** Files whose new sound is in the song already, by their names there. */
  already: string[];
}

/** Finds the file in the song for every wish. Only reads. Rejects if one of them can't be granted. */
export async function plan(song: string, wishes: Wish[]): Promise<Plan> {
  const refuse = (why: string): never => { throw new Error(`${why}. Nothing was done.`); };
  if (new Set(wishes.map(({ old }) => plain(old))).size < wishes.length) refuse('One of the old files is named twice');
  const home = await realpath(song).catch(() => refuse(`There is no song at ${quoted(song, 300)}`));
  const folder = await realpath(join(home, AUDIO)).catch(() => '');
  if (!folder.startsWith(home + sep)) refuse(`The song has no folder ${quoted(AUDIO, 40)} of its own. If it keeps its audio beside it, that can't be replaced from here yet`);
  const inSong: string[] = [];
  for (const name of await readdir(folder)) {
    // Not a link: what it leads to isn't the song's own.
    if (/\.wav$/i.test(name) && (await lstat(join(folder, name))).isFile()) inSong.push(join(folder, name));
  }
  const own = new Set(await Promise.all(inSong.map(async (path) => idOf(await stat(path)))));

  const asked: { wish: Wish; was: Print; becomes: Print }[] = [];
  for (const wish of wishes) {
    const prints: Print[] = [];
    for (const path of [wish.old, wish.new]) {
      const real = await realpath(path).catch(() => refuse(`There is no file ${quoted(path, 300)}`));
      if (real.startsWith(home + sep) || own.has(idOf(await stat(real)))) refuse(`${quoted(path, 300)} is the song's own file. Name one outside of it`);
      prints.push(await fingerprint(real).catch((why) => refuse(`${quoted(path, 300)} can't be read: ${reasonOf(why)}`)));
    }
    const [was, becomes] = prints as [Print, Print];
    if (was.kind !== becomes.kind) refuse(`${quoted(basename(wish.new), 100)} is of another kind than the old one: ${becomes.kind} instead of ${was.kind}`);
    asked.push({ wish, was, becomes });
  }

  // A song can hold hours of recordings, so only files of the right kind are read. What can't be read is none of ours.
  const kinds = new Set(asked.map(({ was }) => was.kind));
  const free = new Map<string, string>();
  for (const path of inSong) {
    const print = await fingerprint(path, kinds).catch(() => undefined);
    if (print) free.set(path, print.sound);
  }
  /** The file with this sound; if several have it, the one that is called like the old one. */
  const find = (sound: string, { old }: Wish): string | undefined => {
    const same = [...free].flatMap(([path, its]) => (its === sound ? [path] : []));
    const called = same.find((path) => plain(basename(path)) === plain(basename(old)));
    if (same.length > 1 && !called) refuse(`${same.length} files in the song sound exactly like ${quoted(old, 300)}, and none of them is called like it`);
    return called ?? same[0];
  };
  const swaps: Swap[] = [];
  const already: string[] = [];
  for (const { wish, was, becomes } of asked) {
    const target = find(was.sound, wish);
    if (target && was.sound !== becomes.sound) swaps.push({ ...wish, target, was, becomes });
    const done = target ?? find(becomes.sound, wish) ?? refuse(`No file in the song sounds exactly like ${quoted(wish.old, 300)}. Logic may have converted it, or it has been replaced before`);
    if (!swaps.some((swap) => swap.target === done)) already.push(basename(done));
    free.delete(done);
  }
  return { swaps, already };
}

/**
 * Writes the new sounds over the old ones. Only while the song is closed! It
 * looks once more at each file and at the one that keeps its old sound, and
 * reads what it has written. If anything goes wrong, all get their old sound
 * back.
 */
export async function carryOut({ swaps }: Plan): Promise<void> {
  const touched: Swap[] = [];
  try {
    for (const swap of swaps) {
      for (const path of [swap.target, swap.old]) if ((await fingerprint(path)).sound !== swap.was.sound) throw new Error(`${quoted(path, 300)} has changed since we looked`);
      touched.push(swap);
      await fill(swap.target, swap.new, swap.becomes);
    }
  } catch (error) {
    const lost: string[] = [];
    for (const { target, old, was } of touched) await fill(target, old, was).catch(() => lost.push(`${quoted(target, 300)} from ${quoted(old, 300)}`));
    if (lost.length) throw new Error(`The sounds can't be replaced: ${reasonOf(error)}. And these didn't get their old sound back, so someone has to copy it there while the song is closed: ${lost.join('; ')}.`);
    throw new Error(`The sounds can't be replaced: ${reasonOf(error)}. The song has all of its old sounds.`);
  }
}

/** Overwrites the file in its place, as was tried with Logic, and doesn't put another there. */
async function fill(target: string, source: string, print: Print): Promise<void> {
  const bytes = await readFile(source);
  const file = await open(target, 'r+');
  try {
    await file.writeFile(bytes);
    await file.truncate(bytes.length);
    await file.sync();
  } finally {
    await file.close();
  }
  if ((await fingerprint(target)).sound !== print.sound) throw new Error(`${quoted(basename(target), 100)} doesn't sound like ${quoted(source, 300)} now`);
}

/** macOS can write an "é" in two ways. */
const plain = (text: string) => text.normalize('NFC');

/** One file can have several names. */
const idOf = ({ dev, ino }: { dev: number; ino: number }) => `${dev} ${ino}`;

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
