import { basename, dirname, join } from 'node:path';
import { described, disk as realDisk, finished, target } from '../bounce.js';
import type { Bounced, Disk, Target } from '../bounce.js';
import { notAtRest, unsaid } from '../logic.js';
import type { Session } from '../logic.js';
import type { NewsStand } from '../news.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Control, DialogUi, UiWire } from '../wires.js';
import { notNow } from './add-track.js';

/** When to look for a window after the press that opens it, in ms. Guess. */
const LOOKS = [500, 1000, 2000];
/** Guess. How long Logic needs to show a changed setting. */
const SETTLE_MS = 300;
/** Guess. How long the Bounce window needs to go after Cancel. */
const GONE_MS = 500;
/** This long after the call began, nobody waits for the file any more, and it comes as news: clients give up on calls after a minute or so. Only the windows can take longer. */
const WAIT_MS = 40_000;
/** So long we watch the folder if a person has to finish it, or if Logic may take real time. */
const PERSON_MS = 30 * 60_000;

/**
 * All that only the real Logic can tell about its two bounce windows, in one
 * place. The first is as we saw it in Logic 13.0.1. Of the second we know the
 * three identifiers, measured by MongLong0214/logic-pro-mcp in Logic 13.0; the
 * rest is from Logic's own files.
 */
const LOGIC = {
  menu: ['File', 'Bounce', 'Project or Section…'],
  /**
   * How the file should be: complete, as loud as the mix is, and nothing else
   * happens to the song or the person's discs. What isn't here stays as the
   * person has it.
   */
  wishes: [
    { kind: 'CheckBox', name: 'Uncompressed', to: true },
    { kind: 'CheckBox', name: 'MP3', to: false },
    { kind: 'CheckBox', name: 'M4A', to: false },
    { kind: 'CheckBox', name: 'Burn to CD / DVD', to: false },
    { kind: 'PopUpButton', name: 'File Type:', to: 'WAVE' },
    { kind: 'PopUpButton', name: 'Bit Depth:', to: '24-bit' },
    { kind: 'PopUpButton', name: 'Format:', to: 'Interleaved' },
    { kind: 'PopUpButton', name: 'Normalize:', to: 'Off' },
    { kind: 'CheckBox', name: 'Include Audio Tail', to: true },
    { kind: 'CheckBox', name: 'Add to Project', to: false },
    { kind: 'CheckBox', name: 'Add to Apple Music Library', to: false },
  ],
  /**
   * The pop-up has no name and comes right after this text [measured]. In real
   * time Logic plays the whole song through the speakers, and "Automatic"
   * takes real time for instruments outside the Mac. Nothing in the window
   * tells whether it will. So it is "Offline", unless the person wants to hear
   * it. Then "Offline" is never left, because it may be ours from the last time:
   * Logic keeps it [guess].
   */
  mode: 'Mode:',
  silent: 'Offline',
  depends: 'Automatic',
  loud: /^real[- ]?time$/i,
  /** Only the first window has this. */
  first: { kind: 'CheckBox', name: 'Add to Project' },
  /** Two texts. The place itself has no name and comes right after each. */
  start: 'Start:',
  end: 'End:',
  /** "\t71\t1\t1\t1" is the beginning of bar 71. */
  place: /^\s*(-?\d+)((?:[\s.]+\d+)*)\s*$/,
  ok: { kind: 'Button', name: 'OK' },
  cancel: { kind: 'Button', name: 'Cancel' },
  nameField: { id: 'saveAsNameTextField' },
  /** It shows only the last name of the folder. */
  where: { id: 'where popup' },
  /** Every save window of macOS has a button with this identifier. Only this one calls it "Bounce". */
  bounce: { id: 'OKButton', name: 'Bounce' },
};

/** A window of ours is open, and we don't touch it any more. A person can finish it. */
class YourTurn extends Error {}

/** "Mode:" isn't what it has to be, and we can't change it. Nothing else was changed yet, so our window goes away again. */
class WrongMode extends YourTurn {}

/** The bars that have to be in the file, and whether Logic may play the song aloud for it. */
type How = { firstBar?: number; lastBar?: number; aloud?: boolean };

