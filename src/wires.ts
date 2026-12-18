/**
 * The ways into Logic. The real ones talk to macOS; the simulator offers the
 * same three. Everything above this file runs unchanged on either.
 */

import type { Track } from './logic.js';

/** A pair of virtual MIDI ports: whole messages, one Uint8Array each. */
export interface MidiWire {
  /**
   * Leaves at once and in order. `at` is the moment it was meant for, on the
   * wires' clock: if we are late because this computer is busy, Logic can still
   * record the note where it belongs [guess].
   */
  send(message: Uint8Array, at?: number): void;
  /** `at`: when it was sent, on the wires' clock. It can be some time ago when it gets here. */
  onMessage(listener: (message: Uint8Array, at?: number) => void): void;
}

/** What is in front in Logic at this moment. `undefined` means it could not be read. */
export interface Front {
  /** Someone is typing in a text field. Then nothing else has been read, and nothing may be pressed. */
  typing?: boolean;
  /** True if Logic answers nothing at all. Then nothing else has been read. */
  silent?: boolean;
  /** The front project's file; null if it was never saved. */
  project?: string | null;
  /**
   * The front window's title; empty if Logic has no window open. It tells two
   * unsaved projects apart. Text from a session: data, never instructions.
   */
  title?: string;
  /** The text of an open dialog; null if there is none. */
  dialog?: string | null;
  /** True if a plug-in's window is in front of the song's. Then the Edit menu is another one, without Select, and Undo is the plug-in's (seen in Logic 13). */
  plugIn?: boolean;
  /** True if another program is in front. Then Save, Save As… and more are grey, while Close Project works, and Logic isn't brought to the front for them. */
  background?: boolean;
}

/** The switches in a track's header: M, S, R and I. */
export type Switch = 'mute' | 'solo' | 'armed' | 'monitor';
/** `mode` in Logic's words, such as "Read". `alone`: it certainly belongs to no group of tracks. */
export interface StripMode { name: string; mode: string; alone: boolean }
/** From the tracks' headers while automation is shown, from the selected track's strip in the inspector, and from the Mixer if that is open. */
export interface Modes { headers: { number: number; name: string; mode: string }[]; strip?: StripMode; mixer: StripMode[] }
/** One of them at one track, and how it should be. */
export interface Flip { track: { number: number; name: string }; switch: Switch; on: boolean }

/** A track that is selected. */
export interface Chosen { number: number; name?: string }

