import { basename, join } from 'node:path';
import { target } from '../bounce.js';
import type { Change, Session, Track } from '../logic.js';
import type { Which } from '../mixer.js';
import { frameIn, frameOf, writeSong } from '../midifile.js';
import type { Beginning, Frame, TempoChange } from '../midifile.js';
import { meter } from '../notes.js';
import { readMidi } from '../midiread.js';
import type { PatinaSong } from '../patina-folder.js';
import { rubs, toldRubs } from '../rubs.js';
import type { Tool } from '../server.js';
import { Unsaved, closeSong, neverSaved, openFile, songIn, until } from '../songs.js';
import type { OurSongs, SongDisk } from '../songs.js';
import type { TimeLine } from '../timeline.js';
import { quoted } from '../view.js';
import type { Clock, Control, DialogUi, Front, Region, UiWire } from '../wires.js';
import { notNow } from './add-track.js';
import type { Saw } from './add-track.js';
import { YourTurn, change, confirm, one, opened, reasonOf, said } from './bounce.js';

/** Guess. How long Logic may take to write a new song, or to close a window of ours. */
const WRITES_MS = 10_000;

/** What we press. A script of ours has pressed all of it in Logic 13.0.1, except Cancel. */
const LOGIC = {
  saveAs: ['File', 'Save As…'],
  cancel: { kind: 'Button', name: 'Cancel' },
  nameField: { id: 'saveAsNameTextField' },
  /** It shows only the last name of the folder, and it can be another one than last time [measured]. */
  where: { id: 'where popup' },
  save: { id: 'OKButton', name: 'Save' },
};

/** What a saved song says about itself. */
export interface Saved {
  /** The one it begins with. */
  tempo?: number;
  /** Every tempo in it, from its tick on. Missing if they can't be read. */
  tempos?: { at: number; bpm: number }[];
  time?: string;
  /** Those of our markers that aren't in it. */
  missing: string[];
}

/** Where songs lie, and where a file waits for Logic. So tests need no disk. */
export interface Shelf extends SongDisk {
  /** The names in a folder. Rejects if it can't be read. */
  list(folder: string): Promise<string[]>;
  /** Writes a MIDI file by this name into a new folder of its own, and says where. */
  lay(name: string, file: Uint8Array): Promise<string>;
  clear(path: string): Promise<void>;
  /** The bytes of somebody's MIDI file. Rejects, saying why, if it can't be read. */
  midi(path: string): Promise<Uint8Array>;
  /** Reads the song at this path, and looks for these markers. Undefined until all of it is there. */
  read(path: string, markers: string[]): Promise<Saved | undefined>;
  /** The tempos, time signatures and markers of the song at this path, as it was last saved. Rejects, saying why, if they can't be read at all. */
  timeLine?(path: string): Promise<TimeLine>;
  /** The song in a folder that Patina has written. Rejects, saying why, if it isn't whole. */
  patina?(folder: string): Promise<PatinaSong>;
}

