/**
 * A small simulated Logic behind the same wires as the real one, for tests.
 *
 * Every behaviour carries where it comes from:
 *   [manual]    the Logic Control manual (Emagic, version 2) or Apple's Logic guide
 *   [measured]  seen in Logic 12.3 by the logic-pro-mcp project
 *   [guess]     nobody has told us; to be replaced when our own check has seen it
 * Where we had to guess, we took what makes life harder for the code under test.
 *
 * It says nothing about whether the real Logic does any of this. It can only
 * catch us contradicting what we already know.
 */

import { basename } from 'node:path';
import { GIVEN } from '../instruments.js';
import type { Track } from '../logic.js';
import { STILL } from '../still.js';
import type { Chosen, Control, DialogUi, Front, MenuBar, MenuItem, Pane, Peak, Send, Wires } from '../wires.js';
import { laneOf, SimAutomation, type SimKnob } from './automation.js';
import { SimBounce } from './bounce.js';
import { SimImport, TEMPO } from './import.js';
import { readMidi, type HeldMidi } from './midi.js';
import { HandClock } from './clock.js';
import { changes, greeting, type Face, type Part } from './face.js';
import { SimList, listWires } from './list.js';
import type { SimRegion } from './list.js';
import { SimSends } from './sends.js';
import { SimSlots } from './slots.js';
import { onwards, secondsAt, tempoAt } from '../tempos.js';
import type { Tempo } from '../tempos.js';
import { SimSongs } from './songs.js';
import type { SimSong } from './songs.js';
import { plain, squeeze } from './squeeze.js';

const QUARTER = 960; // Logic's ticks
const BEHIND = "while Logic is in the background, and it isn't brought to the front for that";

export interface SimNote {
  /** Ticks from bar 1. */
  at: number;
  length: number;
  pitch: number;
  velocity: number;
}

export interface Strip {
  name: string;
  kind: 'instrument' | 'audio' | 'external' | 'aux' | 'stereo-out' | 'master';
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  monitor: boolean;
  /** What its automation is on; "Read" if nothing is said. */
  mode?: string;
  /** It belongs to a group of tracks. */
  grouped?: boolean;
  /** In a closed stack, or hidden: no header in the window, and the numbers go on as if there were one. [guess] */
  noHeader: boolean;
  notes: SimNote[];
  /** What its instrument slot says; null if it is empty, undefined if it has none. */
  instrument?: string | null;
  setting?: string;
  /** Its name is still the one that Logic gave it. A setting then brings another [measured]. */
  unnamed?: boolean;
  effects: string[];
  sends?: Send[];
  /** The bus that an aux gets its sound from. */
  input?: string;
  /** Of its instrument and its effects. Only those that a test needs. */
  knobs?: SimKnob[];
  /** Controllers and bends that were recorded, in the order they came. That they are kept as notes are is a [guess]. */
  controls: { at: number; bytes: number[] }[];
  /** The track whose strip this one uses, too. Logic gives all tracks "GM Device 1" one strip [measured: nine tracks, and eight strips before the outputs]. */
  shares?: Strip | undefined;
  /** What lies on it, if that isn't one region with all of its notes. */
  regions?: SimRegion[];
  /** How loud it gets in which bar, with its fader at 0, besides its notes. The output has its own. */
  sounds: { bar: number; db: number }[];
}

/** A region with notes. Where it ends is counted in bars of the song. */
export interface Score { name: string; bar: number; bars: number; on: Strip; held?: HeldMidi; laid?: object[] }

export interface SimOptions {
  /** Tracks from the top. A bare name is a software instrument. */
  tracks?: (string | (Partial<Strip> & { name: string }))[];
  /**
   * What Logic calls each new software instrument track. Without it: "Inst 1", "Inst 2" and so on, which tests can tell apart. Logic 13.0.1
   * calls one "Deluxe Classic", after the setting of the instrument that comes with it [measured]; that the next is called the same is a [guess].
   */
  newInstrument?: string;
  tempo?: number;
  /** What the third number of the time display counts in, 16 for sixteenths. A person can change it in the LCD [manual]. */
  division?: number;
  beatsPerBar?: number;
  /** Bars of count-in before a recording. One is a [guess] at Logic's own setting. */
  countIn?: number;
  /** The strip under the first fader when the surface is greeted, from 0. The recorded greeting began at the ninth strip, not the first [measured]. */
  firstStrip?: number;
  /** False: its clock is blank until something moves, as in the recorded greeting of 12.3. With a song open 13.0.1 shows the place from the start [measured three times]. */
  showsPlace?: boolean;
  /** How long Logic takes to answer, and how much later the second half of the answer comes. [guess] */
  answerMs?: number;
  apartMs?: number;
  /** False where the helper on the Mac can't bring files in. Then parts are played live. */
  files?: boolean;
}

/** What becomes of a message on its way. `late`: so many ms, and whatever comes after it waits too, because a MIDI port keeps the order. */
export type Fate = 'arrives' | 'lost' | 'twice' | { late: number };

const strip = (from: Partial<Strip> & { name: string }): Strip => ({
  kind: 'instrument', volumeDb: 0, pan: 0, mute: false, solo: false, armed: false, monitor: false, noHeader: false, notes: [], controls: [], effects: [], sounds: [],
  ...(from.kind ?? 'instrument') === 'instrument' && { instrument: GIVEN }, ...from,
});

export class SimLogic {
  readonly clock = new HandClock();
  readonly wires: Wires;

  // The song. A test may change anything here as a person would in Logic's
  // window, and then calls show().
  readonly tracks: Strip[];
  readonly stereoOut = strip({ name: 'Stereo Out', kind: 'stereo-out' });
  readonly master = strip({ name: 'Master', kind: 'master' });
  private picked!: Strip;
  /**
   * What the inspector shows, if that isn't the selected track: a strip without a track, selected in the Mixer. With the
   * Stereo Out the track stays selected then [measured elsewhere]. That it does with an aux, too, is a [guess].
   */
  inspected?: Strip;
  /** The other guess: an aux that is selected in the Mixer takes the selection away from the track. */
  auxTakesOver = false;
  /** So many ms after a track is selected, the inspector still shows what it did before. */
  inspectorLate = 0;
  /** All tempos of the song. */
  private tempos: Tempo[] = [];
  private readonly division: number;
  click = false;
  /** In ticks. Bars 1 to 4 are a [guess] at a new song's own setting. */
  cycle = { on: false, from: 0, to: 16 * QUARTER };
  /** The desk's buttons that are held down. */
  private readonly down = new Set<number>();
  /** Which half of an answer comes first. Nobody has measured it, so a test should try both. */
  drawsFirst: Part = 'display';
  front: Front = { typing: false, project: null, title: 'Untitled - Tracks', dialog: null };
  /**
   * The gremlin: asked about every message between the surface and Logic. Nobody has seen macOS
   * lose, double or hold up a message between two programs, so this shows what
   * we survive, not what to expect.
   */
  gremlin?: (message: Uint8Array, to: 'surface' | 'logic') => Fate;

  /** Its bounce windows. */
  readonly bounce: SimBounce;
  /** The regions, and the List Editors that show what is in one. */
  readonly regions: SimList;
  /** Its import window for audio files. */
  readonly imports: SimImport;
  /** The audio that was brought in. */
  readonly audio: { name: string; bar: number; bars: number; on: Strip }[] = [];
  /** The regions with notes that were brought in, or that a test puts there. */
  scores: Score[] = [];
  /** What was cut last. */
  private cutOut: Score[] = [];
  /** Regions that stay selected beside the new one after an import. */
  alsoPicked: Score[] = [];
  /** What Logic asks before it moves a region, as it does if there is automation on its track and its setting for that is "Ask". The buttons are a [guess]. */
  asks?: { text: string; buttons: string[] };
  /** The Drag mode above the tracks. What the others than Overlap do to regions with notes, Apple's guide says of dragging and deleting; that Paste counts as dragging is a [guess]. */
  drag = 'Overlap';
  /** Where a MIDI file goes: onto a track that Logic makes for it [measured], or onto the selected one, which nobody has seen. */
  midiGoes: 'a track of its own' | 'the selected track' = 'a track of its own';
  /** From the beginning of the song on. */
  markers: SimSong['markers'] = [];
  /** How it opens, saves and closes songs. With an empty title in `front`, none is open. */
  readonly songs: SimSongs;

  /** The slot of its instrument. */
  readonly slots: SimSlots;
  readonly sends: SimSends;
  /** Its automation lines. */
  readonly automation = new SimAutomation<Strip>((db) => toFader(db), (height) => toDb(height));

  /**
   * The part of the window with the tracks, in points: how high it is, how high each track is, and how far down it is scrolled. There is
   * room for all tracks unless a test makes it lower. A real one was 916 high, with 113 for each track [measured].
   * `fills`: Vertical Auto Zoom is on, and all share the room, but none gets lower than `least` [guess]. Undefined: nobody can tell.
   */
  readonly sight: { height: number; row: number; from: number; fills?: boolean; least: number } = { height: Infinity, row: 113, from: 0, fills: false, least: 20 };

  /** A person starts typing once this many tracks have been read from the list. */
  typingAfter = Infinity;

  /** Menu items that are greyed out, such as "File > Save". */
  readonly grey = new Set<string>();

  /** Another program is in front. Then Logic greys out what saves [measured]. */
  behind = false;
  /** Logic has come to the front by itself, and the other program doesn't come back. */
  stays = false;
  /** What was written into the song as automation because it was changed while Logic played. Nothing of ours ever should be. */
  readonly taken: string[] = [];
  /** Logic is in front, and a person has their hand on the mouse. */
  person = false;
  private touchedAt = -Infinity;
  /** A person touches the mouse or a key in Logic now. */
  readonly touch = () => { this.touchedAt = this.clock.now(); };