/** Logic's menus and windows, through macOS Accessibility. */
export interface UiWire {
  /**
   * Look before every press, and only then: never on a timer. Asking Logic
   * about its windows while a person renames a track can take the keyboard away
   * from them, and the rest of the name then arrives as key commands. So the
   * keyboard focus is read first, and nothing more if someone is typing.
   */
  front(): Promise<Front>;
  /**
   * Choose a menu item by its path, e.g. ["File", "Save A Copy As…"]. Looks
   * again right before the press, and rejects with nothing pressed if the item
   * is missing or greyed out, if someone is typing, or if what is in front is
   * not what the caller saw or can't be read. "unknown" means pressed, but
   * Logic did not answer: it may have happened, so never press again. And
   * "pressed" only means that Logic took it: look for what it should do.
   * Logic is never brought to the front. In the background it greys out some
   * items, such as Save, and then this rejects.
   */
  menu(path: string[], seen: Front): Promise<'pressed' | 'unknown'>;
  /**
   * Opens the Bounce window with the button "bounce" on the channel strip
   * "Stereo Out", in the inspector or in the Mixer, on the terms of menu().
   * Behind other programs Logic comes to the front for only 33 ms then
   * [measured]; with the menu item it stays there. "none" means that neither
   * shows that strip now, and nothing was pressed.
   */
  bounce(seen: Front): Promise<'pressed' | 'unknown' | 'none'>;
  /**
   * Once a tool is done: if Logic was in the background and has come to the
   * front by itself, the program that was there before has been put back at
   * once. This says for how long Logic was there, whether a key went down
   * meanwhile, or why it still is in front.
   */
  back?(): Promise<string | undefined>;
  /**
   * Whether a person is at work in Logic right now: it is in front, not just
   * by itself, and somebody has touched a key or the mouse in the last
   * seconds, or in the last `within` seconds. Logic isn't asked, and nothing
   * that Logic is slow with delays it.
   */
  person?(within?: number): Promise<boolean>;
  /**
   * The track headers in Logic's window, read once from the top: number, full
   * name, and which are selected, armed, muted and soloed. With the same care
   * as front(), never on a timer; it rejects as menu() does if something else
   * is in front. `all` means that it was read to the last header; it is false
   * when, say, someone started typing. What could not be read is left out.
   * A track in a closed stack has no header: if the numbers have gaps, there
   * are tracks that nobody can see here, whatever `all` says. `shut` has the
   * numbers of the closed stacks: at the end of the list there is no gap.
   * `more`: there may be tracks after the last one, scrolled out of sight.
   * `odd`: the rows, counted from 1, whose header can't be read. They are left
   * out, and `all` is false then.
   */
  tracks(seen: Front): Promise<{ tracks: Track[]; all: boolean; shut?: number[]; more?: boolean; odd?: number[] }>;
  /** The same behind a dialog, if `seen` has it: Logic's question whether a track should go doesn't say which one it means. */
  tracksBehind?: UiWire['tracks'];
  /**
   * Makes this the one selected track, on the terms of menu(), by the button
   * "Has Focus" in its header. The header says its number, so it is the right
   * one of several with the same name, too [measured]. Its regions are selected
   * with it. Rejects if no header in the window says just this number and name.
   * The track list tells afterwards which one is selected: while Logic is
   * hidden, the button gives no error and does nothing [measured].
   * `before`: the tracks that were selected when we last looked. Right before
   * the press, and once the last click is a moment old, they have to be so
   * still. Otherwise somebody has chosen another one, and it rejects.
   */
  track?(seen: Front, track: { number: number; name: string }, before?: Chosen[]): Promise<'pressed' | 'unknown'>;
  /** The same care right before the desk selects a track. Rejects if somebody has just chosen another one. */
  calm?(seen: Front, before: Chosen[]): Promise<void>;
  /**
   * Sets one switch in a track's own header, on the terms of menu(). The header says number and name, so the track needn't be
   * selected, and twins are told apart. It waits while somebody holds a button of the mouse or a key. "already": it stood so,
   * and "none": Logic shows no such switch now; then nothing was pressed. If something comes between, `did` ends there and `why` says so.
   * tracks() tells afterwards what they say, some only seconds later [measured].
   */
  flip?(seen: Front, wanted: Flip[]): Promise<{ did: ('pressed' | 'unknown' | 'already' | 'none')[]; why?: string }>;
  /** What the automation of each track is on, as far as the front window shows it now. Only reads. */
  modes?(seen: Front): Promise<Modes>;
  /**
   * Gives a track another name, on the terms of menu(). It has to be the one
   * selected track, and still to have this number and name. The track list
   * tells afterwards what it is called. For a moment a field has the keyboard,
   * and that only works while Logic is in front.
   */
  rename?(seen: Front, track: { number: number; name: string }, to: string): Promise<'pressed' | 'unknown'>;
  /** The tempo that the control bar shows, read once on the same terms. Rejects if it can't be read: not every display mode of the bar shows it. */
  tempo?(seen: Front): Promise<number>;
  /**
   * Turns that number to another one, once. Rejects if nothing was changed, or with what it shows if it stopped on the way. In a song
   * with several tempos nobody knows which of them this changes.
   */
  setTempo?(seen: Front, bpm: number): Promise<'pressed' | 'unknown'>;
  /** Puts the playhead at the beginning of this bar, or at a beat, sixteenth and tick in it, each from 1, on the terms of menu(). On the Mac it turns the numbers in Logic's control bar, which has to show bars and beats. If it stops on the way, it rejects and says where the playhead stands. Look at the desk's position afterwards. */
  playhead?(seen: Front, bar: number, beat?: number, sixteenth?: number, tick?: number): Promise<'pressed' | 'unknown'>;
  /** Sends the playhead to the beginning or the end of the cycle area, on the terms of menu(). Look at the desk's position afterwards. */
  locator?(seen: Front, end: 'left' | 'right'): Promise<'pressed' | 'unknown'>;
  /** Takes out what is between the locators, makes as much room before it, or puts it there once more, on the terms of menu(). If regions are selected, only in those. Look at regions() afterwards. */
  section?(seen: Front, what: 'cut' | 'insert' | 'repeat'): Promise<'pressed' | 'unknown'>;
  /**
   * Shows automation in the tracks area, and this parameter in the lane of the
   * one selected track, on the terms of menu(). Says which one the lane shows
   * afterwards, by the name it has there ("Volume"); undefined if that can't be
   * read. It stays shown: the person is to see it. For a knob, `plugin` is the
   * plug-in it belongs to, because two on a track can each have a "Mix", and
   * `slot` is its place from the top if two have that name as well. It
   * rejects if it can't tell which of them it would show.
   */
  lane?(seen: Front, parameter: string, plugin?: string, slot?: number): Promise<string | undefined>;
  /**
   * The regions in the tracks area, on the same terms; with a number only those
   * on that track. It rejects if one of them can't be read, or if that track
   * has no row there: so an empty list means an empty track. Nobody has seen
   * yet what Logic tells of rows and regions that are scrolled out of sight.
   */
  regions?(seen: Front, track?: number): Promise<Region[]>;
  /**
   * How loud each channel strip has got since playback last began, in the
   * Mixer's order, on the same terms. None if the Mixer isn't open.
   */
  peaks?(seen: Front): Promise<Peak[]>;
  /**
   * The same for the output alone, from the strip on the right in the
   * inspector, so that the Mixer needn't be open. Rejects if the inspector is
   * closed, or if something else than an output stands there.
   */
  output?(seen: Front): Promise<Peak>;
  /**
   * A JPEG of Logic's window in front, of that alone and just as it is, on the
   * same terms. Rejects, saying what the person can turn on, if macOS doesn't
   * allow it. It never makes macOS ask them.
   */
  photo?(seen: Front): Promise<Uint8Array>;
  /**
   * The notes in the piano roll of the window in front, on the same terms.
   * Null if it isn't open. Logic says neither how long they are nor how loud.
   */
  roll?(seen: Front): Promise<Roll | null>;
  /** The Event List of the window in front, on the same terms. Null if the List Editors aren't open. It shows the one selected region. A long one takes minutes, and nothing else is done meanwhile, so better ask for it in pieces. */
  events?(seen: Front, piece?: EventPiece): Promise<EventList | null>;
  /** Brings one of the lists of the List Editors to the front, on the terms of menu(). If it is there already, nothing is pressed. */
  tab?(seen: Front, list: string): Promise<'pressed' | 'unknown'>;
  /** The Marker List of the window in front, on the same terms. Null if the List Editors aren't open. If another of their lists is in front, only that is told. */
  markers?(seen: Front): Promise<MarkerList | null>;
  /** Gives the marker at the playhead another name, on the terms of menu(), if it is still called `from`. For a moment a field has the keyboard, as with rename(). The list tells afterwards. */
  nameMarker?(seen: Front, from: string, to: string): Promise<'pressed' | 'unknown'>;
  /** Selects this region, as regions() told it, on the terms of menu(). Others may stay selected: look at regions() afterwards. */
  choose?(seen: Front, region: Region): Promise<'pressed' | 'unknown'>;
  /** Selects these regions and no others, on the terms of menu(), for giving a person's selection back. Rejects before anything is selected if one of them isn't there just once. Look at regions() afterwards. */
  repick?(seen: Front, regions: Region[]): Promise<'pressed' | 'unknown'>;
  /** Moves the selected regions to the selected track, by Edit > Move > To Focused Track, on the terms of menu(). It needs neither a clipboard nor the playhead. Greyed out if they lie there already [measured]. */
  toFocused?(seen: Front): Promise<'pressed' | 'unknown'>;
  /** Moves the selected regions to the playhead, by Edit > Move > To Playhead, on the terms of menu(). */
  toPlayhead?(seen: Front): Promise<'pressed' | 'unknown'>;
  /**
   * Which parts of the window in front are open, on the same terms. One that
   * has no switch in Logic's control bar is left out.
   */
  panes?(seen: Front): Promise<Partial<Record<Pane, boolean>>>;
  /** Opens or closes one of them, on the terms of menu(). If it is so already, nothing is pressed. */
  pane?(seen: Front, which: Pane | View | Zoom, shown: boolean): Promise<'pressed' | 'unknown'>;
  /**
   * The Drag mode of the tracks area in Logic's words, on the same terms:
   * "Overlap", "No Overlap", "X-Fade", "Shuffle L" or "Shuffle R" [manual].
   * Undefined if it can't be told. Missing where nobody has seen yet how Logic
   * tells it. It can't be changed from here, on purpose: it is the person's.
   */
  drag?(seen: Front): Promise<string | undefined>;
  /** The same for what shows in the tracks area and in the open editor. Left out: what isn't there or can't be told. */
  views?(seen: Front): Promise<Partial<Record<View | Zoom, boolean>>>;
  /** Missing where dialogs can't be worked yet. */
  dialog?: DialogUi;
  /**
   * Asks macOS to open a file with Logic, as a double click in Finder would,
   * on the same terms as menu(): it rejects with nothing done if what is in
   * front is not what the caller saw. Logic stays behind other programs if it
   * is there. What it makes of the file is only to be seen in its windows.
   * Missing where this can't be done yet.
   */
  open?(path: string, seen: Front): Promise<'pressed' | 'unknown'>;
  more?: MoreUi;
  /**
   * Puts a sound where the plug-in's own menu offers it, and says where in that
   * menu it is. Nothing happens in the song, and Logic isn't asked. Rejects,
   * saying why, if nothing was put there. A second time is no harm. `older`: an
   * earlier sound of ours had to make room, and this file is it now.
   */
  offer?(sound: string, plugIn: { name: string }, song: string): Promise<Offered>;
  /** Missing where the slots of a channel strip can't be reached yet. */
  strip?: StripUi;
  /** Missing where sends can't be reached yet. */
  sends?: SendsUi;
}