export function newSongTool({ ui, dialog, clock }: { ui: UiWire; dialog: DialogUi; clock: Clock }, session: () => Session, { folder, shelf, ours, saw, told, select, cameWith }: {
  /** Where the songs go. */
  folder: string;
  shelf: Shelf;
  /** Gets each song that is saved. */
  ours: OurSongs;
  saw: Saw;
  /** Hears what the saved song says about itself. */
  told(saved: Saved): void;
  /** Makes this the one selected track. */
  select(which: Which): Promise<Change<Track>>;
  /** Hears what Logic has put into the song. Whether logic_remove_part can take all of that away again. */
  cameWith?(tracks: Track[], regions: Region[] | undefined): boolean;
}): Tool {
  const stage = { ui, clock, disk: shelf };

  /** Rejects if a song of this name can't be, or is there already. */
  const free = (name: string) => target(folder, name, { list: (where) => shelf.list(where) });

  /** Closes a window that our own press has opened, by its Cancel and by nothing else. Returns whether it is gone. */
  const cancel = async (): Promise<boolean> => {
    const seen = await dialog.controls().catch(() => undefined);
    const which = seen && one(seen, LOGIC.cancel);
    if (!seen || which === undefined) return false;
    await dialog.press(seen, which).catch(() => {});
    return await until(clock, WRITES_MS, undefined, async () => ((await ui.front()).dialog === null ? true : undefined)) === true;
  };

  /** From File > Save As… to its last press. */
  const save = async (name: string, seen: Front, cancelled: AbortSignal): Promise<void> => {
    const on = { dialog, clock, cancelled };
    await ui.menu(LOGIC.saveAs, seen).catch((error) => { throw new YourTurn(reasonOf(error)); });
    let list = await opened(on, (controls) => one(controls, LOGIC.nameField) !== undefined, 'the window for the name');
    const home = basename(folder);
    const shows = (like: Partial<Control>) => list[one(list, like) ?? -1]?.value;
    const where = one(list, LOGIC.where);
    if (where !== undefined && shows(LOGIC.where) !== home) list = await change(on, list, where, home);
    list = await change(on, list, one(list, LOGIC.nameField)!, name);
    if (shows(LOGIC.nameField) !== name && shows(LOGIC.nameField) !== `${name}.logicx`) throw new YourTurn(`the name should be ${said(name)}, but it shows ${said(shows(LOGIC.nameField))}`);
    if (shows(LOGIC.where) !== home) throw new YourTurn(`it would go to ${said(shows(LOGIC.where))}, and not to ${quoted(folder, 300)}`);
    // All this took a while, and Logic would ask whether to replace a song.
    await free(name).catch(() => { throw new YourTurn(`by now there is something called ${said(name)}`); });
    await confirm(on, list, one(list, LOGIC.save), 'the last button, "Save",');
  };

  /**
   * Which tracks there are now. Logic selects none in a new song, and then its
   * commands for tracks are grey [measured]. So we select the first one, which
   * is there only because of us. `seat` says which one is selected now, or `trouble` why none is.
   * `goes`: all of them can be taken away again.
   */
  const firstChair = async (cancelled: AbortSignal): Promise<{ tracks?: string[]; seat: string; trouble: string; goes?: boolean }> => {
    const look = async () => {
      const front = await ui.front();
      const list = await ui.tracks(front);
      saw(front, list, true);
      return list;
    };
    const list = await look().catch(() => undefined);
    const [first] = list?.tracks ?? [];
    if (!list || !first) return { seat: '', trouble: '' };
    const { number } = list.tracks.find((track) => track.selected) ?? first;
    let trouble = '';
    if (!list.tracks.some((track) => track.selected)) {
      const why = await select({ ...first, cancelled }).then(({ confirmed }) => (confirmed ? '' : 'select was pressed once, and the list doesn\'t show it'), reasonOf);
      if (why) trouble = `No track is selected: ${why}. logic_add_track and logic_write_part will select one themselves.`;
      else await look().catch(() => undefined);
    }
    const goes = list.all && cameWith?.(list.tracks, await ui.front().then((front) => ui.regions?.(front)).catch(() => undefined));
    return { tracks: list.all ? list.tracks.map((track) => (track.name === undefined ? `track ${track.number}` : quoted(track.name, 60))) : undefined, seat: `Track ${number} is selected, so new tracks go below it.`, trouble, goes };
  };

  const run = async ({ name, from, ...wish }: { name: string; from?: string; tempoChanges?: TempoChange[] } & Partial<Beginning>, cancelled: AbortSignal): Promise<string> => {
    const untouched = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was done.`); };
    const { tempoChanges: changes = [] } = wish;
    let frame: Frame;
    let left = '';
    let file: Uint8Array;
    try {
      if (/\.(logicx?|midi?)$/i.test(name)) throw new Error('Leave the ending of the name away, Logic adds it');
      if (from === undefined) frame = frameOf({ tempo: wish.tempo ?? 120, changes, time: wish.time ?? '4/4', markers: wish.markers ?? [] });
      else {
        if (Object.values(wish).some((one) => one !== undefined)) throw new Error('With `from`, tempo, time signature and markers come from that file. Leave the others out');
        try {
          const song = readMidi(await shelf.midi(from));
          frame = frameIn(song);
          const { bar } = meter(frame.time);
          const pitched = song.tracks.map(({ name, ...track }, i) => ({ ...track, name: name ?? `track ${i + 1}` })).filter(({ channels }) => !channels.includes(10)); // drums, by the standard
          const rub = toldRubs(rubs(pitched), bar, song.flats);
          const notes = song.tracks.reduce((sum, track) => sum + track.notes.length, 0);
          // Notes can ring on after everything else in the file. Who plays or bounces the song has to know.
          left = notes ? ` Its ${notes === 1 ? 'one note stays' : `${notes} notes stay`} out. With ${notes === 1 ? 'it' : 'them'} the song goes to the end of bar ${Math.ceil(frame.rings! / bar)}.${rub && ` ${rub}`}` : '';
        } catch (error) {
          throw new Error(`${quoted(from, 300)} can't be used: ${reasonOf(error)}`);
        }
      }
      file = writeSong(frame);
    } catch (error) {
      return untouched(error);
    }
    await free(name);
    const { tempos: wanted, time, markers } = frame;
    const tempo = round(wanted[0]!.bpm);

    let seen = await ui.front().catch(untouched);
    const why = notNow(seen);
    if (why) throw new Error(`${why}. Nothing was done.`);
    const old = songIn(seen);
    if (old === undefined) throw new Error(`It can't be seen whether a song is open in Logic${seen.title ? `, because the window ${quoted(seen.title, 100)} is in front. The person can close that window` : ''}. Nothing was done.`);
    /** What is different by now, whatever comes next. */
    let closed = '';
    if (old !== null) {
      const { state } = session().transport;
      if (state !== 'stopped') throw new Error(`${state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first'}. Nothing was done.`);
      const before = seen;
      seen = await closeSong(stage, seen, cancelled).catch((error: Error) => {
        if (error instanceof Unsaved && !neverSaved(before)) {
          if (ours.has(before)) throw new Error(`${quoted(old, 100)} has something unsaved, so it stays open. logic_save saves it, and then you can ask again. Nothing was done.`);
          throw new Error(error.message.replace(/Nothing was done\.$/, `If they want it saved, logic_save does that with name: ${quoted(old, 100)}. Nothing was done.`));
        }
        throw new Error(`${error.message}${/Nothing was done\.$/.test(error.message) ? '' : ' No new song was made.'}`); });
      closed = ` ${quoted(old, 100)} is closed. It had nothing unsaved.`;
    }

    let path: string;
    let now: Front;
    try {
      path = await shelf.lay(name, file);
      now = await openFile(stage, path, seen, cancelled);
    } catch (error) {
      const { message } = error as Error;
      if (!closed) throw error;
      throw new Error(/^Unknown: /.test(message) ? `${message}${closed}` : `Only in part:${closed} But no new song was made: ${reasonOf(error)}.`);
    }

    const given = `${tempo} bpm in ${time}`;
    try {
      await save(name, now, cancelled);
    } catch (error) {
      if (!(error instanceof YourTurn)) throw error;
      const gone = await ui.front().then((front) => front.dialog === null, () => false) || await cancel();
      throw new Error(`Only in part: the new song is open in Logic, at ${given}, but it isn't saved: ${error.message}. ${gone ? '' : 'A window may still be open there, and then nothing else works until someone closes it. '}`
        + `The person can save it with File > Save As…, as ${quoted(name, 100)} in ${quoted(folder, 300)}. Don't make it again.${closed}`);
    }
    const song = join(folder, `${name}.logicx`);
    const saved = await until(clock, WRITES_MS, cancelled, () => shelf.read(song, markers.map((marker) => marker.name)));
    if (!saved) throw new Error(`Unknown: the new song is open in Logic, and Save was pressed once, but there is no complete song at ${quoted(song, 300)} yet. It may still come. Look there, and don't make it again.${closed}`);
    ours.add(song);
    await shelf.clear(path).catch(() => {});

    // Logic never tells us a song's tempo. Its file does.
    const arrived = wanted.filter(({ at, bpm }) => saved.tempos?.some((one) => Math.abs(one.at - at) <= 1 && Math.abs(one.bpm - bpm) < 0.01)).length;
    const wrong = [
      saved.tempo !== undefined && Math.abs(saved.tempo - tempo) < 0.01 ? '' : `its tempo is ${saved.tempo ?? 'not to be read'}, and not ${tempo}`,
      wanted.length === 1 || arrived === wanted.length ? '' : saved.tempos ? `only ${arrived} of its ${wanted.length} tempos are there` : "its tempo changes can't be read, so nobody knows whether they are there",
      saved.time === time ? '' : `its time signature is ${saved.time ?? 'not to be read'}, and not ${time}`,
      saved.missing.length ? `it has no marker ${saved.missing.map((marker) => quoted(marker, 100)).join(', ')} that we could find` : '',
    ].filter(Boolean);
    const { tracks, seat, trouble, goes } = await firstChair(cancelled);
    told(wanted.length > 1 ? { ...saved, tempo: undefined } : saved); // no single tempo is right for the song then
    if (wrong.length) throw new Error(`Only in part: the new song is open and saved as ${quoted(song, 300)}, but ${wrong.join('; ')}. The person can correct that in Logic. Don't make it again.${closed}${trouble && ` ${trouble}`}`);

    const all = wanted.map(({ bpm }) => bpm);
    const moves = from === undefined ? changes.length : wanted.length - 1; // a glide is one change, in many steps
    const breathes = moves === 0 ? '' : moves === 1 && changes[0] ? `, going to ${changes[0].tempo} bpm in bar ${changes[0].bar}` : `, with ${moves === 1 ? 'one tempo change' : `${moves} tempo changes`} between ${round(Math.min(...all))} and ${round(Math.max(...all))} bpm`;
    const marks = markers.length === 0 ? 'no markers' : markers.length === 1 ? 'one marker' : `${markers.length} markers`;
    return [
      `Made ${quoted(name, 100)}: an empty song at ${given}${breathes}, ${breathes ? 'and' : 'with'} ${marks}. It is open in Logic and saved as ${quoted(song, 300)}, and that file says the same.`,
      ...(from === undefined ? [] : [`All of that is from ${quoted(from, 300)}.${left}`]),
      tracks?.length ? `Logic has put ${tracks.join(', ')} into it, with one note that nobody can hear. ${trouble || seat} ${goes ? 'Once there is another track, logic_remove_part takes that one away.' : 'The person can delete that track once there are others.'}` : "What tracks Logic has put into it couldn't be read; logic_session shows them.",
      ...(closed ? [closed.trim()] : []),
    ].join('\n');
  };

  return {
    name: 'logic_new_song',
    description: 'Make a new, empty song in Logic with your tempo, time signature and markers, saved under a name of its own: the first call for music that isn\'t meant for the open song. The tempo may change on the way, at once or little by little: say it here, because no tool can change it later. `from` takes all three out of a MIDI file. '
      + 'The open song isn\'t changed. It is closed first, and only if it has nothing unsaved, or else nothing happens. Logic must be stopped.',
    effect: 'edits',
    busy: 'A new song is being made',
    checksItself: true,
    args: {
      name: { type: 'string', description: `The name of the song and of its file in ${folder}. Never one that is there already` },
      from: { type: 'string', description: 'A MIDI file, with its whole path, to take tempos, time signature and markers from instead of saying them here. Its notes stay out: logic_write_part puts notes onto tracks' },
      tempo: { type: 'number', minimum: 5, maximum: 990, description: 'In bpm, in bar 1. 120 if left out' },
      tempoChanges: {
        type: 'array',
        description: 'Other tempos later on: { bar: 9, tempo: 84 } from bar 9 on, or with glide: true little by little, from the change before. To hold 88 and slow down only at the end: { bar: 15, tempo: 88 }, { bar: 17, tempo: 62, glide: true }',
        items: {
          type: 'object',
          properties: { bar: { type: 'integer', minimum: 2 }, tempo: { type: 'number', minimum: 5, maximum: 990 }, glide: { type: 'boolean' } },
          required: ['bar', 'tempo'],
          additionalProperties: false,
        },
      },
      time: { type: 'string', description: 'The time signature, like 6/8. 4/4 if left out' },
      markers: {
        type: 'array',
        description: 'The sections of the song, like { bar: 17, name: "Drop" }',
        items: { type: 'object', properties: { bar: { type: 'integer', minimum: 1 }, name: { type: 'string' } }, required: ['bar', 'name'], additionalProperties: false },
      },
    },
    required: ['name'],
    run,
  };
}

const round = (bpm: number) => Math.round(bpm * 100) / 100;
