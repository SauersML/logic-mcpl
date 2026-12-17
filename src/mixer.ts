/**
 * One track's volume, pan, mute and solo, on the desk. The desk has strips, not
 * tracks, and shows six letters for each. So right before every push we read
 * Logic's own list and compare the order (strips.ts). That is worth nothing any
 * more once something stirs: then we look again, or refuse.
 *
 * What is left: somebody moves a track in the few milliseconds before our push
 * arrives, or selects one in another bank, and the desk follows. Then it lands
 * on another track, and we never say "confirmed". If it
 * is our fader that they move just then, ours comes last; as long as they hold
 * it, their next move wins. And if two tracks with the same letters change
 * places, we notice it only by the selection. That dragging a track selects it
 * is a guess.
 */
import { refused } from './desk.js';
import type { Desk } from './desk.js';
import { notAtRest } from './logic.js';
import type { Change, Track } from './logic.js';
import { ECHO_STEP, FADER_TOP, STRIPS, STRIP_BUTTON } from './mackie.js';
import type { Heard, MackieSurface, Strip } from './mackie.js';
import { writes } from './modes.js';
import { regionsAgain, sameRegion } from './regions.js';
import { fits, likelyStrip, numbersOf, placeOf } from './strips.js';
import { notNow } from './tools/add-track.js';
import { findTrack, quoted } from './view.js';
import type { Chosen, Clock, Front, Region, Switch, UiWire } from './wires.js';

/** Logic writes "Volume" over the names for 2 s (seen in Logic 13); how long is a setting (manual). */
const SETTLE_MS = 5000;
/** How often we look for the strip before we give up, and how long we wait in between. The names may be covered. */
const LOOKS = 4;
const LOOK_AGAIN_MS = 1000;
/** The same after a step to another bank: for two seconds we don't believe the letters. */
const LOOKS_NEXT = 3;
/** Guess. How much later than its window Logic changes the desk. In Logic 13 text came after 16 ms, a light after 80. */
const DRAWN_MS = 150;
/** Logic 12.3 ended its greeting with the first fader in the middle, whatever its track had, and nobody has explained it. */
const STRAY = 0x2000;
/** The same height, but for rounding. */
const SAME = 0.01;
/** Guess. A fader that moved this recently may still be in somebody's hand. */
const RESTING_MS = 500;
/** Guess. After this long, Logic won't act any more on a push it hasn't answered. */
const LATE_MS = 10_000;
/** Guess. How often we look whether a track is selected now, after its header was pressed. */
const SELECTED_MS = 300;
/** Guess. How long the button in a header gets before the desk selects the same track. A late answer does no harm then. */
const HEADER_MS = 2000;
/** So long after that press the desk's letters may be another bank's: it follows the selection. The same time as after a press of its own. */
const FOLLOWS_MS = 2000;
/** How long a switch in a header gets to show what was pressed. Input monitoring showed it later than 0.6 s, and was right some seconds later [measured]. The most is a guess. */
const SHOWS_MS = 15_000;
/** How often we push for one value. */
const PUSHES = 5;
/** The most clicks of a knob that fit into one message. */
const CLICKS = 63;

/** The fader at 0 dB (seen in Logic 12.3). */
const UNITY = 12443;
/** The lowest fader that Logic has written a volume for. */
const LOWEST = { db: -9, fader: 8178 };
/** Two straight lines meet here. Ten faders between -9 and 0 dB lie on them, at most 0.03 dB off (seen in Logic 13). */
const BEND = { db: -5, fader: 10450 };
/** Guess. Below that a tenth of the height is this many dB less, so that the scale has no corner there. */
const TENTH = 33.6;
/** Our own scale. It is Logic's from -9 to 0 dB, and a guess below and above, but for the top at +6 dB. */
export const guessDb = (fader: number) => {
  if (fader >= UNITY) return (6 * (fader - UNITY)) / (FADER_TOP - UNITY);
  if (fader >= BEND.fader) return (BEND.db * (UNITY - fader)) / (UNITY - BEND.fader);
  if (fader >= LOWEST.fader) return LOWEST.db + ((BEND.db - LOWEST.db) * (fader - LOWEST.fader)) / (BEND.fader - LOWEST.fader);
  return LOWEST.db + TENTH * Math.log10(fader / LOWEST.fader);
};
export const guessFader = (db: number) => {
  if (db >= 0) return UNITY + (db / 6) * (FADER_TOP - UNITY);
  if (db >= BEND.db) return UNITY - (db / BEND.db) * (UNITY - BEND.fader);
  if (db >= LOWEST.db) return LOWEST.fader + ((db - LOWEST.db) / (BEND.db - LOWEST.db)) * (BEND.fader - LOWEST.fader);
  return LOWEST.fader * 10 ** ((db - LOWEST.db) / TENTH);
};

/** One height of a fader in dB: on our own scale, and as Logic wrote it. */
interface Height { ours: number; logic: number }
const NONE: Height = { ours: 0, logic: 0 };
/** If Logic writes something this far from our scale where that is measured, this Logic has another one. In dB. */
const ANOTHER = 0.3;
/** Between two heights that Logic has written, a volume can be told if they are no further apart than this. In dB. */
const APART = 5;
/** Logic writes tenths, so two heights say how steep its scale is only if they are this far apart. In dB. */
const STEEP = 3;

type Control = 'volume' | 'pan' | 'mute' | 'solo';
export const CALLED: Record<Switch, string> = { mute: 'mute', solo: 'solo', armed: 'record enable', monitor: 'input monitoring' };
/** A track by its number in Logic's list, and its name as a check. */
export interface Which {
  number: number;
  name?: string;
  /** Once this is aborted, nothing more is sent. */
  cancelled?: AbortSignal;
  /** Fader and knob only while Logic stands still: they are moved for a line, and nobody is meant to hear that. */
  atRest?: true;
}

export interface Moved<T> extends Change<T> {
  /** Why we stopped on the way. */
  why?: string;
}
/** What became of one switch. "untold": Logic doesn't show it now. "silent": pressed once, and it doesn't show that. "left": not pressed. "kept": not pressed, because Logic plays and it could be written down; `why` says more. */
export interface Flipped {
  number: number;
  name: string;
  what: Switch;
  on: boolean;
  before: boolean | undefined;
  after: boolean | undefined;
  how: 'done' | 'already' | 'untold' | 'silent' | 'left' | 'kept';
  why?: string;
}
/** `after` is only what Logic itself has written, in dB. `about` is where the fader stands by our own scale. It is missing where nobody knows how far that is from Logic's, and so is `before`. */
export interface Volume extends Moved<number> { about?: number }

/** What the desk shows of a track. */
export type Level = Pick<Track, 'number' | 'volumeDb' | 'volumeAbout' | 'volumeUnder' | 'volumeOver' | 'pan'>;
/** Logic's list of tracks, as the window shows it. */
export type List = Awaited<ReturnType<UiWire['tracks']>>;