  /** macOS doesn't bring its windows for files. As soon as Logic needs one it stands still, until this is false again [measured with the one for a name]. */
  withoutPanels = false;

  /** Whether the inspector shows the strip Stereo Out. With some tracks selected it shows a bus there. */
  outputInSight = true;
  /** Which parts of the window are open. Only one of them at a time [guess]. */
  readonly panes: Record<Pane, boolean> = { Mixer: false, Editors: false, 'List Editors': false, 'Smart Controls': false };
  /** What the editor shows if a track with notes is selected. */
  tab: 'Piano Roll' | 'Score' = 'Piano Roll';

  private bar: number;
  private readonly countIn: number;
  private readonly answerMs: number;
  private readonly apartMs: number;

  private running: 'stopped' | 'playing' | 'recording' = 'stopped';
  private place = 0; // ticks, where we stand or where we set off
  private since = 0; // when we set off
  private recordFrom = 0;
  private ticking?: () => void;
  private readonly peaks = new Map<Strip, number>();
  /** Strips whose clip light is on from before, whatever their peak says now. Whether Logic leaves it on when it begins to play, nobody has seen. */
  readonly stillLit = new Set<Strip>();
  private held = new Map<number, { at: number; velocity: number; onto: Strip[] }>();

  // The surface.
  private listeners: ((message: Uint8Array) => void)[] = [];
  private sent?: Face;
  private answering = new Set<Part>();
  private dialog?: { buttons: string[]; kind: string; then?: (button: string) => void; fields: Control[] };
  /** Where the tempo in the control bar stops, whatever it is turned to. */
  turnsTo?: number;
  /** What a pop-up in that dialog offers, by its name. */
  readonly offers = new Map<string, string[]>();
  tempoTrack = false;
  /** The Edit menu says only "Undo", and not what. When Logic does that, nobody knows; it does it often [measured]. */
  vague = false;
  /** A plug-in's window is in front. Then the Edit menu is short [measured]. */
  plugInFront = false;
  /**
   * What Undo in the Edit menu would take back, the last one at the end. An import, "Import", and a paste, "Paste", are steps of their
   * own [measured]. That a cut is one, too, and what each of them brings back, are each a [guess]. New tracks and takes aren't in here yet.
   */
  private steps: { name: string; back(): void }[] = [];
  /** Menu items that do nothing although they were pressed, by their path. With "rename", a new name doesn't come either. With "Has Focus" the headers select no track, as while Logic is hidden [measured]. */
  readonly deaf = new Set<string>();
  /** How long a switch in a track's header takes to show what was pressed. Input monitoring took longer than 600 ms, and some seconds at most [measured]. */
  flipMs = 100;
  private closed = false;
  private gone = false;
  private onTheWay = { surface: { count: 0, last: 0 }, logic: { count: 0, last: 0 } }; // messages held up, and when the last of them arrives
  private first = 0; // the strip under the first fader
  private touched = new Set<number>();
  private blinkOn = false;
  private blinking = false;
  private timeShown: boolean;
  private beats = true;
  private message?: { from: number; upper: string; lower: string; forget: () => void };

  private readonly newInstrument?: string;

  constructor(options: SimOptions = {}) {
    this.newInstrument = options.newInstrument;
    this.tracks = (options.tracks ?? []).map((track) => strip(typeof track === 'string' ? { name: track } : track));
    this.selected = this.tracks[0] ?? this.stereoOut;
    this.tempo = options.tempo ?? 120;
    this.division = options.division ?? 16;
    this.bar = (options.beatsPerBar ?? 4) * QUARTER;
    this.countIn = options.countIn ?? 1;
    this.answerMs = options.answerMs ?? 30;
    this.apartMs = options.apartMs ?? 20;
    this.first = options.firstStrip ?? 0;
    this.timeShown = options.showsPlace ?? true;
    this.bounce = new SimBounce(this.clock, () => this.front.title?.replace(/ - Tracks$/, '') ?? '', () => {
      const { open } = this.bounce;
      this.front.dialog = open ? { settings: 'Destination Start: End:', save: 'Save As:', working: 'Bouncing…' }[open] : null;
      this.front.typing = open === 'save'; // the cursor stands in the name [guess]
    });
    this.songs = new SimSongs(this.clock, () => this.front, (song, fresh) => {
      this.sends.auxes.length = 0;
      this.tracks.splice(0, Infinity, ...Array.from({ length: song?.tracks ?? 0 }, (_, i) => strip({ name: `GM Device ${i + 1}`, kind: 'external' })));
      // No track is selected in a song that Logic has just made of a MIDI file [measured]. That it is the output then is a [guess].
      this.selected = (fresh ? undefined : this.tracks[0]) ?? this.stereoOut;
      if (song) [this.tempos, this.bar] = [song.tempos?.length ? song.tempos : [{ at: 0, bpm: song.tempo }], song.beats * 4 * QUARTER / song.unit];
      // Each has a region: the one of our own file is "Notes", from bar 1 to 2 [measured]. In a file from elsewhere it is another name [guess].
      this.audio.splice(0, Infinity, ...song ? this.tracks.map((on) => ({ name: 'Notes', bar: 1, bars: 1, on })) : []);
      this.scores = [];
      this.markers = song?.markers ?? [];
      this.songs.marks = undefined;
      this.steps = []; // "Can’t Undo" [measured in a new song]
      this.place = 0;
      this.show();
    });
    this.songs.light = () => this.show();
    this.songs.content = () => this.content();
    this.regions = new SimList(this.clock, () => this.tracks, () => ({ bar: this.bar, division: (QUARTER * 4) / this.division }), () => this.audio, () => this.scores, (on) => this.inSight(on));
    this.slots = new SimSlots(this.clock, (seen) => this.mustBeInFront(seen), () => this.inspected ?? this.selected, (text) => this.openDialog(text), () => this.show(), (track, knob, slot) => this.automation.number(track, knob, slot), (track, knob) => this.automation.drop(track, knob));
    this.sends = new SimSends(this.clock, (seen) => this.mustBeInFront(seen), () => this.inspected ?? this.selected, (one) => { if (this.auxTakesOver) this.select(one); else this.inspected = one; }, (name) => strip({ name, kind: 'aux' }));
    this.imports = new SimImport(this.clock, () => {
      const { open } = this.imports;
      this.front.dialog = open ? { files: this.imports.title, question: 'Change Project Sample Rate?', tempo: TEMPO.join(' '), working: 'Importing…' }[open] : null;
    }, (name, midi) => (midi ? this.addScore(midi) : this.addAudio(name)), () => this.scores.length + this.audio.length === 0);
    const simple: DialogUi = {
      controls: () => this.controls(),
      set: (seen, which, to) => this.fill(seen, which, to),
      press: (seen, which) => this.answer(seen, which),
    };
    const dialog = () => {
      if (this.standsStill) throw new Error('Logic did not say what AXFocusedUIElement is (error -25204)');
      return this.dialog ? simple : [this.imports, this.songs].find(({ open }) => open) ?? this.bounce;
    };
    this.wires = {
      surface: {
        send: (message) => this.carry(message, 'logic', () => this.fromSurface(message)),
        onMessage: (listener) => {
          // The greeting comes about a quarter of a second after the port appears [measured].
          if (this.listeners.push(listener) === 1) this.clock.after(260, () => this.greet());
        },
      },
      keys: { send: (message) => this.fromKeys(message), onMessage: () => {} },
      ui: {
        front: async () => this.look(), menu: (path, seen) => this.menu(path, seen),
        bounce: async (seen) => {
          this.mustBeInFront(seen);
          if (this.front.dialog !== null) throw new Error('A dialog is open in Logic. Nothing was pressed.');
          if (!this.outputInSight && !this.panes.Mixer) return 'none';
          this.clock.after(200, () => this.bounce.start());
          return 'unknown'; // the real one doesn't answer in time, because the window opens meanwhile [measured]
        },
        back: async () => (this.stays ? "Logic came to the front by itself and is still there: the program that was there before doesn't come back." : undefined),
        person: async (within = 5) => this.person || this.clock.now() - this.touchedAt < within * 1000,
        tracks: async (seen) => {
          if (this.front.dialog) throw new Error('A dialog is open in Logic');
          return this.list(seen);
        },
        tracksBehind: async (seen) => this.list(seen),
        track: async (seen, { number, name }, before) => {
          this.mustBeInFront(seen);
          const track = this.tracks[number - 1];
          if (track?.name !== name || track.noHeader || !this.inSight(track)) throw new Error(`Logic's window has no header of track ${number} "${name}". Nothing was pressed.`);
          await new Promise<void>((found) => { this.clock.after(200, found); }); // finding the button takes a while
          this.mustBeInFront(seen);
          this.sameChoice(seen, before);
          if (!this.deaf.has('Has Focus')) this.select(track);
          return 'pressed';
        },
        calm: async (seen, before) => {
          this.mustBeInFront(seen);
          this.sameChoice(seen, before);
        },
        flip: async (seen, wanted) => {
          this.mustBeInFront(seen);
          const did = wanted.map(({ track: { number, name }, switch: which, on }, i) => {
            const track = this.tracks[number - 1];
            if (track?.name !== name || track.noHeader || !this.inSight(track)) return 'none';
            if (track[which] === on) return 'already';
            this.clock.after(this.flipMs + 150 * i, () => {
              if (this.deaf.has('flip')) return;
              if (which === 'mute' || which === 'solo') this.takes(track, which);
              if (which === 'armed') this.arm(track, !track.armed);
              else track[which] = !track[which]; // a press turns it over, whatever we wanted. No track gets selected with it [measured]
              this.show();
            });
            return 'pressed';
          });
          return { did };
        },
        modes: async (seen) => {
          this.mustBeInFront(seen);
          const mode = (one: Strip) => one.mode ?? 'Read', said = (one: Strip) => ({ name: one.name, mode: mode(one), alone: !one.grouped });
          return {
            headers: this.automation.shown ? this.tracks.flatMap((one, i) => (one.noHeader ? [] : [{ number: i + 1, name: one.name, mode: mode(one) }])) : [],
            strip: said(this.inspected ?? this.selected), mixer: this.panes.Mixer ? this.tracks.map(said) : [],
          };
        },
        setTempo: async (seen, bpm) => {
          this.mustBeInFront(seen);
          this.tempo = this.turnsTo ?? bpm;
          this.songs.edited = true;
          return 'pressed';
        },
        tempo: async (seen) => {
          this.mustBeInFront(seen);
          return this.tempo;
        },
        rename: async (seen, { number, name }, to) => {
          this.mustBeInFront(seen);
          const track = this.selected, { name: old, unnamed } = track;
          if (this.tracks.indexOf(track) + 1 !== number || old !== name) throw new Error(`Track ${number} "${name}" isn't the selected one. Nothing was changed.`);
          if (this.behind) throw new Error(`A track's name can't be written ${BEHIND}. Nothing was changed.`);
          this.clock.after(200, () => {
            if (this.deaf.has('rename')) return;
            Object.assign(track, { name: to, unnamed: false }); // that a sound leaves such a name alone is a [guess]
            this.did('Rename Track', () => Object.assign(track, { name: old, unnamed }));
          });
          return 'pressed';
        },
        markers: async (seen) => {
          this.mustBeInFront(seen);
          const { front } = this.regions;
          return this.panes['List Editors'] ? { list: front, markers: front === 'Marker' ? this.markers.map(({ at, name }) => ({ at: this.regions.place(at), name })) : [] } : null;
        },
        nameMarker: async (seen, from, to) => {
          this.mustBeInFront(seen);
          const here = this.markers.find(({ at }) => at === this.place);
          if (here?.name !== from) throw new Error(`The marker at the playhead isn't called "${from}". Nothing was changed.`);
          if (this.behind) throw new Error(`A marker's name can't be written ${BEHIND}. Nothing was changed.`);
          this.clock.after(200, () => {
            if (!this.deaf.has('name marker')) this.mark('Rename Marker', this.markers.map((one) => (one.at === here.at ? { ...one, name: to } : one)));
          });
          return 'pressed';
        },
        peaks: async (seen) => this.levels(seen),
        output: async (seen) => {
          this.mustBeInFront(seen);
          return this.levelOf(this.stereoOut);
        },
        ...listWires(this.regions, () => this.panes['List Editors'], (seen) => this.mustBeInFront(seen), this.clock, () => this.automation.shown),
        drag: async (seen) => {
          this.mustBeInFront(seen);
          return this.drag; // how the real one tells it, nobody has seen
        },
        panes: async (seen) => {
          this.mustBeInFront(seen);
          return { ...this.panes };
        },
        views: async (seen) => {
          this.mustBeInFront(seen);
          return { Automation: this.automation.shown, ...(this.sight.fills !== undefined && { 'Vertical Auto Zoom': this.sight.fills }), ...(this.panes.Editors && this.selected.kind === 'instrument' && { 'Piano Roll': this.tab === 'Piano Roll' }) };
        },
        pane: async (seen, which, shown) => {
          this.mustBeInFront(seen);
          if (which === 'Automation') this.clock.after(200, () => { this.automation.shown = shown; });
          else if (which === 'Piano Roll') this.clock.after(200, () => { this.tab = which; });
          else if (which === 'Vertical Auto Zoom') this.clock.after(200, () => { Object.assign(this.sight, { fills: shown, ...(shown && { from: 0 }) }); }); // with all in sight there is nothing to scroll [guess]
          else if (this.panes[which] !== shown) this.clock.after(200, () => this.pane(which, shown));
          return 'pressed';
        },
        lane: async (seen, parameter, plugin, slot) => {
          this.mustBeInFront(seen);
          this.automation.shown = true;
          const lane = plugin === undefined ? parameter : laneOf({ plugin, slot, name: parameter });
          if (['Volume', 'Pan', ...(this.selected.knobs ?? []).map(laneOf)].includes(lane)) this.automation.lanes.set(this.selected, lane);
          return (this.automation.lanes.get(this.selected) ?? 'Volume').split(' > ').at(-1); // that it doesn't name the plug-in is a [guess]
        },
        playhead: async (seen, bar, beat = 1, sixteenth = 1, tick = 1) => {
          this.mustBeInFront(seen);
          this.clock.after(100, () => {
            this.locate((bar - 1) * this.bar + (beat - 1) * QUARTER + (sixteenth - 1) * (QUARTER / 4) + tick - 1);
            this.timeShown = true; // as after any move [guess]
            this.show();
          });
          return 'pressed';
        },
        locator: async (seen, end) => {
          this.mustBeInFront(seen);
          this.clock.after(100, () => {
            this.timeShown = true;
            this.locate(end === 'left' ? this.cycle.from : this.cycle.to);
          });
          return 'pressed';
        },
        section: async (seen, what) => {
          this.mustBeInFront(seen);
          if (this.panes.Editors) throw new Error('The menu item is greyed out. Nothing was pressed.'); // [guess]
          this.clock.after(300, () => { if (!this.deaf.has('section')) this.section(what); });
          return 'pressed';
        },
        strip: this.slots,
        sends: this.sends,
        offer: async (sound, { name }, song) => {
          const place = ['logic-mcpl', song, basename(sound, '.aupreset')];
          this.slots.offer(name, place.join(' > '));
          return { place };
        },
        open: async (path, seen) => {
          this.mustBeInFront(seen);
          this.clock.after(200, () => this.songs.take(path));
          return 'pressed';
        },
        dialog: {
          controls: async () => dialog().controls(), set: async (...change) => dialog().set(...change), press: async (...press) => dialog().press(...press),
          ...(options.files !== false && { file: (seen, path) => this.imports.file(seen, path), midiFile: (seen, path) => this.imports.file(seen, path), byPath: (seen, path) => this.imports.byPath(seen, path) }),
        },
        more: { menus: async (seen, only) => this.menus(seen, only) },
      },
      clock: this.clock,
      close: async () => {
        this.closed = true;
      },
    };
  }

