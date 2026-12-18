import { bare, careFor, songOf } from '../care.js';
import { Finder } from '../commands.js';
import type { Command, Findable } from '../commands.js';
import type { Track } from '../logic.js';
import type { Texts } from '../mac/texts.js';
import { ALLOWS, hasStrip, opensWindows } from '../plug-in.js';
import type { Server, Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Clock, Control, DialogUi, Front, MenuItem, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';
import { reasonOf } from './bounce.js';

/** When to look for what has changed after a press, in ms. A guess at how long Logic takes. */
const LOOKS = [400, 800, 1600, 3000];
/** After the first difference: the rest may come a little later. A guess. */
const REST_MS = 400;
/** In a dialog with one of these words, only Cancel can be pressed from here. Nobody but the person agrees to terms. */
const PRIVATE = /password|purchase|\bbuy\b|subscri|apple account|sign in|credit card|licen[cs]e agreement|terms (?:of|and)\b|\bi agree\b/i;
/** What these work on is a step, not a selection. */
const BACK = /\b(?:un|re)do\b/i;
/** Not "Copy MIDI Events…": that puts them somewhere else in the song at once. */
const COPIES = /^(?:cut|copy)(?: section\b.*)?$/i;
const BACK_OUT = /^(?:cancel|don.t allow|not now)$/i;
/** Whoever ticks that decides for every time that comes. */
const FOREVER = /\bdon.t (?:ask|show|warn|remind)\b|\balways\b/i;
/** What can be set in a dialog. */
const FIELDS = ['CheckBox', 'RadioButton', 'PopUpButton', 'TextField'];
/** Its window comes up in front of whatever the person is doing. Its menu commands are refused in care.ts. */
const LIBRARY = /\bsound library\b/i;
/** Commands that bring plug-in windows up. To hide or close them is always welcome. */
const WINDOWS_UP = /^(?!.* > (?:hide|close) ).* > .*\bplug-in windows?\b/i;
/** Buttons that lose music or a file for good. */
const LOSES = /don.t save|discard|replace|overwrite|revert/i;
/** Buttons that do more than the command's own yes has spoken of. */
const ASKS: [RegExp, string][] = [
  [/download|install/i, 'That starts a download. Only if the person has asked for it'],
  [/\bsave\b/i, 'That writes over the song as it was last saved. If the person wants that, or if it is your own song'],
];

const NOT_OURS = "There is no dialog that was opened from here. One that Logic or the person has opened is the person's to answer.";

interface Wish { name: string; to: string | boolean }
type List = Awaited<ReturnType<UiWire['tracks']>>;
/** What can be seen of a song from outside. What couldn't be read is left out. */
interface Sight { front: Front; steps?: string[]; items: MenuItem[]; list?: List }
/** Our press has opened this, and nobody has answered it yet. */
interface Open { command: string; home: Sight; controls: Control[] }

export interface Hands { ui: UiWire; clock: Clock; saw: Saw; server: Pick<Server, 'has'>; texts(): Texts; /** An Undo or a Redo was pressed. */ undone?(): void; /** Something is on Logic's clipboard now. */ copied?(): void }

/** One command from Logic's menu bar, by its name, once. */
export function doTool({ ui, clock, saw, server, texts, undone, copied }: Hands): Tool {
  let open: Open | undefined;
  let commands: Command[] | undefined;

  /** What the Edit menu works on, for a yes: regions by name and place, and notes if an editor is open, for it may have the keyboard. */
  const chosen = async (front: Front): Promise<string> => {
    const [regions, panes] = [await ui.regions?.(front).catch(() => undefined), await ui.panes?.(front).catch(() => undefined)];
    if (!regions || regions.some(({ selected }) => selected === undefined)) return ", on the selected regions or notes, which can't be named from here";
    const some = regions.filter(({ selected }) => selected);
    const named = some.slice(0, 8).map(({ name, start, track }) => `${quoted(name, 40)} at ${start.trim()}${track === undefined ? '' : ` (track ${track})`}`).join(', ');
    const on = some.length ? `, on region${some.length === 1 ? '' : 's'} ${named}${some.length > 8 ? ` and ${some.length - 8} more` : ''}` : ', with no region selected that is in sight';
    return panes?.Editors === false ? on : `${on}, or on the selected notes in the editor, which can't be named from here`;
  };

  const sight = async (front: Front, menus?: string[]): Promise<Sight> => {
    const bar = await ui.more!.menus(front, menus);
    if (!menus && !bar.all) throw new Error("Logic's menus couldn't be read to their end, because something came between; try again in a moment");
    const steps = bar.items.filter(({ path }) => path.length === 2 && path[0] === 'Edit').slice(0, 2).map(({ path }) => path[1]!);
    const list = await ui.tracks(front).catch(() => undefined);
    return { front, steps: steps.length ? steps : undefined, items: bar.items, list };
  };

  /** Looks until something is different, or the time is over. */
  const outcome = async (command: string, before: Sight, menu: string[], cancelled: AbortSignal): Promise<{ said: string[]; dialog?: Control[] }> => {
    let why = '';
    for (const wait of LOOKS) {
      await pause(clock, wait);
      try {
        const dialog = await opened(ui);
        if (dialog) return { said: [], dialog };
        const front = await ui.front();
        why = '';
        const now = notNow(front);
        if (now) { why = now; continue; }
        if (differences(before, await sight(front, ['Edit', menu[0]!]), menu).length === 0) continue;
        await pause(clock, REST_MS); // then once more, for all of it
        const later = await opened(ui);
        if (later) return { said: [], dialog: later };
        const last = await ui.front(), after = await sight(last, ['Edit', menu[0]!]);
        const said = differences(before, after, menu);
        if (after.list?.all && sameProject(last, before.front)) saw(last, after.list, true);
        if (said.length) return { said };
      } catch (error) {
        why = reasonOf(error);
      }
      if (cancelled.aborted) break;
    }
    throw new Error(`Unknown: ${command} was pressed once, and ${why ? `what came of it can't be seen (${why})` : `nothing that we can see is different: ${before.steps?.[0] ? `the Edit menu still begins with ${quoted(before.steps[0], 80)}, and` : ''} windows and tracks are as before`}. `
      + 'It may have happened all the same. Look with logic_look, or ask the person, before you try again.');
  };

  const answer = (command: string, before: Sight, { said, dialog }: { said: string[]; dialog?: Control[] }): string => {
    open = dialog && { command, home: before, controls: dialog };
    return [`${command}: pressed.`, ...said, ...dialog ? [asks(dialog)] : []].join(' ');
  };

  /** Sets one thing after the other in the dialog that our own press has opened. Nothing is confirmed by it. */
  const fill = async (wishes: Wish[], cancelled: AbortSignal): Promise<string> => {
    if (!open) throw new Error(`${NOT_OURS} Nothing was set.`);
    let current: Open = open;
    const done: string[] = [];
    for (const { name, to } of wishes) {
      const stop = (why: string): never => { throw new Error(`${done.length ? `Set: ${done.join(', ')}. ` : ''}${why}${done.length ? '' : ' Nothing was set.'}`); };
      const { controls } = current, what = quoted(name, 60);
      if (cancelled.aborted) stop('Cancelled.');
      if (controls.some(({ name, value }) => PRIVATE.test(`${name} ${value}`))) stop("This dialog is about the person's account, money, password or an agreement, so only they can fill it in.");
      const fits = controls.flatMap((one, i) => (FIELDS.includes(one.kind) && isCalled(controls, i, name) ? [i] : []));
      if (fits.length !== 1) stop(`The dialog has ${fits.length ? `more than one ${what}` : `nothing called ${what} that can be set`}. ${asks(controls)}`);
      const at = fits[0]!, { kind, value, enabled } = controls[at]!;
      if (FOREVER.test(straight(name))) stop(`${what} would hold for every time from now on, so that is the person's to decide.`);
      if (enabled === false) stop(`${what} is greyed out.`);
      if (kind === 'RadioButton' && to !== true) stop(`${what} goes off only by choosing another one: give that one, with to: true.`);
      if ((typeof to === 'boolean') !== ['CheckBox', 'RadioButton'].includes(kind)) stop(`${what} takes ${typeof to === 'boolean' ? 'a text' : 'true or false'}.`);
      if (value !== to) {
        await ui.dialog!.set(controls, at, to).catch((error) => stop(`${what} can't be set: ${reasonOf(error)}.`));
        await pause(clock, LOOKS[0]!);
        const now = await opened(ui).catch((error) => stop(`Unknown: ${what} was set once, but the dialog can't be read any more (${reasonOf(error)}).`));
        if (!now) { open = undefined; stop(`${what} was set once, and then the dialog was gone. Look with logic_look what came of it.`); }
        open = current = { ...current, controls: now! };
        const shows = now!.filter((one, i) => one.kind === kind && isCalled(now!, i, name)).map(({ value }) => value);
        if (shows.length !== 1 || (shows[0] !== to && !(typeof to === 'string' && plain(String(shows[0])) === plain(to)))) stop(`${what} was set once, but it shows ${shows.length === 1 ? shown(shows[0]) : 'nothing that can be read'}. ${asks(now!)}`);
      }
      done.push(`${what} to ${shown(to)}`);
    }
    return `Set, and nothing is confirmed yet: ${done.join(', ')}. ${asks(current.controls)}`;
  };

  /** Presses one button of the dialog that our own press has opened. */
  const reply = async (button: string, yes: string | undefined, cancelled: AbortSignal): Promise<string> => {
    if (!open) throw new Error(`${NOT_OURS} Nothing was pressed.`);
    const { command, home, controls } = open;
    const fits = controls.flatMap(({ kind, name }, i) => (kind === 'Button' && name && bare(straight(name)).toLowerCase() === bare(straight(button)).toLowerCase() ? [i] : []));
    if (fits.length !== 1) throw new Error(`The dialog has ${fits.length ? 'more than one button' : 'no button'} ${quoted(button, 60)}. ${asks(controls)} Nothing was pressed.`);
    const which = controls[fits[0]!]!;
    if (which.enabled === false) throw new Error(`The button ${quoted(which.name!, 60)} is greyed out. Nothing was pressed.`);
    if (controls.some(({ name, value }) => PRIVATE.test(`${name} ${value}`)) && !BACK_OUT.test(straight(which.name!))) {
      throw new Error(`This dialog is about the person's account, money, password or an agreement, so only they can answer it. ${asks(controls)} Nothing was pressed.`);
    }
    if (LIBRARY.test(which.name!)) throw new Error(`${quoted(which.name!, 60)} brings Logic's Sound Library up in front of whatever the person is doing, so only they press it. Press "Cancel", or leave the dialog to them. Nothing was pressed.`);
    if (LOSES.test(straight(which.name!))) throw new Error(`${quoted(which.name!, 60)} can lose something for good, so only the person can press it. Press "Cancel", or leave the dialog to them. Nothing was pressed.`);
    const said = `${quoted(which.name!, 60)} in the dialog of ${command}`, target = `${said}${inSong(home.front)}`;
    const more = ASKS.find(([fits]) => fits.test(which.name!) && !fits.test(command)); // the yes to "Save As…" has spoken of saving
    if (more && plain(yes ?? '') !== plain(target)) throw new Error(`${more[1]}, call again with yes: ${JSON.stringify(target)}. Nothing was pressed.`);
    if (cancelled.aborted) throw new Error('Cancelled. Nothing was pressed.');
    try {
      await ui.dialog!.press(controls, fits[0]!);
    } catch (error) {
      if (!await opened(ui).catch(() => controls)) open = undefined;
      throw new Error(`${reasonOf(error)}.${open ? '' : ' The dialog is gone; somebody has answered it.'}`);
    }
    open = undefined;
    if (!BACK_OUT.test(straight(which.name!))) return answer(said, home, await outcome(said, home, command.split(' > '), cancelled));
    await pause(clock, LOOKS[1]!);
    const still = await opened(ui).catch((error) => { throw new Error(`Unknown: ${said} was pressed once, but what came of it can't be seen (${reasonOf(error)}). Look with logic_look before you go on.`); });
    if (still) return answer(said, home, { said: [], dialog: still });
    const menu = command.split(' > ');
    try { // a dialog can also come after the work, and then Cancel takes nothing back
      const front = await ui.front(), now = await sight(front, ['Edit', menu[0]!]), other = differences(home, now, menu);
      if (now.list?.all && sameProject(front, home.front)) saw(front, now.list, true);
      return `${said}: pressed, and the dialog is closed. ${other.length ? `But something is different from before ${command}: ${other.join(' ')}` : `Nothing that we can see is different from before ${command}.`}`;
    } catch (error) {
      return `${said}: pressed, and the dialog is closed. Whether ${command} has changed anything can't be seen (${reasonOf(error)}).`;
    }
  };

  return {
    name: 'logic_do',
    description: "Choose one command from Logic's menu bar, once, and learn what changed: whatever has no tool of its own, such as \"Transpose > +1 Semitone\", \"Create Track Stack…\" or \"Show Tempo Track\". "
      + (server.has('logic_find') ? 'logic_find knows the names. ' : '')
      + 'It acts on what is selected in Logic, so select first. In a song that is not yours, do only what the person asked for. A command that takes something away, or reaches beyond Undo, is refused the first time: the refusal says what it would hit, and what to put in "yes". '
      + 'If a dialog opens, the answer shows it: change what is in it with "set", then press one of its buttons with "press".',
    effect: 'edits',
    checksItself: true, // while a dialog is open Logic's surface is dark, and that is just when "press" is needed
    args: {
      command: { type: 'string', minLength: 2, maxLength: 200, description: 'Its name as in the menu, or its whole path: "Edit > Transpose > +1 Semitone"' },
      yes: { type: 'string', maxLength: 1500, description: 'Word for word what the refusal has asked for. Give it only if the person wants this, or if it is about your own work' },
      set: {
        type: 'array', minItems: 1, maxItems: 20, description: 'Instead of a command: what to change in that dialog, before you press anything. It is called there as the answer has named it',
        items: {
          type: 'object', required: ['name', 'to'], additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, to: { type: ['string', 'boolean'], description: 'The text of a field, one of the choices of a pop-up, or true or false for a box; true for one of several round buttons' } },
        },
      },
      press: { type: 'string', minLength: 1, maxLength: 100, description: 'Instead of a command: a button in the dialog that your last command has opened. With "set" it comes after that' },
    },
    run: async ({ command, yes, press, set }: { command?: string; yes?: string; press?: string; set?: Wish[] }, cancelled) => {
      if ((command === undefined) === (press === undefined && set === undefined)) throw new Error('Give either a command, or "set" and "press" for the dialog that a command has opened. Nothing was done.');
      if (set) {
        const said = await fill(set, cancelled);
        if (press === undefined) return said;
      }
      if (press !== undefined) return reply(press, yes, cancelled);
      const front = await ui.front().catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was pressed.`); });
      if (open && front.dialog) throw new Error(`A dialog is open in Logic: ${quoted(front.dialog, 200)}. It was opened by your last command: answer it with "press". Nothing was pressed.`);
      const why = notNow(front);
      if (why) throw new Error(`${why}. Nothing was pressed.`);
      open = undefined;
      const before = await sight(front).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was pressed.`); });
      const found = findItem(before.items, command!, () => (commands ??= named(texts)));
      if ('already' in found) return `${found.already} Nothing was pressed.`;
      const { item } = found, name = item.path.join(' > ');
      const care = careFor(item.path, front.title);
      if (care.kind === 'ours' && server.has(care.tool)) throw new Error(`${name} has a tool of its own here: ${care.tool}. Nothing was pressed.`);
      if (care.kind === 'never') throw new Error(`${name} is for the person alone: ${care.because}. Tell them where it is. Nothing was pressed.`);
      if (WINDOWS_UP.test(name) && hasStrip(ui) && !opensWindows(ui)) throw new Error(`${name} would bring plug-in windows up in front of whatever the person is doing. They stay shut, unless the person allows them by starting this server with ${ALLOWS}. Nothing was pressed.`);
      if (!item.on) throw new Error(`${name} is greyed out in Logic now. That often means that nothing it could work on is selected, or that another part of the window has the keyboard. Nothing was pressed.`);
      if (item.path[0] === 'Edit' && isShort(before.items) && !/\b(?:un|re)do\b/i.test(item.path[1]!)) throw new Error(`${name} may act in a plug-in's window now, and not on the song. ${SHORT} Nothing was pressed.`);
      if (/^Edit > (?:Undo|Redo)(?: ?…)?$/.test(name)) { // "Undo …" stands below "Undo" [measured], and what it does nobody knows
        const step = lastStep(before);
        throw new Error(`Logic's Edit menu doesn't say at the moment what ${quoted(item.path[1]!, 20)} would act on, so nobody could agree to it.${step ? ` For the last step it has ${quoted(`Edit > Undo ${step}`, 100)}.` : ''} Nothing was pressed.`);
      }
      if (care.kind !== 'free') {
        const target = `${name}${item.path[0] === 'Edit' && !BACK.test(item.path[1]!) ? await chosen(front) : ''}${hits(item.path, before)}`;
        const because = care.because ?? 'it needs care';
        if (yes === undefined) throw new Error(`This needs a yes, because ${because}. If the person wants it, or if it is about your own work, call again with yes: ${JSON.stringify(target)}. Nothing was pressed.`);
        if (plain(yes) !== plain(target)) throw new Error(`That yes was for something else. Now it would be: ${JSON.stringify(target)}. Look whether that is still what is wanted. Nothing was pressed.`);
      }
      if (cancelled.aborted) throw new Error('Cancelled. Nothing was pressed.');
      const pressed = await ui.menu(item.path, front).catch((error) => { throw new Error(`${reasonOf(error)}.`); });
      if (item.path[0] === 'Edit' && BACK.test(item.path[1]!)) undone?.();
      if (item.path[0] === 'Edit' && COPIES.test(item.path.at(-1)!)) copied?.();
      const result = await outcome(name, before, item.path, cancelled);
      return answer(name, before, result) + (pressed === 'unknown' && !result.said.length ? ' Logic didn\'t confirm the press.' : '');
    },
  };
}