interface Push<T> {
  read(strip: number): T | undefined;
  /** It is so already. */
  is(now: T): boolean;
  /** Logic has answered. */
  done(now: T, before: T): boolean;
  /** Sends everything in one breath. */
  send(strip: number, before: T): void;
  /** Called with each message while we wait. */
  watch?(strip: number): void;
}

export class Mixer {
  /** Counts what could mean that a strip is another track now. */
  private stirs = 0;
  /** Those among them that no push of ours can cause. */
  private strangers = 0;
  /** Faders that have stood above the bottom. With no song open, Logic 13 puts all of them there. */
  private readonly risen = new Set<number>();
  /** When a fader last moved without us, by strip. */
  private readonly moved = new Map<number, number>();
  /** When we last selected a track by its header. The desk knows nothing of that press. */
  private headerAt = -Infinity;
  /** Until when Logic may still act on a push that it hasn't answered. */
  private readonly late = new Map<Control | Switch | 'select', number>();
  private heights: Height[] = [NONE];
  /** Since the desk left the selected track's bank: which track is under its first strip, if that is sure, which one was selected then, and how many banks there are. */
  private away?: { first: number | undefined; selected: number | undefined; banks: number };
  /** Since a tool took the selection: which track the person had selected, which one we have, and how many there were. */
  private taken?: Taken;
  /** The steps that lead back from there. Some are left if somebody started playback meanwhile. */
  private readonly owed: Way[] = [];

  constructor(
    private readonly surface: MackieSurface,
    private readonly desk: Desk,
    private readonly ui: UiWire | undefined,
    private readonly clock: Clock,
    /** Why this isn't the song that is meant. */
    private readonly elsewhere?: (now: Front) => string | undefined,
    /** Told when what is selected was asked for, and stays. */
    private readonly kept: () => void = () => {},
  ) {
    surface.onHeard((heard, ours) => {
      const fader = heard.kind === 'fader' && !ours && heard.strip < STRIPS;
      if (heard.kind === 'fader' && heard.value > 0) this.risen.add(heard.strip);
      if (fader) this.moved.set(heard.strip, clock.now());
      // While Logic plays, automation moves the faders. Then only letters and lights can say that a strip is another track now.
      const stray = fader && desk.transport.state !== 'playing';
      if (stray || isSelect(heard)) this.strangers++;
      if (stray || isSelect(heard) || heard.kind === 'text') this.stirs++;
    });
  }

  /** A track whose automation is on Read may still go back to its old volume at the next playback. */
  async setVolume(which: Which, db: number): Promise<Volume> {
    let written: number | undefined;
    let known: boolean | undefined; // whether the fader stood where Logic had put it, when we came
    let sure: boolean | undefined; // whether we can tell the old volume from the new one, if Logic writes it
    let unsure = 0; // pushes without that
    const change = await this.reach(which, () => this.approach(which, 'volume', () => {
      const value = this.toFader(db);
      const near = (fader: number) => Math.abs(fader - value) <= ECHO_STEP;
      return {
        read: (strip) => {
          sure ??= known ??= this.told(strip) !== undefined;
          return this.surface.strip(strip).fader;
        },
        is: (now) => sure! && near(now),
        done: (now) => near(now) && (sure! || written !== undefined),
        send: (strip) => {
          written = undefined;
          this.slide(strip, value);
        },
        watch: (strip) => { written = this.written(strip) ?? written; },
      };
    }, (before, after) => {
      if (written === undefined || (sure && before === after)) return true;
      // When we touch a fader, Logic writes its old volume (seen in Logic 13). If it writes no other, it has told us nothing.
      if (sure && Math.abs(written - this.toDb(before)) < 0.05) {
        written = undefined;
        return true;
      }
      // Nobody knows the old one, so this may be it. At the next touch the old one is where the fader stands now.
      if (!sure && unsure++ === 0 && Math.abs(written - db) >= 0.15) return false;
      sure = true;
      this.learn({ ours: guessDb(after), logic: written });
      return Math.abs(written - db) < 0.15;
    }));
    const about = (fader: number | undefined) => (fader === undefined ? undefined : this.volumeAt(fader).volumeDb);
    return { ...change, before: known ? about(change.before) : undefined, after: change.confirmed ? written : undefined, about: about(change.after) };
  }

  /** From -64 to 63. The desk can only turn a knob on, never say where to. */
  setPan(which: Which, pan: number): Promise<Moved<number>> {
    let step = 1; // of pan, for one click: a guess, and then what Logic showed
    let clicks = 0;
    return this.reach(which, () => this.approach(which, 'pan', () => ({
      read: (strip) => numberIn(this.surface.strip(strip).value),
      is: (now) => now === pan,
      done: (now, before) => now !== before,
      send: (strip, before) => {
        const wanted = Math.round((pan - before) / step) || Math.sign(pan - before);
        clicks = Math.max(-CLICKS, Math.min(CLICKS, wanted));
        this.surface.turn(strip, clicks);
      },
    }), (before, after) => {
      step = (after - before) / clicks;
      return after === pan || step <= 0; // turned back: that wasn't us
    }));
  }

  setMute(which: Which, on: boolean): Promise<Change<boolean>> {
    return this.switch(which, 'mute', on, ({ muted }) => muted);
  }

  /** Whether `setArmed` and `setMonitor` can do anything. */
  get canArm(): boolean {
    return this.ui?.flip !== undefined;
  }

  /** Record enable: a take goes onto this track, too. Only by the track's header: the desk's light blinks, and says less. */
  setArmed(which: Which, on: boolean): Promise<Change<boolean>> {
    return this.byHeaderOnly(which, 'armed', on);
  }

  /** Input monitoring. The desk has no button for it. */
  setMonitor(which: Which, on: boolean): Promise<Change<boolean>> {
    return this.byHeaderOnly(which, 'monitor', on);
  }

  setSolo(which: Which, on: boolean): Promise<Change<boolean>> {
    return this.switch(which, 'solo', on, ({ solo }) => solo);
  }

  /**
   * For a moment after somebody has selected a track, nobody can say which strip is
   * whose: the desk moves, and Logic writes "Selected" over the names. If it is so
   * now, this waits for the end of that and resolves to true.
   */
  async unclear(): Promise<boolean> {
    const hidden = () => this.desk.transport.state === 'stopped' && this.showsLevels() && (this.moving() || this.surface.covered);
    if (!hidden()) return false;
    for (let look = 1; look < LOOKS && hidden(); look++) await this.desk.until(() => false, LOOK_AGAIN_MS);
    return true;
  }