  // --- What a person does in Logic's window -------------------------------

  /** The tempo at the playhead. A new one is for the whole song. */
  get tempo(): number {
    return tempoAt(this.tempos, this.position);
  }

  set tempo(bpm: number) {
    this.tempos = [{ at: 0, bpm }];
  }

  /** The song goes on at another tempo from here, as its tempo track may have it. */
  changeTempo(tempo: number): void {
    this.locate(this.position);
    this.tempo = tempo;
  }

  /** The person puts the playhead at this tick, also while it runs. */
  locate(ticks: number): void {
    this.place = ticks;
    this.since = this.clock.now();
    this.automation.follow(this.tracks, ticks);
    this.show();
  }

  /** Where the playhead is, in ticks from bar 1. */
  get position(): number {
    if (this.running === 'stopped') return this.place;
    const { tempos, place } = this, ran = this.clock.now() - this.since;
    const there = onwards(tempos, place, ran);
    const { on, from, to } = this.cycle;
    if (!on || place >= to || there < to) return there;
    const [begin, end] = [secondsAt(tempos, from), secondsAt(tempos, to)];
    return onwards(tempos, from, ((secondsAt(tempos, place) + ran / 1000 - end) % (end - begin)) * 1000);
  }

  get state(): 'stopped' | 'playing' | 'recording' {
    return this.running;
  }

  play(): void {
    if (this.running === 'stopped') this.setOff('playing', this.place);
  }

  /** While running: stop there. While stopped: back to the start of the song, or with cycle on, to and fro between that and the cycle [manual]. */
  stop(): void {
    if (this.running === 'stopped') this.place = this.cycle.on && this.place !== this.cycle.from ? this.cycle.from : 0;
    else {
      for (const pitch of [...this.held.keys()]) this.release(pitch); // [guess]
      this.place = this.position;
      this.running = 'stopped';
    }
    this.automation.follow(this.tracks, this.place);
    this.timeShown = true;
    this.show();
  }

  /** Records after the count-in [manual]; from the playhead at once if already playing [guess]. Again: plays on [guess]. */
  record(): void {
    if (this.running === 'recording') this.running = 'playing';
    else if (this.running === 'playing') {
      this.recordFrom = this.position;
      this.running = 'recording';
    } else {
      this.recordFrom = this.place;
      this.setOff('recording', this.place - this.countIn * this.bar);
    }
    this.show();
  }

  setCycle(on: boolean): void {
    this.place = this.position; // what has been played stays played
    this.since = this.clock.now();
    this.cycle.on = on;
    this.show();
  }

  get selected(): Strip {
    return this.picked;
  }

  /** The inspector goes with it. */
  set selected(target: Strip) {
    const before = this.inspected ?? this.picked;
    this.picked = target;
    this.inspected = this.inspectorLate ? before : undefined;
    if (this.inspectorLate) this.clock.after(this.inspectorLate, () => { if (this.picked === target && this.inspected === before) this.inspected = undefined; });
  }

  /** What the helper looks at right before a press of ours. Here a click shows at once, so there is nothing to wait for. */
  private sameChoice(seen: Front, before?: Chosen[]): void {
    const now = this.list(seen).tracks.filter(({ selected }) => selected).map(({ number, name }) => ({ number, name }));
    if (before && JSON.stringify(now) !== JSON.stringify(before)) throw new Error('Somebody has just selected another track. Nothing was pressed.');
  }

