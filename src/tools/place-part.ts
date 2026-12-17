import { constants } from 'node:fs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Desk } from '../desk.js';
import { doing } from '../doing.js';
import { notAtRest } from '../logic.js';
import type { Part, Track } from '../logic.js';
import { eventsOf, fileOf, writeMidi } from '../midifile.js';
import { readMidi } from '../midiread.js';
import type { Did, OurTracks } from '../ours.js';
import { meter } from '../notes.js';
import type { LookAt } from '../picture.js';
import { dragInTheWay, editorInTheWay, newcomers, sameRegions, theOnlyOne } from '../regions.js';
import type { Written } from '../rubs.js';
import { MAY_GO_ON } from '../tracklist.js';
import { findTrack, quoted } from '../view.js';
import { isPlaceholder } from '../weave.js';
import type { Clock, Front, Region, UiWire } from '../wires.js';
import { notNow, sameProject, whyCut } from './add-track.js';
import type { Lender, Saw } from './add-track.js';
import { one } from './bounce.js';
import { fileWindow } from './file-window.js';
import type { FilesUi } from './file-window.js';
import type { Rename } from './rename.js';

/**
 * Seen in Logic 13.0.1: a MIDI file comes in on a track of its own, without an
 * instrument, so it is silent there. Selecting a track selects its regions. One
 * region that is cut and pasted goes to the selected track, at the playhead;
 * several go back to where they were. So one part is one region.
 * Where `toFocused` is there, it goes straight onto its track. Once somebody has seen that in Logic, Cut and Paste go from here.
 */
const LOGIC = {
  import: ['File', 'Import', 'MIDI File…'],
  deselect: ['Edit', 'Select', 'Deselect All'],
  cut: ['Edit', 'Cut'],
  paste: ['Edit', 'Paste'],
  remove: ['Track', 'Delete Track'],
  /** What the Edit menu calls the way back from that, right after it. [guess] If it is called otherwise, nothing is pressed. */
  back: ['Edit', 'Undo Delete Track'],
};
/** Logic asks this of every MIDI file for a song with something in it, even of one without a tempo. The song keeps its own. */
const TEMPO = { asks: 'Also import tempo information?', no: { kind: 'Button', name: 'No' } };
/** How often we look for what a press should do, and for how long. Guess. */
const LOOK_EVERY_MS = 400;
const PATIENCE_MS = 10_000;
/** On a busy Mac a single look took over a minute [measured], and then the patience is over before Logic could show anything. */
const LOOKS = 3;
/** If somebody plays the song while our notes are on their way: how long we wait for that in all, and how long it has to stand still then. Guess. */
const LISTENS_MS = 5 * 60_000;
const STANDS_MS = 2000;
/** How often the playhead is put to its bar, if somebody moves it away in between. */
const TIMES = 5;

type PlaceUi = FilesUi<'midiFile'> & Required<Pick<UiWire, 'regions' | 'panes'>>;
export const canPlace = (ui: UiWire | undefined): ui is PlaceUi => ui?.regions !== undefined && ui.panes !== undefined && ui.dialog?.midiFile !== undefined;

/**
 * Logic's window for opening a file shows the files that were in a folder when it first looked there, and never one that came
 * later, until Logic is started again [measured in 13.0.1]. If one that it knows is written over, Logic reads what is in it now
 * [measured]. So every part goes over this one, and only the first of all can come too late.
 */
export const HAND = 'logic-mcpl part.mid';

export interface Kept {
  /** Under a name of its own that wasn't taken yet: this one stays, for whoever has to find the notes again. */
  file: string;
  /** The same once more, for Logic. The next part goes over it. */
  hand: string;
}

/** Writes a MIDI file, and says the whole paths. */
export type Keep = (title: string, bytes: Uint8Array) => Promise<Kept>;

export function keepIn(folder: string): Keep {
  const once = keepOnce(folder), hand = join(folder, HAND);
  return async (title, bytes) => {
    const file = await once(title, bytes);
    // It has to stay the same file, and if it is only a link to another one, that isn't ours.
    const there = await open(hand, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW);
    try {
      await there.writeFile(bytes);
    } finally {
      await there.close();
    }
    return { file, hand };
  };
}

