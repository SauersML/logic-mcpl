/**
 * A new audio file from Logic: a name that isn't taken, when the file is
 * finished, and what it is like. It only looks at the disk. Who presses
 * "Bounce" in Logic, we or the person, makes no difference here.
 */
import { mkdir, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { courseText, lineOf } from './course.js';
import type { Stretch } from './course.js';
import { UnfinishedError, kindOf, loudnessOf, measure } from './sound.js';
import type { Sound } from './sound.js';
import { quoted } from './view.js';
import type { Clock } from './wires.js';

const NOT_YET = 'it is not complete';
const LOOK_EVERY_MS = 500;
/** Guess. A file that has stayed the same for this long may be finished. A WAVE file's header has to say so too; of the others we know nothing else. */
const STILL_MS = 3000;
const STILL_UNREAD_MS = 10_000;
/** Guess. How long nothing may happen before we stop watching: no file yet, or one that is not complete and doesn't grow. */
const PATIENCE_MS = 60_000;

/** What Logic can bounce to. */
const AUDIO = /\.(wav|aiff?|caf|m4a|mp3|mp4)$/i;
const WAVE = /\.wav$/i;
/** What may stand between the name and that: "Porch Light.L.wav" is one half of a split file [guess]. */
const HALF = /^(\.[a-z]{1,3})?$/i;

/** The few things we ask of a disk, so that tests need none. */
export interface Disk {
  /** The names in a folder. Rejects if it can't be read. */
  list(folder: string): Promise<string[]>;
  /** Missing if there is no such file. */
  look(path: string): Promise<{ size: number; changed: number } | undefined>;
  measure(path: string): Promise<Sound>;
  /** Makes a folder, and those above it. */
  make?(folder: string): Promise<void>;
}

export const disk: Disk = {
  list: (folder) => readdir(folder),
  look: async (path) => {
    const found = await stat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined; // it was there a moment ago
      throw error;
    });
    return found && { size: found.size, changed: found.mtimeMs };
  },
  measure: (path) => measure(path, undefined, true),
  make: async (folder) => { await mkdir(folder, { recursive: true }); },
};

/** Where a bounce will go. Nothing by that name was there when this was made. */
export interface Target { folder: string; name: string }

export interface Bounced {
  path: string;
  /** What it is like, or why that can't be read. */
  sound: Sound | string;
  /** Other files of the same bounce: another format, or the other half of a split one. */
  also: string[];
}

/** Rejects if the name can't be a file name, or is taken, whatever its ending and its capitals: a bounce never goes over an old one. */
export async function target(folder: string, name: string, { list }: Pick<Disk, 'list'> = disk): Promise<Target> {
  const why = unfit(name);
  if (why) throw new Error(`${quoted(name, 100)} can't be the file's name: ${why}. Nothing was done.`);
  const names = await list(folder).catch((error: NodeJS.ErrnoException) => {
    throw new Error(`${quoted(folder, 300)} ${error.code === 'ENOENT' ? "isn't there" : "can't be read"}, so nobody can tell whether the name is taken. Nothing was done.`);
  });
  const taken = names.find((one) => isOf(one, name));
  if (taken !== undefined) {
    const free = nextTo(name).find((other) => !unfit(other) && !names.some((one) => isOf(one, other)));
    throw new Error(`There is a ${quoted(taken, 120)} already in ${quoted(folder, 300)}. Take another name${free ? `, like ${quoted(free, 120)}` : ''}. Nothing was done.`);
  }
  return { folder, name };
}

/**
 * Waits until the file is there, has stopped growing and is complete. Rejects
 * with "Unknown" if that can't be told: then the file may still come. That is
 * so after `patience` ms in which nothing has happened.
 */
export async function finished({ folder, name }: Target, clock: Clock, cancelled: AbortSignal, from: Disk = disk, patience = PATIENCE_MS): Promise<Bounced> {
  let last = '';
  let since = clock.now();
  /** What we saw last, and what may still happen. An agent that hears "no file" while one is growing would bounce again. */
  const none = [`no file called ${quoted(name, 100)} has come into ${quoted(folder, 300)}`, 'It may still come.'] as const;
  let [why, then] = none as readonly [string, string];
  const lost = () => {
    throw new Error(`Unknown: ${why}, and now the folder can't be read any more. ${then} Ask the person whether Logic is still bouncing before you try again.`);
  };
  for (;;) {
    if (cancelled.aborted) throw new Error(`Cancelled, so nobody watches any more. Unknown: ${why}. ${then}`);
    const names = await from.list(folder).catch(lost);
    const files = names.filter((one) => isOf(one, name) && AUDIO.test(one) && HALF.test(plain(one).slice(plain(name).length).replace(AUDIO, ''))).sort(wavesFirst);
    const [first, ...also] = files;
    const path = join(folder, first ?? '');
    const there = `${quoted(path, 300)} is there, but`;
    [why, then] = first === undefined ? none : [`${there} nobody can tell yet whether it is complete`, "Logic may still be writing it, so don't use it yet."];
    const now = await state(folder, files, from).catch(lost);
    if (now !== last) [last, since] = [now, clock.now()];
    const still = clock.now() - since;
    if (first !== undefined && still >= STILL_MS) {
      const sound = await read(path, from);
      if (sound === NOT_YET) why = `${there} it is not complete`;
      // Where no header says that all of it is there, only time can. And reading takes a while, meanwhile it may have gone on.
      else if ((typeof sound !== 'string' || still >= STILL_UNREAD_MS) && await state(folder, files, from).catch(lost) === now) return { path, sound, also: also.map((one) => join(folder, one)) };
    }
    if (still >= patience) throw new Error(`Unknown: ${why}, and nothing has happened there for ${patience < 120_000 ? `${patience / 1000} s` : `${patience / 60_000} minutes`}. ${then} Ask the person whether Logic is still bouncing before you try again.`);
    await new Promise<void>((resolve) => clock.after(LOOK_EVERY_MS, resolve));
  }
}

