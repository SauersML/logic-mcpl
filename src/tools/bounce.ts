import { basename, dirname, join } from 'node:path';
import { rangeOf } from '../bars.js';
import type { Bars } from '../bars.js';
import { described, disk as realDisk, finished, fitted, inShort, target } from '../bounce.js';
import type { Bounced, Disk, Target } from '../bounce.js';
import { RANGES, stretchesOf } from '../course.js';
import type { Stretch } from '../course.js';
import type { Desk } from '../desk.js';
import { doing, workTime } from '../doing.js';
import { notAtRest, offFirst, unsaid } from '../logic.js';
import type { CycleOrClick, Session } from '../logic.js';
import type { NewsStand } from '../news.js';
import { AS_BEFORE, giveAllBack, openPane } from '../panes.js';
import type { Lent } from '../panes.js';
import type { Tool } from '../server.js';
import { StandsStill, lookFor, macOsOwes } from '../still.js';
import { SURE, takesPlayback } from '../sure.js';
import { switchOff } from '../switch-off.js';
import type { SwitchedOff } from '../switch-off.js';
import { tickOf } from '../timeline.js';
import type { TimeLine } from '../timeline.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, Control, DialogUi, Front, UiWire } from '../wires.js';
import { notNow, sameProject, whyCut } from './add-track.js';

/** When to look for a window after the press that opens it, in ms. Guess. */
const LOOKS = [500, 1000, 2000];
/** Guess. How long Logic needs to show a changed setting. */
const SETTLE_MS = 300;
/** Guess. How long the Bounce window needs to go after Cancel. */
const GONE_MS = 500;
/** This long after the call began, nobody waits for the file any more, and it comes as news: clients give up on calls after a minute or so. Only the windows can take longer. */
const WAIT_MS = 40_000;
/** Of many files each is waited for so long, because the next one can't begin before it. */
const EACH_MS = 10 * 60_000;
/** So long we watch the folder if Logic may take real time. */
const ALOUD_MS = 30 * 60_000;
/** A song can begin before bar 1. Further back than this it is a slip. */
const EARLIEST = -99;

/**
 * All that only the real Logic can tell about its two bounce windows, in one
 * place. The first is as we saw it in Logic 13.0.1. Of the second we know the
 * three identifiers, measured by MongLong0214/logic-pro-mcp in Logic 13.0; the
 * rest is from Logic's own files.
 */