/** Logic's own list of its commands. Without it, a refusal only says less. */
function named(texts: () => Texts): Command[] {
  try {
    return texts().commands;
  } catch {
    return [];
  }
}

/** The dialog in front, if there is one. A save window has the cursor in its name, so front() alone can't tell. */
async function opened(ui: UiWire): Promise<Control[] | undefined> {
  const front = await ui.front();
  if (front.dialog === null && front.typing === false) return undefined;
  return (ui.dialog as DialogUi).controls();
}

const inSong = ({ title }: Front) => (title ? `, in ${quoted(songOf(title), 60)}` : '');

/** What a yes is about: the song, and for what works on a selection the selected tracks. */
function hits(path: string[], { front, list }: Sight): string {
  const song = inSong(front);
  if (path[1] === 'Open Recent') return song.replace(', in', ', while this is open:');
  if (/^(?:File|Logic Pro|Window|View|Record)$/.test(path[0]!) || BACK.test(path[1]!)) return song; // an Undo names what it takes back
  if (!list?.all) throw new Error("It can't be seen which tracks are selected, so nobody could say what this would hit. Try again in a moment. Nothing was pressed.");
  const chosen = list.tracks.filter(({ selected }) => selected);
  if (!chosen.length && list.more) throw new Error('No track that is in sight is selected, and the track list goes on below the window, so nobody could say what this would hit. Select the track with logic_set_track first. Nothing was pressed.');
  const some = chosen.slice(0, 8).map(({ number, name = '?' }) => `${number} ${quoted(name, 40)}`).join(', ');
  return `, with ${chosen.length ? `track ${some}${chosen.length > 8 ? ` and ${chosen.length - 8} more` : ''}` : 'no track'} selected${list.more ? ', and perhaps others below the window' : ''}${song}`;
}