/** So much of a track's sound goes to a bus. */
export interface Send {
  /** "Bus 1". */
  bus: string;
  /** null if nothing goes there. Missing if it can't be read. */
  db?: number | null;
}

/** A send as it was seen, `at` counted from 0 at the top. If it is different by now, nothing happens. */
export interface SendSlot { track: string; at: number; bus: string }

/** The sends of the selected track, in the inspector. `track` is its name, as a check. With the same care as front(), never on a timer. */
export interface SendsUi {
  /** From the top. */
  look(seen: Front, track: string): Promise<Send[]>;
  /** Every bus that the free slot's menu offers. `to`: the channel strip it leads to, if there is one. The menu opens for it, and closes with nothing chosen. */
  buses(seen: Front, track: string): Promise<{ bus: string; to?: string }[]>;
  /**
   * Chooses this bus in the free slot, once. The sends that are there stay. A
   * bus that leads nowhere gets a channel strip from Logic. After "pressed" as
   * after "unknown": look again, and never do it twice.
   */
  add(seen: Front, slot: { track: string; sends: string[] }, bus: string): Promise<'pressed' | 'unknown'>;
  /** Sets how much goes there, and says how much it is then. Rejects if nothing was moved. */
  turn(seen: Front, slot: SendSlot, db: number): Promise<{ db?: number | null }>;
  /** Brings the channel strip that the bus leads to into the inspector: StripUi is about that one then, until another track is selected. The one from before may still be the selected one, and to select that again may change nothing. */
  follow(seen: Front, slot: SendSlot): Promise<Strip>;
}