const LOGIC = {
  /** Only if the person is in Logic already: behind other programs this item brings Logic to the front [measured]. */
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
  /** Instead of 24-bit, if it was asked for [measured: the pop-up has 8-bit, 16-bit, 24-bit and this]. */
  float: { name: 'Bit Depth:', to: '32-bit float' },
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

/** Something in a window of ours isn't as it has to be, so it isn't confirmed. `next` is what lets another call go through. */
class YourTurn extends Error {
  /** `still`: Logic doesn't answer, so nobody can do anything in it now. */
  constructor(message: string, readonly next?: string, readonly still = false) {
    super(message);
  }
}

/** The bars that have to be in the file, whether Logic may play the song aloud for it, whether only the soloed tracks are wanted, and whether nothing may be cut off over 0 dB. */
type How = { bars?: Bars; aloud?: boolean; soloed?: boolean; float?: boolean };

type Wish = { name: string; bars?: string; sure?: boolean } & Omit<How, 'bars'>;
type Each = Pick<Wish, 'name' | 'bars' | 'float' | 'sure'> & { tracks?: { track: number; name: string }[] };

type Pressing = { ui: UiWire; dialog: DialogUi; clock: Clock; cancelled: AbortSignal };

/** For every tool that works a window which its own press has opened. */
export { YourTurn, change, confirm, nameWindow, one, reasonOf, said };

/**
 * Goes through Logic's two bounce windows, up to and with the last press.
 * Every setting is read back, and each window is confirmed only as it was
 * read. Returns what there is to say about it, and from where to where it goes.
 */
async function press(goal: Target, { bars, aloud = false, float = false }: How, on: Pressing, disk: Disk): Promise<{ notes: string[]; from: string; to: string }> {
  const first = bars?.from ?? 1, last = bars?.to;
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

  for (const { kind, name, to: usual } of LOGIC.wishes) {
    const to = float && name === LOGIC.float.name ? LOGIC.float.to : usual;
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
  if (from.bar > first || (from.bar === first && from.later)) {
    const begins = from.later ? from.bar + 1 : from.bar, goes = last === undefined ? `bars that begin at ${begins}` : `bars: "${begins}-${last}"`;
    throw new YourTurn(`"Start" is ${from.later ? 'within' : 'at'} bar ${from.bar}, so the beginning would be missing. Perhaps something is selected in the song`,
      `${last === undefined || begins <= last ? `With ${goes} the call would go through, if nothing before it is needed. Otherwise ` : ''}${selecting(first, last)}`);
  }
  if (last !== undefined && to.bar <= last) {
    throw new YourTurn(`"End" is ${to.later ? 'within' : 'at'} bar ${to.bar}, so bar ${last} would be missing or cut off. Perhaps something is selected in the song`,
      `${to.bar > first ? `With bars: "${first}-${to.bar - 1}" the call would go through, if no note comes after that bar. Otherwise ` : ''}${selecting(first, last)}`);
  }
  const more = last !== undefined && (from.bar < first || to.bar > last + 1);
  notes.push(`It goes from bar ${from.bar} to ${to.later ? 'within' : 'the beginning of'} bar ${to.bar}${more ? ', so there is more in it than the bars you gave' : ''}.`
    + (last === undefined ? ' You gave no bars, so make sure that the song has nothing after that.' : ''));

  if (modeOf(seen) !== mode) throw new YourTurn(`"Mode:" was ${said(mode)}, and now it shows ${said(modeOf(seen))}`);
  await confirm(on, seen, one(seen, LOGIC.ok), '"OK" in the Bounce window');
  seen = await nameWindow(on);

  // It may open in another folder [measured].
  const folder = basename(goal.folder);
  const popUp = one(seen, LOGIC.where);
  const was = seen[popUp ?? -1]?.value;
  const choose = `Someone can choose the folder ${quoted(goal.folder, 300)} there, in ${LOGIC.menu.join(' > ')}, and Logic may keep it`;
  if (popUp !== undefined && was !== folder) seen = await change(on, seen, popUp, folder, 'the folder').catch((error) => { throw new YourTurn(reasonOf(error), choose); });
  const where = seen[one(seen, LOGIC.where) ?? -1]?.value;
  if (where !== folder) throw new YourTurn(`the file would go to ${said(where)}, and not to ${quoted(goal.folder, 300)}`, choose);
  if (was !== where) notes.push(`The window for the name was at the folder ${said(was)}, and we chose ${said(where)}. Logic may keep that for the next bounce.`);
  seen = await change(on, seen, one(seen, LOGIC.nameField)!, goal.name);
  const name = seen[one(seen, LOGIC.nameField) ?? -1]?.value;
  if (name !== goal.name && name !== `${goal.name}.wav`) throw new YourTurn(`the name should be ${said(goal.name)}, but it shows ${said(name)}`);
  if (seen[one(seen, LOGIC.where) ?? -1]?.value !== where) throw new YourTurn('the folder changed while the name was set');
  // All this took a while, and Logic would ask whether to replace a file.
  await target(goal.folder, goal.name, disk).catch(() => { throw new YourTurn(`by now there is a file called ${said(goal.name)}`, 'Send the call again with another name'); });
  await confirm(on, seen, one(seen, LOGIC.bounce), 'the last button, "Bounce",');
  return { notes, from: from.place, to: to.place };
}

/** Waits for a window that our press has opened, and reads it. */
async function opened(on: Pressing, isIt: (list: Control[]) => boolean, called: string, still = `${called} doesn't come`): Promise<Control[]> {
  let why = "it didn't come";
  const found = await lookFor(on, LOOKS, still, async () => {
    try {
      const list = await on.dialog.controls();
      if (list && isIt(list)) return list;
      why = list ? 'another one is in front' : "it didn't come";
    } catch (error) {
      why = reasonOf(error);
    }
    return undefined;
  }).catch((error) => { throw error instanceof StandsStill ? new YourTurn(error.message, undefined, true) : error; });
  if (found) return found;
  throw new YourTurn(on.cancelled.aborted ? 'the call was cancelled' : `${called} can't be seen: ${why}`);
}

/** The window for a file's name comes from macOS, and Logic stands still until it is there. */
const nameWindow = (on: Pressing) => opened(on, isName, 'the window for the name', macOsOwes('save window'));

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

/** One of its own checkboxes is enough to know the first window by. */
const isFirst = (list: Control[]) => LOGIC.wishes.some(({ kind, name }) => kind === 'CheckBox' && one(list, { kind, name }) !== undefined);
/** The window for the name. After our own OK any save window is ours; later on it could be the person's, so then it has to say "Bounce". */
const isName = (list: Control[]) => one(list, LOGIC.nameField) !== undefined;
const isOurName = (list: Control[]) => isName(list) && one(list, LOGIC.bounce) !== undefined;

/**
 * Presses Cancel in our window, so that Logic can go on with something else.
 * Cancel in the window for the name may lead back to the first one [guess], so
 * each of the two gets one press, and no other window does.
 */
async function putAway(ui: UiWire, { dialog, clock }: Pick<Pressing, 'dialog' | 'clock'>, name: (list: Control[]) => boolean): Promise<'closed' | 'none' | 'open'> {
  let pressed = false;
  for (const ours of [name, isFirst]) {
    const seen = await dialog.controls().catch(() => undefined);
    const cancel = seen && ours(seen) ? one(seen, LOGIC.cancel) : undefined;
    if (!seen || cancel === undefined) continue;
    pressed = true;
    await dialog.press(seen, cancel).catch(() => {});
    await pause(clock, GONE_MS);
  }
  const gone = await ui.front().then((now) => now.dialog === null, () => false);
  return !gone ? 'open' : pressed ? 'closed' : 'none';
}

/** Selecting a track selects its regions, and then Logic takes only those [manual]. */
const selecting = (first: number, last: number | undefined) => `the person can choose Edit > Select > All in Logic, or you select a track that has notes from bar ${first} to ${last === undefined ? 'the end' : `bar ${last}`} with logic_set_track. Then send the call again`;

/** Where the only one like this is. Two would be as bad as none. */
function one(list: Control[], like: Partial<Control>): number | undefined {
  const fits = [...list.keys()].filter((i) => (Object.keys(like) as (keyof Control)[]).every((key) => list[i]![key] === like[key]));
  return fits.length === 1 ? fits[0] : undefined;
}

/** The place in the song that comes right after this text, to the bar. `later`: not at its beginning. */
function placeOf(list: Control[], name: string): { bar: number; later: boolean; place: string } | undefined {
  const text = one(list, { kind: 'StaticText', value: name });
  const [place, bar, rest = ''] = (text !== undefined && LOGIC.place.exec(String(list[text + 1]?.value ?? ''))) || [];
  return bar === undefined ? undefined : { bar: Number(bar), place: place!, later: (rest.match(/\d+/g) ?? []).some((part) => Number(part) !== 1) };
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
    throw new YourTurn(`${to === LOGIC.silent ? 'Logic might play the song aloud' : 'An instrument outside the Mac would be missing in the file'}: ${why}`,
      `Someone can choose ${to} at "Mode:" there, in ${LOGIC.menu.join(' > ')}${to === LOGIC.silent ? ', or you send aloud: true if the person wants to hear the song' : ''}`);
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

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function pause(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.after(ms, resolve));
}

function notReady({ transport }: Session, soloed: boolean | undefined, { soloed: wanted = false, aloud = false }: Omit<How, 'bars'>, isOurs: (which: CycleOrClick) => boolean): string | undefined {
  const { cycle, click } = transport;
  if (cycle === undefined) return unsaid('cycle is on');
  if (click === undefined) return unsaid('the click is on');
  // Else we switch them off and on again ourselves. But in real time the call ends long before the file is there.
  if (aloud && cycle) return `Cycle is on, and then only that part is bounced; ${offFirst(isOurs('cycle'))}`;
  if (aloud && click) return `The click is on, and it could be in the file; ${offFirst(isOurs('click'))}`;
  if (soloed === undefined) return unsaid('a track is soloed');
  if (soloed && !wanted) return 'A track is soloed, and then only that is in the file; end the solo with logic_set_track first, or send soloed: true if you want just that';
  if (wanted && !soloed) return 'No track is soloed, so the whole song would be in the file; solo the track with logic_set_track first, or leave out soloed';
  return undefined;
}

/** What it takes to bounce tracks one by one. */
interface Alone {
  solo(which: { number: number; name: string }, on: boolean): Promise<{ confirmed: boolean }>;
}

/** One file, once it is there. `parts`: the sections of the song in it. `alone`: what to say if only soloed tracks are in it. */
interface Made { done?: Bounced; parts?: Stretch[]; notes: string[]; alone?: string; after: string }

/** `soloed`: whether any track is, in sight or not. */
export function bounceTools(ui: UiWire, dialog: DialogUi, clock: Clock, desk: Desk, session: () => Session, soloed: () => boolean | undefined, news: NewsStand, { solo }: Alone, { folder, usual = false, left, disk = realDisk, about, timeLine }: {
  folder: string;
  /** It is Logic's own folder, and nobody chose it. A Mac on which nothing was bounced yet may not have it [seen], and then we make it. */
  usual?: boolean;
  /** Aborted when the client has left. */
  left: AbortSignal;
  disk?: Disk;
  /** What everybody has to know about every file here. */
  about?: string;
  /** Tempos, time signatures and markers, as they are in a song's file. */
  timeLine?(path: string): Promise<TimeLine>;
}): Tool[] {
  /** Ends the watch over the last bounce, if that is still to come. */
  let forget = new AbortController();
  /** A window that our press opened may still be there, or may come late. Then the next call puts it away first. */
  let mayBeOpen = false;

  /** The sections of the song in front, as far as they are in the file. */
  const sections = async (project: string | null | undefined, from: string, to: string): Promise<Stretch[] | undefined> => {
    try {
      const line = await timeLine!(project!.replace(/\/$/, ''));
      return stretchesOf(line, tickOf(line.times!, from), tickOf(line.times!, to));
    } catch { // the song has no file yet, or it doesn't tell: the answer says so
      return undefined;
    }
  };

  const isMissing = () => (usual && disk.make !== undefined ? disk.list(folder).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT') : Promise.resolve(false));
  /** Rejects if the name is taken or can't be one. */
  const free = async (name: string, missing: boolean) => target(folder, name, missing ? { list: async () => [] } : disk);

  /** Makes one file. If it takes longer than `waits`, in ms, it comes as news. */
  const make = async ({ name, bars, sure, ...rest }: Wish, cancelled: AbortSignal, waits = WAIT_MS): Promise<Made> => {
    const began = workTime(clock);
    const how: How = bars === undefined ? rest : { ...rest, bars: rangeOf(bars, EARLIEST) };
    if (mayBeOpen) mayBeOpen = await putAway(ui, { dialog, clock }, isOurName) === 'open';
    const why = notReady(session(), soloed(), how, (which) => desk.isOurs(which));
    if (why) throw new Error(`${why}. Nothing was done.`);
    const missing = await isMissing(), goal = await free(name, missing);
    const seen = await ui.front();
    const later = notNow(seen);
    if (later) throw new Error(`${later}. Nothing was done.`);
    // The session may know that a track is soloed and not what it is called, if nobody has looked at the list yet.
    const listed = how.soloed ? await ui.tracks(seen).then(({ tracks }) => tracks, () => []) : [];
    if (cancelled.aborted) throw new Error('Cancelled. Nothing was done.');
    await takesPlayback(desk, 'nothing can play until the file is written, which can take minutes for a whole song', sure);
    let made = '';
    if (missing) {
      await disk.make!(folder).catch((error) => { throw new Error(`The folder ${quoted(folder, 300)} isn't there, and it can't be made: ${reasonOf(error)}. Nothing was done.`); });
      made = `The folder ${quoted(folder, 300)} wasn't there, so we made it.`;
    }
    const lent: Lent[] = [];
    /** Gives back what was switched off or opened for this, and says so only where that didn't work. */
    const giveBack = async () => (await giveAllBack(lent)).filter((said) => !said.endsWith(AS_BEFORE)).join(' ');
    const off = await switchOff(desk, ui, seen, ['cycle', 'click']).catch((error) => { throw new Error([`${reasonOf(error)}. Nothing was bounced.`, made].filter(Boolean).join(' ')); });
    lent.push(off);
    /** While Logic is busy with a window or the file, nothing is pressed. */
    const leaveOff = (why: string): string => {
      lent.splice(lent.indexOf(off), 1);
      return off.left(why);
    };
    // It rejects if nothing was pressed; the window tells the rest.
    await openIt(seen, lent).catch(async (error) => { throw new Error([`${reasonOf(error)}. Nothing was bounced.`, made, await giveBack()].filter(Boolean).join(' ')); });

    forget.abort();
    forget = new AbortController();
    const { signal } = forget;
    // Logic goes on after a cancel, and what was switched off can be switched on again only once the file is there.
    const watch = (patience?: number) => finished(goal, clock, AbortSignal.any([...(off.any ? [] : [cancelled]), left, signal]), disk, patience).catch((error) => {
      throw new Error(`${reasonOf(error)}.${/ no file called /.test(reasonOf(error)) ? elsewhere(folder, seen.project) : ''}`);
    });
    const alone = how.soloed ? session().tracks.filter(({ solo }) => solo).map(({ number, name: known }) => {
      const called = listed.find((one) => one.number === number)?.name ?? known;
      return called === undefined ? `track ${number}` : `${number} ${quoted(called)}`;
    }) : [];
    const only = how.soloed ? `Only what is soloed is in the file${alone.length ? `: ${alone.join(', ')}` : ''}. The solo is still on. Once the file is there, end it with logic_set_track.` : undefined;
    const notes = [about, made].filter(Boolean) as string[];
    let parts: Stretch[] | undefined;
    try {
      const pressed = await doing("going through Logic's bounce windows", () => press(goal, how, { ui, dialog, clock, cancelled }, disk));
      notes.push(...pressed.notes);
      parts = await sections(seen.project, pressed.from, pressed.to);
    } catch (error) { // whatever it was, "Bounce" wasn't pressed
      if (error instanceof YourTurn && error.still) {
        mayBeOpen = true;
        throw new Error([`${error.message}. Nothing was bounced, and nothing more was pressed. The window may still come, and then nothing else works in Logic. `
          + 'Wait until logic_session can read the tracks again or tells of an open dialog. Then send the call again: that closes the window first.', made, leaveOff('its Bounce window may still come'), await giveBack()].filter(Boolean).join(' '));
      }
      const state = await putAway(ui, { dialog, clock }, isName);
      mayBeOpen = state !== 'closed';
      const next = error instanceof YourTurn && error.next || 'Send the call again when nobody else is working in Logic';
      throw new Error([
        `${cancelled.aborted ? 'Cancelled' : capital(reasonOf(error))}.`,
        state === 'open'
          ? 'We bounced nothing, but a window may still be open in Logic, and then nothing else works there. Send the call again: if it is still our window, that closes it first.'
          : `Nothing was bounced, and ${state === 'closed' ? 'the window is closed again' : 'no window is open in Logic'}.`,
        ...(cancelled.aborted ? [] : [`${capital(next)}.`]),
        ...[made, await giveBack()].filter(Boolean),
      ].join(' '));
    }
    const file = watch(how.aloud ? ALOUD_MS : undefined); // in real time a file may take as long as the song to come
    const done = await doing(`Logic is writing ${quoted(name, 100)}`, () => Promise.race([file, pause(clock, Math.max(0, began + waits - workTime(clock)))]))
      .catch(async (error) => { throw new Error([error.message, await giveBack()].filter(Boolean).join(' ')); });
    if (!done) {
      desk.staysStill('Logic is still bouncing');
      tellLater(file, goal, [...only ? [only] : [], ...notes], off, parts);
    }
    return { ...(done && { done }), parts, notes, alone: only, after: [done ? '' : leaveOff('Logic is still bouncing'), await giveBack()].filter(Boolean).join('\n') };
  };

  const run = async (wish: Wish, cancelled: AbortSignal): Promise<string> => {
    const { done, parts, notes, alone, after } = await make(wish, cancelled);
    const first = done ? described(done, parts) : `Logic is still bouncing ${quoted(wish.name, 100)}, or we can't see yet that it is done. You will hear when it is. Don't bounce it again.`;
    return [first, alone, ...notes, after].filter(Boolean).join('\n');
  };

  /** One file after the other, each with one track soloed. */
  const each = async ({ name, bars, tracks: wanted, float, sure }: Each, cancelled: AbortSignal): Promise<string> => {
    const nothing = (why: string): never => { throw new Error(`${why.replace(/\.?( Nothing was done\.)?$/, '')}. Nothing was done.`); };
    if (!fitted(name)) nothing('name has to have something in it');
    if (bars !== undefined) rangeOf(bars, EARLIEST);
    const seen = await ui.front(), later = notNow(seen) ?? notReady(session(), soloed(), {}, (which) => desk.isOurs(which));
    if (later) nothing(later);
    const list = await ui.tracks(seen);
    if (!list.all) nothing(whyCut(list));
    const regions = await ui.regions?.(seen), out: string[] = [];
    const chosen = wanted?.map(({ track, name }) => findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, { number: track, name })) ?? list.tracks.filter((track) => {
      const why = track.mute ? 'muted' : regions?.every((one) => one.track !== track.number) ? 'nothing on it' : undefined;
      if (why) out.push(`${track.number} ${quoted(track.name ?? '?', 60)}, ${why}`);
      return !why;
    });
    if (!chosen.length) nothing('No track has anything on it that sounds');
    const goals = chosen.map((track) => ({ track: { number: track.number, name: track.name ?? '' }, file: fitted(`${name} ${track.number} ${track.name ?? ''}`) }));
    const missing = await isMissing();
    for (const { file } of goals) await free(file, missing);
    await takesPlayback(desk, 'nothing can play until all files are written, which can take minutes for each', sure);

    const said: string[] = [], notes = new Set<string>();
    const sofar = () => (said.length ? ` ${said.length === 1 ? 'This file is' : 'These files are'} there: ${said.join('; ')}.` : ' No file was made.');
    for (const [i, { track, file }] of goals.entries()) {
      const it = `track ${track.number} ${quoted(track.name, 60)}`;
      const stop = (why: string): never => { throw new Error(`Stopped at ${it}, ${i + 1} of ${goals.length}: ${why.replace(/\.?$/, '.')}${sofar()}`); };
      if (cancelled.aborted) stop('cancelled');
      let ends = '';
      const made = await doing(`${it}, ${i + 1} of ${goals.length}`, async () => {
        const on = await solo(track, true).catch((error) => stop(reasonOf(error)));
        try {
          if (!on.confirmed) stop("solo was pressed once, and Logic doesn't show it");
          return await make({ name: file, bars, float, sure, soloed: true }, cancelled, EACH_MS).catch((error) => stop(reasonOf(error)));
        } finally {
          const off = await solo(track, false).catch(() => ({ confirmed: false }));
          if (!off.confirmed) ends = `The solo of ${it} should be off again, and Logic doesn't show that: look with logic_session`;
        }
      }).catch((error: Error) => { throw new Error([error.message, ends && `${ends}.`].filter(Boolean).join(' ')); });
      if (!made.done) stop(`Logic is still writing ${quoted(file, 120)}. ${made.after}`);
      said.push(inShort(made.done!));
      for (const note of [...made.notes, made.after]) if (note) notes.add(note);
      if (ends) stop(ends);
    }
    return [
      `${goals.length} ${goals.length === 1 ? 'track is in a file of its own' : 'tracks are in files of their own'} now, in ${quoted(folder, 300)}:`,
      ...said,
      `Behind the loudness stands how many dB each range of tones is below all of them together (${RANGES}).`,
      'What a track sends to a reverb is in its file, and so is what the effects on the output do to it alone. All files together sound like the mix only if none of those is a compressor or limiter.',
      ...(out.length ? [`Without a file: ${out.join('; ')}.`] : []),
      ...notes,
    ].join('\n');
  };

  /** Presses what opens the Bounce window. `lent` gets the Mixer, if that had to be opened for its button. */
  const openIt = async (seen: Front, lent: Lent[]): Promise<void> => {
    if (await ui.bounce(seen) !== 'none') return;
    if (!seen.background) {
      await ui.menu(LOGIC.menu, seen);
      return;
    }
    lent.push(await openPane({ ui, clock }, seen, 'Mixer', () => notAtRest(session().transport)));
    const now = await ui.front();
    if (!sameProject(now, seen)) throw new Error('Another project is in front in Logic now');
    if (await ui.bounce(now) === 'none') {
      throw new Error(`Behind other programs the Bounce window opens only with the button "bounce" on the channel strip "Stereo Out", and neither the inspector nor the Mixer shows that. ${LOGIC.menu.join(' > ')} would bring Logic to the front`);
    }
  };

  const tellLater = (file: Promise<Bounced>, goal: Target, notes: string[], off: SwitchedOff, parts?: Stretch[]) => {
    const mine = forget.signal;
    file.then(
      (done) => news.tell({ text: [described(done, parts), ...notes, off.left()].filter(Boolean).join('\n'), tags: ['logic:bounce'], level: 'quiet' }),
      (error) => {
        if (!mine.aborted && !left.aborted) news.tell({ text: [`The bounce ${quoted(goal.name, 100)}: ${reasonOf(error)}. Nobody watches any more.`, off.left()].filter(Boolean).join(' '), tags: ['logic:bounce'], level: 'quiet' });
      },
    );
  };

  return [{
    name: 'logic_bounce',
    description: `Bounce the song: write it to a new WAVE file, 24 bit or 32-bit float, at the level of the mix, in ${folder}. Never over an old file. `
      + 'Give bars, or the end may be cut off unnoticed: with regions selected, Logic bounces only as far as they go. You get its path, length, peak, loudness and a picture of the level, '
      + 'and for each section between the markers how loud it is and how much of it is sub, bass, low mids, mids, high mids and highs: so you see whether the chorus lifts, and where it is muddy or thin. '
      + 'Logic makes the file without playing the song aloud, and an instrument outside the Mac is missing in it then. '
      + 'No track may be soloed. If the person is playing, this asks first. Cycle and the click are switched off for it and on again, if they are on. If something in its windows is not as it has to be, nothing is bounced, the window is closed again, and the answer says what helps.',
    effect: 'edits',
    busy: 'Logic is bouncing',
    args: {
      name: { type: 'string', description: 'The name of the file, without folder or ending' },
      bars: { type: 'string', minLength: 1, description: 'The bars that have to be in the file, "1-32", without the tail. A song with a pickup begins before bar 1: "0-32". '
        + "It only checks where Logic wants to begin and end, and changes nothing there. If there is more in the file, the answer says so" },
      soloed: { type: 'boolean', description: 'true for a file with only the soloed tracks. Solo them with logic_set_track first, and end that afterwards' },
      float: { type: 'boolean', description: 'true for 32-bit float: what goes over 0 dB is not cut off in it, so you see how far over it is. For measuring and for working on it, not for giving away' },
      aloud: { type: 'boolean', description: 'true lets Logic play the song aloud meanwhile, which it has to for instruments outside the Mac. Only if the person wants that' },
      ...SURE,
    },
    required: ['name'],
    run,
  }, {
    name: 'logic_bounce_tracks',
    description: `Give every track a file of its own, for a mixer, a remix or to find out which track is muddy or too loud: solos one after the other, bounces it to a new WAVE file in ${folder}, and ends the solo again. `
      + 'You get each file with its peak, loudness and how its tones are spread from sub to highs. Muted tracks and those with nothing on them are left out, unless you name them. '
      + "Each takes as long as a bounce of the song, and nobody can play meanwhile, so ask the person before you do it with many tracks. If one fails, it stops there and says which files are there.",
    effect: 'edits',
    busy: 'Logic is bouncing track by track',
    args: {
      name: { type: 'string', minLength: 1, maxLength: 60, description: 'What each file\'s name begins with, "Porch Light": the number and name of the track come behind it' },
      bars: { type: 'string', minLength: 1, description: 'The bars that have to be in each file, "1-32", as for logic_bounce. The same in all, so they begin together' },
      tracks: {
        type: 'array', minItems: 1, maxItems: 100, description: 'Only these. All that sound, if left out',
        items: { type: 'object', properties: { track: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } }, required: ['track', 'name'], additionalProperties: false },
      },
      float: { type: 'boolean', description: 'true for 32-bit float, where nothing is cut off over 0 dB' },
      ...SURE,
    },
    required: ['name'],
    run: each,
  }];
}