/** Then the Edit menu has nine items, Cut and Delete among them, and none for regions and notes [measured in Logic 13.0.1]. */
const isShort = (items: MenuItem[]) => items.some(({ path }) => path[0] === 'Edit') && !items.some(({ path }) => path[0] === 'Edit' && path[1] === 'Select');
const SHORT = 'Logic\'s Edit menu is the short one, as it is while a plug-in\'s window is in front. "Window > Hide All Plug-in Windows" should bring the whole one back.';

/** The one item that is meant. Or what stands in its way. */
function findItem(items: MenuItem[], asked: string, commands: () => Command[]): { item: MenuItem } | { already: string } {
  const wanted = asked.split(/\s+>\s+/).map(plain);
  const ends = (path: string[], names: string[]) => names.length <= path.length && names.every((name, i) => plain(path[path.length - names.length + i]!) === name);
  const fits = items.filter(({ path }) => ends(path, wanted));
  const whole = fits.length > 1 ? fits.filter(({ path }) => path.length === wanted.length) : fits;
  // "Undo" and "Undo …" stand in the same menu [measured]. There, and only there, every letter counts.
  const menuOf = ({ path }: MenuItem) => path.slice(0, -1).join(' > '), last = (name: string) => straight(name).toLowerCase().trim();
  const twins = fits.length > 1 && fits.every((one) => menuOf(one) === menuOf(fits[0]!));
  const found = twins ? fits.filter(({ path }) => last(path.at(-1)!) === last(asked.split(/\s+>\s+/).at(-1)!)) : whole;
  if (found.length === 1) return { item: found[0]! };
  if (fits.length) throw new Error(`Logic has that in more than one menu: ${fits.slice(0, 8).map(({ path }) => path.join(' > ')).join('; ')}. Say which. Nothing was pressed.`);
  // "Show Mixer" is called "Hide Mixer" while it is shown.
  const turned = wanted.map((name, i) => (i < wanted.length - 1 ? name : name.replace(/^(show|hide) /, (_, way) => (way === 'show' ? 'hide ' : 'show '))));
  const other = items.filter(({ path }) => ends(path, turned));
  if (turned.at(-1) !== wanted.at(-1) && other.length === 1) return { already: `It is so already: the menu now offers ${quoted(other[0]!.path.join(' > '), 100)}.` };
  const known = commands().filter(({ name }) => plain(name) === wanted.at(-1));
  const [inside] = known.flatMap(({ menus }) => menus.filter((menu) => /^[^:>]+: /.test(menu)));
  const where = inside ? ` By Logic's files it is in a menu inside a window (${inside.replace(/: …$/, ', on a right-click')}), and those can't be reached from here yet.`
    : known.some(({ keys }) => keys.length) ? " By Logic's files it is a key command, and those can't be reached from here yet." : '';
  const things = items.map((item): Findable => ({ name: item.path.at(-1)!, menus: [item.path.slice(0, -1).join(' > ')] }));
  const near = new Finder(things).find(wanted.at(-1)!, 4).map(({ thing }) => `${thing.menus![0]} > ${thing.name}`);
  throw new Error(`Logic's menu bar has no ${quoted(asked, 100)} now.${where}${near.length ? ` Nearest: ${near.join('; ')}.` : ''}${isShort(items) ? ` ${SHORT}` : ''} Nothing was pressed.`);
}