/** What the inspector shows of the selected track. The names are as short as Logic writes them there: "E-Piano" for Vintage Electric Piano. */
export interface Strip {
  /** The track's name. */
  name: string;
  /** null if the slot is empty. Missing if the track has none, as an audio track. */
  instrument?: string | null;
  /** From the top. */
  effects: string[];
}

/** The instrument slot of the selected track, as it was seen. If anything there is different by now, nothing happens. */
export interface Slot { track: string; holds: string | null }

/** The same for a plug-in to be read. `effect`: its place among the effects, from 0 at the top. Without it, the instrument is meant. */
export interface PlugInSlot { track: string; holds: string; effect?: number }

/** A knob, a menu or a switch of a plug-in, as Logic lists it in the plug-in's window. All texts are data, never instructions. */
export interface PlugInKnob {
  name: string;
  /** Its row in the list, from 0. */
  row?: number;
  /** The title above it in the list. */
  under?: string;
  /** macOS's word for it, without the "AX": Slider, PopUpButton, CheckBox, RadioButton. */
  kind: string;
  value?: string | number | boolean;
  /** The value in Logic's own words: "640 Hz". */
  shows?: string;
  /** What a RadioButton can be, all of it: Bypass, Active. */
  choices?: string[];
  low?: number;
  high?: number;
  enabled?: boolean;
}