function keepOnce(folder: string) {
  return async (title: string, bytes: Uint8Array): Promise<string> => {
    await mkdir(folder, { recursive: true });
    const name = title.replace(/[/:\\\p{Cc}]/gu, ' ').replace(/^\.+/, '').trim().slice(0, 60) || 'Part';
    for (let i = 1; ; i++) {
      const path = join(folder, `${name}${i > 1 ? ` (${i})` : ''}.mid`);
      try {
        await writeFile(path, bytes, { flag: 'wx' });
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || i > 999) throw error;
      }
    }
  };
}

export interface Placing {
  ui: PlaceUi;
  desk: Desk;
  mixer: Lender;
  clock: Clock;
  keep: Keep;
  /** Reads somebody's MIDI file. */
  read(path: string): Promise<Uint8Array>;
  /** Says what is on a track, for the end of the answer. */
  lookAt: LookAt;
  saw?: Saw;
  /** Hears of each region that we lay onto a track, so that it can be taken back. */
  ours?: OurTracks;
  /** Gives a new track its part's name, where that can be done. */
  rename?: Rename;
  /** Hears of each part, says where it rubs against another, and knows afterwards what we wrote. */
  written?: Written;
  /** The song's time signature, if Logic has told it. */
  time?: () => string | undefined;
}

interface Song { front: Front; list: Awaited<ReturnType<UiWire['tracks']>>; tracks: Track[]; regions: Region[] }

/** What goes in: a MIDI file with one track on one channel, and nothing about tempo or metre. Something in it must stand at its very start. */
export interface Load {
  bytes: Uint8Array;
  /** What the track in the file is called. Logic calls the region like it. */
  name: string;
  /** The bars of the song that it will cover. */
  from: number;
  bars: number;
  /** How many of them, from the first on, are only there because the region can't begin later. */
  silent?: number;
}

export interface Goal {
  number: number;
  name: string;
  /** Although something lies in those bars already. */
  onTop?: boolean;
}

export interface Placed {
  region: Region;
  track: Track;
  /** What lay in those bars before. */
  under: Region[];
  /** The song as it is now. */
  song: { tracks: Track[]; regions: Region[] };
}

/** Why Logic must be left alone, for us: with a plug-in's window in front, its Edit menu has nothing for regions. */
export function notNowFor(front: Front): string | undefined {
  return notNow(front) ?? (front.plugIn ? "A plug-in's window is in front of the song, and then Logic's Edit menu has nothing for notes. Close it, or click on the song's window" : undefined);
}

const BELOW = `${MAY_GO_ON}. The notes first come in on a new track at the very end, and we couldn't see it there. Someone has to scroll the tracks down to their end first`;

export async function inTheWay(ui: PlaceUi, front: Front): Promise<string | undefined> {
  const why = await editorInTheWay(ui, front, 'Cut');
  return why && `${why}; logic_show can do that, with shown: false`;
}

/** The same before anything is begun, with a look at the list of tracks. */
export async function notYet(ui: PlaceUi): Promise<string | undefined> {
  const front = await ui.front();
  return notNowFor(front) ?? ((await ui.tracks(front)).more ? BELOW : await inTheWay(ui, front));
}

/**
 * Puts a MIDI file onto a track that is there, as a region of its own, without
 * playing it. Throws if it isn't plainly done, and says what is left of it in
 * the song.
 */
