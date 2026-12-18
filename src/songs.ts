/**
 * Saving, closing and opening a song: three steps that several tools need.
 * Each presses once. None is believed until the disk or the file of the window
 * in front shows it, because a title proves nothing: Logic calls every song
 * without a name "Untitled".
 *
 * A script of ours did all three in Logic 13.0.1, and another one the way of
 * saving that works while Logic stays behind other programs.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { notNow, sameProject } from './tools/add-track.js';
import type { Saw } from './tools/add-track.js';
import { doing, workTime } from './doing.js';
import { STILL, standsStill } from './still.js';
import { songName } from './tracklist.js';
import { duration, quoted } from './view.js';
import type { Clock, Control, Front, UiWire } from './wires.js';

const LOGIC = {
  save: ['File', 'Save'],
  close: ['File', 'Close Project'],
  cancel: 'Cancel',
  /** The answer that saves the song and closes it. Behind another program, too [measured]. */
  keep: 'Save',
  /** The only button that has a name in Logic's list of what a song needs and this Mac doesn't have, and how that list speaks of plug-ins and MIDI ports [measured]. */
  goOn: 'Continue',
  lacks: /isn.t available on your system|sends to a MIDI port named/i,
  plugIn: /The plug-in named [“"](.+?)[”"] isn.t available/gi,
  /** How the question about an unsaved song begins [measured, and in Logic's own files]. */
  unsaved: /^Do you want to save /,
  /**
   * A song without a name of its own has a file all the same. When it closes, Logic asks, and may delete that [measured]. Not so the
   * empty one that Logic makes by itself at each start: as long as nobody has changed it, it closes without a question [measured in 13.0.1].
   */
  unnamed: /^Untitled\b/,
};

/** Guesses. Saving and closing took a second or two, and opening less than four [measured, once or twice each]. A big song takes longer. */
const SAVES_MS = 30_000;
const CLOSES_MS = 15_000;
const OPENS_MS = 30_000;
/** So long at most while Logic shows that it is loading. For one song with large instruments that was about 90 s [measured once]. */
const LOADS_MS = 180_000;
/** How long after a song is open its tracks may still be missing. */
const LISTS_MS = 5000;

/** When a file or a song was made and last written, in ms, only for comparing them with each other. A song without anything in it yet was written at 0. */
export interface Times { born: number; written: number }

export interface SongDisk {
  /** Undefined if nothing is there. */
  times(path: string): Promise<Times | undefined>;
  /** What time it is for those, in ms. Our own clock begins somewhere else. */
  now(): number;
  /** The picture of its window that Logic has put into the song since then, as JPEG. Undefined if there is none that new. */
  picture?(path: string, since: number): Promise<Uint8Array | undefined>;
}

/** Guess. In bytes: more than any song's notes need. */
const LARGEST = 20_000_000;
/** In bytes. An agent can't be shown a larger one. */
const LARGEST_PICTURE = 3_500_000;

/** Where a song lies that is asked for by its name alone, in `folder`, or by its whole path. */
export function songPath(folder: string, song: string): string {
  const given = song.trim().replace(/\/+$/, '');
  if (isAbsolute(given)) {
    if (!given.endsWith('.logicx')) throw new Error(`${quoted(given, 300)} is no song of Logic's: their names end in .logicx. Nothing was done.`);
    return given;
  }
  if (given.includes('/')) throw new Error('Give the name of a song alone, or its whole path. Nothing was done.');
  return join(folder, `${given.replace(/\.logicx$/i, '')}.logicx`);
}

/** A MIDI file from the disk. Rejects, saying why. */
export async function midiAt(path: string): Promise<Uint8Array> {
  if (!isAbsolute(path)) throw new Error('its path has to begin with "/"');
  const file = await stat(path).catch(() => undefined);
  if (!file?.isFile()) throw new Error('there is no such file, or macOS doesn\'t show it to us');
  if (file.size > LARGEST) throw new Error('it is too big for a MIDI file');
  return readFile(path);
}