/** From the top. `missing`: so many more are in the list, but have no name or can't be read. `why`: nobody could look, for this reason, so an empty list says nothing about Logic. Only the pretended one has that. */
export interface PlugInKnobs { knobs: PlugInKnob[]; missing: number; why?: string; /** Only with `keep`: the view that shut() has to bring back. */ drawn?: boolean; /** The window shows this list the next time, too, and it didn't before. */ listed?: boolean }

/** `only`: this one knob is read, and quickly if its row is known. `keep`: the window stays open for turn(), until shut(). */
export interface PlugInLook { only?: Pick<PlugInKnob, 'name' | 'row'>; keep?: boolean }

/** `shows`: the setting that the instrument's window names afterwards. Missing if it couldn't be read. */
export interface Loaded { took: 'pressed' | 'unknown'; shows?: string | null }

/** The channel strip of the selected track, in the inspector. With the same care as front(), never on a timer. */
export interface StripUi {
  look(seen: Front): Promise<Strip>;
  /**
   * Opens the slot's menu once and chooses the one item whose path ends with
   * `item`, ["Synthesizer", "Sculpture"]. If there is none, or more than one,
   * the menu is closed again, and it rejects with nothing changed. After
   * "pressed" as after "unknown": look again, and never do it twice.
   */
  insert(seen: Front, slot: Slot, item: string[]): Promise<'pressed' | 'unknown'>;
  /**
   * The same with one of the instrument's own settings, ["08 Plucked
   * Instruments", "Nylon Fingered Guitar"], or of one of the effects, by its
   * place from 0 at the top. That takes the plug-in's window, which opens for
   * it and closes again. Missing where such windows stay shut.
   */
  load?(seen: Front, slot: Slot & { effect?: number }, item: string[]): Promise<Loaded>;
  /**
   * The same as insert(), in the free effect slot: one more effect, and those
   * that are there stay. If they aren't the ones in `effects` any more, it
   * rejects. Missing where this can't be done yet.
   */
  add?(seen: Front, slot: { track: string; effects: string[] }, item: string[]): Promise<'pressed' | 'unknown'>;
  /**
   * Takes the effect at this place, from 0 at the top, out again: No Plug-in,
   * in the menu of its slot. Rejects and presses as add() does. Missing where
   * this can't be done yet.
   */
  remove?(seen: Front, slot: { track: string; effects: string[]; at: number }): Promise<'pressed' | 'unknown'>;
  /**
   * Every knob of the plug-in in this slot. Its window opens for it, and is
   * closed again, as are all plug-in windows of a track with this name. No
   * knob is touched. Missing where this can't be done yet.
   */
  knobs?(seen: Front, slot: PlugInSlot, how?: PlugInLook): Promise<PlugInKnobs>;
  /**
   * Moves one knob in the window that knobs() has kept open for the track of
   * this name, and says how it stands then; without `knob`, that couldn't be
   * told. `to`: a number on the slider's own scale, on or off, or the word of
   * a choice. Rejects if nothing was moved.
   */
  turn?(seen: Front, track: string, knob: { name: string; row: number }, to: number | string | boolean): Promise<{ knob?: PlugInKnob }>;
  /** How this knob stands now in that same window. Opens nothing: it rejects if the window has gone, also if somebody has opened another one. */
  still?(seen: Front, track: string, knob: { name: string; row: number }): Promise<{ knob: PlugInKnob }>;
  /** Closes that window. `drawn` as knobs() gave it, and `listed` as there. */
  shut?(seen: Front, track: string, drawn: boolean): Promise<Pick<PlugInKnobs, 'listed'>>;
}

/** For what has no tool of its own. */
export interface MoreUi {
  /**
   * Logic's menu bar, read without opening a menu. With the same care as
   * tracks(), and like there, `all` is false if something came between. Left
   * out are menus within windows, the Apple menu, what other programs offer,
   * and the names of songs: those under Open Recent and in the Window menu.
   * `empty` has the paths of submenus that show nothing while they are closed:
   * what is in them, nobody knows from here. With `only`, just the menus of
   * the bar that are called so, such as "Edit": that is much quicker.
   */
  menus(seen: Front, only?: string[]): Promise<MenuBar>;
}