  /**
   * Fader and pan of each track that is in the desk's view for certain. It only
   * looks, and only while Logic is stopped: automation moves faders. Call it
   * before the list is read, and what it returns with that list. `guess`: a
   * volume even where only our own scale says it. It is good enough to compare
   * two looks, and nobody should read it.
   */
  levels(guess = false): (list: List) => Promise<Level[]> {
    const { stirs } = this;
    const clear = () => this.desk.transport.state === 'stopped' && this.showsLevels();
    return async (list) => {
      if (!list.all || !clear()) return [];
      const numbers = await this.compare(list, stirs, (strips, whole) => numbersOf(strips, list.tracks, whole)) ?? [];
      return numbers.flatMap((number, i) => {
        const { value } = this.surface.strip(i);
        const fader = this.told(i);
        if (number === undefined || !clear()) return [];
        const pan = numberIn(value);
        return [{ number, ...(fader !== undefined && (guess ? { volumeDb: this.toDb(fader) } : this.volumeAt(fader))), ...(pan !== undefined && { pan }) }];
      });
    };
  }

  /**
   * Makes this the one selected track, by the button in its header: the header has its number, so twins are told apart, and it
   * doesn't matter which strip is whose. If nothing could be pressed there, the desk tries. For that, letters of its own are
   * enough: a wrong selection changes no sound, and Logic's list says afterwards which track it is. `after` is what the list
   * says then. Never pressed a second time, and the desk doesn't press at all if somebody selects a track while we are still
   * looking for this one. Unless it `stays`, the person gets their selection back with `giveBack`.
   */
  select(which: Which, stays = false): Promise<Change<Track>> {
    return this.desk.alone(async () => {
      this.ready('select');
      const { tracks, seen } = await this.list();
      const wanted = findTrack({ transport: {}, tracks, allTracksSeen: true }, which);
      const before = theSelected(tracks);
      if (stays) this.keeps();
      if (before === wanted) return { before, after: before, confirmed: true };
      const lying = stays || this.taken ? undefined : await this.ui?.regions?.(seen).catch(() => undefined);
      this.ready('select'); // reading all of it took a while
      if (which.cancelled?.aborted) throw refused('Cancelled');
      const { number, name } = wanted;
      if (!stays) {
        if (tracks.filter(({ selected }) => selected).length > 1) throw refused(SEVERAL);
        const { taken } = this; // a tool can select one track after the other
        this.taken = taken && !theirChoice(taken, before, tracks) ? { ...taken, ours: number, called: name, since: tracks.length } : { theirs: before, ours: number, called: name, of: tracks.length, since: tracks.length, lying };
      }
      const pressed = name === undefined ? undefined : await this.ui?.track?.(seen, { number, name }, chosen(tracks)).catch(() => undefined);
      if (pressed) {
        this.headerAt = this.clock.now();
        const after = await this.onceSelected(before, HEADER_MS);
        if (after?.number !== before?.number) return this.selected(wanted, before, after);
      }
      const after = await this.byDesk(which, wanted, tracks).catch((error) => {
        if (pressed) return this.onceSelected(before);
        throw error;
      });
      return this.selected(wanted, before, after);
    });
  }

  /** Selects it with the desk's button, if the same track as in `tracks` is still selected. What is selected then. Rejects if nothing was pressed. */
  private async byDesk(which: Which, wanted: Track, tracks: Track[]): Promise<Track | undefined> {
    const before = theSelected(tracks);
    const others = (now: Track[]) => theSelected(now)?.number !== before?.number;
    const { strip, tracks: now, seen } = await this.seek(which, Math.ceil(tracks.at(-1)!.number / STRIPS) + 1, others);
    if (others(now)) {
      const theirs = theSelected(now);
      if (theirs?.number === wanted.number && theirs.name === wanted.name) return theirs;
      throw refused('Somebody has just selected another track');
    }
    await this.ui?.calm?.(seen, chosen(now)).catch((error) => { throw refused(whyOf(error).replace(/\.$/, '')); });
    this.ready('select');
    if (which.cancelled?.aborted) throw refused('Cancelled');
    this.surface.pressStrip('select', strip);
    await this.settled(() => this.strips().every(({ selected }, i) => selected === (i === strip)));
    return this.nowSelected();
  }

  /** The track that the person has selected: not one that a tool has taken since, or that has come since. */
  theirs(tracks: Track[]): Track | undefined {
    const { taken } = this, now = theSelected(tracks);
    if (!taken || theirChoice(taken, now, tracks)) return now;
    const { theirs } = taken;
    return theirs && tracks.find(({ number, name }) => number === theirs.number && name === theirs.name);
  }

  /**
   * Right before a tool asks Logic for a new track, which Logic then selects by itself. Rejects if somebody has just selected another
   * one, or if the person plays or records: what they play on their keyboard would go to the new track for a moment. Returns what to call once the new one is there: from then on `giveBack` leads to what the person had. `tracks`: the list from
   * before, and `seen` what was in front then.
   */
  async lends(seen: Front, tracks: Track[]): Promise<(made: Track) => void> {
    const { taken } = this, now = theSelected(tracks);
    const earlier = taken && !theirChoice(taken, now, tracks) ? taken : undefined;
    const { theirs, of, lying } = earlier ?? { theirs: now, of: tracks.length, lying: await this.ui?.regions?.(seen).catch(() => undefined) };
    if (now) await this.ui?.calm?.(seen, chosen(tracks)); // with none selected there is nothing to lose
    const { state, ours } = this.desk.transport;
    if ((state === 'playing' && !ours) || state === 'recording') throw refused(this.waits!);
    return ({ number, name }) => {
      const moved = (track: number) => (track >= number ? track + 1 : track);
      this.taken = {
        theirs: theirs && { ...theirs, number: moved(theirs.number) }, ours: number, called: name, of: of + 1, since: tracks.length + 1,
        lying: lying?.map((one) => (one.track === undefined ? one : { ...one, track: moved(one.track) })),
      };
    };
  }

  /**
   * From a tool that is going to select regions, on whatever track: `regions` are all of them before that, and `tracks` the list. If the
   * tool selects no other track, there would be nothing else that remembers which ones the person had selected.
   */
  minds(tracks: Track[], regions: Region[]): void {
    const { taken } = this, now = theSelected(tracks);
    if (!now || (taken && !theirChoice(taken, now, tracks))) return;
    this.taken = { theirs: now, ours: now.number, called: now.name, of: tracks.length, since: tracks.length, lying: regions };
  }

  /** A tool has given this track another name. If it is the one that we had selected, it still is. */
  renamed({ number, name }: { number: number; name: string }, to: string): void {
    if (this.taken?.ours === number && this.taken.called === name) this.taken = { ...this.taken, called: to };
  }

  /** What is selected now was asked for, and stays. */
  keeps(): void {
    this.taken = undefined;
    this.kept();
  }