/** Everything about the song that is different and can be seen from outside, one sentence each. */
function differences(before: Sight, after: Sight, menu: string[]): string[] {
  const said: string[] = [];
  const [undo, was] = [lastStep(after), lastStep(before)];
  if (undo !== undefined && was !== undefined && undo !== was) said.push(undo ? `Logic's last step is now ${quoted(undo, 80)}.` : 'There is nothing left to undo.');
  if (after.front.title !== before.front.title) said.push(`In front is now ${quoted(after.front.title || 'no window', 100)}.`);
  if (isShort(before.items) && !isShort(after.items)) said.push('The Edit menu is the whole one again.');
  const place = (sight: Sight) => sight.items.filter(({ path }) => path[0] === menu[0]);
  const [old, now] = [place(before), place(after)];
  const [mark, marked] = [old, now].map((some) => some.find(({ path }) => path.join('>') === menu.join('>')));
  if (mark && marked && mark.mark !== marked.mark) said.push(marked.mark ? `It is ticked now.` : 'It is no longer ticked.');
  if (mark && !marked && menu[0] !== 'Edit') {
    const i = old.indexOf(mark), instead = now.length === old.length ? now[i] : undefined;
    said.push(instead ? `The menu now offers ${quoted(instead.path.at(-1)!, 80)} in its place.` : 'The menu no longer offers it.');
  }
  if (before.list?.all && after.list?.all) said.push(...trackChanges(before.list.tracks, after.list.tracks, before.list.more || after.list.more));
  return said;
}