/** A song is a folder. What is in it when it is saved, is in one file for each of its alternatives [measured]. */
export const songDisk: SongDisk = {
  async times(path) {
    const missing = (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    };
    const all = await stat(path).catch(missing);
    if (!all?.isDirectory()) return all && { born: all.birthtimeMs, written: all.mtimeMs };
    const folder = join(path, 'Alternatives');
    const files = await Promise.all((await readdir(folder).catch(missing) ?? []).map((name) => stat(join(folder, name, 'ProjectData')).catch(() => undefined)));
    const written = files.flatMap((file) => (file ? [file.mtimeMs] : []));
    return { born: all.birthtimeMs, written: Math.max(0, ...written) };
  },
  now: Date.now,
  /** Each alternative of a song has its own [seen in 13.0.1: 1728 x 997]. The one that was saved has the newest. */
  async picture(path, since) {
    const folder = join(path, 'Alternatives');
    const all = await Promise.all((await readdir(folder)).map(async (name) => {
      const file = join(folder, name, 'WindowImage.jpg');
      const about = await stat(file).catch(() => undefined);
      return about?.isFile() && about.mtimeMs > since ? [{ file, at: about.mtimeMs, size: about.size }] : [];
    }));
    const [newest] = all.flat().sort((a, b) => b.at - a.at);
    if (!newest) return undefined;
    if (newest.size > LARGEST_PICTURE) throw new Error('it is too large to be shown here');
    const jpeg = await readFile(newest.file);
    return jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg.at(-2) === 0xff && jpeg.at(-1) === 0xd9 ? jpeg : undefined; // or it is only half written
  },
};

export interface Stage {
  ui: UiWire;
  clock: Clock;
  disk: SongDisk;
  /** Whether Logic shows something unsaved: its SAVE light. That goes on with a change [manual, seen once in 13.0.1]. Undefined if we don't know. */
  unsaved?(): boolean | undefined;
}

/** The songs that this server has made since it started. Their files tell, because a title proves nothing. */
export class OurSongs {
  private readonly paths = new Set<string>();

  add(path: string): void {
    this.paths.add(plain(path));
  }

  has({ project }: Front): boolean {
    return !!project && this.paths.has(plain(project));
  }
}

/** A song stays open, because Logic asked whether to save it. */
export class Unsaved extends Error {}

/** Whether the song in front has no name of its own yet. */
export const neverSaved = (front: Front) => !front.project || LOGIC.unnamed.test(songName(front)!);

/**
 * The song in front: its name, null if none is open, or undefined if that
 * can't be told. Behind a window such as "Control Surface Setup" there could
 * be one.
 */
export function songIn(front: Front): string | null | undefined {
  if (notNow(front) || front.project === undefined || front.title === undefined) return undefined;
  if (front.project === null && !front.title.includes(' - ')) return front.title === '' ? null : undefined;
  return songName(front);
}

/** When a song was written, when the time before, and when we asked for it. Without `written` there was nothing to save, and the file is as it was. */
export interface Kept { path: string; before: number; written?: number; asked: number }

/** The song in front, if it has a file under a name of its own. Rejects if not. */
async function itsFile(disk: SongDisk, seen: Front): Promise<{ name: string; path: string; before: Times }> {
  const name = open(seen);
  const path = seen.project && plain(seen.project);
  const before = path && !neverSaved(seen) ? await disk.times(path) : undefined;
  if (!path || !before) throw new Error(`${name} has never been saved under a name of its own, so the person has to do that first, with File > Save As… in Logic. Nothing was done.`);
  return { name, path, before };
}

/**
 * Saves the song in front where it already is. Resolves once the disk has it.
 * Presses nothing else, whatever Logic asks.
 */