  /**
   * After a tool: selects again what the person had selected, by the track's header or, if that does nothing, by the desk, unless they
   * have chosen something else meanwhile: that stays.
   * Returns what to say then, or if it didn't work. Also while Logic plays: selecting changes no sound.
   */
  async giveBack(): Promise<string | undefined> {
    const { taken } = this;
    this.taken = undefined;
    if (!taken?.theirs) return undefined;
    let why = '';
    for (let look = 1; look <= LOOKS; look++) {
      try {
        const back = await this.desk.alone(() => this.selectAgain({ ...taken, theirs: taken.theirs! }));
        if (back === 'as it is') return undefined;
        if (back && 'theirs' in back) return `The person has selected ${back.theirs} meanwhile, and that stays.`;
        if (back) return await this.regionsBack(taken, back.moved);
        why = "it was pressed once, and Logic doesn't show it as selected";
        break;
      } catch (error) { // nothing was pressed
        why = whyOf(error).replace(/\.$/, '');
      }
      if (look < LOOKS) await this.desk.until(() => false, LOOK_AGAIN_MS);
    }
    return `The person had track ${taken.theirs.number} ${quoted(taken.theirs.name ?? '?', 60)} selected before this, and it couldn't be selected again${why.startsWith('A dialog is open') ? ' while the dialog is open' : `: ${why}`}. Tell them, or select it with logic_set_track.`;
  }

  /** Selecting a track has selected its regions with it. `moved`: by how many places their track has moved since. */
  private regionsBack({ theirs, lying }: Taken, moved: number): Promise<string | undefined> | undefined {
    if (!lying) return undefined;
    const before = lying.map((one) => (moved && one.track !== undefined && one.track >= theirs!.number ? { ...one, track: one.track + moved } : one));
    return regionsAgain(this.ui!, async () => (await this.list()).seen, before, () => this.desk.until(() => false, SELECTED_MS));
  }

  /** Whether the person has chosen other regions on the track that we had selected: with the track, all of them were. */
  private async theyPicked({ ours, lying }: Taken, seen: Front): Promise<boolean> {
    const its = lying?.filter(({ track }) => track === ours) ?? [];
    if (its.length < 2) return false;
    const now = (await this.ui?.regions?.(seen).catch(() => undefined))?.filter(({ selected }) => selected) ?? [];
    return now.length > 0 && now.length < its.length && now.every((one) => its.some((other) => sameRegion(one, other)));
  }

  /**
   * False if it was pressed and can't be seen. 'as it is': the person has their track already, or it is gone, or a region was chosen
   * on ours. `theirs`: the track they have selected instead. Rejects if nothing was pressed.
   */
  private async selectAgain(taken: Taken & { theirs: Track }): Promise<false | 'as it is' | { moved: number } | { theirs: string }> {
    const called = ({ number, name }: Track) => `track ${number} ${quoted(name ?? '?', 60)}`;
    const { theirs, ours, of } = taken;
    if (this.desk.transport.state === 'recording') throw refused('A take is running');
    const { tracks, seen } = await this.list();
    const now = theSelected(tracks);
    if (!now && tracks.some(({ selected }) => selected)) return { theirs: 'several tracks' };
    if (now && ours === theirs.number && now.number === ours && now.name === theirs.name) { // their own track all along: only their regions may be missing
      return await this.theyPicked(taken, seen) ? 'as it is' : { moved: 0 };
    }
    const places = [theirs.number, theirs.number + tracks.length - of]; // a track that came or went above it has moved it
    const isTheirs = (one: Track) => one.name === theirs.name && places.includes(one.number);
    if (now && now.number !== ours && isTheirs(now)) return 'as it is';
    if (now && theirChoice(taken, now, tracks)) return { theirs: called(now) };
    if (now?.number === ours && await this.theyPicked(taken, seen)) return 'as it is'; // some tools pick a region there themselves, so nobody is told that it was the person
    const [back, ...more] = tracks.filter((one) => one !== now && isTheirs(one));
    if (!back) return 'as it is'; // it is gone, or has another name: somebody wanted that
    if (more.length || back.name === undefined) throw refused("it can't be told from another track with the same name");
    const pressed = await this.ui?.track?.(seen, { number: back.number, name: back.name }, chosen(tracks));
    if (!pressed) throw refused("tracks can't be selected by their headers here");
    this.headerAt = this.clock.now();
    let after = await this.onceSelected(now, HEADER_MS);
    if (after?.number === now?.number) after = await this.byDesk({ number: back.number, name: back.name }, back, tracks).catch(() => this.onceSelected(now));
    if (after === undefined || after.number === now?.number) return false;
    return after.number === back.number ? { moved: back.number - theirs.number } : { theirs: called(after) }; // they have clicked just then
  }

  private selected(wanted: Track, before: Track | undefined, after: Track | undefined): Change<Track> {
    const confirmed = after?.number === wanted.number && after.name === wanted.name;
    if (!confirmed) this.late.set('select', this.clock.now() + LATE_MS);
    return { before, after, confirmed };
  }

  /** What Logic's list says. Undefined if it can't be read, or if it isn't one track. */
  private nowSelected(): Promise<Track | undefined> {
    return this.list().then(({ tracks }) => theSelected(tracks), () => undefined);
  }

  /** The same, once it is another track than before, or after `most` ms. */
  private async onceSelected(before: Track | undefined, most = SETTLE_MS): Promise<Track | undefined> {
    for (const end = this.clock.now() + most; ;) {
      await this.desk.until(() => false, SELECTED_MS);
      const now = await this.nowSelected();
      if ((now && now.number !== before?.number) || this.clock.now() >= end) return now;
    }
  }

  /**
   * A strip worth a try, in this bank or, step by step, in the others. If there is none, the desk goes back to where it was.
   * Ends early if `others` says that somebody has selected a track: then the desk is where they want it.
   */
  private async seek(which: Which, banks: number, others: (tracks: Track[]) => boolean): Promise<Look> {
    const start = this.labels();
    let seen = await this.look(which, likely);
    const done = () => seen.strip >= 0 || others(seen.tracks);
    for (const way of ['bankLeft', 'bankRight'] as const) {
      for (let i = 0; !done() && i < banks && await this.step(way, which); i++) seen = await this.look(which, likely, LOOKS_NEXT);
    }
    if (done()) return seen;
    for (let i = 0; i < banks && this.labels() !== start && await this.step('bankLeft', which); i++);
    throw refused("The desk can't tell in any of its banks which strip is this track. Select it in Logic by hand");
  }

  /**
   * Does it where the desk stands. If the track is in another bank, the desk goes there first, and back afterwards. Nothing gets
   * selected for that, and in Logic's window nothing moves [guess].
   */
  private async reach<T>(which: Which, job: () => Promise<T>): Promise<T> {
    await this.goHome();
    try {
      return await job();
    } catch (error) {
      if (!(error instanceof Elsewhere)) throw error;
      try {
        await this.goTo(which, error);
        return await job();
      } finally {
        await this.goHome();
      }
    }
  }

