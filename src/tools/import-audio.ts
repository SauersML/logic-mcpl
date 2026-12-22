import { basename, extname, isAbsolute } from 'node:path';
import type { Desk } from '../desk.js';
import { doing, workTime } from '../doing.js';
import { notAtRest } from '../logic.js';
import { meter } from '../notes.js';
import type { OurTracks } from '../ours.js';
import { automationAside, makeRoom } from '../panes.js';
import { placeFrom } from '../place.js';
import { placeOf } from '../event-list.js';
import { moveRegion } from '../move-region.js';
import type { Movers } from '../move-region.js';
import { question } from '../songs.js';
import { measureAll } from '../sound.js';
import type { Tool } from '../server.js';
import { duration, quoted } from '../view.js';
import type { Clock, Front, Region, UiWire } from '../wires.js';
import { addTrack, notNow, sameProject } from './add-track.js';
import type { Lender, Room, Saw } from './add-track.js';
import { fileWindow, isFileWindow, plain } from './file-window.js';
import type { FilesUi } from './file-window.js';
import { canGo, putPlayhead } from './playhead.js';

/**
 * Seen in Logic 13.0.1 on 16 Dec 2026, when eight stems went into a song this
 * way: the window takes one file, and it goes to the playhead on the selected
 * audio track. Without an audio track the menu item is grey. Nothing is asked
 * if the sample rate fits. The region is called like the file, and the track
 * stays "Audio 3". The window shows only the last name of its folder.
 */
const MENU = ['File', 'Import', 'Audio File…'];
/** How often we look for the region. */
const LOOK_EVERY_MS = 500;
/** And for how long: a file of 35 MB took a few seconds [measured], and how that grows with the size is a [guess]. So one of 70 MB gets 50 s. */
const patience = (bytes = 0) => Math.min(60_000, 15_000 + (bytes / 1e6) * 500);
const QUARTER = 960; // Logic's ticks
/** After this long no other file is begun: clients give up on calls after a minute or so. */
const ENOUGH_MS = 35_000;

interface Args { files: string[]; tempo: number; bar?: number; check?: boolean }

/** Tests need no disk. */
export type Listen = typeof measureAll;

/** The files, as far as anyone can tell without Logic. */
interface Look {
  /** Their names without the ending, as Logic calls the regions. */
  titles: string[];
  /** How many bars each of them has, if that is a whole number. */
  bars: (number | undefined)[];
  bytes: (number | undefined)[];
  text: string;
  peakDb?: number;
}