export async function placeRegion(load: Load, { number, name, onTop = false }: Goal, { ui, desk, mixer, clock, keep, saw = () => {}, ours: tracks }: Placing, cancelled: AbortSignal): Promise<Placed> {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
  const { from, silent = 0 } = load;
  const until = from + load.bars;
  const bars = barsOf(load);

  /** The whole song as it is now. Throws if Logic must be left alone, or if anything in it can't be read. */
  const look = async (home?: Front): Promise<Song> => {
    const front = await ui.front();
    const why = notNowFor(front) ?? notAtRest(desk.transport); // in this order, because with a dialog open Logic doesn't say whether it is playing
    if (why) throw new Error(why);
    if (home && !sameProject(front, home)) throw new Error('Another project is in front now');
    const list = await ui.tracks(front);
    if (!list.all) throw new Error(home ? "The track list couldn't be read to its end" : whyCut(list)); // once we have begun, nobody should simply try again: the notes could be there twice
    const regions = await ui.regions(front);
    if (regions.some(({ track }) => track === undefined)) throw new Error("Logic doesn't say of every region on which track it lies");
    return { front, list, tracks: list.tracks, regions };
  };

  const plays = () => desk.transport.state === 'playing' || desk.transport.state === 'recording';
  let listens = LISTENS_MS;
  /** Waits while somebody plays the song. Nothing of ours stops it. Returns whether we had to wait: then anything can be different. */
  const stopped = async (): Promise<boolean> => {
    if (!plays()) return false;
    const began = clock.now();
    await doing('somebody plays the song, and the notes wait until it stops', async () => {
      while (plays() || await desk.until(plays, STANDS_MS)) {
        if (cancelled.aborted) throw new Error('Cancelled');
        if (clock.now() - began > listens) throw new Error(`Somebody has been playing the song for ${Math.round(LISTENS_MS / 60_000)} minutes, and the notes can't go on to their track before it stops`);
        await desk.until(() => !plays(), LOOK_EVERY_MS);
      }
    });
    listens -= clock.now() - began;
    return true;
  };

  /** Looks until `is` finds what it waits for. Throws with the last reason if it never comes. `held`: what to do each time the song can't be read. `did`: what we have done to the tracks then. */
  const wait = async <T>(home: Front, is: (now: Song) => T | string, held = async () => {}, did: (found: T) => Did | undefined = () => undefined): Promise<T> => {
    let why = 'Logic shows no change';
    for (let end = clock.now() + PATIENCE_MS, looks = 0; looks < LOOKS || clock.now() < end; looks++) {
      await pause(LOOK_EVERY_MS);
      try {
        const now = await look(home);
        const found = is(now);
        if (typeof found !== 'string') {
          saw(now.front, now.list, true, did(found as T)); // `is` has made sure that only we have changed anything
          return found;
        }
        why = found;
      } catch (error) {
        why = reasonOf(error);
        if (await stopped()) end = clock.now() + PATIENCE_MS;
        else await held();
      }
    }
    throw new Error(why);
  };

  /**
   * Another track went than the empty one: takes that back, and says how it is now. Logic's menu names its last step, so if somebody
   * has done anything else since, nothing is pressed.
   */
  const putBack = async (front: Front, before: Song): Promise<string> => {
    const undo = LOGIC.back.join(' > ');
    try {
      await ui.menu(LOGIC.back, front);
    } catch (error) {
      return `It isn't back: ${reasonOf(error)}. Tell the person right away: Edit > Undo in Logic brings it back`;
    }
    try {
      await wait(home, (now) => (sameNames(before.tracks, now.tracks) && sameRegions(before.regions, now.regions) ? now : "it can't be seen that everything is as before"));
      return `${undo} has brought it back, and all tracks and regions are as they were`;
    } catch (error) {
      return `${undo} was chosen once, but ${reasonOf(error)}. Tell the person right away`;
    }
  };

  /** Answers that one question, once. Any other stays open, and then we stop. */
  let answered = false;
  const keepTempo = async (): Promise<void> => {
    const asked = await ui.dialog.controls().catch(() => undefined);
    const no = asked?.some(({ value }) => value === TEMPO.asks) ? one(asked, TEMPO.no) : undefined;
    if (answered || no === undefined) return;
    answered = true;
    await ui.dialog.press(asked!, no).catch(() => {}); // if it is still open then, that is the reason we give
  };

  // Nothing is pressed before all of this is clear.
  const first = await look().catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); });
  saw(first.front, first.list, false);
  const why = first.list.more ? BELOW : await inTheWay(ui, first.front).catch(reasonOf);
  if (why) throw new Error(`${why}. Nothing was done.`);
  const target = findTrack({ transport: {}, tracks: first.tracks, allTracksSeen: true }, { number, name });
  const home = first.front;
  const there = first.regions.filter((region) => region.track === number && overlaps(region, from, until));
  const covered = silent ? there.filter((region) => overlaps(region, from, from + silent)) : [];
  if (covered.length) {
    throw new Error(`Track ${number} ${quoted(name, 60)} has something before ${bars}: ${told(covered)}. Nothing here can move Logic's playhead yet, so the new region would begin at bar ${from} and cover that. Nothing was done. `
      + 'Put the notes onto another track, or write everything for this track as one part onto a new one.');
  }
  if (there.length && !onTop) {
    throw new Error(`Track ${number} ${quoted(name, 60)} has something in ${bars} already: ${told(there)}. Nothing was done. To add the notes on top of it, call again with onTop: true.`);
  }
  const { drag } = ui; // while the Mac doesn't have it, we only see afterwards what Logic has done
  const itself = drag && (onTop || first.regions.some(({ track }) => track === number)) ? await dragInTheWay({ drag }, home, !onTop) : undefined;
  if (itself) throw new Error(`${itself}. Nothing was done.`);
  if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');
  mixer.minds(first.tracks, first.regions);
  const { file, hand } = await keep(`${load.name} ${bars}`, load.bytes).catch((error) => { throw new Error(`The MIDI file for Logic can't be written: ${reasonOf(error)}. Nothing was done.`); });

  /**
   * The playhead at the first bar, and the track selected. Returns the song as it is then. Once the notes are `cut`, they are only on
   * the clipboard: if somebody plays the song then or moves the playhead, this waits until it stands still, and begins again.
   */
  const ready = async (cut: boolean): Promise<Song> => {
    for (let times = 1; ; times++) {
      let [there, played] = [false, false];
      const forget = desk.onTransport(({ state }) => { played ||= state === 'playing' || state === 'recording'; });
      try {
        if (from === 1) await desk.toStart();
        else {
          await desk.moves(async () => {
            if (isAt(desk, from)) return;
            await ui.playhead?.((await look(home)).front, from);
            await pause(LOOK_EVERY_MS);
          }, ui.playhead && `${from} 1 1 1`);
        }
        there = isAt(desk, from);
        await pick(mixer, number, name, cancelled);
        const now = await look(home);
        if (theSelected(now)?.number !== number) throw new Error('Someone has selected another track');
        if (!isAt(desk, from)) throw new Error(`The notes would go to the playhead, and that is at ${desk.transport.position ?? "a place we can't read"}, not at the beginning of bar ${from}`);
        return now;
      } catch (error) {
        const moved = played || plays() || (there && !isAt(desk, from));
        if (!cut || !moved || times === TIMES) throw error;
        await stopped();
      } finally {
        forget();
      }
    }
  };

  /** Logic may take the playhead to the end of what has just come in [guess]. Then it was us, and nobody else. */
  const goesAlong = () => { if (isAt(desk, until)) desk.leaves(); };

  /** Where the notes are, for whoever has to clean up after us. Changes with every step. */
  let left = 'Nothing has changed in the song';
  try {
    // In. If the playhead or the track can't be had, that shows here, before anything is in the song.
    const files = fileWindow(ui, clock, (...what) => ui.dialog.midiFile(...what));
    await ui.menu(LOGIC.import, (await ready(false)).front);
    left = "It isn't clear whether anything has changed in the song";
    const shown = await files.opened().catch((error) => { // no file was chosen
      left = 'Nothing has changed in the song. The window may still come, and then nothing else works in Logic until someone presses Cancel there';
      throw error;
    });
    if (!shown) throw new Error("Logic's import window was asked for once, and it can't be seen");
    await files.choose(shown, hand).catch(async (error) => {
      const closed = await files.letGo();
      if (closed) left = 'Nothing has changed in the song';
      throw new Error(`The file can't be chosen in Logic's import window: ${reasonOf(error)}. ${closed ? 'The window is closed again' : 'The window may still be open, and then nothing else works in Logic until someone presses Cancel there'}`);
    });
    const came = await wait(home, (now) => arrival(first, now), keepTempo, ({ track }) => track && { added: track.number });
    let last = came.now;
    goesAlong();
    if (came.track) {
      const own = came.track;
      left = `The notes are in the song, but on a new track, ${own.number} ${quoted(own.name ?? '?', 60)}, where they are silent`;
      tracks?.laid(own.number, newcomers(shifted(first, own.number), last.regions)[0]!, `a part for ${bars}`);

      // Out again. Only if nothing but our region would go.
      const ours = (now: Song) => theOnlyOne(now.regions)?.track === own.number && theSelected(now)?.number === own.number;
      const noEditor = async (front: Front) => {
        const open = await inTheWay(ui, front);
        if (open) throw new Error(open);
      };
      const asTheyCame = (now: Song) => (sameNames(came.now.tracks, now.tracks) && sameRegions(came.now.regions, now.regions) ? now : 'something in the song has changed since the notes came in');
      if (await stopped()) last = await wait(home, asTheyCame);
      const it = `track ${own.number} ${quoted(own.name ?? '?', 60)}`;
      const goal = theirNumber(number, own.number), region = newcomers(shifted(first, own.number), came.now.regions)[0]!;
      /** Straight onto their track, without a clipboard. That track is selected first, because its regions come along with it, and then ours alone. False if it can't be done: then nothing has moved. */
      const straight = async (): Promise<boolean> => {
        if (!ui.toFocused || !ui.repick) return false;
        try {
          await noEditor(last.front);
          await pick(mixer, goal, name, cancelled);
          await ui.repick((await wait(home, asTheyCame)).front, [region]);
          const ready = await wait(home, (now) => (theOnlyOne(now.regions)?.track === own.number && theSelected(now)?.number === goal ? asTheyCame(now) : 'other regions than ours are selected, or another track'));
          await ui.toFocused(ready.front);
        } catch (error) {
          if (cancelled.aborted) throw error;
          last = await wait(home, asTheyCame);
          return false;
        }
        left = `It isn't clear where the notes are. Edit > Move > To Focused Track was chosen once: they are on track ${goal} ${quoted(name, 60)}, or still on ${it}, where they came in. Edit > Undo in Logic takes them back`;
        last = await wait(home, (now) => {
          const [mine, ...others] = newcomers(shifted(first, own.number), now.regions);
          return mine?.track === goal && !others.length && now.regions.length === came.now.regions.length && sameNames(came.now.tracks, now.tracks) ? now : "the notes can't be seen on their track";
        });
        return true;
      };
      const takeOut = async (): Promise<void> => {
        if (!ours(last)) {
          await noEditor(last.front);
          await ui.menu(LOGIC.deselect, last.front);
          await pause(LOOK_EVERY_MS);
          // A track that is selected already doesn't select its regions again.
          await pick(mixer, theirNumber(number, own.number), name, cancelled);
          await pick(mixer, own.number, own.name!, cancelled);
          last = await wait(home, (now) => (ours(now) ? now : 'other regions than ours are selected, or Logic doesn\'t say which'));
        }
        await noEditor(last.front);
        if (await stopped()) last = await wait(home, (now) => (ours(now) ? asTheyCame(now) : 'other regions than ours are selected, or Logic doesn\'t say which'));
        await ui.menu(LOGIC.cut, last.front);
        desk.takesClipboard();
        left = `It isn't clear where the notes are. Cut was chosen once: if they aren't on ${it} any more, where they came in, they are only on Logic's clipboard and in the file ${quoted(file, 300)}, and Edit > Undo in Logic brings them back`;
        const cutOut = (now: Song) => (sameRegions(shifted(first, own.number), now.regions) ? now : 'the notes are still where they came in, or something else has changed');
        last = await wait(home, cutOut);
      };
      const moved = await straight();
      if (!moved) await takeOut();
      tracks?.wrote(own.number, undefined, []);
      const so = moved ? `The notes are on track ${goal} ${quoted(name, 60)}, where they belong. Edit > Undo in Logic takes them back, step by step`
        : `Cut, not pasted: the notes are only on Logic's clipboard and in the file ${quoted(file, 300)}. Edit > Undo in Logic brings them back, step by step, onto the track where they came in`;
      left = `${so}. Nothing was deleted: the empty track came in as ${it}`;
      if (moved) await pick(mixer, own.number, own.name!, cancelled);
      const { regions: lie } = last, staying = lie.map((one) => ({ ...one, track: one.track! > own.number ? one.track! - 1 : one.track! }));

      // The track that Logic made for them goes again. Only if all numbers and names are as they were when it came, if it is the one
      // selected track, and if nothing is on it. The list is read once more for that, because reading the regions takes a while.
      if (await stopped()) last = await wait(home, (now) => (sameRegions(lie, now.regions) ? now : 'something in the song has changed meanwhile'));
      const emptied = last, list = await ui.tracks(last.front);
      const otherwise = !list.all ? "the track list can't be read to its end"
        : !sameNames(came.now.tracks, list.tracks) || !sameNames(came.now.tracks, last.tracks) ? "the track list isn't as it was when the notes came in"
        : theSelected(list)?.number !== own.number ? "it isn't the one selected track"
        : last.regions.some(({ track }) => track === own.number) ? 'something is on it' : undefined;
      if (otherwise) {
        // In a list that breaks off, a second one with its name could be missing.
        left = `${so}. Nothing was deleted: the empty track ${list.all ? whereIs(own, list.tracks) : `came in as ${it}`}`;
        throw new Error(`The empty track was left alone, because ${otherwise}`);
      }
      await ui.menu(LOGIC.remove, last.front);
      left = `${so}. Delete Track was chosen once for ${it}, and it can't be seen what came of it. If Logic asks whether a track and its regions should go, that is another track, and Cancel keeps it`;
      const went = await wait(home, (now): { now: Song; track: Track } | string => {
        if (sameNames(first.tracks, now.tracks) && sameRegions(staying, now.regions)) return { now, track: own };
        const track = emptied.tracks.find(({ number }) => number !== own.number && sameNames(without(emptied.tracks, number), now.tracks));
        return track ? { now, track } : 'the empty track is still in the list, or something else has changed';
      }, undefined, ({ track }) => ({ removed: track.number }));
      if (went.track !== own) {
        left = `${so}. The empty track, ${quoted(own.name ?? '?', 60)}, is still in the list`;
        throw new Error(`${it[0]!.toUpperCase()}${it.slice(1)} was meant to go, the empty one that Logic had made for the notes, but track ${went.track.number} ${quoted(went.track.name ?? '?', 60)} went: `
          + `somebody must have selected it at that very moment. ${await putBack(went.now.front, emptied)}`);
      }
      last = went.now;
      left = so;

      if (!moved) { // and where they belong
        if (cancelled.aborted) throw new Error('Cancelled');
        last = await ready(true).catch(async (error) => {
          const { tracks } = await ui.front().then((front) => ui.tracks(front)).catch(() => ({ tracks: undefined }));
          const selected = tracks?.filter((track) => track.selected).map((track) => `${track.number} ${quoted(track.name ?? '?', 60)}`).join(', ');
          throw new Error(`${reasonOf(error)}. ${selected ? `Selected now: track ${selected}` : "Which track is selected now can't be seen"}`);
        });
        await ui.menu(LOGIC.paste, last.front);
        left = `It isn't clear where the notes are. Paste was chosen once: if they aren't on track ${number} ${quoted(name, 60)} from bar ${from} on, they are only on Logic's clipboard and in the file ${quoted(file, 300)}`;
        last = await wait(home, (now) => {
          const more = newcomers(first.regions, now.regions);
          return more.length && sameNames(first.tracks, now.tracks) ? now : 'the notes can\'t be seen on any track';
        });
        goesAlong();
      }
    }

    // Is it there, all of it, and nothing else touched?
    const more = newcomers(first.regions, last.regions);
    const gone = newcomers(last.regions, first.regions);
    // One that Logic has shortened looks new, too. Whoever took it for ours could delete what is left of it.
    const [mine, ...twins] = more.length === 1 && !gone.length ? more : more.filter((one) => one.track === number && one.name === load.name && fills(one, from, until));
    const rest = more.filter((one) => one !== mine);
    left = mine && !twins.length
      ? `The notes are in the song: on track ${mine.track}, ${placeOf(mine)}. Edit > Undo in Logic takes them back${rest.length ? `. New or different, too, but not your notes: ${told(rest, true)}` : ''}`
      : `New or different now: ${told(more, true)}. It can't be told which of them has your notes, so look before you delete any. Edit > Undo in Logic takes the notes back`;
    if (gone.length) throw new Error(`Logic has changed what was there before: ${told(gone)}`);
    const [region, ...others] = more;
    if (!region || others.length || region.track !== number) throw new Error(`They should be one region on track ${number}, and aren't`);
    const [start, end] = [barOf(region.start), barOf(region.end)];
    if (!start.exact || start.bar !== from) throw new Error(`They should begin at bar ${from}`);
    if (!end.exact || end.bar !== until) throw new Error(`They should end where bar ${until} begins. Perhaps the song is in another time signature than the notes`);

    tracks?.laid(number, region, `a part in ${bars}`);
    return { region, track: target, under: there, song: last };
  } catch (error) {
    throw new Error(`${reasonOf(error)}. ${left}.`);
  }
}