  /** Bank by bank to this track. After each step the letters have to say where the desk is, and it can't be further than one bank. */
  private goTo(which: Which, { first, tracks }: Elsewhere): Promise<void> {
    return this.desk.alone(async () => {
      const [selected, banks] = [theSelected(tracks)?.number, Math.ceil(tracks.length / STRIPS) + 1];
      for (let at = first; which.number < at || which.number >= at + STRIPS;) {
        const right = which.number > at;
        const moved = await this.step(right ? 'bankRight' : 'bankLeft', which, () => this.names());
        if (moved) this.owed.push(right ? 'bankLeft' : 'bankRight');
        this.away = { first: undefined, selected, banks }; // from here on it has to go back, whatever happens
        await this.quiet();
        const [from, to] = right ? [at + 1, at + 2 * STRIPS - 1] : [at - 2 * STRIPS + 1, at - 1];
        const where = () => (moved && !this.surface.covered ? placeOf(this.strips(), tracks, from, to) : undefined);
        // "Record Enable" lies over the names for a while, in every bank [measured]. Then some letters are no track's.
        const hidden = () => moved && this.strips().some(({ label }) => !tracks.some(({ name }) => fits(label, name)));
        for (let look = 1; look < LOOKS && where() === undefined && hidden(); look++) await this.desk.until(() => false, LOOK_AGAIN_MS);
        const now = where();
        if (now === undefined || Math.abs(now - at) > STRIPS) throw refused(UNTOLD);
        at = now;
        this.away = { first: at, selected, banks };
      }
      this.moved.clear(); // all the faders have moved with the bank, and nobody's hand was on them
    });
  }

  /**
   * Back to the bank with the light of the selected track, where the desk stands otherwise: the way it came, or, if somebody has
   * selected another one just then, wherever that is. If it can't go now, because Logic plays, it goes the next time.
   */
  async goHome(): Promise<void> {
    const { away } = this;
    if (!away) return;
    await this.desk.alone(async () => {
      const there = () => this.strips().some(({ selected }) => selected);
      const step = async (way: Way): Promise<boolean> => {
        const moved = await this.step(way, undefined, () => this.names());
        await this.quiet();
        return moved;
      };
      await this.quiet();
      for (let way = this.owed.at(-1); way && !there(); way = this.owed.at(-1)) {
        await step(way);
        this.owed.pop();
      }
      for (const way of ['bankLeft', 'bankRight'] as const) for (let i = 0; i < away.banks && !there() && await step(way); i++);
      this.moved.clear();
      this.owed.length = 0;
      this.away = undefined;
    }).catch(() => {});
  }

  /** Until nothing has come from Logic for a moment: a bank's letters, lights and faders come one by one. */
  private async quiet(): Promise<void> {
    for (let look = 0; look < 20; look++) {
      const { stirs } = this;
      await this.desk.until(() => this.stirs !== stirs, DRAWN_MS);
      if (this.stirs === stirs) return;
    }
  }

  /** One bank further. False if what the strips show stays the same: then there is none, or nobody could tell. */
  private async step(way: Way, which?: Which, shown = () => this.labels()): Promise<boolean> {
    this.ready('bank');
    if (which?.cancelled?.aborted) throw refused('Cancelled');
    const before = shown();
    this.surface.press(way);
    const moved = await this.desk.until(() => shown() !== before, LOOK_AGAIN_MS);
    await this.desk.until(() => false, DRAWN_MS); // two quick presses would be one
    return moved;
  }

  /** By the switch in the track's header if Logic shows one, and by the desk if not. */
  private async switch(which: Which, button: 'mute' | 'solo', on: boolean, read: (strip: Strip) => boolean | undefined): Promise<Change<boolean>> {
    return await this.flip(which, button, on) ?? this.reach(which, () => this.push(which, button, {
      read: (strip) => read(this.surface.strip(strip)),
      is: (now) => now === on,
      done: (now) => now === on,
      send: (strip) => this.surface.pressStrip(button, strip),
    }));
  }

  private async byHeaderOnly(which: Which, what: 'armed' | 'monitor', on: boolean): Promise<Change<boolean>> {
    const change = await this.flip(which, what, on);
    if (!change) throw refused(`Logic shows no switch for ${CALLED[what]} in this track's header now. Not every track has one, and the person can hide it with Track > Configure Track Header`);
    return change;
  }

  /** One switch, by the track's own header. Undefined, with nothing pressed, if Logic shows no such switch or doesn't say how it stands. */
  private async flip(which: Which, what: Switch, on: boolean): Promise<Change<boolean> | undefined> {
    if (!this.ui?.flip) return undefined;
    const { all: [one], why } = await this.flips([what], (tracks) => [{ track: findTrack({ transport: {}, tracks, allTracksSeen: true }, which), what, on }], which.cancelled);
    if (!one || one.how === 'untold') return undefined;
    if (one.how === 'kept') throw this.whilePlaying(one, one.why!);
    if (one.how === 'left') throw refused(why ?? 'Something came between');
    return { before: one.before, after: one.after, confirmed: one.how !== 'silent' };
  }

  /** The same for several tracks, or for all that Logic lists. `why`: something came between, and those that are "left" weren't pressed. */
  setSwitches(which: Which[] | 'all', wanted: Partial<Record<Switch, boolean>>, cancelled?: AbortSignal): Promise<{ all: Flipped[]; list: List; why?: string | undefined; unseen?: string | undefined }> {
    const whats = (Object.keys(CALLED) as Switch[]).filter((what) => wanted[what] !== undefined);
    return this.flips(whats, (tracks) => {
      const chosen = which === 'all' ? tracks : which.map((one) => findTrack({ transport: {}, tracks, allTracksSeen: true }, one));
      return whats.flatMap((what) => chosen.map((track) => ({ track, what, on: wanted[what]! })));
    }, cancelled);
  }

  /**
   * Switches, each by its track's own header. That has number and name, so nothing has to be selected, the desk can stand anywhere
   * and twins are told apart. The tracks are read once before and then until all of them show it. Each is pressed once at most: a
   * second press would take the first one back, and Logic can be late to show it. Two tracks can play the same channel, and then one
   * press changes both. Those mostly have the same name, so of several with one name each waits until the one before shows it.
   */
  private flips(whats: Switch[], choose: (tracks: Track[]) => { track: Track; what: Switch; on: boolean }[], cancelled?: AbortSignal): Promise<{ all: Flipped[]; list: List; why?: string | undefined; unseen?: string | undefined }> {
    return this.desk.alone(async () => {
      const may = (harmless: boolean) => whats.forEach((what) => this.mayFlip(what, harmless));
      may(this.ui?.modes !== undefined); // whether it is, comes next
      const { seen, ...list } = await this.list();
      const all = choose(list.tracks).map(({ track, what, on }): Flipped => {
        const one: Flipped = { number: track.number, name: track.name ?? '?', what, on, before: undefined, after: undefined, how: 'left' };
        this.sees(one, track.name === undefined ? undefined : track);
        return one;
      });
      // If somebody has begun to play while the list was read, the desk hears of it a moment later.
      if (all.some(({ how, what }) => how === 'left' && WRITTEN.has(what))) await this.desk.until(() => this.plays, DRAWN_MS);
      const harmless = await this.holdBack(all, list.tracks, seen);
      for (let pressed = false; ; pressed = true) {
        const left = all.filter(({ how }) => how === 'left');
        const next = left.filter((one, i) => !left.slice(0, i).some(({ name, what }) => name === one.name && what === one.what));
        if (!next.length) return { all, list };
        try {
          may(harmless); // reading the list took a while
          if (cancelled?.aborted) throw refused('Cancelled');
          const { did, why } = await this.ui!.flip!(seen, next.map(({ number, name, what, on }) => ({ track: { number, name }, switch: what, on })));
          const sent = next.filter((_, i) => did[i] === 'pressed' || did[i] === 'unknown');
          next.forEach((one, i) => {
            if (did[i] === 'none') one.how = 'untold';
            if (did[i] === 'already') [one.how, one.after] = ['already', one.on];
          });
          const { tracks: now, unseen } = await this.onceFlipped(sent);
          for (const { how, what } of sent) if (how === 'silent') this.late.set(what, this.clock.now() + LATE_MS);
          if (why !== undefined || did.length < next.length || sent.some(({ how }) => how === 'silent')) return { all, list, why: why ?? unseen ?? 'Logic has to show the ones before first', unseen };
          for (const one of left) if (one.how === 'left') this.sees(one, now?.find(({ number, name }) => number === one.number && name === one.name));
        } catch (error) {
          if (!pressed) throw error;
          return { all, list, why: whyOf(error) };
        }
      }
    });
  }