  /** The surface follows to the bank that has the track [measured]. The inspector stays as it is if the track was selected already [guess]. */
  select(target: Strip): void {
    this.regions.withTrack(target);
    if (target === this.selected) return; // no message for the same track again [measured]
    this.selected = target;
    const its = this.stripOf(target), index = this.strips.indexOf(its);
    if (!this.shown.includes(its)) this.first = Math.min(index - (index % 8), this.lastBank);
    this.say(its, 'Selected', target.name); // [manual]
  }

  arm(target: Strip, on: boolean): void {
    target.armed = on;
    this.say(target, 'Record Enable', on ? 'On' : 'Off'); // the upper row [measured], the lower a [guess]
  }

  /**
   * A dialog comes up, at any moment and in any state. All lights go out, the
   * text takes the upper row and the buttons the lower one, and the time
   * display says what kind it is [manual]. What was playing plays on [guess].
   * A file panel says "There is a file select dialog on the screen" [manual].
   */
  openDialog(text: string, buttons = ['OK'], kind: 'Message' | 'Alert' | 'Attention' | 'Caution' = 'Alert', then?: (button: string) => void, fields: Control[] = []): void {
    this.dialog = { buttons, kind, then, fields };
    this.front.dialog = text;
    this.show();
  }

  /** Lights and names come back as they are by then [manual]. */
  closeDialog(): void {
    this.dialog = undefined;
    this.front.dialog = null;
    this.show();
  }

  private async controls(): Promise<Control[] | undefined> {
    return this.dialog && [...this.front.dialog!.split('\n').map((value) => ({ kind: 'StaticText', value })), ...structuredClone(this.dialog.fields), ...this.dialog.buttons.map((name) => ({ kind: 'Button', name, enabled: true }))];
  }

  /** As dialog.py does it on a Mac. */
  private async fill(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The dialog is not what was seen before. Nothing was changed.');
    const { fields } = this.dialog!, field = fields[which - this.front.dialog!.split('\n').length]!;
    const offered = this.offers.get(field.name ?? '');
    if (field.kind === 'PopUpButton' && !offered?.includes(String(to))) throw new Error(`${field.name} offers no '${to}'. Nothing was changed.`);
    this.clock.after(100, () => {
      if (field.kind === 'RadioButton') for (const one of fields) if (one.kind === 'RadioButton') one.value = false;
      field.value = to;
    });
    return 'pressed';
  }