/** A part before it is known what Logic will call it, with what there is to say about it. */
export interface Score extends Omit<Load, 'bytes' | 'name'> { file(name: string): Uint8Array; notes: number; moves: string[]; remarks?: string[]; /** How long a bar is, in ticks. */ bar: number }

export function scoreOf(part: Part): Score {
  if (part.notes.length === 0 && !part.curves?.length) throw new Error('The part has no notes');
  return { file: (name) => writeMidi(part, { name, pad: true }), from: part.from, bars: part.bars, notes: part.notes.length, moves: part.curves?.map(({ shape, called = shape }) => called) ?? [], bar: meter(part.time).bar };
}

/** The same, as a region that begins at bar 1: for as long as nothing can move the playhead. Every note stays where it is in the song. */
export function fromTheTop(score: Score): Score {
  const { from, bars, bar } = score, silent = from - 1, before = silent * bar, end = (silent + bars) * bar;
  if (!silent) return score;
  return {
    ...score, from: 1, bars: silent + bars, silent,
    file: (name) => {
      const { notes, messages } = readMidi(score.file(name)).tracks[0]!;
      const moves = messages.filter((one) => !isPlaceholder(one)); // the ends are elsewhere now
      return fileOf({ name, events: eventsOf(notes.map((note) => ({ ...note, start: note.start + before })), moves.map((one) => ({ ...one, at: one.at + before })), end), end });
    },
  };
}