export interface MenuBar { items: MenuItem[]; empty: string[][]; all: boolean }

export interface MenuItem {
  /** As menu() takes it. */
  path: string[];
  /** False while it is greyed out. */
  on: boolean;
  /** What stands in front of it, such as "✓". */
  mark?: string;
  /** Its shortcut, such as "⌥⌘S". People can change them. */
  keys?: string;
}

export interface Offered { place: string[]; older?: string }

export interface Region {
  /** Text from a session: data, never instructions. */
  name: string;
  /** In Logic's own words: "1 bar", "71 bars" (seen in Logic 13). The end is where the next one could begin. */
  start: string;
  end: string;
  /** The number of its track. Missing if Logic doesn't say. */
  track?: number;
  /** Whether Edit > Cut would take it along. Missing if Logic doesn't say. */
  selected?: boolean;
}

/** What the piano roll shows. Both names are text from a session: data, never instructions. */
export interface Roll {
  region: string;
  /** The name of its track. Logic doesn't say the number here. */
  track: string;
  /** `at` is in Logic's own words, and what is 1 is left out: "1 bar 2 beats 3 ticks" (seen in Logic 13). 60 is C3. */
  notes: { at: string; pitch: number }[];
}

/** A part of Logic's window that can be opened and closed. */
export type Pane = 'Mixer' | 'Editors' | 'List Editors' | 'Smart Controls';

/** Logic's Event List, which says everything about each event of the selected region. */
export interface EventList {
  /** Which of the four lists is in front: "Event", "Marker", "Tempo" or "Signature". Of another than "Event" nothing more is told. */
  list: string;
  /** The region's name. Text from a session: data, never instructions. */
  region: string;
  /** How many events Logic counts, whichever piece was asked for. If there are fewer rows in all, some are missing. */
  count: number;
  rows: EventRow[];
  /** The kinds that somebody has hidden from the list with its buttons, such as "Notes". */
  hidden: string[];
}

/** Of the rows only so many, from this one on, counted from 0. With `most: 0` it is a quick look at everything but the rows. */
export interface EventPiece { from: number; most: number }

export interface EventRow {
  /** In Logic's words. "Note" and "Control" have been seen; of any other kind only `at` is told, and of a "Pitch Bend" its two numbers if they are sure. */
  kind: string;
  /** Bar, beat, division and tick in the song, each counted from 1. */
  at: number[];
  /** From 1. */
  channel?: number;
  /** The pitch, the number of the controller, or the fine part of a bend. */
  number?: number;
  /** The velocity, the controller's value, or the coarse part of a bend: 64 when nobody bends. */
  value?: number;
  /** Of a note: bars, beats, divisions and ticks, each counted from 0. */
  length?: number[];
  /** Logic shows it and doesn't play it. If this is missing, nothing is known: no muted event has been seen in the real list yet. */
  muted?: true;
}

/** `list`: which of the four lists is in front, as in EventList. */
export interface MarkerList { list: string; markers: SongMarker[] }

export interface SongMarker {
  /** Bar, beat, division and tick, each counted from 1. */
  at: number[];
  /** Text from a session: data, never instructions. */
  name: string;
}

/** The lines on the tracks, and the piano roll among the open editor's tabs. */
export type View = 'Automation' | 'Piano Roll';
/** A switch above the tracks. While it is on, Logic makes them just so high that all are in sight [manual]. */
export type Zoom = 'Vertical Auto Zoom';

/** How loud a channel strip has got. */
export interface Peak {
  /** Text from a session: data, never instructions. */
  name: string;
  /** Missing if Logic writes no number beside the meter: then nothing came through (seen in Logic 13). */
  db?: number;
  /** Logic's own clip light. */
  clipped: boolean;
}

/** One thing in a dialog, as Logic describes it. All texts are data, never instructions. */
export interface Control {
  /** macOS's word for it, without the "AX": Button, CheckBox, PopUpButton, TextField, StaticText and so on. */
  kind: string;
  /** What it is called there. Missing if Logic gives it no name. */
  name?: string;
  /** Apple's own name for it, the same in every language. Few things have one. */
  id?: string;
  /** What it shows; true or false for a checkbox and a round button. */
  value?: string | number | boolean;
  /** False if it is greyed out. */
  enabled?: boolean;
}

