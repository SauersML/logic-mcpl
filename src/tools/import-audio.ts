import { basename, dirname, extname, isAbsolute } from 'node:path';
import type { Desk } from '../desk.js';
import { measureAll } from '../sound.js';
import type { Tool } from '../server.js';
import { duration, quoted } from '../view.js';
import type { Clock, Control, DialogUi, Front, UiWire } from '../wires.js';
import { addTrack, notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';
import { one } from './bounce.js';

/**
 * Seen in Logic 13.0.1 on 16 Dec 2026, when eight stems went into a song this
 * way: the window takes one file, and it goes to the playhead on the selected
 * audio track. Without an audio track the menu item is grey. Nothing is asked
 * if the sample rate fits. The region is called like the file, and the track
 * stays "Audio 3". The window shows only the last name of its folder.
 */
const LOGIC = {
  menu: ['File', 'Import', 'Audio File…'],
  open: { id: 'OKButton' },
  where: { id: 'where popup' },
  cancel: { kind: 'Button', name: 'Cancel' },
};
/** When to look for the import window, in ms. Guess. */
const OPENS_MS = [500, 1000, 2000];
/** Guess. How long the window needs to show another folder, or to go. */
const SETTLE_MS = 500;
/** How often we look for the region, and for how long. A file of 35 MB took a few seconds. */
const LOOK_EVERY_MS = 500;
const ARRIVES_MS = 15_000;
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
  text: string;
  peakDb?: number;
}

/** Throws if they can't be brought in as they are. */
async function lookAt({ files, tempo }: Args, listen: Listen): Promise<Look> {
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
  const barsIn = (seconds: number) => (seconds * tempo) / 240;
  const isWhole = (bars: number) => Math.abs(bars - Math.round(bars)) < 0.01;
  const bars = barsIn(longest);
  const whole = isWhole(bars);
  const odd = each.flatMap(({ seconds, peakDb: own }, i) => [
    ...(longest - seconds > 0.01 ? [`${quoted(names[i]!, 100)} is ${(longest - seconds).toFixed(2)} s shorter than the longest. It begins with the others all the same.`] : []),
    ...(own === -Infinity ? [`${quoted(names[i]!, 100)} is silent from beginning to end.`] : []),
  ]);
  if (!whole) odd.push("That's no whole number of bars. The tempo may be another, or there is a tail at the end.");
  if (kinds.size > 1) odd.push("They aren't all of one kind, so Logic may convert some, and nobody can tell from here how loud they are together.");
  if (peakDb !== undefined && peakDb > 0) odd.push(`Together they go ${peakDb.toFixed(1)} dB over the top. Turn all of them down by the same amount, ${Math.ceil(peakDb + 0.5)} dB.`);
  const count = `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${files.length === 1 ? '' : odd.some((line) => line.includes('shorter')) ? 'up to ' : 'each '}${duration(longest * 1000)}`;
  const level = peakDb === undefined || peakDb > 0 ? '' : ` ${files.length === 1 ? 'It reaches' : 'Together they reach'} ${peakDb.toFixed(1)} dB with ${files.length === 1 ? 'its fader' : 'every fader'} at 0 dB.`;
  const text = [`${count}, ${[...kinds].join(' or ')}: ${whole ? Math.round(bars) : bars.toFixed(2)} bars of 4/4 at ${tempo} bpm.${level}`, ...odd.map((line) => `- ${line}`)].join('\n');
  return {
    titles: names.map((name) => name.slice(0, -extname(name).length)),
    bars: each.map(({ seconds }) => (isWhole(barsIn(seconds)) ? Math.round(barsIn(seconds)) : undefined)), text, peakDb,
  };
}

/** Logic's windows, as far as this tool needs them. */
type AudioUi = UiWire & Required<Pick<UiWire, 'tempo' | 'regions'>> & { dialog: DialogUi & Required<Pick<DialogUi, 'file'>> };
export const canImportAudio = (ui: UiWire | undefined): ui is AudioUi => ui?.tempo !== undefined && ui.regions !== undefined && ui.dialog?.file !== undefined;

/** Where one file is now, and where it ends in Logic's own words. */
interface Placed { title: string; number: number; end: string }