const OVER = ' It goes over 0 dB, and in this file nothing is cut off there, because it is 32-bit float. In a 24-bit file, and on the speakers, it would be: lower the tracks before you make one of those.';

/** For the agent, who can't hear it. `parts`: the sections of the song, where they are in this file. */
export function described({ path, sound, also }: Bounced, parts?: Stretch[]): string {
  const more = also.length ? ` With it came ${also.map((one) => quoted(one, 300)).join(' and ')}.` : '';
  if (typeof sound === 'string') return `Bounced to ${quoted(path, 300)}. How long and how loud it is, nobody can tell from here: ${sound}. Nor whether it is complete, only that it has stayed the same for ${STILL_UNREAD_MS / 1000} s.${more}`;
  const { peakDb, picture } = sound;
  const kind = kindOf(sound);
  if (peakDb === -Infinity) return `Bounced to ${quoted(path, 300)}: ${kind}. But it is silent from beginning to end.${more}`;
  // At full scale there was most likely more than fits.
  const clips = sound.float ? (peakDb > 0 ? OVER : '') : peakDb > -0.05 ? ' It reaches the very top, so it is probably distorted there. Lower the tracks and bounce again under another name.' : '';
  return `Bounced to ${quoted(path, 300)}: ${kind}. ${loudnessOf(sound)}.${clips}${more}\nThe level from beginning to end: ${picture}${how(sound, parts)}`;
}

/** The same in one line, for one of many files. */
export function inShort({ path, sound }: Bounced): string {
  const says = typeof sound === 'string' ? sound : sound.peakDb === -Infinity ? 'silent from beginning to end'
    : `peak ${sound.peakDb.toFixed(1)} dB, ${sound.course && lineOf(sound.course) || 'too quiet to say more'}`;
  return `${quoted(basename(path), 120)}: ${says}`;
}

/** Text that a session gave us, as a part of a file's name. */
export const fitted = (text: string) => text.replace(/[/:\\\p{Cc}]+/gu, ' ').replace(AUDIO, '').trim().slice(0, 100).trim();

/** Whether the chorus is louder than the verse, and where the lows or the highs are too many. */
function how({ course, seconds }: Sound, parts?: Stretch[]): string {
  const fits = parts?.every(({ to }) => to < seconds + 1); // it is longer than its last bar, but never shorter
  const text = course && courseText(course, fits ? parts : undefined);
  return !text ? '' : `\n${text}${fits ? '' : `\nHow loud each section is can't be told, because the song's file ${parts ? 'has another tempo than this bounce: save the song' : "doesn't say where its bars are. In a saved song it does"}.`}`;
}

function unfit(name: string): string | undefined {
  if (name.trim() !== name || name === '') return 'it is empty, or begins or ends with a space';
  if (name.startsWith('.')) return 'files that begin with a dot are hidden';
  if (/[/:\\\p{Cc}]/u.test(name)) return "it has a slash, a colon or a sign that can't be seen";
  if (AUDIO.test(name)) return 'leave the ending away, Logic adds it';
  if (name.length > 100) return 'it is longer than 100 letters';
  return undefined;
}

/** macOS doesn't tell capitals apart, and can write an "é" in two ways. */
const plain = (text: string) => text.normalize('NFC').toLowerCase();

/** "Hammer" is followed by "Hammer 2", and that by "Hammer 3". */
function nextTo(name: string): string[] {
  const [, plainly, number] = /^(.*?)(?: (\d{1,2}))?$/s.exec(name)!;
  return Array.from({ length: 100 }, (_, i) => `${plainly} ${Number(number ?? 1) + 1 + i}`);
}

function isOf(file: string, name: string): boolean {
  return plain(file) === plain(name) || plain(file).startsWith(`${plain(name)}.`);
}

function wavesFirst(one: string, other: string): number {
  const wave = (name: string) => Number(!WAVE.test(name));
  return wave(one) - wave(other) || (one < other ? -1 : 1);
}

/** All files with their size and time, as one text to compare. */
async function state(folder: string, files: string[], { look }: Disk): Promise<string> {
  return JSON.stringify(await Promise.all(files.map(async (file) => [file, await look(join(folder, file))])));
}

/** `NOT_YET` while it isn't complete. */
async function read(path: string, { measure }: Disk): Promise<Sound | string> {
  if (!WAVE.test(path)) return 'only WAVE files can be read';
  try {
    return await measure(path);
  } catch (error) {
    if (error instanceof UnfinishedError) return NOT_YET;
    return error instanceof Error ? error.message : String(error);
  }
}