type Pressing = { dialog: DialogUi; clock: Clock; cancelled: AbortSignal };

/** For every tool that works a window which its own press has opened. */
export { YourTurn, change, confirm, one, opened, reasonOf, said };

/**
 * Goes through Logic's two bounce windows, up to and with the last press.
 * Every setting is read back, and each window is confirmed only as it was
 * read. Returns what there is to say about it.
 */
async function press(goal: Target, { firstBar = 1, lastBar, aloud = false }: How, on: Pressing, disk: Disk): Promise<string[]> {
  const notes: string[] = [];
  const changed: string[] = [];
  let seen = await opened(on, (list) => one(list, LOGIC.first) !== undefined, 'the Bounce window');
  const before = modeOf(seen);
  const wanted = !aloud ? LOGIC.silent : before === LOGIC.silent ? LOGIC.depends : before;
  if (typeof wanted === 'string' && before !== wanted) { // first of all, so that nothing else is changed if it fails
    seen = await withMode(on, seen, wanted);
    changed.push(`Mode ${said(wanted)} (it was ${said(before)})`);
  }
  const mode = modeOf(seen);
  notes.push(heardWith(mode));

  for (const { kind, name, to } of LOGIC.wishes) {
    const which = one(seen, { kind, name });
    if (which === undefined) throw new YourTurn(`there is no single ${quoted(name, 40)} in the Bounce window`);
    const was = seen[which]!.value;
    if (was === to) continue;
    seen = await change(on, seen, which, to);
    const now = seen[one(seen, { kind, name }) ?? -1]?.value;
    if (now !== to) throw new YourTurn(`${quoted(name, 40)} should be ${said(to)}, but it shows ${said(now)}`);
    changed.push(`${name.replace(/:$/, '')} ${said(to)} (it was ${said(was)})`);
  }
  if (changed.length) notes.push(`Changed in the Bounce window: ${changed.join(', ')}. Logic may keep that for the next bounce.`);

  // With regions selected, Logic bounces only from the first to the last of them, and selecting a track selects its regions [manual].
  const [from, to] = [LOGIC.start, LOGIC.end].map((name) => placeOf(seen, name));
  if (!from || !to) throw new YourTurn(`where the bounce ${from ? 'ends' : 'begins'} can't be read in the Bounce window`);
  if (from.bar > firstBar || (from.bar === firstBar && from.later)) throw new YourTurn(`"Start" is ${from.later ? 'within' : 'at'} bar ${from.bar}, so the beginning would be missing. Perhaps something is selected in the song`);
  if (lastBar !== undefined && to.bar <= lastBar) throw new YourTurn(`"End" is ${to.later ? 'within' : 'at'} bar ${to.bar}, so bar ${lastBar} would be missing or cut off. Perhaps something is selected in the song`);
  notes.push(`It goes from bar ${from.bar} to ${to.later ? 'within' : 'the beginning of'} bar ${to.bar}.${lastBar === undefined ? ' You gave no last bar, so make sure that the song has nothing after that.' : ''}`);

  if (modeOf(seen) !== mode) throw new YourTurn(`"Mode:" was ${said(mode)}, and now it shows ${said(modeOf(seen))}`);
  await confirm(on, seen, one(seen, LOGIC.ok), '"OK" in the Bounce window');
  seen = await opened(on, (list) => one(list, LOGIC.nameField) !== undefined, 'the window for the name');

  // It may open in another folder [measured].
  const folder = basename(goal.folder);
  const popUp = one(seen, LOGIC.where);
  const was = seen[popUp ?? -1]?.value;
  if (popUp !== undefined && was !== folder) seen = await change(on, seen, popUp, folder, 'the folder');
  const where = seen[one(seen, LOGIC.where) ?? -1]?.value;
  if (where !== folder) throw new YourTurn(`the file would go to ${said(where)}, and not to ${quoted(goal.folder, 300)}`);
  if (was !== where) notes.push(`The window for the name was at the folder ${said(was)}, and we chose ${said(where)}. Logic may keep that for the next bounce.`);
  seen = await change(on, seen, one(seen, LOGIC.nameField)!, goal.name);
  const name = seen[one(seen, LOGIC.nameField) ?? -1]?.value;
  if (name !== goal.name && name !== `${goal.name}.wav`) throw new YourTurn(`the name should be ${said(goal.name)}, but it shows ${said(name)}`);
  if (seen[one(seen, LOGIC.where) ?? -1]?.value !== where) throw new YourTurn('the folder changed while the name was set');
  // All this took a while, and Logic would ask whether to replace a file.
  await target(goal.folder, goal.name, disk).catch(() => { throw new YourTurn(`by now there is a file called ${said(goal.name)}, so take another name`); });
  await confirm(on, seen, one(seen, LOGIC.bounce), 'the last button, "Bounce",');
  return notes;
}