/** Notes onto a track that is there, as a region with this name, and the answer for the agent. */
export async function placeScore(score: Score, name: string, goal: Goal, placing: Placing, cancelled: AbortSignal): Promise<string> {
  const { from, bars, silent, notes, moves, remarks = [], bar } = score;
  const bytes = score.file(name), held = readMidi(bytes).tracks[0]!, origin = (from - 1) * bar;
  const { region, track, under, song } = await placeRegion({ bytes, name, from, bars, silent }, goal, placing, cancelled);
  const count = notes === 1 ? '1 note' : `${notes} notes`;
  return [
    `${count}${moves.length ? `, with ${listed(moves)},` : ''} ${notes === 1 ? 'is' : 'are'} on track ${track.number} ${quoted(track.name ?? goal.name, 60)}, ${barsOf(score)}: one region, ${name === goal.name ? '' : `${quoted(name, 60)}, `}which opens in the Piano Roll. They were not played.`,
    under.length ? `They lie on top of ${told(under)}, and both sound.` : '',
    silent ? "The region begins at bar 1, with silence before the notes, because nothing here can move Logic's playhead yet." : '',
    ...remarks,
    placing.written?.add(region, {
      notes: held.notes.map((note) => ({ ...note, start: note.start + origin })), messages: held.messages.map((one) => ({ ...one, at: one.at + origin })),
    }, song, bar),
  ].filter(Boolean).join(' ') + `\n\n${await placing.lookAt({ number: track.number, name: track.name })}`;
}