  /** While Logic plays: keeps back what could be written into the song. True if all the rest can go on. */
  private async holdBack(all: Flipped[], tracks: Track[], seen: Front): Promise<boolean> {
    if (this.desk.transport.state !== 'playing' || !this.ui?.modes) return false;
    const risky = all.filter(({ how, what }) => how === 'left' && WRITTEN.has(what));
    if (!risky.length) return true;
    const modes = await this.ui.modes(seen);
    for (const one of risky) {
      const why = writes(one, tracks, modes);
      if (why) Object.assign(one, { how: 'kept', why });
    }
    return true;
  }

  /** The same for one track and its fader. Rejects if it could be written, and is false if Logic doesn't play. */
  private async harmless(which: Which): Promise<boolean> {
    if (which.atRest || this.desk.transport.state !== 'playing' || !this.ui?.modes) return false;
    const { tracks, seen } = await this.list();
    const track = findTrack({ transport: {}, tracks, allTracksSeen: true }, which);
    const why = writes(track, tracks, await this.ui.modes(seen));
    if (why) throw this.whilePlaying(track, why);
    return true;
  }

  /** Whether what is changed now can be heard at once. */
  get plays(): boolean {
    return this.desk.transport.state === 'playing';
  }

  /** Why what has to wait for the end of playback has to wait now. Undefined if nothing plays any more. */
  get waits(): string | undefined {
    return notAtRest(this.desk.transport);
  }

  private whilePlaying({ number, name }: { number: number; name?: string | undefined }, why: string): Error {
    const { waits } = this;
    return refused(`While Logic plays, this can't be done on track ${number} ${quoted(name ?? '?', 60)}: ${why}${waits ? `. ${waits}` : ''}`);
  }

  /** What a header says of a switch, before that is pressed. */
  private sees(one: Flipped, track: Track | undefined): void {
    one.before = one.after = track?.[one.what];
    one.how = one.before === undefined ? 'untold' : one.before === one.on ? 'already' : 'left';
  }

  /** Until the headers say what was pressed, or for so long that they won't any more. Returns what they said last. */
  private async onceFlipped(sent: Flipped[]): Promise<{ tracks?: Track[]; unseen?: string }> {
    for (const end = this.clock.now() + SHOWS_MS; ;) {
      if (sent.length) await this.desk.until(() => false, SELECTED_MS);
      const now = await this.list().then(({ tracks }) => ({ tracks }), (error) => ({ unseen: whyOf(error) })), tracks = 'tracks' in now ? now.tracks : undefined;
      for (const one of sent) {
        one.after = tracks?.find(({ number, name }) => number === one.number && name === one.name)?.[one.what];
        one.how = one.after === one.on ? 'done' : 'silent';
      }
      if (sent.every(({ how }) => how === 'done') || this.clock.now() >= end) return now;
    }
  }

  /** Throws unless this switch may be pressed now. What is armed or monitored can change while Logic plays: no automation has that. */
  private mayFlip(what: Switch, harmless: boolean): void {
    this.desk.ready();
    if (this.plays && WRITTEN.has(what) && !harmless) throw refused(`${PLAYING}. ${this.waits}`);
    this.refuseIfLate(what, CALLED[what]);
  }

  /**
   * Pushes until it is `enough`: how far one push goes is a guess, and Logic
   * shows where it went. Never again after an answer that didn't come, and
   * never after somebody else has moved it: then it stays where they put it.
   */
  private async approach(
    which: Which, control: Control, next: () => Push<number>, enough: (before: number, after: number) => boolean,
  ): Promise<Moved<number>> {
    let now = await this.push(which, control, next());
    const { before } = now;
    for (let pushes = 1; pushes < PUSHES; pushes++) {
      if (!now.confirmed || now.before === undefined || now.after === undefined || enough(now.before, now.after)) break;
      try {
        now = await this.push(which, control, next(), now.after);
      } catch (error) {
        return { ...now, before, why: whyOf(error) };
      }
    }
    return { ...now, before };
  }

  /** One push for one track. Rejects if nothing was sent. `left`: where our last push left it. */
  private push<T>(which: Which, control: Control, { read, is, done, send, watch }: Push<T>, left?: T): Promise<Moved<T>> {
    return this.desk.alone(async () => {
      const began = this.clock.now();
      const ready = (harmless: boolean) => {
        if (which.atRest && this.plays) throw refused(this.waits!);
        this.ready(control, harmless);
      };
      ready(this.ui?.modes !== undefined); // whether it is, comes next
      await this.harmless(which); // a no comes before the desk goes to another bank for it
      const strip = await this.find(which), here = this.names();
      const harmless = await this.harmless(which); // the search took a while
      if (harmless && this.names() !== here) throw refused(UNTOLD);
      ready(harmless); // and so did the look
      const before = read(strip);
      if (before === undefined) throw refused(UNREAD[control]);
      if (left !== undefined && before !== left) throw refused('Somebody or something else has moved it since');
      if (is(before)) return { before, after: before, confirmed: true };
      const movedAt = this.moved.get(strip);
      const own = control === 'volume' || !harmless; // while Logic plays, a line may move the fader, and that is nothing to the others
      if (own && (movedAt ?? -Infinity) > began - RESTING_MS) throw refused(`Somebody or something has just moved this fader${harmless ? `. ${TAKES_BACK}` : ''}`);

      const [names, strangers] = [this.names(), this.strangers];
      const back = () => own && harmless && this.moved.get(strip) !== movedAt;
      const same = () => this.names() === names && this.strangers === strangers && !back();
      if (which.cancelled?.aborted) throw refused('Cancelled');
      send(strip, before);
      const confirmed = await this.settled(() => {
        watch?.(strip);
        const now = read(strip);
        return same() && now !== undefined && done(now, before);
      });
      if (!confirmed) this.late.set(control, this.clock.now() + LATE_MS);
      return { before, after: same() ? read(strip) : undefined, confirmed, ...(!confirmed && back() && { why: TAKES_BACK }) };
    });
  }