/** Waits for a window that our press has opened, and reads it. */
async function opened({ dialog, clock, cancelled }: Pressing, isIt: (list: Control[]) => boolean, called: string): Promise<Control[]> {
  let why = "it didn't come";
  for (const wait of LOOKS) {
    await pause(clock, wait);
    if (cancelled.aborted) break;
    try {
      const list = await dialog.controls();
      if (list && isIt(list)) return list;
      why = list ? 'another one is in front' : "it didn't come";
    } catch (error) {
      why = reasonOf(error);
    }
  }
  throw new YourTurn(cancelled.aborted ? 'the call was cancelled' : `${called} can't be seen: ${why}`);
}

/** Changes one thing once, and reads the window again. */
async function change(
  { dialog, clock, cancelled }: Pressing, seen: Control[], which: number, to: string | boolean, called = said(seen[which]!.name ?? 'the name'),
): Promise<Control[]> {
  if (cancelled.aborted) throw new YourTurn('the call was cancelled');
  const failed = (error: unknown): never => { throw new YourTurn(`${called} can't be set to ${said(to)}: ${reasonOf(error)}`); };
  await dialog.set(seen, which, to).catch(failed);
  await pause(clock, SETTLE_MS);
  const now = await dialog.controls().catch(failed);
  if (!now) throw new YourTurn('the window closed while we worked in it');
  return now;
}

async function confirm({ dialog, cancelled }: Pressing, seen: Control[], which: number | undefined, called: string): Promise<void> {
  if (cancelled.aborted) throw new YourTurn('the call was cancelled');
  if (which === undefined || seen[which]!.enabled === false) throw new YourTurn(`${called} ${which === undefined ? "can't be found" : 'is greyed out'}`);
  await dialog.press(seen, which).catch((error) => { throw new YourTurn(`${called} can't be pressed: ${reasonOf(error)}`); });
}

/** Nobody waits for the bounce any more, so our window goes away again. Only ours, and only once. */
async function letGo(dialog: DialogUi): Promise<void> {
  const seen = await dialog.controls().catch(() => undefined);
  if (!seen || one(seen, LOGIC.first) === undefined && one(seen, LOGIC.nameField) === undefined) return;
  const cancel = one(seen, LOGIC.cancel);
  if (cancel !== undefined) await dialog.press(seen, cancel).catch(() => {});
}

/** Where the only one like this is. Two would be as bad as none. */
function one(list: Control[], like: Partial<Control>): number | undefined {
  const fits = [...list.keys()].filter((i) => (Object.keys(like) as (keyof Control)[]).every((key) => list[i]![key] === like[key]));
  return fits.length === 1 ? fits[0] : undefined;
}

/** The place in the song that comes right after this text, to the bar. `later`: not at its beginning. */
function placeOf(list: Control[], name: string): { bar: number; later: boolean } | undefined {
  const text = one(list, { kind: 'StaticText', value: name });
  const [, bar, rest = ''] = (text !== undefined && LOGIC.place.exec(String(list[text + 1]?.value ?? ''))) || [];
  return bar === undefined ? undefined : { bar: Number(bar), later: (rest.match(/\d+/g) ?? []).some((part) => Number(part) !== 1) };
}