export const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join());
export const barsOf = ({ from, bars, silent = 0 }: Pick<Load, 'from' | 'bars' | 'silent'>) => (bars - silent === 1 ? `bar ${from + silent}` : `bars ${from + silent}-${from + bars - 1}`);

/** What an import has brought: one region, and the track that Logic has made for it, if it did. */
function arrival(before: Song, now: Song): { now: Song; track?: Track } | string {
  if (now.tracks.length === before.tracks.length) {
    if (!sameNames(before.tracks, now.tracks)) return 'the track list has changed in another way';
    return newcomers(before.regions, now.regions).length ? { now } : now.list.more ? `${MAY_GO_ON} now, and the notes are probably on one of them` : 'no new region can be seen';
  }
  // Several can look new, because Logic calls each of them "GM Device 1". Ours has the region. If an older one has the
  // same, from a try that stopped, ours is the last: Logic puts it at the end [measured].
  const made = now.tracks.filter(({ name }, i) => name !== undefined && sameNames(before.tracks, now.tracks.filter((_, k) => k !== i), false));
  if (!made.length) return 'the track list has changed in another way than by one new track';
  const track = made.findLast(({ number }) => {
    const more = newcomers(shifted(before, number), now.regions);
    return more.length === 1 && more[0]!.track === number;
  });
  return track ? { now, track } : 'a new track is there, but not just one new region on it';
}