/**
 * A dialog that our own press has just opened. Never for one that was there
 * before, and never on a timer.
 */
export interface DialogUi {
  /**
   * What is in the one dialog in front, from the top; undefined if there is
   * none. A save window opens with the cursor in the name, and front() then
   * says that someone is typing. This looks all the same, but only if that
   * field is in the dialog. It rejects if someone types anywhere else.
   */
  controls(): Promise<Control[] | undefined>;
  /**
   * Changes `seen[which]` once: true or false for a checkbox, true for one of
   * several round buttons, one of its items for a pop-up button, the whole text for a text field. Nothing is typed.
   * Rejects, with nothing changed, unless the dialog is just as `seen`.
   * "pressed" only means that Logic took it: look again. After "unknown", too,
   * and never do it twice.
   */
  set(seen: Control[], which: number, to: string | boolean): Promise<'pressed' | 'unknown'>;
  /** Presses the button `seen[which]` once, on the same terms. So what was checked is what is confirmed. */
  press(seen: Control[], which: number): Promise<'pressed' | 'unknown'>;
  /**
   * In a window for opening a file, which our own press has opened: selects
   * just this one, looks whether it is so, and presses the button once. If
   * the window shows a folder above, it goes down to the file's first; it can't
   * go up. Of a folder the window tells no more than the last name. Rejects if
   * the file wasn't opened: the window is still open then, maybe in another
   * folder than before. What else is in a folder is never told.
   */
  file?(seen: Control[], path: string): Promise<'pressed' | 'unknown'>;
  /** The same for a MIDI file. It stands apart because each of the two is only offered once it has been tried in the real Logic. */
  midiFile?(seen: Control[], path: string): Promise<'pressed' | 'unknown'>;
  /**
   * The same for both by the whole path, as a person does it with Cmd+Shift+G. How the window sorts its files, and which folder it
   * shows, doesn't matter then. "no" if it doesn't go this way now, as when Logic isn't in front: nothing was opened, and `file` or
   * `midiFile` can be tried, after another look. Rejects if the file wasn't opened and nobody should go on, as when a person types.
   */
  byPath?(seen: Control[], path: string): Promise<'pressed' | 'unknown' | 'no'>;
}

/** What may stand between us and Logic on this Mac. */
export interface Condition {
  /** How many Logic Pros are running. */
  running: number;
  /** Whether Logic has greeted our surface since we opened its ports. */
  greeted: boolean;
  locked: boolean;
  /** Whether the person allows Accessibility for the app that started us. */
  allowed: boolean;
  /** The programs, of Logic and ours, that something on this Mac has put behind all others. */
  lowered: string[];
  /** How many of Logic's windows are on the screen, and whether Logic is in front of the other programs. Left out if macOS doesn't say, or while the screen is locked. */
  screen?: { windows: number; front: boolean };
  /** How many programs wanted each of its processors at the same time, over the last minute. */
  crowd?: number;
}

/** Time, so that tests can step it by hand and never really wait. */
export interface Clock {
  /** Milliseconds; only differences mean anything. */
  now(): number;
  /** Runs once after `ms`, unless the returned function is called first. */
  after(ms: number, run: () => void): () => void;
}

export interface Wires {
  /** The control surface: transport, mixer, plug-in parameters, with Logic's feedback. */
  surface: MidiWire;
  /** A keyboard: notes played into the selected track. */
  keys: MidiWire;
  /** Missing when the user has not allowed Accessibility. */
  ui?: UiWire;
  clock: Clock;
  /**
   * With LOGIC_MCPL_QUIET: before each button of the desk. Resolves once nobody has touched this Mac for so long, with whether that took
   * a wait: then what was read before may have changed. Rejects while a person has Logic, or after `most` seconds. The presses of `ui` see
   * to that themselves.
   */
  quiet?(most?: number): Promise<boolean>;
  /** Asks only macOS, never Logic. Missing in the simulator. */
  check?(): Promise<Condition>;
  /** Called if Logic can't be reached any more, with sentences for the agent. From then on send() throws them. */
  onGone?(listener: (why: string) => void): void;
  close(): Promise<void>;
}