/**
 * What Undo would take back; "" if there is nothing. undefined if Logic doesn't say: at times its menu just says "Undo", as
 * it says "Undo Import" and "Can't Undo" at others [measured].
 */
function lastStep({ steps }: Sight): string | undefined {
  const [, none, name] = steps?.map((step) => /^(Can.t )?Undo(?: (.+))?$/.exec(step)).find((step) => step) ?? [];
  return none ? '' : name;
}

/** `cut`: the list goes on below the window, so what is missing may only be out of sight. */
function trackChanges(before: Track[], after: Track[], cut = false): string[] {
  const names = (tracks: Track[]) => tracks.map(({ name = '?' }) => name);
  const without = (some: string[], others: string[]) => {
    const left = [...others];
    return some.filter((name) => { const i = left.indexOf(name); if (i >= 0) left.splice(i, 1); return i < 0; });
  };
  const some = (list: string[]) => list.slice(0, 8).map((name) => quoted(name, 40)).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
  const [gone, fresh] = [without(names(before), names(after)), without(names(after), names(before))], said: string[] = [];
  if (gone.length) said.push(`No longer in ${cut ? 'sight in ' : ''}the track list: ${some(gone)}.`);
  if (fresh.length) said.push(`New in ${cut ? 'sight in ' : ''}the track list: ${some(fresh)}.`);
  if (cut && said.length) said.push('The list goes on below the window, so that may only have moved it.');
  if (!cut && !gone.length && !fresh.length && names(before).join('\n') !== names(after).join('\n')) said.push('The tracks are in another order.');
  if (!cut && said.length) said.push(`The list has ${after.length} track${after.length === 1 ? '' : 's'} now, and the numbers may have moved.`);
  const chosen = (tracks: Track[]) => tracks.filter(({ selected }) => selected).map(({ number, name = '?' }) => `${number} ${quoted(name, 40)}`);
  if (chosen(before).join() !== chosen(after).join()) said.push(`Selected now${cut ? ', of those in sight' : ''}: ${chosen(after).slice(0, 8).join(', ') || 'no track'}.`);
  return said;
}