/** Where the pop-up right after "Mode:" is. */
function modeAt(list: Control[]): number | undefined {
  const text = one(list, { kind: 'StaticText', value: LOGIC.mode });
  return text !== undefined && list[text + 1]?.kind === 'PopUpButton' ? text + 1 : undefined;
}

const modeOf = (list: Control[]) => list[modeAt(list) ?? -1]?.value;

/** Sets "Mode:" and reads it back. */
async function withMode(on: Pressing, seen: Control[], to: string): Promise<Control[]> {
  const fail = (why: string): never => {
    throw new WrongMode(`${to === LOGIC.silent ? 'Logic might play the song aloud' : 'An instrument outside the Mac would be missing in the file'}: ${why}`);
  };
  const which = modeAt(seen) ?? fail(`"Mode:" can't be found in its Bounce window`);
  const now = await change(on, seen, which, to, '"Mode:"').catch((error) => fail(reasonOf(error)));
  if (modeOf(now) !== to) fail(`"Mode:" should be ${said(to)}, but it shows ${said(modeOf(now))}`);
  return now;
}

/** What everybody near the Mac will hear of it, and what the file may lack. */
function heardWith(mode: Control['value']): string {
  const shown = String(mode ?? '');
  if (shown === LOGIC.silent) return `"Mode:" is ${said(mode)}, so nothing is played aloud. An instrument outside the Mac would be missing in the file, and aloud: true is for that.`;
  if (shown === LOGIC.depends) return `"Mode:" is ${said(mode)}, so the song is played aloud only if it has an instrument outside the Mac.`;
  if (LOGIC.loud.test(shown)) return `"Mode:" is ${said(mode)}, so Logic plays the song aloud, and it takes as long as the song.`;
  return `"Mode:" shows ${said(mode)}, so Logic may play the song aloud.`;
}

/** The save window shows only a folder's last name, and a song in a folder of its own may have its own "Bounces" there [guess]. */
function elsewhere(folder: string, project: string | null | undefined): string {
  const other = project && join(dirname(project), basename(folder));
  return other && other !== folder ? ` Logic shows only the name of the folder, ${quoted(basename(folder), 100)}, so it may also have gone to ${quoted(other, 300)}. Look there first.` : '';
}

const said = (value: Control['value']) => (value === undefined ? 'nothing we can read' : typeof value === 'boolean' ? (value ? 'on' : 'off') : quoted(String(value), 100));

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');
}

function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}

function notReady({ transport }: Session, soloed: boolean | undefined): string | undefined {
  const { cycle, click } = transport, running = notAtRest(transport);
  if (running) return running;
  if (cycle !== false) return cycle ? 'Cycle is on, and then only that part is bounced; turn it off with logic_transport first' : unsaid('cycle is on');
  if (click !== false) return click ? 'The click is on, and it could be in the file; turn it off with logic_transport first' : unsaid('the click is on');
  if (soloed !== false) return soloed ? 'A track is soloed, and then only that is in the file; end the solo with logic_set_track first' : unsaid('a track is soloed');
  return undefined;
}