/** The regions as they read once a track has come in at `number`. */
const shifted = ({ regions }: Song, number: number): Region[] => regions.map((one) => ({ ...one, track: theirNumber(one.track!, number) }));
const theirNumber = (track: number, made: number): number => (track >= made ? track + 1 : track);

const sameNames = (one: Track[], other: Track[], numbers = true) => one.length === other.length
  && one.every(({ name, number }, i) => name === other[i]!.name && (!numbers || number === other[i]!.number));

/** The list once this one has gone. */
const without = (tracks: Track[], gone: number): Track[] => tracks.filter(({ number }) => number !== gone).map((one) => ({ ...one, number: one.number > gone ? one.number - 1 : one.number }));

/** Where that track is in this list, if its name tells. */
function whereIs({ number, name }: Track, tracks: Track[]): string {
  const [one, ...more] = tracks.filter((track) => track.name === name);
  return one && !more.length ? `is track ${one.number} ${quoted(name ?? '?', 60)}` : `came in as track ${number} ${quoted(name ?? '?', 60)}`;
}

function theSelected({ tracks }: Pick<Song, 'tracks'>): Track | undefined {
  const [track, ...more] = tracks.filter(({ selected }) => selected);
  return more.length ? undefined : track;
}

async function pick(mixer: Placing['mixer'], number: number, name: string, cancelled: AbortSignal): Promise<void> {
  const { confirmed } = await mixer.select({ number, name, cancelled });
  if (!confirmed) throw new Error(`Track ${number} ${quoted(name, 60)} was selected once, and Logic doesn't show that it is. Look with logic_session before you try again`);
}