/** A dialog in words. What stands in a window for files is the person's: its folder isn't told. */
function asks(controls: Control[]): string {
  const texts = controls.filter(({ kind, value }) => kind === 'StaticText' && typeof value === 'string' && value.trim()).map(({ value }) => String(value)).join(' ');
  const buttons = controls.filter(({ kind, name }) => kind === 'Button' && name).map(({ name, enabled }) => `${quoted(name!, 60)}${enabled === false ? ' (greyed out)' : ''}`);
  const more = controls.flatMap(({ kind, id, value, enabled }, i) => (['StaticText', 'Button'].includes(kind) || id === 'where popup' ? []
    : [`${calledIn(controls, i) ? quoted(calledIn(controls, i), 60) : `a ${kind} without a name`}${value === undefined ? '' : `: ${shown(value)}`}${enabled === false ? ' (greyed out)' : ''}`])).slice(0, 24);
  return `A dialog is open, and Logic does nothing else until it is answered: ${quoted(texts || 'without a text', 400)}.${more.length ? ` In it: ${more.join('; ')}.` : ''} `
    + `Buttons: ${buttons.join(', ') || 'none with a name'}. Press one with logic_do and "press", or leave it to the person.`;
}

/** What a thing in a dialog is called. Many have no name of their own, and then the text before them is it [measured in the Bounce window]. */
function calledIn(controls: Control[], at: number): string {
  const { name, kind } = controls[at]!, before = controls[at - 1];
  if (name || !FIELDS.includes(kind)) return name ?? '';
  return before?.kind === 'StaticText' && typeof before.value === 'string' && before.value.length <= 60 ? before.value.trim() : '';
}

const isCalled = (controls: Control[], at: number, name: string) => [calledIn(controls, at), name].map((one) => plain(one).replace(/\s*:$/, '')).every((one, _, [first]) => one === first);

const shown = (value: Control['value']) => (typeof value === 'string' ? quoted(value, 60) : String(value));
const straight = (text: string) => text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const plain = (text: string) => bare(straight(text)).toLowerCase();
const pause = (clock: Clock, ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