  /** Which strip is this track, at this moment? Rejects unless the order of the strips proves it. */
  private async find(which: Which): Promise<number> {
    const { strip, tracks, first } = await this.look(which, proven);
    if (this.away && theSelected(tracks)?.number !== this.away.selected) throw refused('Somebody has just selected another track, and the desk went there');
    if (strip >= 0) return strip;
    throw first === undefined ? refused(UNTOLD) : new Elsewhere(first, tracks);
  }

  /** Compares Logic's list with the strips in view, until `choose` finds one. -1 if it never did. */
  private async look(which: Which, choose: Choose, times = LOOKS): Promise<Look> {
    for (let look = 1; ; look++) {
      const { stirs } = this;
      const list = await this.list();
      const { tracks } = list;
      const { number } = findTrack({ transport: {}, tracks, allTracksSeen: true }, which);
      const { strip, first } = await this.compare(list, stirs, (strips, whole): Found => {
        const { away } = this;
        if (away?.first !== undefined) return { strip: placeOf(strips, tracks, away.first, away.first) === undefined ? -1 : number - away.first, first: undefined };
        const strip = choose(strips, tracks, whole, number);
        return strip >= 0 || choose !== proven ? { strip, first: undefined } : counted(strips, tracks, number);
      }) ?? NOWHERE;
      // What is left of a name under a message can look like another one, and what we saw there has changed as soon as the message goes.
      if (((strip >= 0 || first !== undefined) && !this.surface.covered) || look === times) return { strip, tracks, first, seen: list.seen };
      await this.desk.until(() => false, LOOK_AGAIN_MS);
    }
  }

  /** Undefined if list and strips may not be from the same moment. `stirs`: from before the list was read. */
  private async compare<T>({ tracks, shut = [], more }: List, stirs: number, say: (strips: Strip[], whole: boolean) => T): Promise<T | undefined> {
    // With more tracks than strips the desk can stand anywhere: it follows the selection. There are more than the list says if it
    // ends with a closed stack or below the window's edge, or if the selected one isn't in it.
    const last = Math.max(...tracks.map((track) => track.number));
    const whole = last <= STRIPS && !more && !shut.includes(last) && tracks.some((track) => track.selected);
    // The list can know of a click that isn't on the desk yet. They are from the same moment if nothing comes for a while.
    await this.desk.until(() => this.stirs !== stirs, DRAWN_MS);
    return this.stirs === stirs && !this.moving() ? say(this.strips(), whole) : undefined;
  }

  /** A press of ours, on the desk or in the window, may just be moving the strips on to other tracks. */
  private moving(): boolean {
    return this.surface.layout === undefined || this.clock.now() - this.headerAt < FOLLOWS_MS;
  }

  private async list(): Promise<List & { seen: Front }> {
    if (!this.ui) throw refused("macOS Accessibility isn't allowed for this program, and without the track list the desk can't tell the tracks apart");
    const seen = await this.ui.front();
    const why = notNow(seen) ?? this.elsewhere?.(seen);
    if (why) throw refused(why);
    const list = await this.ui.tracks(seen);
    if (!list.all) throw refused("The track list couldn't be read to its end");
    return { ...list, seen };
  }

  /** Throws unless it is safe to push, and the desk is on its page of names, volumes and pans. `harmless`: it is, although Logic plays. */
  private ready(control: Control | 'select' | 'bank', harmless = control === 'bank' && this.ui?.modes !== undefined): void {
    this.desk.ready();
    if (this.plays) {
      if (control === 'select') throw refused(this.waits!);
      if (!harmless) throw refused(`${PLAYING}. ${this.waits}`);
    }
    if (!this.showsLevels()) throw refused("The desk's faders and knobs may not be volume and pan now");
    const pressed = control === 'bank' ? 'select' : control;
    this.refuseIfLate(pressed, pressed);
  }

  private refuseIfLate(control: Control | Switch | 'select', called: string): void {
    if (this.clock.now() < (this.late.get(control) ?? -Infinity)) throw refused(`Logic hasn't answered our last push on ${called}, and may still act on it`);
  }

  /** Where a fader stands, unless that may be only a first value, before Logic has said anything about the track. */
  private told(strip: number): number | undefined {
    const { fader } = this.surface.strip(strip);
    return (fader === 0 && !this.risen.has(strip)) || (fader === STRAY && strip === 0) ? undefined : fader;
  }

  /** On other pages, or with FLIP on, a fader can be a pan, a send or an EQ (manual, "Fader Behavior in Other Modes"). */
  private showsLevels(): boolean {
    return this.surface.mode === 'PN' && this.surface.isLit('flip') === false;
  }

  /** All in one breath, so that nothing can come between touching and letting go. */
  private slide(strip: number, value: number): void {
    try {
      this.surface.touch(strip, true);
      this.surface.moveFader(strip, value);
    } finally {
      this.surface.touch(strip, false);
    }
  }

  /** Whether it holds within a few seconds, and still does a moment later. */
  private async settled(holds: () => boolean): Promise<boolean> {
    const end = this.clock.now() + SETTLE_MS;
    while (this.clock.now() < end) if (await this.desk.shown(holds, end - this.clock.now())) return true;
    return false;
  }

  private strips(): Strip[] {
    return Array.from({ length: STRIPS }, (_, strip) => this.surface.strip(strip));
  }

  private labels(): string {
    return this.strips().map(({ label }) => label).join();
  }

  private names(): string {
    return this.strips().map(({ label, selected }) => `${label} ${selected}`).join();
  }

  /** The volume in dB, if Logic is writing it under this strip: "+0.0 dB" (seen in Logic 13), "-oo dB" (manual). At the last strip it ends with the row. */
  private written(strip: number): number | undefined {
    const [row, last] = [this.surface.lowerRow, strip === STRIPS - 1];
    const [, db] = (last ? /(?:^| )(-oo|[+-]?\d+(?:\.\d+)?) ?dB *$/ : /^(-oo|[+-]?\d+(?:\.\d+)?) ?dB/).exec(row.slice((last ? strip - 1 : strip) * 7)) ?? [];
    return db === undefined ? undefined : db === '-oo' ? -Infinity : Number(db);
  }

  /** Of heights close to each other only the newest stays: Logic writes tenths, too coarse to measure a step between them. */
  private learn(height: Height): void {
    if (!Number.isFinite(height.ours) || !Number.isFinite(height.logic)) return;
    const apart = (one: Height) => Math.min(Math.abs(one.ours - height.ours), Math.abs(one.logic - height.logic)) > 0.5;
    this.heights = [...this.heights.filter(apart), height];
  }