export function importAudioTool(ui: AudioUi, desk: Desk, clock: Clock, saw: Saw = () => {}, listen: Listen = measureAll): Tool {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));

  /** Throws, with nothing pressed, if anything speaks against bringing in one more file now. */
  const mayGoOn = async ({ tempo }: Args, titles: string[]): Promise<Front> => {
    const { state } = desk.transport;
    if (state !== 'stopped') throw new Error(state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first');
    const seen = await ui.front();
    const why = notNow(seen);
    if (why) throw new Error(why);
    const now = await ui.tempo(seen);
    if (now !== tempo) throw new Error(`The song is at ${now} bpm, and the files are at ${tempo}`);
    const regions = await ui.regions(seen);
    const taken = titles.find((title) => regions.some(({ name }) => plain(name) === plain(title)));
    if (taken !== undefined) throw new Error(`The song has a region ${quoted(taken, 60)} already, so perhaps that file is in it`);
    return seen;
  };

  /** Files go to the playhead. */
  const toBar = async (bar: number): Promise<void> => {
    if (bar === 1) {
      const { confirmed } = await desk.toStart();
      if (!confirmed) throw new Error("The files go to the playhead, and it isn't clear that it is at bar 1: stop was pressed once for that, and Logic hasn't shown it");
    } else if (!new RegExp(`^\\s*${bar}\\s+1\\s+1\\s+1\\s*$`).test(desk.transport.position ?? '')) {
      throw new Error(`The files go to the playhead, and that is at ${desk.transport.position ?? "a place we can't read"}, not at the beginning of bar ${bar}. The person can put it there`);
    }
  };

  /** A new track, and the file on it. Throws `Left` if something may have been done, and says what. */
  const bringIn = async (file: string, title: string, args: Args, home: Front, cancelled: AbortSignal): Promise<Placed> => {
    const { bar = 1 } = args;
    const added = await addTrack({ ui, clock }, cancelled, saw, undefined, 'audio');
    if ('unknown' in added) throw new Left(`a new audio track was asked for once, but ${added.unknown}`);
    const { number } = added.track;
    const empty = `Track ${number} is new and empty`;
    if (cancelled.aborted) throw new Left(`the call was cancelled. ${empty}`);

    const seen = await ui.front();
    if (!sameProject(seen, home)) throw new Left(`another project is in front now. ${empty}`);
    await ui.menu(LOGIC.menu, seen).catch((error) => { throw new Left(`the import window can't be opened: ${reasonOf(error)}. ${empty}`); });
    const shown = await opened();
    if (!shown) throw new Left(`the import window was asked for once, and it can't be seen. ${empty}`);
    await choose(shown, file).catch(async (error) => {
      const window = await letGo() ? 'The window is closed again' : 'The window may still be open, and then nothing else works in Logic until someone presses Cancel there';
      throw new Left(`the file can't be chosen in Logic's import window: ${reasonOf(error)}. ${window}. ${empty}. Someone can bring this file in by hand, with that track selected: File > Import > Audio File…, and there ${quoted(file, 300)}. `
        + 'The next time, the window should open in that folder, and the rest can be done from here');
    });

    let why = 'nothing has come';
    for (const end = clock.now() + ARRIVES_MS; clock.now() < end;) {
      await pause(LOOK_EVERY_MS);
      try {
        const now = await ui.front();
        why = notNow(now) ?? why;
        if (notNow(now)) continue;
        if (!sameProject(now, home)) { why = 'another project is in front'; break; }
        const found = (await ui.regions(now)).filter(({ name }) => plain(name) === plain(title));
        if (!found.length) { why = 'no region with its name can be seen'; continue; }
        const at = found.map(({ start }) => barOf(start));
        if (found.length > 1 || at[0] !== bar) throw new Left(`it is in the song, but ${found.length > 1 ? `${found.length} times` : `it begins at ${quoted(found[0]!.start, 40)}`}. Edit > Undo in Logic takes it back`);
        const { track = number } = found[0]!;
        if (track !== number) throw new Left(`it is in the song, but on track ${track} instead of ${number}. Edit > Undo in Logic takes it back`);
        const tempo = await ui.tempo(now);
        if (tempo !== args.tempo) throw new Left(`it is on track ${number}, but the song's tempo went from ${args.tempo} to ${tempo}. Edit > Undo in Logic takes it back, maybe in more than one step`);
        return { title, number, end: found[0]!.end };
      } catch (error) {
        if (error instanceof Left) throw error;
        why = `Logic's window can't be read (${reasonOf(error)})`;
      }
    }
    throw new Left(`it was chosen once for track ${number}, and after ${duration(ARRIVES_MS)} ${why}. It still may come`);
  };

  /** The import window as it is now, and nothing if it isn't that. */
  const look = async (): Promise<Control[] | undefined> => {
    const list = await ui.dialog.controls().catch(() => undefined);
    return list && one(list, LOGIC.open) !== undefined && one(list, LOGIC.where) !== undefined ? list : undefined;
  };

  /** Waits for the window that our press has opened. */
  const opened = async (): Promise<Control[] | undefined> => {
    for (const wait of OPENS_MS) {
      await pause(wait);
      const list = await look();
      if (list) return list;
    }
    return undefined;
  };

  /** Goes to the file's folder once if the window shows another and offers this one, and brings the file in. */
  const choose = async (shown: Control[], file: string): Promise<void> => {
    const folder = basename(dirname(file));
    const where = one(shown, LOGIC.where)!;
    let now = shown;
    if (plain(String(shown[where]!.value)) !== plain(folder)) {
      await ui.dialog.set(shown, where, folder).catch(() => { throw new Error(`it stands in another folder than ${quoted(folder, 100)}, and doesn't offer that one`); });
      await pause(SETTLE_MS);
      now = await look() ?? shown;
    }
    await ui.dialog.file(now, file);
  };

  /** Presses Cancel in our import window, once. Whether nothing is open any more. */
  const letGo = async (): Promise<boolean> => {
    const list = await look();
    const cancel = list && one(list, LOGIC.cancel);
    if (list && cancel !== undefined) await ui.dialog.press(list, cancel).catch(() => {});
    await pause(SETTLE_MS);
    return ui.front().then(({ dialog }) => dialog === null, () => false);
  };

  const run = async (args: Args, cancelled: AbortSignal): Promise<string> => {
    const began = clock.now();
    const { titles, bars, text, peakDb } = await lookAt(args, listen);
    if (args.check) return `${text}\nNothing was done.`;
    const done: Placed[] = [];
    /** What is in, and what isn't. */
    const soFar = () => {
      const rest = titles.slice(done.length).map((title) => quoted(title, 60)).join(', ');
      return `${done.length ? `${done.length} of ${titles.length} files ${done.length === 1 ? 'is' : 'are'} in: ${placed(done, args.bar)}` : 'No other file is in'}. Still to come: ${rest}.`;
    };
    let home: Front | undefined;
    for (const [i, title] of titles.entries()) {
      if (i && clock.now() - began > ENOUGH_MS) return `Not finished, only because it takes long. ${soFar()} Nothing is wrong: call this again with just those.`;
      try {
        if (cancelled.aborted) throw new Error('Cancelled');
        const seen = await mayGoOn(args, titles.slice(i));
        home ??= seen;
        if (!sameProject(seen, home)) throw new Error('Another project is in front now');
        await toBar(args.bar ?? 1);
        done.push(await bringIn(args.files[i]!, title, args, home, cancelled));
      } catch (error) {
        if (error instanceof Left) throw new Error(`Stopped at ${quoted(title, 60)}: ${error.message}. ${soFar()} Look with logic_session before you try again.`);
        if (!i) throw new Error(`${reasonOf(error)}. Nothing was done.`);
        throw new Error(`Stopped before ${quoted(title, 60)}: ${reasonOf(error)}. ${soFar()}`);
      }
    }
    // A region of the right length hasn't been stretched. Whether Flex is on can't be seen from here.
    const long = done.flatMap(({ title, end }, i) => {
      const until = bars[i] === undefined ? undefined : (args.bar ?? 1) + bars[i]!;
      if (barOf(end) === until) return [];
      return [until === undefined ? `- Whether Logic has stretched ${quoted(title, 60)} can't be told: it ends at ${quoted(end.trim(), 40)}.`
        : `- ${quoted(title, 60)} ends at ${quoted(end.trim(), 40)} instead of ${until}. If the song isn't in 4/4, that may be right; otherwise Logic has stretched it.`];
    });
    return [
      `Added ${titles.length === 1 ? 'the file' : `all ${titles.length} files`}: ${placed(done, args.bar)}. Tracks below have moved down. Logic copies the files into the song, which isn't saved yet.`,
      ...long,
      text,
      ...(titles.length > 1 && peakDb !== undefined && peakDb <= 0 ? ['If they are the stems of a finished mix, leave all their faders at 0 dB.'] : []),
    ].join('\n');
  };

  return {
    name: 'logic_import_audio',
    description: 'Bring WAVE files into the open song, each on a new audio track of its own below the selected one, all beginning at the same bar. For stems: files that begin together and add up to the song. '
      + 'Say at which tempo they were made: if the song has another, nothing happens. If nobody knows it, ask the person. '
      + 'Logic must be stopped. The files stay as they are. With many files it may stop after half a minute and say which are still to come. With check: true it only looks at them: length, bars, and how loud they are together.',
    effect: 'edits',
    busy: 'Logic is bringing in audio files',
    args: {
      files: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 48, description: 'Whole paths, in the order of the tracks from the top' },
      tempo: { type: 'number', minimum: 5, maximum: 990, description: 'The tempo they were made at, in bpm' },
      bar: { type: 'integer', minimum: 1, description: 'Where they begin; 1 if left out. For any other bar the playhead must stand there already' },
      check: { type: 'boolean', description: 'Only look at the files' },
    },
    required: ['files', 'tempo'],
    run,
  };
}

/** Something may have been done. Whoever catches it says what else is known. */
class Left extends Error {}

const placed = (done: Placed[], bar = 1) => `${done.map(({ title, number }) => `${quoted(title, 60)} on track ${number}`).join(', ')}, from bar ${bar}`;

/** "1 bar" is 1. Anything after the bar means that it isn't at its beginning. */
const barOf = (place: string) => Number(/^\s*(-?\d+) bars?\s*$/.exec(place)?.[1] ?? NaN);

/** macOS can write an "é" in two ways. */
const plain = (text: string) => text.normalize('NFC');

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');
}