  private async answer(seen: Control[], which: number): Promise<'pressed'> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The dialog is not what was seen before. Nothing was pressed.');
    const { then } = this.dialog!, { name } = seen[which]!;
    this.clock.after(200, () => {
      this.closeDialog();
      then?.(name!);
    });
    return 'pressed';
  }

  /** Logic is gone, in the middle of whatever it was doing. It says nothing to the surface [guess], and nothing reaches it any more. */
  quit(): void {
    this.gone = true;
    this.running = 'stopped';
    this.place = 0;
  }

  /** Draw the surface again, after a change. Never at once, and in two halves. Many changes at once make one answer. */
  show(): void {
    if (!this.blinking) this.blink();
    if (!this.sent) return;
    for (const part of ['display', 'lights'] as const) {
      if (this.answering.has(part)) continue;
      this.answering.add(part);
      this.clock.after(this.answerMs + (part === this.drawsFirst ? 0 : this.apartMs), () => this.draw(part));
    }
  }

  // --- The surface --------------------------------------------------------

  /** Logic's strips are the tracks and then the outputs, so they are not the same as tracks [measured]. That those of the buses come between them is a [guess], and that an output with a track of its own has one strip and not two. */
  private get strips(): Strip[] {
    return [...new Set([...this.tracks.map((one) => this.stripOf(one)), ...this.sends.auxes, this.stereoOut, this.master])];
  }

  private stripOf(track: Strip): Strip {
    return track.shares && this.tracks.includes(track.shares) ? track.shares : track;
  }

  /** The last bank is pushed back so that it is full [manual, measured]. */
  private get lastBank(): number {
    return Math.max(0, this.strips.length - 8);
  }

  private get shown(): Strip[] {
    const first = Math.min(this.first, this.lastBank);
    return this.strips.slice(first, first + 8);
  }

  private greet(): void {
    this.sent = this.face();
    for (const message of greeting(this.sent)) this.emit(message);
    this.show();
  }

  private draw(part: Part): void {
    this.answering.delete(part);
    const before = this.sent;
    if (!before) return;
    const now = this.face();
    // Logic does not push against a finger [guess].
    for (const i of this.touched) now.faders[i] = before.faders[i] ?? 0;
    const { text, digits } = part === 'display' ? now : before;
    this.sent = { ...(part === 'display' ? before : now), text, digits };
    for (const message of changes(before, now)[part]) this.emit(message);
  }

  private emit(message: Uint8Array): void {
    if (this.gone) return;
    this.carry(message, 'surface', () => {
      if (!this.closed) for (const listener of this.listeners) listener(message);
    });
  }

  private carry(message: Uint8Array, to: 'surface' | 'logic', arrive: () => void): void {
    const fate = this.gremlin?.(message, to) ?? 'arrives';
    if (fate === 'lost') return;
    const line = this.onTheWay[to];
    const at = Math.max(line.count ? line.last : 0, this.clock.now() + (typeof fate === 'object' ? fate.late : 0));
    for (let times = fate === 'twice' ? 2 : 1; times > 0; times--) {
      if (!line.count && at === this.clock.now()) arrive();
      else {
        line.count++;
        line.last = at;
        this.clock.after(at - this.clock.now(), () => {
          line.count--;
          arrive();
        });
      }
    }
  }

  private face(): Face {
    const { shown, running } = this;
    const lights = new Map<number, boolean>();
    const soloed = this.tracks.some((track) => track.solo);
    shown.forEach((one, i) => {
      lights.set(0x00 + i, one.armed && (this.blinkOn || running === 'recording')); // steady while it records [manual]
      lights.set(0x08 + i, one.solo);
      // A solo lights the mute light of every track it silences, though their own mute is off [measured].
      lights.set(0x10 + i, one.mute || (soloed && !one.solo && this.isTrack(one)));
      lights.set(0x18 + i, one === this.stripOf(this.selected));
    });
    lights.set(0x2a, true); // the knobs are pans
    lights.set(0x4a, true); // automation: read
    lights.set(0x50, this.songs.edited); // on with a change [manual, seen once]; that saving puts it out is a [guess]
    lights.set(0x56, this.cycle.on);
    lights.set(0x59, this.click);
    lights.set(0x5d, running === 'stopped');
    lights.set(0x5e, running !== 'stopped'); // while recording: [guess]
    lights.set(0x5f, running === 'recording');
    lights.set(0x71, this.timeShown && !this.beats);
    lights.set(0x72, this.timeShown && this.beats);
    lights.set(0x73, soloed);

    const cells = Array.from({ length: 8 }, (_, i) => shown[i]);
    const upper = cells.map((one) => (one ? label(one) : '').padEnd(7)).join('');
    const lower = cells.map((one) => (one && one.kind !== 'master' ? panText(one.pan) : '').padEnd(7)).join('');
    const { message, dialog } = this;
    // With no song open, two lights are on that say nothing about one, and all else is dark and empty [measured].
    if (this.front.title === '') return { lights: new Map([[0x2a, true], [0x72, true]]), faders: new Array<number>(9).fill(0), rings: new Array<number>(8).fill(0), text: ' '.repeat(112), digits: [...new Array<number>(10).fill(0), 0x0e, 0x10] };
    const faders = [...cells, this.master].map((one) => (one ? toFader(one.volumeDb) : 0));
    if (dialog) {
      const buttons = dialog.buttons.slice(0, 8).map((name) => squeeze(name).padEnd(7)).join('');
      return {
        lights: new Map(),
        faders,
        rings: new Array<number>(8).fill(0),
        text: plain(this.front.dialog ?? '').slice(0, 56).padEnd(56) + buttons.padStart(56), // a long text would scroll [manual]; here it does not
        digits: [...Array.from(dialog.kind.toUpperCase().padEnd(10), (letter) => letter.charCodeAt(0) & 0x3f).reverse(), 0x0e, 0x10], // from the left: [guess]
      };
    }
    return {
      lights,
      faders,
      rings: cells.map((one) => (one && one.kind !== 'master' ? ring(one.pan) : 0)), // no pan on the master [guess]
      text: message ? over(upper, message.from, message.upper) + over(lower, message.from, message.lower) : upper + lower,
      // While it is blank, neither time light is on [measured in 12.3]. That it lasts until something moves is a [guess].
      digits: [...(this.timeShown ? this.time() : new Array<number>(10).fill(0)), 0x0e, 0x10], // "Pn"
    };
  }

  /**
   * A message that covers the names for a while and stays there even when the
   * bank moves: "AbsZer Audio1 DelCls DelCls DelCls DelCls Record Enable "
   * [measured, for the eighth strip]. For how long is a setting [manual]; two
   * seconds is a [guess].
   */
  private say(about: Strip, upper: string, lower: string): void {
    this.message?.forget();
    const [up, low] = [plain(upper), plain(lower)];
    const cells = Math.min(8, Math.ceil((Math.max(up.length, low.length) + 1) / 7));
    const at = this.shown.indexOf(about);
    const from = Math.min(at < 0 ? 8 : at, 8 - cells) * 7;
    const pad = (text: string) => text.slice(0, cells * 7).padEnd(cells * 7);
    const forget = this.clock.after(2000, () => {
      this.message = undefined;
      this.show();
    });
    this.message = { from, upper: pad(up), lower: pad(low), forget };
    this.show();
  }

  /** An armed track's light goes on and off every 0.7 seconds, as messages of its own [measured]. All in step: [guess]. */
  private blink(): void {
    this.blinking = this.tracks.some((track) => track.armed);
    this.blinkOn = this.blinking && !this.blinkOn;
    if (!this.blinking) return;
    this.clock.after(700, () => {
      this.blink();
      this.show();
    });
  }

  /** "109.02.01.126", right to left; the point is a bit in the digit before it [manual]. Blanks before the bar: [guess]. */
  private time(): number[] {
    const ticks = Math.floor(this.position);
    const inBar = ((ticks % this.bar) + this.bar) % this.bar;
    const two = (value: number) => String(value).padStart(2, '0');
    let text: string;
    if (this.beats) {
      const bar = String(Math.floor(ticks / this.bar) + 1).padStart(3).slice(-3);
      const step = (QUARTER * 4) / this.division;
      text = bar + two(Math.floor(inBar / QUARTER) + 1) + two(Math.floor((inBar % QUARTER) / step) + 1) + String((inBar % step) + 1).padStart(3, '0');
    } else {
      // Bar 1 at one hour, 25 frames: [guess].
      const seconds = 3600 + secondsAt(this.tempos, ticks);
      const whole = Math.floor(seconds);
      text = String(Math.floor(whole / 3600)).padStart(3) + two(Math.floor(whole / 60) % 60) + two(whole % 60) + String(Math.floor((seconds - whole) * 25)).padStart(3, '0');
    }
    return Array.from(text, (letter, i) => letter.charCodeAt(0) + ([2, 4, 6].includes(i) ? 0x40 : 0)).reverse();
  }

  private fromSurface(message: Uint8Array): void {
    if (this.closed) throw new Error('A message was sent to Logic after the wires were closed.');
    if (this.gone) return;
    const [status = 0, a = 0, b = 0] = message;
    if (status === 0xf0) return; // answers to "who are you?"; a surface that Logic knows is greeted without them [measured]
    if (status === 0x90 && a >= 0x68 && a <= 0x70) {
      if (b > 0) this.touched.add(a - 0x68);
      else this.touched.delete(a - 0x68);
      return this.show();
    }
    if (status === 0x90 && b > 0) this.down.add(a);
    else if (status === 0x90) this.down.delete(a);
    if (status === 0x90) return b > 0 ? this.press(a) : undefined;
    if (status >= 0xe0 && status <= 0xe8) return this.moveFader(status - 0xe0, a | (b << 7));
    if (status === 0xb0 && a >= 0x10 && a <= 0x17) return this.turn(a - 0x10, (b & 0x40 ? -1 : 1) * (b & 0x3f));
    throw new Error(`No surface sends this: ${hex(message)}`);
  }

  private press(button: number): void {
    const { shown } = this;
    const answersDialog = (button >= 0x20 && button <= 0x27) || button === 0x52 || button === 0x53; // knob pushes, CANCEL, ENTER [manual]
    if (this.dialog && !answersDialog) return; // nothing else works behind a dialog [guess]
    if (this.dialog) throw new Error(`Button 0x${button.toString(16)} would have answered the open dialog "${this.front.dialog}".`);
    if (button < 0x20) {
      const target = shown[button % 8];
      if (!target) return;
      if (button >= 0x18) return this.select(target);
      if (button >= 0x10) {
        target.mute = !target.mute;
        this.takes(target, 'mute');
        return this.say(target, 'Mute', target.mute ? 'On' : 'Off'); // [guess]
      }
      if (!this.isTrack(target)) return; // outputs have no arm and no solo [guess]
      if (button < 0x08) return this.arm(target, !target.armed);
      target.solo = !target.solo;
      this.takes(target, 'solo');
      return this.say(target, 'Solo', target.solo ? 'On' : 'Off'); // [guess]
    }
    switch (button) {
      // Banks go in whole eights, also back from the last one [manual, measured]. At an end nothing is drawn [measured].
      case 0x2e: this.first = Math.max(0, Math.ceil(this.first / 8) * 8 - 8); break;
      case 0x2f: this.first = Math.min(this.lastBank, Math.floor(this.first / 8) * 8 + 8); break;
      case 0x30: this.first = Math.max(0, this.first - 1); break;
      case 0x31: this.first = Math.min(this.lastBank, this.first + 1); break;
      case 0x35: this.beats = !this.beats; this.timeShown = true; break;
      case 0x56: return this.setCycle(!this.cycle.on);
      case 0x59: this.click = !this.click; break;
      case 0x5b: case 0x5c: // with CYCLE held [manual]
        if (!this.down.has(0x56)) throw new Error('The simulator does not know how far Logic winds.');
        this.cycle[button === 0x5b ? 'from' : 'to'] = this.position;
        return this.setCycle(true);
      case 0x5d: return this.stop();
      case 0x5e: return this.play();
      case 0x5f: return this.record();
      default:
        throw new Error(`The simulator does not know what Logic does with button 0x${button.toString(16)}.`);
    }
    this.show();
  }

  /** On Touch, Latch and Write, Logic takes down what is changed while it plays [manual]. */
  private takes(one: Strip, what: string): void {
    if (this.running === 'playing' && !['Read', 'Off'].includes(one.mode ?? 'Read')) this.taken.push(`${one.name}: ${what}`);
  }

  private moveFader(i: number, value: number): void {
    const target = i === 8 ? this.master : this.shown[i];
    if (!target) return;
    if (!this.dialog) target.volumeDb = toDb(value);
    this.takes(target, 'volume');
    if (this.sent) this.sent.faders[i] = -1; // Logic answers with the place it took, which need not be ours [guess]
    if (this.dialog) return this.show();
    this.say(target, 'Volume', dbText(target.volumeDb)); // [manual]
  }

  /** One click of a knob is one step of pan [guess]. */
  private turn(i: number, clicks: number): void {
    const target = this.shown[i];
    if (!target || target.kind === 'master' || this.dialog) return;
    target.pan = Math.max(-64, Math.min(63, target.pan + clicks));
    this.takes(target, 'pan');
    this.show();
  }

  // --- Transport and keys -------------------------------------------------

  private setOff(state: 'playing' | 'recording', from: number): void {
    this.place = from;
    this.since = this.clock.now();
    this.running = state;
    this.timeShown = true;
    this.peaks.clear(); // they begin again with each start (seen in Logic 13)
    this.ticking?.();
    let heard = from - 1;
    const tick = () => {
      if (this.running === 'stopped') return;
      const now = this.position;
      if (now < heard) heard = this.cycle.from - 1; // round again
      this.obey(heard, now);
      heard = now;
      this.automation.follow(this.tracks, now);
      this.hear();
      this.show();
      this.ticking = this.clock.after(50, tick); // how often the time display moves: [guess]
    };
    tick();
  }

  /**
   * Controller 7 of a region moves its track's fader, and the fader stays there: it was at 0.0 dB before a region with a 100 in it was
   * pasted and played, and at +1.8 dB afterwards [measured in 13.0.1]. That it was the playing, the rest of the scale (it goes through
   * this point and through +6 dB at the top), the same for controller 10 and the pan, and that a line of automation has the last word,
   * are each a [guess].
   */
  private obey(after: number, until: number): void {
    for (const track of this.tracks) {
      const passed = track.controls.filter(({ at, bytes: [status = 0] }) => (status & 0xf0) === 0xb0 && at > after && at <= until);
      for (const { bytes: [, number, value = 0] } of passed.sort((one, other) => one.at - other.at)) {
        if (number === 7) track.volumeDb = value ? Math.round(400 * Math.log10(value / 90)) / 10 : -Infinity;
        if (number === 10) track.pan = value - 64;
      }
    }
  }

  /**
   * A note is as loud as a tone in pretend.ts, fades like one, and even a short
   * one is seen. What sounds together is added up, so the output is about as
   * loud as the bounce: one to three dB louder with several notes, because real
   * waves don't all peak at once. If the output has `sounds` of its own in this bar, those count.
   */
  private hear(): void {
    const { position, tempos } = this;
    const bar = Math.floor(position / this.bar) + 1;
    const now = secondsAt(tempos, position);
    const soloed = this.tracks.some((track) => track.solo);
    const times = (db: number) => 10 ** (db / 20);
    const sum = (all: number[]) => all.reduce((one, other) => one + other, 0);
    const own = ({ sounds }: Strip) => Math.max(0, ...sounds.filter((sound) => sound.bar === bar).map(({ db }) => times(db))); // each is a peak already
    const see = (one: Strip, level: number) => {
      if (level > 0) this.peaks.set(one, Math.max(this.peaks.get(one) ?? -Infinity, 20 * Math.log10(level)));
    };
    const sides = [0, 0];
    for (const track of this.tracks) {
      if (track.mute || (soloed && !track.solo)) continue;
      const notes = track.notes.filter(({ at, length }) => at <= position && position < at + Math.max(length, 240));
      const level = times(track.volumeDb) * sum([own(track), ...notes.map(({ velocity, at }) => (0.12 * velocity / 127) * Math.exp(secondsAt(tempos, at) - now))]);
      see(track, level);
      [1 - track.pan / 64, 1 + track.pan / 64].forEach((side, i) => { sides[i]! += level * Math.min(1, side); });
    }
    const given = own(this.stereoOut);
    see(this.stereoOut, times(this.stereoOut.volumeDb) * (given || Math.max(...sides)));
  }

  private fromKeys(message: Uint8Array): void {
    if (this.closed) throw new Error('A note was sent to Logic after the wires were closed.');
    if (this.gone) return;
    const [status = 0, pitch = 0, velocity = 0] = message;
    const kind = status & 0xf0;
    const plays = kind === 0x90 || kind === 0x80;
    if (!plays && kind !== 0xb0 && kind !== 0xe0) return;
    if (plays) this.release(pitch);
    const at = Math.round(this.position);
    // What is played before the recording begins is lost [guess].
    if (kind === 0x80 || (plays && velocity === 0) || this.running !== 'recording' || at < this.recordFrom) return;
    // Onto the selected track, armed or not, and onto every other armed one [manual].
    const armed = this.tracks.filter((track) => track.armed);
    const onto = [...new Set([this.selected, ...armed])].filter((track) => track.kind === 'instrument');
    if (plays) this.held.set(pitch, { at, velocity, onto });
    else for (const track of onto) track.controls.push({ at, bytes: [...message] });
  }

  private release(pitch: number): void {
    const note = this.held.get(pitch);
    if (!note) return;
    this.held.delete(pitch);
    if (note.onto.length) this.songs.edited = true;
    const length = Math.max(1, Math.round(this.position) - note.at);
    for (const track of note.onto) track.notes.push({ at: note.at, length, pitch, velocity: note.velocity });
  }

  // --- Menus: only what the first goal needs, until we have seen the real names ---

  private get standsStill(): boolean {
    return this.withoutPanels && (this.bounce.open === 'save' || this.songs.open === 'save' || this.imports.open === 'files');
  }

  private look(): Front {
    if (this.gone) throw new Error('Logic is not running.');
    if (this.standsStill) return { silent: true };
    return this.front.typing ? { typing: true } : { ...this.front, ...this.behind && { background: true } };
  }

  private mustBeInFront(seen: Front): void {
    const now = this.look();
    if (now.silent) throw new Error(`${STILL}. Nothing was pressed.`);
    if (now.typing !== false) throw new Error('Someone is typing in Logic. Nothing was pressed.');
    for (const key of ['project', 'title', 'dialog'] as const) {
      if (now[key] === undefined || now[key] !== seen[key]) throw new Error(`What is in front in Logic is not what was seen before (${key}). Nothing was pressed.`);
    }
  }

  private async menu(path: string[], seen: Front): Promise<'pressed'> {
    this.mustBeInFront(seen);
    if (this.front.dialog !== null) throw new Error('A dialog is open in Logic, so its menus are greyed out. Nothing was pressed.'); // [guess]
    if (this.front.title === '') throw new Error('No song is open, so the menu item is greyed out. Nothing was pressed.');
    const name = path.join(' > ');
    const item = this.items().find((one) => one.path.join(' > ') === name);
    if (!item) throw new Error(`Logic has no menu item ${name}. Nothing was pressed.`);
    if (!item.on || this.isGrey(name)) throw new Error(`The menu item ${name} is greyed out${this.behind ? ` ${BEHIND}` : ''}. Nothing was pressed.`);
    const does: Record<string, () => void> = {
      'Track > New Software Instrument Track': () => this.addTrack(),
      'Track > New Audio Track': () => this.addTrack('audio'),
      'File > Bounce > Project or Section…': () => this.bounce.start(),
      'Edit > Select > Deselect All': () => this.regions.pick([]),
      'File > Close Project': () => this.songs.close(),
      'File > Save': () => this.songs.save(),
      'File > Save As…': () => this.songs.saveAs(),
      'Track > Delete Track': () => this.deleteTrack(),
      'Track > Create Track Stack…': () => this.openDialog('Create a Track Stack:', ['Cancel', 'Create'], 'Alert', (button) => button === 'Create' && this.stack()),
      'Edit > Transpose > +1 Semitone': () => this.transpose(),
      'Edit > Undo …': () => {},
      'Edit > Delete': () => this.deleteRegions(),
      'Edit > Select > All': () => {}, // which regions are selected, nobody sees from outside
      'Navigate > Go To > Position…': () => this.openDialog('Go to Position', ['Cancel', 'OK']),
      'Navigate > Create Marker': () => this.addMarker(),
      'Window > Hide All Plug-in Windows': () => { this.plugInFront = false; }, // that the song's window is in front then is a [guess]
      'Track > Global Tracks > Show Tempo Track': () => { this.tempoTrack = true; },
      'Track > Global Tracks > Hide Tempo Track': () => { this.tempoTrack = false; },
      ...this.step && { [`Edit > Undo ${this.step.name}`]: () => {
        this.steps.pop()?.back();
        this.show();
      } },
      'File > Import > Audio File…': () => this.imports.start('audio'),
      'File > Import > MIDI File…': () => this.imports.start('midi'),
      'Edit > Cut': () => this.cut(),
      'Edit > Paste': () => this.paste(),
      'Mix > Create Track Automation > Create 1 Automation Point for Visible Parameter': () => {
        this.automation.point(this.selected, this.place);
        this.songs.edited = true;
      },
    };
    if (!does[name] && !this.deaf.has(name)) throw new Error(`Nobody has said what ${name} does here.`);
    this.clock.after(200, () => this.deaf.has(name) || does[name]!()); // Logic takes its time after a press [guess]
    return 'pressed';
  }

  /** Opens or closes a part of the window, as a person does with its switch. */
  pane(which: Pane, shown: boolean): void {
    if (shown && which !== 'List Editors') Object.assign(this.panes, { Mixer: false, Editors: false, 'Smart Controls': false }); // those are below the tracks, the lists beside them
    this.panes[which] = shown;
  }

  /**
   * The real Logic has about a thousand. Undo is called after what it takes
   * back, or "Can’t Undo", and Show turns to Hide [measured].
   */
  private items(): MenuItem[] {
    const track = this.isTrack(this.selected);
    const all: MenuItem[] = [
      { path: ['Logic Pro', 'Quit Logic Pro'], on: true, keys: '⌘Q' },
      { path: ['File', 'Close Project'], on: true },
      { path: ['File', 'Save'], on: true, keys: '⌘S' },
      { path: ['File', 'Save As…'], on: true, keys: '⇧⌘S' },
      { path: ['File', 'Import', 'Audio File…'], on: true },
      { path: ['File', 'Import', 'MIDI File…'], on: true },
      { path: ['File', 'Bounce', 'Project or Section…'], on: true, keys: '⌘B' },
      { path: ['File', 'Share', 'Mail…'], on: true },
      { path: ['Edit', this.vague ? 'Undo' : this.step ? `Undo ${this.step.name}` : 'Can’t Undo'], on: this.vague || this.step !== undefined, keys: '⌘Z' },
      { path: ['Edit', 'Cut'], on: true, keys: '⌘X' },
      { path: ['Edit', 'Paste'], on: true, keys: '⌘V' },
      { path: ['Edit', 'Undo …'], on: true, keys: '⌃⌥⌘Z' }, // so in Logic 13.0.1 [measured]; what it does, nobody knows
      { path: ['Edit', 'Delete'], on: true, keys: '⌫' },
      { path: ['Edit', 'Select', 'All'], on: true, keys: '⌘A' },
      { path: ['Edit', 'Select', 'Deselect All'], on: true, keys: '⇧D' },
      { path: ['Edit', 'Transpose', '+1 Semitone'], on: track },
      { path: ['Track', 'New Software Instrument Track'], on: true, keys: '⌥⌘S' },
      { path: ['Track', 'New Audio Track'], on: true },
      { path: ['Track', 'Delete Track'], on: track, keys: '⌘⌫' },
      { path: ['Track', 'Create Track Stack…'], on: track, keys: '⇧⌘D' },
      { path: ['Track', 'Global Tracks', `${this.tempoTrack ? 'Hide' : 'Show'} Tempo Track`], on: true, keys: '⇧⌘T' },
      { path: ['Navigate', 'Go To', 'Position…'], on: true },
      { path: ['Navigate', 'Go To', 'Next Marker'], on: false },
      { path: ['Navigate', 'Create Marker'], on: true, keys: '⌥\'' },
      { path: ['Mix', 'Create Track Automation', 'Create 1 Automation Point for Visible Parameter'], on: true },
    ];
    if (!this.plugInFront) return all;
    return [...all.filter(({ path }) => path[0] !== 'Edit' || path.length === 2), { path: ['Window', 'Hide All Plug-in Windows'], on: true, keys: 'V' }];
  }

  private get step() {
    return this.steps.at(-1);
  }

  private did(name: string, back: () => void): void {
    this.steps.push({ name, back });
    this.songs.edited = true;
    this.show();
  }

  /** At the playhead, with a name that counts them. Where one is already, nothing happens [both a guess]. */
  private addMarker(): void {
    const { markers, place: at } = this;
    if (!markers.some((one) => one.at === at)) this.mark('Create Marker', [...markers, { at, name: `Marker ${markers.length + 1}` }].sort((a, b) => a.at - b.at));
  }

  /** The markers from now on. What Undo calls such a step is a [guess]. */
  private mark(step: string, markers: SimSong['markers']): void {
    const before = this.markers;
    this.markers = markers;
    this.songs.marks = () => this.markers;
    this.did(step, () => { this.markers = before; });
  }

  /** With anything on it, Logic asks first: the words are from its own files, the buttons a [guess]. The one below is selected then, or the last [guess]. */
  deleteTrack(): void {
    const track = this.selected, at = this.tracks.indexOf(track);
    const go = () => {
      this.tracks.splice(at, 1);
      this.selected = this.tracks[at] ?? this.tracks.at(-1) ?? this.stereoOut;
      this.did('Delete Track', () => { this.tracks.splice(at, 0, track); this.selected = track; });
    };
    if (this.regions.regions(at + 1).length) this.openDialog('Delete Track and Regions?\nDeleting this track also deletes the regions on the track.', ['Cancel', 'Delete'], 'Alert', (button) => button === 'Delete' && go());
    else go();
  }

  private stack(): void {
    const track = this.selected, at = this.tracks.indexOf(track), stack = strip({ name: 'Sum 1' });
    this.tracks.splice(at, 0, stack);
    this.selected = stack;
    this.did('Create Track Stack', () => { this.tracks.splice(at, 1); this.selected = track; });
  }

  private transpose(): void {
    const { notes } = this.selected, by = (steps: number) => { for (const note of notes) note.pitch += steps; };
    by(1);
    this.did('Transpose', () => by(-1));
  }

  /** Without a selected track everything under Track is grey, and without an audio track the import of audio [both measured]. */
  private isGrey(name: string): boolean {
    return this.grey.has(name) || (this.behind && name.startsWith('File > Save')) || (name === 'File > Import > Audio File…' && !this.tracks.some(({ kind }) => kind === 'audio'))
      || (name.startsWith('Track > ') && this.tracks.length > 0 && !this.tracks.includes(this.selected));
  }

  private menus(seen: Front, only?: string[]): MenuBar {
    this.mustBeInFront(seen);
    if (this.front.dialog !== null) throw new Error('A dialog is open in Logic.');
    return { items: this.items().filter(({ path }) => !only || only.includes(path[0]!)).map((item) => ({ ...item, on: item.on && !this.isGrey(item.path.join(' > ')) })), empty: [], all: true };
  }

  /** Volume and pan may be in the headers too, but nobody of us has seen them there yet. */
  private list(seen: Front): { tracks: Track[]; all: boolean; more?: boolean } {
    this.mustBeInFront(seen);
    const read = this.tracks.slice(0, this.typingAfter);
    const all = this.tracks.length <= this.typingAfter;
    if (!all) this.front.typing = true;
    const headers = read.map((one, i) => ({ number: i + 1, name: one.name, ...(this.tracks.includes(this.selected) && { selected: one === this.selected }), armed: one.armed, monitor: one.monitor, mute: one.mute, solo: one.solo }));
    const tracks = headers.filter((_, i) => !read[i]!.noHeader && this.inSight(read[i]!));
    const last = this.tracks[(tracks.at(-1)?.number ?? 0) - 1];
    const more = last !== undefined && this.endOf(last) - (this.sight.fills ? 1 : 0) >= this.sight.height; // as may_go_on in windows.py sees it
    return { tracks, all, ...(more && { more }) };
  }

  /** Where a track ends, in points below the upper edge of what is in sight. */
  private endOf(track: Strip): number {
    return (this.tracks.filter(({ noHeader }) => !noHeader).indexOf(track) + 1) * this.rowHigh() - this.sight.from;
  }

  private rowHigh(): number {
    const { height, row, fills, least } = this.sight;
    return fills && height < Infinity ? Math.max(least, height / this.tracks.filter(({ noHeader }) => !noHeader).length) : row;
  }

  /** Logic tells only of the tracks that are in sight, and a part of one is enough: 8 of 10 [measured]. */
  private inSight(track: Strip): boolean {
    const end = this.endOf(track);
    return track.noHeader || (end > 0 && end - this.rowHigh() < this.sight.height);
  }

  /** The master has no meter [guess]. Over 0 the clip light goes on [manual]. */
  private levels(seen: Front): Peak[] {
    this.mustBeInFront(seen);
    if (!this.panes.Mixer) return [];
    return [...this.tracks, ...this.sends.auxes, this.stereoOut].map((one) => this.levelOf(one));
  }

  private levelOf(one: Strip): Peak {
    return { name: one.name, db: this.peaks.get(one), clipped: this.stillLit.has(one) || (this.peaks.get(one) ?? 0) > 0 };
  }

  /** Below the selected track [manual], and then selected. "Audio 3" is the third audio track [measured]; for the others see `newInstrument`. */
  addTrack(kind: 'instrument' | 'audio' = 'instrument'): void {
    const counted = `${kind === 'audio' ? 'Audio' : 'Inst'} ${this.tracks.filter((one) => one.kind === kind).length + 1}`;
    const track = strip({ name: (kind === 'instrument' ? this.newInstrument : undefined) ?? counted, kind, unnamed: true });
    const above = this.tracks.indexOf(this.selected);
    this.tracks.splice(above < 0 ? this.tracks.length : above + 1, 0, track);
    this.select(track);
  }

  /** At the playhead, on the selected audio track, called like its file [measured]. */
  private addAudio(file: string): void {
    this.songs.edited = true;
    if (this.selected.kind === 'audio') this.audio.push({ name: file.replace(/\.[^.]*$/, ''), bar: this.place / this.bar + 1, bars: this.imports.bars, on: this.selected });
  }

  /** Logic makes a track "GM Device 1" without an instrument for it, at the end. The new region is selected, and still the track from before [all measured]. */
  private addScore(midi: Uint8Array): void {
    const held = readMidi(midi), undo = this.remember(), own = this.midiGoes === 'a track of its own';
    let on = this.selected;
    // A second one is called the same [measured].
    if (own) this.tracks.push(on = strip({ name: 'GM Device 1', shares: this.tracks.find(({ name, shares }) => name === 'GM Device 1' && !shares) }));
    this.show();
    this.place = Math.round(this.place / this.bar) * this.bar; // [manual]
    const score: Score = { name: held.name, bar: this.place / this.bar + 1, bars: Math.floor(held.last / this.bar) + 1, on, held };
    this.lay(score);
    this.regions.pickOnly([score, ...this.alsoPicked]);
    this.did('Import', () => {
      undo();
      const at = own ? this.tracks.indexOf(on) : -1;
      if (at < 0) return;
      this.tracks.splice(at, 1);
      if (this.selected === on) this.selected = this.tracks.at(-1) ?? this.stereoOut;
    });
  }

  /** All that a saved song holds, as it is now: tracks with their notes and knobs, regions, lines, and which track is selected. */
  private content(): () => void {
    const copy = ({ notes, controls, regions, knobs, effects, ...rest }: Strip) => ({
      ...rest, notes: [...notes], controls: [...controls], effects: [...effects], ...(regions && { regions: [...regions] }), ...(knobs && { knobs: knobs.map((knob) => ({ ...knob })) }),
    });
    const tracks = this.tracks.map((one) => ({ one, was: copy(one) })), lines = this.automation.remember(), { selected } = this;
    const scores = this.scores.map((one) => ({ ...one })), audio = this.audio.map((one) => ({ ...one }));
    return () => {
      this.tracks.splice(0, Infinity, ...tracks.map(({ one, was }) => Object.assign(one, copy(was))));
      this.scores = scores.map((one) => ({ ...one }));
      this.audio.splice(0, Infinity, ...audio.map((one) => ({ ...one })));
      lines();
      this.selected = selected;
      this.show();
    };
  }

  /** The way back to the regions with notes as they are now, and to what is on the tracks. */
  private remember(): () => void {
    const scores = this.scores.map((one) => ({ one, was: { ...one } }));
    const tracks = this.tracks.map((one) => ({ one, was: { notes: [...one.notes], controls: [...one.controls] } }));
    return () => {
      this.scores = scores.map(({ one, was }) => Object.assign(one, was));
      for (const { one, was } of tracks) Object.assign(one, was);
    };
  }

  private cut(): void {
    const undo = this.remember();
    this.songs.edited = true;
    this.cutOut = this.scores.filter((one) => this.regions.isPicked(one)); // audio, and what was played live, stays: no test cuts that
    for (const { on, laid } of this.cutOut) {
      on.notes = on.notes.filter((one) => !laid?.includes(one));
      on.controls = on.controls.filter((one) => !laid?.includes(one));
    }
    this.scores = this.scores.filter((one) => !this.cutOut.includes(one));
    this.regions.pick([]);
    if (this.cutOut.length) this.did('Cut', undo);
  }

  /**
   * Edit > Move > To Focused Track. It is greyed out while the region lies on the selected track already [measured]. All else is a
   * [guess]: nobody has pressed it. So `wires` doesn't have it, and a test that wants it puts it there.
   */
  toFocused(seen: Front): Promise<'pressed'> {
    return this.moves(seen, 'To Focused Track', this.selected);
  }

  /** Edit > Move > To Playhead: the selected regions begin there then [manual]. In `wires` it is missing for the same reason. */
  toPlayhead(seen: Front): Promise<'pressed'> {
    return this.moves(seen, 'To Playhead');
  }

  /** The selected regions go onto this track, or else to the playhead, with what is in them. */
  private async moves(seen: Front, item: string, goal?: Strip): Promise<'pressed'> {
    this.mustBeInFront(seen);
    const moving = this.regions.isolate().filter(({ on, it }) => on !== goal && 'bars' in it);
    if (!moving.length) throw new Error(`The menu item Edit > Move > ${item} is greyed out. Nothing was pressed.`);
    const go = () => {
      const undo = this.content();
      const isAudio = (it: unknown) => this.audio.some((one) => one === it), files = this.audio.filter((one) => moving.some(({ it }) => it === one));
      for (const one of files) Object.assign(one, { on: goal ?? one.on, bar: goal ? one.bar : this.place / this.bar + 1 });
      const moved = moving.filter(({ it }) => !isAudio(it)).map(({ on, it, notes, controls }): Score => {
        const was = it as Score, to = goal ?? on, by = goal ? 0 : this.place - Math.round((was.bar - 1) * this.bar);
        const later = <T extends { at: number }>(list: T[]) => list.map((one) => ({ ...one, at: one.at + by }));
        const [theirs, turns] = [later(notes), later(controls)];
        Object.assign(on, { notes: on.notes.filter((one) => !notes.includes(one)), controls: on.controls.filter((one) => !controls.includes(one)), ...(on.regions && { regions: on.regions.filter((one) => one !== it) }) });
        to.notes.push(...theirs);
        to.controls.push(...turns);
        return { ...was, on: to, bar: was.bar + by / this.bar, laid: [...theirs, ...turns] };
      });
      this.scores = [...this.scores.filter((one) => !moving.some(({ it }) => it === one)), ...moved];
      this.regions.pickOnly([...moved, ...files]);
      this.did(`Move ${item}`, undo); // its name is a [guess]
    };
    this.clock.after(200, () => {
      if (!this.asks) go();
      else this.openDialog(this.asks.text, this.asks.buttons, 'Alert', (button) => { if (button !== 'Cancel') go(); });
    });
    return 'pressed';
  }

  /**
   * What lies between the locators goes, gets as much room before it, or comes once more [manual]. If regions are selected, only
   * those change [manual]. That both pieces of a region keep its name, and that a repeat moves what comes next, are each a [guess].
   */
  private section(what: 'cut' | 'insert' | 'repeat'): void {
    const { from, to } = this.cycle, long = to - from, undo = this.content(), chosen = this.regions.picked.length > 0;
    const parts: [from: number, to: number, by: number][] = what === 'cut' ? [[-Infinity, from, 0], [to, Infinity, -long]]
      : what === 'insert' ? [[-Infinity, from, 0], [from, Infinity, long]] : [[-Infinity, to, 0], [from, to, long], [to, Infinity, long]];
    const events = <T extends { at: number }>(list: T[], [start, end, by]: typeof parts[number]) => list.filter(({ at }) => at >= start && at < end).map((one) => ({ ...one, at: one.at + by }));
    /** What becomes of a region, and of what is in it. */
    const pieces = <T extends SimRegion>(one: T) => parts.flatMap((part) => {
      const [start, end, by] = part.map((ticks) => ticks / this.bar) as typeof part;
      const [first, last] = [Math.max(one.bar - 1, start), Math.min(one.bar - 1 + one.bars, end)];
      return first < last ? [{ part, piece: { ...one, bar: first + by + 1, bars: last - first } }] : [];
    });
    const goes = (one: object) => !chosen || this.regions.isPicked(one);
    const going = this.scores.filter(goes), laid = new Set(going.flatMap((one) => one.laid ?? []));
    const inside = new Map(this.tracks.map((on) => [on, { notes: on.notes.filter((one) => laid.has(one)), controls: on.controls.filter((one) => laid.has(one)) }]));
    for (const on of this.tracks) {
      const [notes, controls] = [on.notes.filter((one) => !laid.has(one)), on.controls.filter((one) => !laid.has(one))]; // played live
      Object.assign(on, chosen ? { notes, controls } : { notes: parts.flatMap((part) => events(notes, part)), controls: parts.flatMap((part) => events(controls, part)) });
      if (on.regions && !chosen) on.regions = on.regions.flatMap((one) => pieces(one).map(({ piece }) => piece));
    }
    this.scores = this.scores.flatMap((one) => (!going.includes(one) ? [one] : pieces(one).map(({ part, piece }) => {
      const { notes, controls } = inside.get(one.on)!, mine = <T extends object>(list: T[]) => list.filter((it) => one.laid?.includes(it));
      const [fresh, turns] = [events(mine(notes), part), events(mine(controls), part)];
      one.on.notes.push(...fresh);
      one.on.controls.push(...turns);
      return { ...piece, laid: [...fresh, ...turns] };
    })));
    this.audio.splice(0, Infinity, ...this.audio.flatMap((one) => (goes(one) ? pieces(one).map(({ piece }) => piece) : [one])));
    this.regions.pick([]);
    this.did({ cut: 'Cut Section', insert: 'Insert Silence', repeat: 'Repeat Section' }[what], undo); // its names are a [guess]
  }

  /** Every selected region goes, seen or not. */
  private deleteRegions(): void {
    const gone = this.regions.isolate();
    if (!gone.length) return;
    const [scores, audio] = [this.scores, [...this.audio]];
    const before = gone.map(({ on }) => ({ on, notes: on.notes, controls: on.controls, regions: on.regions }));
    for (const { on, it, notes, controls } of gone) {
      Object.assign(on, { notes: on.notes.filter((one) => !notes.includes(one)), controls: on.controls.filter((one) => !controls.includes(one)), ...(on.regions && { regions: on.regions.filter((one) => one !== it) }) });
      this.scores = this.scores.filter((one) => one !== it);
      this.audio.splice(0, Infinity, ...this.audio.filter((one) => one !== it));
    }
    if (this.drag.startsWith('Shuffle')) {
      const gaps = gone.flatMap(({ on, it }) => ('bars' in it ? [{ on, gap: it as SimRegion }] : []));
      for (const { on, gap } of gaps.sort((one, other) => other.gap.bar - one.gap.bar)) this.closeUp(on, gap); // from the back, so that those in front are still where they were
    }
    this.regions.pick([]);
    this.did('Delete', () => {
      for (const { on, ...rest } of before.reverse()) Object.assign(on, rest);
      this.scores = scores;
      this.audio.splice(0, Infinity, ...audio);
    });
  }

  /** With Shuffle, the others on the track move by the length of what was deleted [manual]. That it is those behind it, and to the left, is a [guess]. Audio stays where it is: no test needs that. */
  private closeUp(on: Strip, { bar, bars }: SimRegion): void {
    const behind = bar + bars, moved = new Map<object, object>();
    const nearer = <T extends { at: number }>(list: T[]) => list.map((one) => {
      if (one.at < (behind - 1) * this.bar) return one;
      const next = { ...one, at: one.at - bars * this.bar };
      moved.set(one, next);
      return next;
    });
    const shift = <T extends SimRegion>(one: T): T => (one.bar < behind ? one : { ...one, bar: one.bar - bars });
    Object.assign(on, { notes: nearer(on.notes), controls: nearer(on.controls), ...(on.regions && { regions: on.regions.map(shift) }) });
    this.scores = this.scores.map((one) => (one.on === on ? { ...shift(one), laid: one.laid?.map((it) => moved.get(it) ?? it) } : one));
  }

  /** With No Overlap, a later region cuts off what it covers of those that were brought in [manual]. What is left in front of it stays. */
  private cutOff({ on, bar: from, bars: long }: Score): void {
    const to = from + long;
    for (const one of this.scores) {
      const end = one.bar + one.bars;
      if (one.on !== on || end <= from || one.bar >= to) continue;
      const [bar, bars] = one.bar < from ? [one.bar, from - one.bar] : [to, end - to];
      const stays = (it: object) => (it as { at: number }).at >= (bar - 1) * this.bar && (it as { at: number }).at < (bar - 1 + bars) * this.bar;
      const gone = new Set(one.laid?.filter((it) => !stays(it)));
      Object.assign(on, { notes: on.notes.filter((it) => !gone.has(it)), controls: on.controls.filter((it) => !gone.has(it)) });
      Object.assign(one, { bar, bars });
    }
    this.scores = this.scores.filter(({ bars }) => bars > 0);
  }

  /** One region goes to the selected track, at the playhead. Several go back to their old tracks [both measured]. */
  private paste(): void {
    const undo = this.remember();
    const from = Math.min(...this.cutOut.map(({ bar }) => bar));
    const alone = this.cutOut.length === 1;
    const back = this.cutOut.map((one) => ({ ...one, on: alone ? this.selected : one.on, bar: this.place / this.bar + 1 + one.bar - from }));
    for (const one of back) {
      if (this.drag === 'No Overlap') this.cutOff(one);
      this.lay(one);
    }
    this.regions.pickOnly(back);
    if (back.length) this.did('Paste', undo);
  }

  /** The track then has the notes, just as if they had been played. */
  private lay(score: Score): void {
    const { on, held, bar } = score;
    const later = <T extends { at: number }>(list: T[] = []) => list.map((one) => ({ ...one, at: one.at + Math.round((bar - 1) * this.bar) }));
    const [notes, controls] = [later(held?.notes), later(held?.controls.filter(({ bytes: [status, number] }) => status !== 0xb0 || number !== 110))]; // 110 only holds the place
    on.notes.push(...notes);
    on.controls.push(...controls);
    score.laid = [...notes, ...controls];
    this.songs.edited = true;
    this.scores.push(score);
  }

  private isTrack(one: Strip): boolean {
    return one !== this.stereoOut && one !== this.master;
  }
}