  /** What can be said about a fader there. What can't is there as undefined, because it may have been known before. */
  private volumeAt(fader: number): Record<'volumeDb' | 'volumeUnder' | 'volumeOver', number | undefined> & { volumeAbout: boolean } {
    const db = guessDb(fader), measured = (ours: number) => ours >= LOWEST.db && ours <= 0;
    const ours = !this.heights.some((one) => measured(one.ours) && Math.abs(one.ours - one.logic) > ANOTHER);
    const told = [NONE, ...this.heights];
    const known = [...told, ...(ours ? [{ ours: LOWEST.db, logic: LOWEST.db }] : [])].sort((one, other) => one.ours - other.ours);
    const written = db === -Infinity || told.some((one) => Math.abs(one.ours - db) < SAME);
    const [under, over] = [known.find((one) => one.ours > db), known.findLast((one) => one.ours < db)];
    if (written || (ours && measured(db)) || (under && over && under.logic - over.logic <= APART)) {
      return { volumeDb: this.toDb(fader), volumeAbout: !written, volumeUnder: undefined, volumeOver: undefined };
    }
    return { volumeDb: undefined, volumeAbout: false, volumeUnder: db < 0 ? under!.logic : undefined, volumeOver: db < 0 ? undefined : over!.logic }; // 0 dB is always known
  }

  private toFader(db: number): number {
    return Math.max(0, Math.min(FADER_TOP, Math.round(guessFader(across(this.heights, 'logic', 'ours', db)))));
  }

  private toDb(fader: number): number {
    return across(this.heights, 'ours', 'logic', guessDb(fader));
  }
}

/** From one scale to the other, on the line between the two heights around it that we know. Outside of them it goes on as steep as it was. */
function across(heights: Height[], from: keyof Height, to: keyof Height, db: number): number {
  const [a, ...more] = [...heights].sort((one, other) => Math.abs(one[from] - db) - Math.abs(other[from] - db));
  if (!a) return db;
  const b = more.find((one) => one[from] > db !== a[from] > db) ?? more.find((one) => Math.abs(one[from] - a[from]) >= STEEP);
  return a[to] + (db - a[from]) * (b ? (a[to] - b[to]) / (a[from] - b[from]) : 1);
}

const PLAYING = "While Logic plays, this can write over the track's automation, and we can't see whether that is on";
const TAKES_BACK = 'While Logic plays, a line of automation on the track has the last word';
/** What Logic can write down as automation. It has none for record enable and input monitoring. */
const WRITTEN = new Set<Switch>(['mute', 'solo']);

const UNREAD: Record<Control, string> = {
  volume: "Logic hasn't shown where this fader is",
  pan: "The desk doesn't show this track's pan as a number",
  mute: "While any track is soloed, Logic lights the mute light of all others too, so the desk can't tell which are muted. End the solo first",
  solo: "Logic hasn't shown whether this track is soloed",
};

const UNTOLD = "The desk can't tell for certain which of its strips is this track. Ask again with select: true in logic_set_track. If that doesn't settle it, the person can select the track in Logic";

type Way = 'bankLeft' | 'bankRight';
const SEVERAL = "The person has several tracks selected, and that couldn't be put back afterwards. If they don't need it any more, select one with select: true in logic_set_track";
/** `strip` is -1 if none is sure. `first`: the track isn't in view, and this one is under the first strip. */
interface Found { strip: number; first: number | undefined }
const NOWHERE: Found = { strip: -1, first: undefined };
interface Look extends Found { tracks: Track[]; seen: Front }
/** The desk can count its way to the track. */
class Elsewhere extends Error {
  constructor(readonly first: number, readonly tracks: Track[]) {
    super(refused(UNTOLD).message);
  }
}

/**
 * In a long song: counted from the selected track. That needs a list with every number from 1. In view it is only believed if the
 * letters of the whole bank stand nowhere else near it, or two tracks on one strip could shift them unseen.
 */
function counted(strips: Strip[], tracks: Track[], wanted: number): Found {
  if (tracks.length <= STRIPS || tracks.some(({ number }, i) => number !== i + 1)) return NOWHERE;
  const firsts = new Set(numbersOf(strips, tracks, false).flatMap((number, i) => (number === undefined ? [] : [number - i])));
  const [first] = firsts;
  if (firsts.size !== 1 || first === undefined) return NOWHERE;
  if (wanted < first || wanted >= first + STRIPS) return { strip: -1, first };
  const letters = strips.map(({ label }) => ({ label }));
  return placeOf(letters, tracks, first - STRIPS + 1, first + STRIPS - 1) === first ? { strip: wanted - first, first: undefined } : NOWHERE;
}
type Choose = (strips: Strip[], tracks: Track[], whole: boolean, number: number) => number;
const proven: Choose = (strips, tracks, whole, number) => numbersOf(strips, tracks, whole).indexOf(number);
const likely: Choose = (strips, tracks, whole, number) => {
  const strip = proven(strips, tracks, whole, number);
  return strip >= 0 ? strip : likelyStrip(strips, tracks, number);
};

/** What the person had selected before a tool took another track, and what lay there. `of`: how many tracks there were then, `since`: when ours was selected last. */
interface Taken {
  theirs: Track | undefined;
  ours: number;
  called: string | undefined;
  of: number;
  since: number;
  /** Missing if Logic didn't tell. */
  lying?: Region[];
}

/**
 * Whether the person has chosen this track since. Not if none is: then a bus is selected [measured]. If ours is gone, Logic takes a
 * neighbour [guess]. And ours can have another number by now, if somebody has moved it: then none of its name stands at the old one.
 * The one at our number is a new one of theirs if there are more tracks than before, and ours stands further down.
 */
function theirChoice({ ours, called, since }: Taken, now: Track | undefined, tracks: Track[]): boolean {
  if (now === undefined) return false;
  if (now.number === ours) return tracks.length > since && called !== undefined && now.name !== called && tracks.some(({ number, name }) => number > ours && name === called);
  if (tracks.length !== since && Math.abs(now.number - ours) === 1) return false;
  return called === undefined || now.name !== called || tracks.some(({ number, name }) => number === ours && name === called);
}

/** Those that are selected, as the helper compares them right before a press. */
const chosen = (tracks: Track[]): Chosen[] => tracks.filter(({ selected }) => selected).map(({ number, name }) => ({ number, name }));

/** The one selected track, if it is one. */
function theSelected(tracks: Track[]): Track | undefined {
  const [track, ...more] = tracks.filter((one) => one.selected);
  return more.length ? undefined : track;
}

const isSelect = (heard: Heard) => heard.kind === 'light' && heard.id >= STRIP_BUTTON.select && heard.id < STRIP_BUTTON.select + STRIPS;
const numberIn = (text: string) => (/^[+-]?\d+$/.test(text) ? Number(text) : undefined);

/** The reason without "Nothing was done", which isn't true for a call that has done something before. */
export function whyOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/ Nothing was (done|pressed)\.$/, '');
}