export async function saveSong({ ui, clock, disk, unsaved }: Stage, seen: Front, cancelled: AbortSignal): Promise<Kept> {
  const { name, path, before } = await itsFile(disk, seen);
  stopIf(cancelled);
  const age = () => (before.written ? `from ${duration(Math.max(0, disk.now() - before.written))} ago` : 'still empty');
  const dark = () => unsaved?.() === false;
  let nothing = dark(); // from before the press on: a light that goes out after it may also be a save that never reached the disk
  const pressed = disk.now();
  await ui.menu(LOGIC.save, seen).catch((error) => { // nothing was pressed
    if (!String(error).includes(`${LOGIC.save.join(' > ')} is greyed out`)) throw error;
    // Seen in 13.0.1, with notes that weren't saved, while a window of macOS kept Logic from coming to the front.
    throw new Error(`Save is greyed out in Logic, so ${name} was not saved. What is on the disk is ${age()}. This doesn't mean that everything is saved: `
      + "Logic has greyed it out with unsaved notes too, probably because it wasn't in front. Ask the person to click into Logic's window, or to look what is in the way, and then try again. Nothing was done.");
  });
  let last = 0;
  let asked: string | null | undefined;
  const done = await doing(`Logic is saving ${name}`, () => until(clock, SAVES_MS, cancelled, async () => {
    asked = await ui.front().then((front) => front.dialog, () => undefined);
    const written = (await disk.times(path))?.written ?? 0;
    const still = written === last;
    last = written;
    nothing &&= dark();
    return written > before.written && still && !asked ? true : undefined; // the same twice: it isn't being written any more
  }));
  if (done) return { path, before: before.written, written: last, asked: pressed };
  if (asked) throw new Error(`Unknown: ${name} should be saved, and now Logic shows a window: ${quoted(asked, 300)} We pressed nothing in it. The person has to look.`);
  if (await standsStill(ui)) throw new Error(`Unknown: Save was pressed once for ${name}, and now ${notYet(last > before.written)}`);
  if (nothing && last && last === before.written && !cancelled.aborted) return { path, before: last, asked: pressed };
  throw new Error(`Unknown: Save was pressed once for ${name}, but its file is ${last > before.written ? 'still changing' : `${age()}, as before. Either there was nothing to save, or Logic didn't do it`}. Ask the person to look before you go on.`);
}

/** What is known of a save if Logic doesn't answer any more. */
const notYet = (newer: boolean) => `${STILL}. ${newer ? "The song's file is newer than before, but it may not be complete" : "The song's file is as before, so nothing is saved yet"}. Press nothing again before Logic answers; logic_session shows when it does.`;

/**
 * Saves the song and opens it again. Behind other programs File > Save is
 * grey, but File > Close Project works there, and so does "Save" in the
 * question that comes [measured in 13.0.1]. If Logic asks anything else, it
 * gets Cancel, and the song stays as it is. From the first press on nothing
 * breaks this off: half of it would be a song that is closed.
 */
export async function saveByClosing(stage: Stage, seen: Front, cancelled: AbortSignal): Promise<Kept> {
  const { ui, clock, disk } = stage;
  const { name, path, before } = await itsFile(disk, seen);
  if (!ui.open || !ui.dialog) throw new Error(`Logic is in the background, where it saves a song only when that is closed, and no song can be opened again from here. So ${name} was not saved. Nothing was done.`);
  stopIf(cancelled);
  const pressed = disk.now();
  const { now, asks } = await askToClose(stage, seen, name);
  if (!asks) {
    await openAgain(stage, path, now, `${name} had nothing unsaved and is closed`);
    return { path, before: before.written, asked: pressed };
  }
  const save = theButton(asks, LOGIC.keep);
  if (save === undefined || !LOGIC.unsaved.test(now.dialog!) || !now.dialog!.normalize('NFC').includes(songName(seen)!.normalize('NFC'))) return leaveOpen(stage, seen, name, now, asks);
  await ui.dialog.press(asks, save).catch((error) => {
    throw new Error(`Unknown: Logic asked whether to save ${name}, and "Save" couldn't be pressed: ${reasonOf(error)}. The question may still be there, or somebody has answered it. The person has to look.`);
  });

  let last = 0;
  let shows: string | null | undefined;
  const after = await doing(`Logic is saving ${name} and closing it`, () => until(clock, SAVES_MS, undefined, async () => {
    const front = await ui.front().catch(() => undefined);
    shows = front?.dialog;
    const written = (await disk.times(path))?.written ?? 0;
    const still = written === last; // the same twice: it isn't being written any more
    last = written;
    return front && !shows && still && written > before.written && isGone(front, seen) ? front : undefined;
  }));
  const once = `Unknown: ${name} was asked to close, and "Save" was pressed once in Logic's question`;
  if (!after && shows) throw new Error(`${once}. Now Logic shows a window: ${quoted(shows, 300)} We pressed nothing in it. The person has to look.`);
  if (!after && await standsStill(ui)) throw new Error(`${once}, and now ${notYet(last > before.written)} The song may be closed then: logic_open_song opens it.`);
  if (!after) {
    throw new Error(`${once}, but ${last > before.written ? "it can't be seen that all of it is written and the song is closed" : `its file is ${before.written ? `from ${duration(Math.max(0, disk.now() - before.written))} ago, as before` : 'still empty'}`}. `
      + "So it wasn't opened again. Ask the person to look before you go on.");
  }
  await openAgain(stage, path, after, `${name} is saved and closed`);
  return { path, before: before.written, written: last, asked: pressed };
}

/** Opens a song that we have just closed. `so`: what is true whatever comes of it. What Logic misses in it is no news: it was open a moment ago. */
async function openAgain(stage: Stage, path: string, seen: Front, so: string): Promise<void> {
  await openFile(stage, path, seen).catch(({ message }: Error) => {
    throw new Error(/^Unknown: /.test(message) ? `${message} Before that: ${so}.` : `Only in part: ${so}, but it isn't open again: ${reasonOf(message)}. logic_open_song opens it.`);
  });
}

/** Presses File > Close Project once. What is in front afterwards, and what is in Logic's question, if it asks one. */
async function askToClose({ ui, clock }: Stage, seen: Front, name: string, cancelled?: AbortSignal): Promise<{ now: Front; asks?: Control[] }> {
  await ui.menu(LOGIC.close, seen);
  let asks: Control[] | undefined;
  const now = await doing(`Logic is closing ${name}`, () => until(clock, CLOSES_MS, cancelled, async () => {
    const front = await ui.front();
    asks = await question(ui, front);
    return asks || isGone(front, seen) ? front : undefined;
  }));
  if (!now) throw new Error(`Unknown: ${name} was asked once to close, and ${await standsStill(ui) ? `now ${STILL}` : "it can't be seen that it has"}. Look with logic_session before you try again.`);
  return { now, asks };
}

/** Another window of Logic's in front says nothing about the song from before. Another song does. */
function isGone(front: Front, seen: Front): boolean {
  const left = songIn(front);
  return left === null || (left !== undefined && !!front.project && plain(front.project) !== plain(seen.project ?? ''));
}

/** Answers Logic's question with Cancel, and never with anything else. Always rejects, with what became of the song. */
async function leaveOpen({ ui, clock }: Stage, seen: Front, name: string, now: Front, asks: Control[]): Promise<never> {
  const asked = quoted(now.dialog!, 300), cancel = theButton(asks, LOGIC.cancel);
  if (cancel !== undefined) {
    await ui.dialog!.press(asks, cancel).catch(() => {});
    const back = await until(clock, CLOSES_MS, undefined, async () => {
      const front = await ui.front();
      return front.dialog === null && sameProject(front, seen) ? true : undefined;
    });
    if (back) throw new (LOGIC.unsaved.test(now.dialog!) ? Unsaved : Error)(`${name} is still open, because Logic asked: ${asked} We answered Cancel, since only the person can decide that. Ask them. Nothing was done.`);
  }
  throw new Error(`Logic asks something because ${name} should close: ${asked} Only the person can decide that, and nothing else works in Logic until then. Ask them.`);
}

/**
 * Closes the song in front, but only if Logic asks nothing. Then nothing can
 * have been lost. If it asks, it gets Cancel and never another answer, and
 * this rejects. Returns what is in front afterwards: no song, or another one.
 */
export async function closeSong(stage: Stage, seen: Front, cancelled: AbortSignal): Promise<Front> {
  const name = open(seen);
  stopIf(cancelled);
  const { now, asks } = await askToClose(stage, seen, name, cancelled);
  return asks ? leaveOpen(stage, seen, name, now, asks) : now;
}

/** The song in front, for a tool that wants to bring another: its name, or null if none is open. Rejects if that can't be told. */
export function openNow(front: Front): string | null {
  const why = notNow(front);
  if (why) throw new Error(`${why}. Nothing was done.`);
  const name = songIn(front);
  if (name === undefined) throw new Error(`It can't be seen whether a song is open in Logic${front.title ? `, because the window ${quoted(front.title, 100)} is in front. The person can close that window` : ''}. Nothing was done.`);
  return name;
}

/**
 * Closes the song in front so that another can come. If it has something
 * unsaved it stays, and this says how that can be saved. `none` is what didn't
 * happen either, for when it isn't true any more that nothing was done.
 */
export async function makeWay(stage: Stage, seen: Front, ours: OurSongs, cancelled: AbortSignal, none: string): Promise<Front> {
  return closeSong(stage, seen, cancelled).catch((error: Error) => {
    if (error instanceof Unsaved && !neverSaved(seen)) {
      const name = open(seen);
      if (ours.has(seen)) throw new Error(`${name} has something unsaved, so it stays open. logic_save saves it, and then you can ask again. Nothing was done.`);
      throw new Error(error.message.replace(/Nothing was done\.$/, `If they want it saved, logic_save does that with name: ${name}. Nothing was done.`));
    }
    throw new Error(`${error.message}${/Nothing was done\.$/.test(error.message) ? '' : ` ${none}`}`);
  });
}

/** Where "Continue" is, if Logic only lists what the song needs and this Mac doesn't have. Then nobody has a choice, and the song comes once it is pressed. */
const goesOn = (front: Front, asks: Control[]) => (LOGIC.lacks.test(front.dialog!) && asks.filter(isButton).length === 1 ? theButton(asks, LOGIC.goOn) : undefined);

/** Whether a window of Logic's is there that is no song. If it asks nothing either, it shows what Logic is loading: a bar and a plug-in's name, without a button [measured]. */
const isBetween = (front: Front) => songIn(front) === undefined && !!(front.dialog || front.title);

/** What such lists said, for an answer. */
const missingIn = (lists: string[]) => lists.map((text) => {
  const names = new Set([...text.matchAll(LOGIC.plugIn)].map(([, name]) => quoted(name!, 60)));
  if (!names.size || /MIDI port/i.test(text)) return `As it opened, Logic said: ${quoted(text, 600)}`;
  return `Logic says that ${names.size === 1 ? "this plug-in isn't" : "these plug-ins aren't"} on this Mac: ${[...names].join(', ')}. The song may sound different without ${names.size === 1 ? 'it' : 'them'}.`;
}).join('\n');

/**
 * Opens a song, or lets Logic make a new one of a MIDI file. Only while none
 * is open: then Logic asks nothing [measured]. Returns what is in front once it is that song for
 * certain: by its file, or, for a MIDI file, because its own is younger.
 * `missing` is what Logic said that it misses in the song, or empty.
 */
export async function openFile({ ui, clock, disk }: Stage, path: string, seen: Front, cancelled?: AbortSignal): Promise<{ now: Front; missing: string }> {
  if (!ui.open) throw new Error("Files can't be opened in Logic from here yet. Nothing was done.");
  if (songIn(seen) !== null) throw new Error(`A file is opened only while no song is open, and ${seen.title ? `${quoted(seen.title, 100)} is in front` : "that can't be seen"}. Nothing was done.`);
  const file = await disk.times(path);
  if (!file) throw new Error(`There is nothing to open at ${quoted(path, 300)}. Nothing was done.`);
  stopIf(cancelled);
  await ui.open(path, seen);
  const isIt = async (project: string) => (/\.logicx$/i.test(plain(path)) ? plain(project) === plain(path) : ((await disk.times(project))?.born ?? 0) >= file.born);
  let last: Front = {};
  let asks: Control[] | undefined;
  const lists: string[] = [];
  let now: Front | undefined;
  let loads = false;
  const end = workTime(clock) + LOADS_MS;
  for (let before = -1; before < lists.length || (loads && !now && workTime(clock) < end);) { // after each list the song has its whole time again, and as long as Logic is loading
    before = lists.length;
    loads = false;
    now = await doing(() => `${loads ? 'Logic is loading' : 'opening'} ${quoted(basename(path), 100)}${lists.length ? ', which misses something on this Mac' : ''}`, () => until(clock, OPENS_MS, cancelled, async () => {
      last = await ui.front();
      asks = await question(ui, last);
      loads ||= !asks && isBetween(last);
      const which = asks && goesOn(last, asks);
      if (which === undefined) return asks || (songIn(last) && last.project && await isIt(plain(last.project))) ? last : undefined;
      if (lists.includes(last.dialog!)) return undefined; // it had its press, and may take a moment to go
      lists.push(last.dialog!);
      await ui.dialog!.press(asks!, which).catch(() => {});
      return last;
    }));
  }
  if (now && !asks) return { now, missing: missingIn(lists) };
  if (last.dialog && !asks) {
    throw new Error(`Unknown: ${quoted(path, 300)} should open, and Logic still shows a window that asks nothing: ${quoted(last.dialog, 300)}. Probably it is loading. We pressed nothing in it, and the song may still come. Look with logic_session before you try again.`);
  }
  if (last.dialog) {
    throw new Error(`Unknown: ${quoted(path, 300)} should open, and now Logic shows a window: ${quoted(last.dialog, 300)} ${lists.includes(last.dialog) ? `"${LOGIC.goOn}", its only button, was to be pressed once, and it is still there. Nothing` : 'We pressed nothing in it, and nothing'} else works until it is gone. The person has to look.`);
  }
  const other = songIn(last);
  if (other) throw new Error(`Unknown: ${quoted(other, 100)} is open now, and that isn't what we opened. We left it alone. Ask the person.`);
  throw new Error(`Unknown: Logic was asked once to open ${quoted(path, 300)}, and ${await standsStill(ui) ? `now ${STILL}. The song may still come` : 'nothing has come. It still may'}. Look with logic_session before you try again.`);
}

/** The tracks of a song that has just been opened, once Logic shows them all. Undefined if that takes too long. */
export function tracksOf({ ui, clock }: Stage, path: string, saw: Saw, ours: boolean, cancelled: AbortSignal): Promise<Awaited<ReturnType<UiWire['tracks']>> | undefined> {
  return until(clock, LISTS_MS, cancelled, async () => {
    const front = await ui.front(), now = isSong(front, path) ? await ui.tracks(front) : undefined;
    if (!now?.all || !now.tracks.length) return undefined;
    saw(front, now, ours);
    return now;
  });
}

/** Asks again, less and less often, until there is an answer or the time is up. What can't be read now may be there in a moment. */
export async function until<T>(clock: Clock, ms: number, cancelled: AbortSignal | undefined, ask: () => Promise<T | undefined>): Promise<T | undefined> {
  const end = workTime(clock) + ms;
  for (let wait = 500; !cancelled?.aborted && workTime(clock) < end; wait = Math.min(wait * 1.5, 4000)) {
    await new Promise<void>((resolve) => clock.after(Math.min(wait, end - workTime(clock)), resolve));
    const answer = await ask().catch(() => undefined);
    if (answer !== undefined) return answer;
  }
  return undefined;
}

/** What is in the dialog in front, if it waits for an answer. One with no button but Cancel shows how far Logic is [guess], and that Cancel would break it off. */
export async function question({ dialog }: UiWire, front: Front): Promise<Control[] | undefined> {
  if (!front.dialog) return undefined;
  const list = await dialog?.controls();
  return list?.some((control) => isButton(control) && control.name !== LOGIC.cancel) ? list : undefined;
}

const isButton = ({ kind, name }: Control) => kind === 'Button' && !!name;

/** Where the one button of this name is. Undefined if there is none, or more than one. */
export function theButton(list: Control[], name: string): number | undefined {
  const [one, ...more] = list.flatMap((control, i) => (isButton(control) && control.name === name ? [i] : []));
  return more.length ? undefined : one;
}

/** Why something didn't happen, without the end of the sentence. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');

/** The name of the song in front, for a sentence. */
function open(front: Front): string {
  const name = songIn(front);
  if (name) return quoted(name, 100);
  throw new Error(`${notNow(front) ?? (name === null ? 'No song is open in Logic' : "It can't be seen which song is open in Logic")}. Nothing was done.`);
}

function stopIf(cancelled?: AbortSignal): void {
  if (cancelled?.aborted) throw new Error('Cancelled. Nothing was done.');
}

/** Whether the song in front is the one at this path. */
export const isSong = ({ project }: Front, path: string) => !!project && plain(project) === plain(path);

/** A song's path as we compare it: macOS may end it with a slash, and can write an "é" in two ways. */
const plain = (path: string) => path.replace(/\/+$/, '').normalize('NFC');