/** `soloed`: whether any track is, in sight or not. */
export function bounceTool(ui: UiWire, dialog: DialogUi, clock: Clock, session: () => Session, soloed: () => boolean | undefined, news: NewsStand, { folder, left, disk = realDisk, about }: {
  folder: string;
  /** Aborted when the client has left. */
  left: AbortSignal;
  disk?: Disk;
  /** What everybody has to know about every file here. */
  about?: string;
}): Tool {
  /** Ends the watch over the last bounce, if that is still to come. */
  let forget = new AbortController();

  const run = async ({ name, ...how }: { name: string } & How, cancelled: AbortSignal): Promise<string> => {
    const began = clock.now();
    const why = notReady(session(), soloed());
    if (why) throw new Error(`${why}. Nothing was done.`);
    const goal = await target(folder, name, disk);
    const seen = await ui.front();
    const later = notNow(seen);
    if (later) throw new Error(`${later}. Nothing was done.`);
    if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');
    await ui.menu(LOGIC.menu, seen); // it rejects if nothing was pressed; the window tells the rest

    forget.abort();
    forget = new AbortController();
    const { signal } = forget;
    const watch = (patience?: number) => finished(goal, clock, AbortSignal.any([cancelled, left, signal]), disk, patience).catch((error) => {
      throw new Error(`${reasonOf(error)}.${/ no file called /.test(reasonOf(error)) ? elsewhere(folder, seen.project) : ''}`);
    });
    let notes: string[];
    try {
      notes = [...(about ? [about] : []), ...await press(goal, how, { dialog, clock, cancelled }, disk)];
    } catch (error) {
      if (!(error instanceof YourTurn)) throw error;
      if (cancelled.aborted) {
        await letGo(dialog);
        throw new Error('Cancelled. Nothing was bounced.');
      }
      if (error instanceof WrongMode) {
        await letGo(dialog);
        await pause(clock, GONE_MS);
        const gone = await ui.front().then((now) => now.dialog === null, () => false);
        throw new Error(`${error.message}. Nothing was bounced, and ${gone ? 'the window is closed again' : 'the window may still be open: then nothing else works in Logic until someone presses Cancel there'}. `
          + `Someone can choose ${how.aloud ? LOGIC.depends : LOGIC.silent} at "Mode:" there, in ${LOGIC.menu.join(' > ')}${how.aloud ? '' : ', or you send aloud: true if the person wants to hear the song'}.`);
      }
      const call = `Not bounced yet: ${error.message}. We leave the window as it is, and until it is closed nothing else works in Logic. `
        + `Someone has to finish it there: Uncompressed, WAVE, Normalize off, Add to Project off, ${how.aloud ? '' : 'Mode on Offline, '}Start and End around the whole song, then OK, the name ${quoted(name, 100)}, the folder ${quoted(folder, 300)}, and Bounce. Or press Cancel.`;
      tellLater(watch(PERSON_MS), goal, []);
      throw new Error(`${call} We watch that folder, and you will hear when the file is there.`);
    }
    const file = watch(how.aloud ? PERSON_MS : undefined); // in real time a file may take as long as the song to come
    const done = await Promise.race([file, pause(clock, Math.max(0, began + WAIT_MS - clock.now()))]);
    if (done) return [described(done), ...notes].join('\n');
    tellLater(file, goal, notes);
    return [`Logic is still bouncing ${quoted(name, 100)}, or we can't see yet that it is done. You will hear when it is. Don't bounce it again.`, ...notes].join('\n');
  };

  const tellLater = (file: Promise<Bounced>, goal: Target, notes: string[]) => {
    const mine = forget.signal;
    file.then(
      (done) => news.tell({ text: [described(done), ...notes].join('\n'), tags: ['logic:bounce'], level: 'quiet' }),
      (error) => {
        if (!mine.aborted && !left.aborted) news.tell({ text: `The bounce ${quoted(goal.name, 100)}: ${reasonOf(error)}. Nobody watches any more.`, tags: ['logic:bounce'], level: 'quiet' });
      },
    );
  };

  return {
    name: 'logic_bounce',
    description: `Bounce the song: write it to a new WAVE file, 24 bit, at the level of the mix, in ${folder}. Never over an old file. `
      + 'Give lastBar, or the end may be cut off unnoticed: with regions selected, Logic bounces only as far as they go. You get its path, length, peak, loudness and a picture of the level. '
      + 'Logic makes the file without playing the song aloud, and an instrument outside the Mac is missing in it then. '
      + 'Logic must be stopped, with cycle and click off and no track soloed. If a window in Logic is not as we expect it, a person has to finish it, and the answer says how.',
    effect: 'edits',
    busy: 'Logic is bouncing',
    args: {
      name: { type: 'string', description: 'The name of the file, without folder or ending' },
      firstBar: { type: 'integer', minimum: 1, description: 'The first bar that has to be in the file. 1 if left out' },
      lastBar: { type: 'integer', minimum: 1, description: 'The last bar with music in it' },
      aloud: { type: 'boolean', description: 'true lets Logic play the song aloud meanwhile, which it has to for instruments outside the Mac. Only if the person wants that' },
    },
    required: ['name'],
    run,
  };
}