const isAt = (desk: Desk, bar: number) => new RegExp(`^\\s*${bar}\\s+1\\s+1\\s+1\\s*$`).test(desk.transport.position ?? '');

/** "9 bars" is where bar 9 begins; with anything behind it, it is somewhere in bar 9. */
function barOf(place: string): { bar: number; exact: boolean } {
  const [, bar, rest] = /^\s*(-?\d+) bars?\b(.*)$/.exec(place) ?? [];
  if (bar === undefined) throw new Error(`Logic says ${quoted(place, 40)} for a place in the song, and we can't read that`);
  return { bar: Number(bar), exact: !rest!.trim() };
}

function overlaps(region: Region, from: number, until: number): boolean {
  const end = barOf(region.end);
  return barOf(region.start).bar < until && (end.exact ? end.bar : end.bar + 1) > from;
}

/** From the beginning of the one bar to the beginning of the other. */
function fills(region: Region, from: number, until: number): boolean {
  const [start, end] = [barOf(region.start), barOf(region.end)];
  return start.exact && end.exact && start.bar === from && end.bar === until;
}

function placeOf({ start, end }: Region): string {
  const [first, last] = [barOf(start), barOf(end)];
  if (!first.exact || !last.exact) return `from ${start.trim()} to ${end.trim()}`;
  return last.bar - first.bar === 1 ? `bar ${first.bar}` : `bars ${first.bar}-${last.bar - 1}`;
}

function told(regions: Region[], tracks = false): string {
  const more = regions.length > 6 ? ` and ${regions.length - 6} more` : '';
  return regions.slice(0, 6).map((region) => `${quoted(region.name, 60)}${tracks ? ` on track ${region.track}` : ''}, ${placeOf(region)}`).join('; ') + more;
}

export function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( (Nothing was (done|pressed|changed)|The file was not opened))?\.?$/, '');
}