/** Throws if they can't be brought in as they are. `time`: the song's time signature, if anyone has said it. */
async function lookAt({ files, tempo }: Args, listen: Listen, time?: string): Promise<Look> {
  const refuse = (why: string) => { throw new Error(`${why}. Nothing was done.`); };
  for (const file of files) {
    if (!isAbsolute(file)) refuse(`${quoted(file, 200)} needs its whole path, from the first slash on`);
    if (extname(file).toLowerCase() !== '.wav') refuse(`${quoted(basename(file), 100)} isn't a WAVE file (.wav), and only those can be checked`);
  }
  const names = files.map((file) => basename(file));
  if (new Set(names.map(plain)).size < names.length) refuse('Two of the files have the same name, so nobody could tell them apart in Logic');
  const { each, peakDb } = await listen(files).catch(async (error) => {
    // Together they only say that one of them is broken.
    for (const file of files) await listen([file]).catch((why) => refuse(`${quoted(basename(file), 100)} can't be read: ${why instanceof Error ? why.message : String(why)}`));
    throw error;
  });

  const longest = Math.max(...each.map(({ seconds }) => seconds));
  const kinds = new Set(each.map(({ channels, sampleRate }) => `${channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels} channels`}, ${sampleRate / 1000} kHz`));
  const quarters = meter(time ?? '4/4').bar / QUARTER;
  const barsIn = (seconds: number) => (seconds * tempo) / 60 / quarters;
  const isWhole = (bars: number) => Math.abs(bars - Math.round(bars)) < 0.01;
  const bars = barsIn(longest);
  const whole = isWhole(bars);
  const odd = each.flatMap(({ seconds, peakDb: own }, i) => [
    ...(longest - seconds > 0.01 ? [`${quoted(names[i]!, 100)} is ${(longest - seconds).toFixed(2)} s shorter than the longest. It begins with the others all the same.`] : []),
    ...(own === -Infinity ? [`${quoted(names[i]!, 100)} is silent from beginning to end.`] : []),
  ]);
  if (!whole) {
    odd.push(`That's no whole number of ${time ? '' : '4/4 '}bars. That's fine if ${time ? "the song's tempo changes" : 'the song is in another time, if its tempo changes'}, or if there is a tail at the end. Otherwise the tempo may be another.`);
  }
  if (kinds.size > 1) odd.push("They aren't all of one kind, so Logic may convert some, and nobody can tell from here how loud they are together.");
  if (peakDb !== undefined && peakDb > 0) odd.push(`Together they go ${peakDb.toFixed(1)} dB over the top. Turn all of them down by the same amount, ${Math.ceil(peakDb + 0.5)} dB.`);
  const count = `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${files.length === 1 ? '' : odd.some((line) => line.includes('shorter')) ? 'up to ' : 'each '}${duration(longest * 1000)}`;
  const level = peakDb === undefined || peakDb > 0 ? '' : ` ${files.length === 1 ? 'It reaches' : 'Together they reach'} ${peakDb.toFixed(1)} dB with ${files.length === 1 ? 'its fader' : 'every fader'} at 0 dB.`;
  const text = [`${count}, ${[...kinds].join(' or ')}: ${whole ? Math.round(bars) : bars.toFixed(2)} bars of ${time ?? '4/4'} at ${tempo} bpm.${level}`, ...odd.map((line) => `- ${line}`)].join('\n');
  return {
    titles: names.map((name) => name.slice(0, -extname(name).length)),
    bars: each.map(({ seconds }) => (isWhole(barsIn(seconds)) ? Math.round(barsIn(seconds)) : undefined)), bytes: each.map(({ bytes }) => bytes), text, peakDb,
  };
}

/** Logic's windows, as far as this tool needs them. */
type AudioUi = FilesUi<'file'> & Required<Pick<UiWire, 'tempo' | 'regions'>>;
export const canImportAudio = (ui: UiWire | undefined): ui is AudioUi => ui?.tempo !== undefined && ui.regions !== undefined && ui.dialog?.file !== undefined;

/** Where one file is now, where it ends in Logic's own words, and how long it took to appear. */
interface Placed { title: string; number: number; end: string; tookMs: number }

export function importAudioTool(ui: AudioUi, desk: Desk, clock: Clock, saw: Saw = () => {}, listen: Listen = measureAll, time: () => string | undefined = () => undefined, mixer?: Lender, ours?: OurTracks, movers?: Movers): Tool {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
  const { opened, choose, letGo } = fileWindow(ui, clock, (...what) => ui.dialog.file(...what));
  const aside = automationAside({ ui, clock });

  /** Throws, with nothing pressed, if anything speaks against bringing in one more file now. Else Logic stands still from here on. */
  const mayGoOn = async ({ tempo }: Args, titles: string[]): Promise<Front> => {
    const seen = await ui.front();
    const why = notNow(seen);
    if (why) throw new Error(why);
    const now = await ui.tempo(seen);
    if (now !== tempo) throw new Error(`The song is at ${now} bpm, and the files are at ${tempo}. No tool here changes the tempo of a song that is there: ask the person which one is right`);
    const regions = await ui.regions(seen);
    const taken = titles.find((title) => regions.some(({ name }) => plain(name) === plain(title)));
    if (taken !== undefined) throw new Error(`The song has a region ${quoted(taken, 60)} already, so perhaps that file is in it. If so, leave it out`);
    await desk.rest(); // last, so that a wrong tempo stops nothing
    const running = notAtRest(desk.transport);
    if (running) throw new Error(running);
    return seen;
  };

  /** Files go to the playhead. */
  const toBar = async (bar: number): Promise<void> => {
    if (bar === 1) {
      const { confirmed } = await desk.toStart();
      if (!confirmed) throw new Error("The files go to the playhead, and it isn't clear that it is at bar 1: stop was pressed once for that, and Logic hasn't shown it. Look with logic_session before you try again");
      return;
    }
    const there = `${bar} 1 1 1`, isThere = () => desk.transport.position === there;
    if (canGo(ui) && !isThere()) {
      const front = await ui.front();
      await desk.moves(() => putPlayhead(ui, desk, front, placeFrom(there)));
    }
    if (!isThere()) throw new Error(`The files go to the playhead, and that is at ${desk.transport.position ?? "a place we can't read"}, not at the beginning of bar ${bar}. The person can put it there`);
  };

  /** Whether Logic waits for an answer. It may also only show how far it is, or its file window is still on its way out. */
  const asks = async (now: Front): Promise<boolean> => {
    const list = await question(ui, now).catch(() => undefined);
    return list !== undefined && !isFileWindow(list);
  };

  /** The person played on or clicked while the file came in, so it lies elsewhere. It goes to where it was meant to be. */
  const toItsPlace = async (one: Region, track: number, number: number, bar: number, front: Front, cancelled: AbortSignal): Promise<void> => {
    const { tracks } = await ui.tracks(front), called = (which: number) => {
      const name = tracks.find((each) => each.number === which)?.name;
      if (name === undefined) throw new Error(`Logic doesn't show track ${which} now`);
      return name;
    };
    const from = placeOf(one.start), there = [bar, 1, 1, 1];
    await moveRegion({ track, name: called(track), region: from.join(' '), called: one.name, ...from.join() !== there.join() && { to: there.join(' ') },
      ...track !== number && { toTrack: number, toName: called(number) } }, movers!, cancelled);
  };

  /** A new track, and the file on it. Throws `Left` if something may have been done, and says what. */
  const bringIn = async ({ file, title, bytes }: { file: string; title: string; bytes?: number }, args: Args, home: Front, cancelled: AbortSignal, room: Room): Promise<Placed> => {
    const { bar = 1 } = args;
    const added = await addTrack({ ui, clock }, cancelled, saw, mixer, 'audio', room, ours);
    if ('unknown' in added) throw new Left(`a new audio track was asked for once, but ${added.unknown}`);
    const { number } = added.track;
    const empty = `Track ${number} is new and empty`;
    if (cancelled.aborted) throw new Left(`the call was cancelled. ${empty}`);

    // The new track took a while, and the person may play again since.
    await desk.rest();
    const running = notAtRest(desk.transport);
    if (running) throw new Left(`${running}. ${empty}`);
    await toBar(bar).catch((error) => { throw new Left(`${reasonOf(error)}. ${empty}`); });
    const seen = await ui.front();
    if (!sameProject(seen, home)) throw new Left(`another project is in front now. ${empty}`);
    await ui.menu(MENU, seen).catch((error) => { throw new Left(`the import window can't be opened: ${reasonOf(error)}. ${empty}`); });
    const shown = await opened().catch((error) => { throw new Left(`${reasonOf(error)}. The window may still come, and then nothing else works in Logic until someone presses Cancel there. ${empty}`); });
    if (!shown) throw new Left(`the import window was asked for once, and it can't be seen. ${empty}`);
    await choose(shown, file).catch(async (error) => {
      const window = await letGo() ? 'The window is closed again' : 'The window may still be open, and then nothing else works in Logic until someone presses Cancel there';
      const why = reasonOf(error);
      // A known gap: a file that is newer than the window's list can only come in by its path, and that is locked. A person doesn't find it in there either.
      const way = why.includes('window shows no ') ? `Someone can drag this file from the Finder to bar ${bar} of that track instead: ${quoted(file, 300)}`
        : `Someone can bring this file in by hand, with that track selected: File > Import > Audio File…, and there ${quoted(file, 300)}. The next time, the window should open in that folder, and the rest can be done from here`;
      throw new Left(`the file can't be chosen in Logic's import window: ${why}. ${window}. ${empty}. ${way}`);
    });

    const chosen = workTime(clock), until = chosen + patience(bytes);
    let why = 'nothing has come';
    let corrected = false;
    let over = false; // a person is needed, or is there already: then nobody waits any longer
    /** The file in the song. If it isn't there, `why` says what is seen instead. */
    const find = async (): Promise<Placed | undefined> => {
      const now = await ui.front();
      const not = notNow(now);
      if (not) {
        over = now.typing === true || (!!now.dialog && await asks(now));
        why = now.dialog && !over ? `Logic still shows ${quoted(now.dialog, 200)}` : not;
        return undefined;
      }
      if (!sameProject(now, home)) {
        [why, over] = ['another project is in front', true];
        return undefined;
      }
      const found = (await ui.regions(now)).filter(({ name }) => plain(name) === plain(title));
      if (!found.length) {
        why = 'no region with its name can be seen';
        return undefined;
      }
      const at = found.map(({ start }) => barOf(start));
      const { track = number } = found[0]!, away = at[0] !== bar || track !== number;
      const lies = found.length > 1 ? `${found.length} times` : at[0] !== bar ? `it begins at ${quoted(found[0]!.start, 40)}` : `on track ${track} instead of ${number}`;
      if (away && found.length === 1 && movers && !corrected) {
        corrected = true; // once: whatever came of it is told
        await toItsPlace(found[0]!, track, number, bar, now, cancelled).catch((error) => { throw new Left(`it is in the song, but ${lies}, and it couldn't be moved from there: ${reasonOf(error)}`); });
        return find();
      }
      if (found.length > 1 || away) throw new Left(`it is in the song, but ${lies}. Edit > Undo in Logic takes it back`);
      const tempo = await ui.tempo(now);
      if (tempo !== args.tempo) throw new Left(`it is on track ${number}, but the song's tempo went from ${args.tempo} to ${tempo}. Edit > Undo in Logic takes it back, maybe in more than one step`);
      return { title, number, end: found[0]!.end, tookMs: workTime(clock) - chosen };
    };
    while (!over && workTime(clock) < until) {
      await pause(LOOK_EVERY_MS);
      try {
        const there = await find();
        if (there && desk.transport.position === there.end.trim()) desk.leaves(); // Logic may take the playhead along [guess]
        if (there) return there;
      } catch (error) {
        if (error instanceof Left) throw error;
        why = `Logic's window can't be read (${reasonOf(error)})`;
      }
      // If they only play, it still comes, and it can be moved then.
      const stop = cancelled.aborted ? 'the call was cancelled' : desk.transport.state === 'recording' && notAtRest(desk.transport);
      if (stop) [why, over] = [stop, true];
    }
    throw new Left(`it was chosen once for track ${number}, and after ${duration(workTime(clock) - chosen)}: ${why}. It still may come`);
  };

  const run = async (args: Args, cancelled: AbortSignal): Promise<string> => {
    const began = workTime(clock);
    const look = await lookAt(args, listen, time());
    if (args.check) return `${look.text}\nNothing was done.`;
    return aside.during(async () => {
      await aside.hide().catch((error) => { throw new Error(`${reasonOf(error)}. No file was brought in.`); });
      return bringAll(args, look, began, cancelled);
    });
  };

  const bringAll = async (args: Args, { titles, bars, bytes, text, peakDb }: Look, began: number, cancelled: AbortSignal): Promise<string> => {
    const done: Placed[] = [];
    /** What is in, and what isn't. */
    const soFar = () => {
      const rest = titles.slice(done.length).map((title) => quoted(title, 60)).join(', ');
      return `${done.length ? `${done.length} of ${titles.length} files ${done.length === 1 ? 'is' : 'are'} in: ${placed(done, args.bar)}` : 'No other file is in'}. Still to come: ${rest}.`;
    };
    let home: Front | undefined;
    /** What to say about the button that keeps all tracks in sight, once it was pressed. */
    let zoomed = '';
    const also = () => (zoomed ? ` ${zoomed}` : '');
    /** For all that are still to come, so it is pressed before the first of them. Then regions can be seen that were out of sight, and one may be of these files. */
    const roomFor = (rest: string[], song: Front): Room => async (front, list) => {
      const pressed = await makeRoom({ ui, clock }, front, list, rest.length, cancelled);
      if (!pressed) return false;
      zoomed = pressed;
      if (!sameProject(await ui.front(), song)) throw new Error('Another project is in front now');
      await mayGoOn(args, rest);
      return true;
    };
    for (const [i, title] of titles.entries()) {
      if (i && workTime(clock) - began > ENOUGH_MS) return `Not finished, only because it takes long, up to ${longest(done)} a file. ${soFar()} Nothing is wrong: call this again with just those.${also()}`;
      try {
        if (cancelled.aborted) throw new Error('Cancelled');
        const seen = await mayGoOn(args, titles.slice(i));
        home ??= seen;
        if (!sameProject(seen, home)) throw new Error('Another project is in front now');
        await toBar(args.bar ?? 1);
        const song = home;
        done.push(await doing(`file ${i + 1} of ${titles.length}, ${quoted(title, 60)}`, () => bringIn({ file: args.files[i]!, title, bytes: bytes[i] }, args, song, cancelled, roomFor(titles.slice(i), song))));
      } catch (error) {
        if (error instanceof Left) throw new Error(`Stopped at ${quoted(title, 60)}: ${error.message}. ${soFar()} Look with logic_look before you try again: it shows what is on the tracks.${also()}`);
        if (!i) throw new Error(`${reasonOf(error)}. ${zoomed ? 'No file was brought in.' : 'Nothing was done.'}${also()}`);
        throw new Error(`Stopped before ${quoted(title, 60)}: ${reasonOf(error)}. ${soFar()}${also()}`);
      }
    }
    // A region of the right length hasn't been stretched. Whether Flex is on can't be seen from here.
    const long = done.flatMap(({ title, end }, i) => {
      const until = bars[i] === undefined ? undefined : (args.bar ?? 1) + bars[i]!;
      if (barOf(end) === until) return [];
      return [until === undefined ? `- Whether Logic has stretched ${quoted(title, 60)} can't be told: it ends at ${quoted(end.trim(), 40)}.`
        : `- ${quoted(title, 60)} ends at ${quoted(end.trim(), 40)} instead of ${until}. If ${time() ? "the song's" : "the song isn't in 4/4, or its"} tempo changes, that may be right; otherwise Logic has stretched it.`];
    });
    return [
      `Added ${titles.length === 1 ? 'the file' : `all ${titles.length} files`}: ${placed(done, args.bar)}. Tracks below have moved down. Logic copies the files into the song, which isn't saved yet. ${titles.length === 1 ? 'It' : 'Each'} took ${titles.length === 1 ? '' : 'at most '}${longest(done)}.`,
      ...long,
      text,
      ...(titles.length > 1 && peakDb !== undefined && peakDb <= 0 ? ['If they are the stems of a finished mix, leave all their faders at 0 dB.'] : []),
      ...(zoomed ? [zoomed] : []),
    ].join('\n');
  };

  return {
    name: 'logic_import_audio',
    description: 'Bring WAVE files into the open song, each on a new audio track of its own below the selected one and those you have put there before, all beginning at the same bar. For stems: files that begin together and add up to the song. '
      + 'Say at which tempo they were made: if the song has another, nothing happens. If nobody knows it, ask the person. '
      + 'If Logic plays, it stands still for this, and then plays on. The person can go on working meanwhile: a file that lands elsewhere because of that is moved to its place. The files stay as they are. With many files it may stop after half a minute and say which are still to come, and a big one alone can take a minute. With check: true it only looks at them: length, bars, and how loud they are together.',
    effect: 'edits',
    busy: 'Logic is bringing in audio files',
    args: {
      files: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 48, description: 'Whole paths, in the order of the tracks from the top' },
      tempo: { type: 'number', minimum: 5, maximum: 990, description: 'The tempo they were made at, in bpm' },
      bar: { type: 'integer', minimum: 1, description: `Where they begin; 1 if left out${canGo(ui) ? '' : '. For any other bar the person has to put the playhead there first'}` },
      check: { type: 'boolean', description: 'Only look at the files' },
    },
    required: ['files', 'tempo'],
    run,
  };
}

/** Something may have been done. Whoever catches it says what else is known. */
class Left extends Error {}

const placed = (done: Placed[], bar = 1) => `${done.map(({ title, number }) => `${quoted(title, 60)} on track ${number}`).join(', ')}, from bar ${bar}`;

/** What the slowest of them took to appear. */
const longest = (done: Placed[]) => duration(Math.max(...done.map(({ tookMs }) => tookMs)));

/** "1 bar" is 1. Anything after the bar means that it isn't at its beginning. */
const barOf = (place: string) => Number(/^\s*(-?\d+) bars?\s*$/.exec(place)?.[1] ?? NaN);

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');
}