const label = (one: Strip) => (one.kind === 'stereo-out' ? 'St Out' : squeeze(one.name)); // "St Out" [measured]
const over = (row: string, from: number, text: string) => row.slice(0, from) + text + row.slice(from + text.length);
const hex = (message: Uint8Array) => Array.from(message, (byte) => byte.toString(16).padStart(2, '0')).join(' ');

/** "0" [measured], "-64" to "+63" [manual]; the plus sign is a [guess]. */
const panText = (pan: number) => (pan > 0 ? `+${pan}` : String(pan));

/** The middle light on at 0 and the ring from the middle outwards: 0x56 [measured], the steps between a [guess]. */
const ring = (pan: number) => (pan === 0 ? 0x40 : 0) | 0x10 | (6 + Math.round((pan * 5) / 64));

/** "+0.1dB", "-oo dB" [manual]. */
const dbText = (db: number) => (db === -Infinity ? '-oo dB' : `${db < 0 ? '' : '+'}${db.toFixed(1)}dB`);

/**
 * Fader positions in dB. Two straight lines from 12443, that is 0.0 dB, to
 * 8178, that is -9.0 dB [measured in 13.0.1], and the top is +6 dB. Below and
 * above the curve is a [guess], so nothing may be built on it: read the
 * display. Logic keeps tenths of a dB [guess].
 */
const UNITY = 12443;
const TOP = 16383;
const [BENT, LOW] = [10450, 8178]; // -5 and -9 dB
const toDb = (value: number) => {
  if (value === 0) return -Infinity;
  const db = value >= UNITY ? (6 * (value - UNITY)) / (TOP - UNITY) : value >= BENT ? (-5 * (UNITY - value)) / (UNITY - BENT)
    : value >= LOW ? -9 + (4 * (value - LOW)) / (BENT - LOW) : -9 + 33.6 * Math.log10(value / LOW);
  return Math.round(db * 10) / 10;
};
const toFader = (db: number) => Math.round(db >= 0 ? UNITY + (db / 6) * (TOP - UNITY) : db >= -5 ? UNITY + (db / 5) * (UNITY - BENT)
  : db >= -9 ? LOW + ((db + 9) / 4) * (BENT - LOW) : LOW * 10 ** ((db + 9) / 33.6));
