import { basename, extname, join } from 'node:path';
import { lineText, SCALES } from '../automation.js';
import type { Seated, SongComparer } from '../compare-song.js';
import { doing } from '../doing.js';
import { GIVEN } from '../instruments.js';
import { notAtRest } from '../logic.js';
import type { Session } from '../logic.js';
import type { Near } from '../nearby.js';
import { meter } from '../notes.js';
import { automationAside, hides, makeRoom } from '../panes.js';
import { isPlayed, soundTitles } from '../patina-folder.js';
import type { Lane, PatinaSong, PatinaTrack } from '../patina-folder.js';
import type { Known, LookAt } from '../picture.js';
import { needsWindow, opensWindows } from '../plug-in.js';
import type { Answer, Tool } from '../server.js';
import { isSong } from '../songs.js';
import type { OurSongs, SongDisk } from '../songs.js';
import { decibels, duration, panned, quoted } from '../view.js';
import type { Clock, Front, UiWire } from '../wires.js';
import type { Desk } from '../desk.js';
import { SURE, takesPlayback } from '../sure.js';
import { addTrack, notNow } from './add-track.js';
import type { Saw } from './add-track.js';
import { HalfALine, minutesFor, MovesAlready } from './automate.js';
import { reasonOf } from './bounce.js';
import { canPlace } from './place-part.js';

/** Where Logic's faders end. */
const [LOWEST, HIGHEST] = [-60, 6];
/** logic_automate wants to hear that we can wait if a line has more corners than 50, and it may add one at each end. */
const SHORT = 48;
/** Minutes. A song that takes longer is only begun if whoever asks can wait. */
const LONG = 10;
/** So many tracks a step can add: a new one, and the one that Logic makes for the notes. */
const STEP = 2;
/** So far apart, two volumes are not the same. */
const NEAR_DB = 0.15;

type LayUi = UiWire & Required<Pick<UiWire, 'regions' | 'tempo' | 'strip' | 'offer'>>;
export const canLay = (ui: UiWire | undefined): ui is LayUi => ui?.regions !== undefined && ui.tempo !== undefined && ui.strip !== undefined && ui.offer !== undefined && canPlace(ui);

export interface Means {
  ui: LayUi;
  /** Whether logic_automate can turn the knobs of plug-ins. */
  knobs: boolean;
  /** Whether logic_import_audio is there. */
  audio: boolean;
  /** Compares a finished song with Patina's. Only where Logic's Event List can be read. */
  comparer?: SongComparer;
  clock: Clock;
  desk: Desk;
  session(): Session;
  /** Reads the tracks and what the desk shows of them, for session(). */
  refresh(): Promise<unknown>;
  /** Where songs are saved, and what is there. */
  folder: string;
  disk: Pick<SongDisk, 'times'>;
  /** Puts a sound file where Logic's import windows can get to it. */
  near: Near;
  /** Reads the folder that Patina has written. */
  read(folder: string): Promise<PatinaSong>;
  ours: OurSongs;
  /** Runs another of our tools within this one's turn. */
  use(tool: string, args: object, cancelled: AbortSignal): Promise<Answer>;
  saw: Saw;
  lookAt: LookAt;
}

/** A track in Logic's list. */
interface Seat { number: number; name: string }
/** All tracks, and which of them have a region with one of these names, or with any. */
interface Survey { tracks: Seat[]; holding(titles?: string[]): number[] }
/** A track of ours as it is now. `fresh`: this call has made it, or finished it. `whole`: a later call has nothing to do on it. */
interface Laid extends Seat { said: string; fresh: boolean; whole: boolean; /** Its sound, its fader or its pan isn't as in Patina. */ off: boolean }

/** The track is in the song and saved. Only the look at it afterwards didn't come about. */
class NotLookedAt extends Error {}

/**
 * Lays a whole Patina song out in Logic. It is made of the other tools: this
 * file only knows in which order. What is there already is read from Logic each
 * time, so it can stop anywhere and go on later. A track belongs to one of
 * Patina's if it, or a region on it, has the name of that one or of its sound,
 * which Logic gives to a new track; or a region with the name of its audio file.
 */
export function openPatinaTool({ ui, knobs, audio, comparer, clock, desk, session, refresh, folder, disk, near, read, ours, use, saw, lookAt }: Means): Tool {
  /** A track that was begun and isn't finished, for the next call. Logic may still call it "Inst 3", and without a name nobody has seen yet whether it came. */
  let begun: { home: string; track: string; number: number; name?: string } | undefined;

  /** Lines of ours that stopped halfway, and what there was to say about it. If that call was cut off, nobody has heard it. */
  const halves = new Map<string, { said: string; heard: boolean }>();

  /** What is whole, by song and by its name in Patina, and what there was to say about it then. */
  const finished = new Map<string, Map<string, Laid & { at: number }>>();

  /** Our own older sounds that had to make room in this call. */
  let replaced: string[] = [];

  /** What to say about the button that keeps all tracks in sight, once this call has pressed it. */
  let zoomed = '';

  /** While automation is in sight, Logic doesn't tell what lies on the tracks. If the person had it there, it comes back at the end. */
  const aside = automationAside({ ui, clock });

  /** What is in front, if it is this song and Logic may be touched. */
  const calm = async (home: string, cancelled: AbortSignal): Promise<Front> => {
    if (cancelled.aborted) throw new Error('Cancelled');
    const front = await ui.front();
    const why = notNow(front);
    if (why) throw new Error(why);
    if (!isSong(front, home)) throw new Error('Another project is in front now');
    const running = notAtRest(session().transport);
    if (running) throw new Error(running);
    return front;
  };

  const survey = async (home: string, cancelled: AbortSignal): Promise<Survey> => {
    await calm(home, cancelled);
    await aside.hide();
    let front = await calm(home, cancelled), list = await ui.tracks(front);
    const pressed = await makeRoom({ ui, clock }, front, list, STEP, cancelled);
    if (pressed) {
      zoomed = pressed;
      front = await calm(home, cancelled);
      list = await ui.tracks(front);
    }
    saw(front, list, false);
    if (!list.all || hides(list)) throw new Error("Logic doesn't show all of its tracks, so nobody can tell what is there already. The person can open closed stacks, and turn on Vertical Auto Zoom above the tracks or make the window higher");
    const regions = await ui.regions(front);
    return {
      tracks: list.tracks.map(({ number, name = '' }) => ({ number, name })),
      holding: (titles) => regions.flatMap(({ name, track }) => (track !== undefined && (titles?.includes(name) ?? true) ? [track] : [])),
    };
  };

  /** Its sound file in our folder. Where the same is there already, that will do. */
  const copied = (track: { title: string; audio: string }) => near(track.audio, `${track.title}${extname(track.audio)}`);

  /** Compares the song in front with Patina's, once all of its tracks are there. It lays nothing and saves nothing. */
  const held = async (by: SongComparer, song: PatinaSong, front: Front, home: string, cancelled: AbortSignal, canWait?: boolean): Promise<string> => {
    const called = quoted(song.name, 100);
    if (!isSong(front, home)) throw new Error(`${called} isn't the song in front in Logic, and compare opens none. If it is in ${quoted(folder, 300)}, the person can open it. If it was never made, call this without compare`);
    const there = await survey(home, cancelled);
    const seats: Seated[] = [], wrong: string[] = [], without: string[] = [];
    for (const track of song.tracks) {
      const name = quoted(track.name, 60), mine = seatsOf(track, there), [seat] = mine, full = there.holding(titlesOf(track));
      if (begun?.home === home && begun.track === track.name) wrong.push(`${name} isn't finished`);
      else if (mine.length > 1) wrong.push(`${name}: ${severalOf(mine)}`);
      else if (seat && full.includes(seat.number)) seats.push({ track, ...seat });
      else if (isPlayed(track) || audio) wrong.push(`${name} isn't ${seat ? 'finished' : 'in it'}`);
      else without.push(name); // the song counts as finished without it
    }
    if (wrong.length) throw new Error(`${called} can only be compared once all of its tracks are there. ${wrong.join('; ')}. Call this without compare, and it goes on from there`);
    const said = await by.compare(await calm(home, cancelled), seats, song, () => notAtRest(session().transport), cancelled, canWait);
    return [said, ...(without.length ? [`Not in it, because nothing here can bring in a sound file: ${without.join(', ')}.`] : []), ...(zoomed ? [zoomed] : [])].join('\n');
  };

  const lay = async (track: PatinaTrack, song: PatinaSong, home: string, cancelled: AbortSignal): Promise<Laid> => {
    const now = () => survey(home, cancelled);
    const select = ({ number, name }: Seat) => use('logic_set_track', { track: number, name, select: true }, cancelled);
    const begin = (at: { number: number; name?: string }) => {
      begun = { home, track: track.name, ...at };
      comparer?.forget(home, track.name); // what is laid now, nobody has compared
    };

    // Where is it, or where does it go?
    const titles = titlesOf(track), there = await now(), { tracks, holding } = there;
    const mine = seatsOf(track, there);
    const half = begun?.home === home && begun.track === track.name ? begun : undefined;
    // Notes come in on a track of their own first, and a try can stop there. What was made for them is empty then.
    const waits = isPlayed(track) && tracks.some(({ number, name }) => number === half?.number && (half.name ?? name) === name) && !holding().includes(half!.number);
    const stranded = waits ? mine.find(({ number }) => holding(titles).includes(number)) : undefined;
    if (stranded) throw new Error(`Track ${half!.number} is ready for its notes, and they are on track ${stranded.number} ${quoted(stranded.name, 60)}, from the try that stopped. Once the person has deleted track ${stranded.number}, they can be written again`);
    if (mine.length > 1) throw new Error(severalOf(mine));
    let seat = mine[0] ?? (isPlayed(track) ? tracks.find(({ number, name }) => number === half?.number && (half.name ?? name) === name && !holding().includes(number)) : undefined);
    const full = seat !== undefined && holding(titles).includes(seat.number), fresh = !full || seat?.number === half?.number;
    if (isPlayed(track) && !full && !opensWindows(ui)) throw new Error(needsWindow('Choosing its sound'));
    if (seat) await select(seat);
    else {
      const last = tracks.at(-1);
      if (!last) throw new Error('The song has no track that a new one could go below. logic_add_track makes one');
      await select(last);
      begin({ number: last.number + 1 });
      if (isPlayed(track)) {
        const added = await addTrack({ ui, clock }, cancelled, saw);
        if ('unknown' in added) throw new Error(`Unknown: a new track was asked for once, but ${added.unknown}`);
        seat = { number: added.track.number, name: added.track.name ?? '' };
      } else {
        await use('logic_transport', { action: 'to start' }, cancelled); // the files go there, and Logic shows the tempo of that place
        const tempo = await ui.tempo(await calm(home, cancelled)), first = song.frame.tempos[0]!.bpm;
        if (Math.abs(tempo - first) >= 0.01) throw new Error(`Logic shows ${tempo} bpm at bar 1, and Patina's song begins at ${Math.round(first * 100) / 100}. No tool here changes that: the person can set it back`);
        const file = await copied(track);
        await use('logic_import_audio', { files: [file], tempo }, cancelled);
        const after = await now(), [number] = after.holding(titles);
        seat = after.tracks.find((one) => one.number === number);
        if (!seat) throw new Error('Unknown: the file was brought in, and its track has gone from the list');
      }
    }
    if (fresh) begin(seat);

    // The notes come last. So a track with notes has its sound and its place in the mix, and is left as it is.
    const levels = ({ number, name }: Seat) => use('logic_set_track', { track: number, name, volumeDb: onFader(track.volumeDb), pan: track.pan }, cancelled);
    let setting: string | undefined, notes: string | undefined, strays = false;
    const drawn: Lane[] = [], kept: Lane[] = [], left: string[] = [], without: string[] = [], again: string[] = [];
    const keyOf = (lane: Lane) => JSON.stringify([home, track.name, lane.on, lane.knob]);
    if (isPlayed(track)) {
      if (!full) {
        const { makerName, name: plugIn } = track.plugIn, { place, older } = await ui.offer(track.sound, track.plugIn, song.name);
        if (older) replaced.push(`The sound ${quoted(place.at(-1)!, 60)} was put there anew, and the older one of ours is kept as ${quoted(older, 300)}.`);
        // What Logic puts into a new track may go, and an earlier try with the same plug-in. Anything else is somebody's.
        const { instrument } = await ui.strip.look(await calm(home, cancelled)), replaces = !mine.length && instrument === GIVEN ? GIVEN : plugIn;
        await use('logic_sound', { track: seat.number, name: seat.name, sound: ['AU Instruments', makerName, plugIn, ...place].join(' > '), replaces }, cancelled);
        setting = place.at(-1);
        const { number } = seat;
        seat = (await now()).tracks.find((one) => one.number === number) ?? seat; // Logic may have given it the name of the sound
        begin(seat);
        await levels(seat);
        const said = await use('logic_write_part', { part: track.name, from: song.midi, track: seat.number, name: seat.name }, cancelled);
        [notes] = String(said).split('\n'); // with what an instrument has to do for its bends
      }
      for (const lane of track.lanes) {
        if (!lane.on && !knobs) {
          without.push(`how ${its(lane)} moves (${opensWindows(ui) ? "nothing here can turn a plug-in's knob yet" : "that needs the plug-in's own window, which stays shut"})`);
          continue;
        }
        await use('logic_transport', { action: 'to start' }, cancelled); // logic_automate goes back there, and then its fader says how the song begins
        const line = { track: seat.number, name: seat.name, what: lane.knob, ...(!lane.on && { plugin: track.plugIn.name }), curve: lineText(withinReach(lane), song.frame.time), ...(lane.points.length > SHORT && { canWait: true }) };
        const call = `logic_automate ${JSON.stringify(line)}`, key = keyOf(lane);
        try {
          await use('logic_automate', { ...line, keep: true }, cancelled); // an agent may have made it better since
          drawn.push(lane);
          halves.delete(key);
          if (isVolume(lane) && lane.points.some(([, db]) => db > HIGHEST)) without.push(`its volume above ${HIGHEST} dB, because Logic's fader ends there`);
        } catch (error) {
          if (error instanceof HalfALine) {
            const said = `${reasonOf(error)}. To draw the whole line again after that: ${call}`;
            halves.set(key, { said, heard: !cancelled.aborted });
            throw new Error(said);
          }
          if (cancelled.aborted) throw error;
          if (error instanceof MovesAlready) {
            const half = halves.get(key);
            if (half && !half.heard) {
              half.heard = true;
              throw new Error(`From the try that was cut off, and Undo only fits if nobody has changed the song since: ${half.said}`);
            }
            kept.push(lane);
            const { whole, where } = error.agrees;
            if (whole) {
              halves.delete(key);
              left.push(`${its(lane)} moved already, and that line was left as it is. It is as in Patina ${where}`);
            } else {
              strays = true;
              left.push(`${its(lane)} ${half ? 'is not all as in Patina, because an earlier try stopped there' : 'moved already, and that line was left as it is'}. It is as in Patina ${where}. The person can take its points out, in Logic's Mix menu or by hand. To draw Patina's whole after that: ${call}`);
            }
          } else { // nothing of it was drawn, and the next time it is tried again
            without.push(`how ${its(lane)} moves (${reasonOf(error)})`);
            again.push(call);
          }
        }
      }
    } else if (fresh) await levels(seat);
    await use('logic_save', { name: song.name }, cancelled);
    if (fresh) begun = undefined; // one that was finished before says nothing about the one that wasn't

    try {
      if (!fresh || drawn.length) await refresh(); // somebody may have moved its fader since, or now its line does
      const { instrument, effects } = await ui.strip.look(await calm(home, cancelled));
      await aside.hide();
      const picture = await lookAt(seat, { ...inWords(drawn, song), ...(fresh && !kept.length && !drawn.length && { lines: [] }), ...(fresh && !isPlayed(track) && { notes: [] }), effects, ...(instrument && { sound: { instrument, ...(setting !== undefined && { setting }) } }) });
      const { off, lines } = remarks(track, seat, instrument, { notes, drawn, kept, left, strays, without, again, fresh });
      return { ...seat, fresh, off, whole: !again.length && !kept.some((lane) => halves.has(keyOf(lane))), said: [picture, ...lines].join('\n') };
    } catch (error) {
      throw new NotLookedAt(reasonOf(error));
    }
  };

  /** What isn't as in Patina, and what Logic doesn't do of it. It goes below the picture that every tool gives of a track. */
  const remarks = (track: PatinaTrack, { number, name }: Seat, instrument: string | null | undefined, { notes, drawn, kept, left, strays, without, again, fresh }: { notes?: string; drawn: Lane[]; kept: Lane[]; left: string[]; /** One of `kept` is another line than Patina's. */ strays: boolean; without: string[]; again: string[]; fresh: boolean }): { off: boolean; lines: string[] } => {
    const { volumeDb, volumeUnder = Infinity, volumeOver = -Infinity, pan } = session().tracks.find((one) => one.number === number) ?? {};
    const rides = (knob: string) => [...drawn, ...kept].some((lane) => lane.on && lane.knob === knob); // then it stands wherever its line is
    const wanted = onFader(track.volumeDb), hidden = volumeDb === undefined && (volumeUnder < Infinity || volumeOver > -Infinity) && !rides('volume');
    const beyond = wanted > volumeUnder + NEAR_DB || wanted < volumeOver - NEAR_DB;
    const off = [
      isPlayed(track) && instrument !== track.plugIn.name && `it has ${quoted(track.plugIn.name, 60)} there`,
      (hidden ? beyond : volumeDb !== undefined && !rides('volume') && Math.abs(volumeDb - wanted) > NEAR_DB) && `it is at ${decibels(track.volumeDb)} dB there`,
      pan !== undefined && !rides('pan') && pan !== track.pan && `its pan is ${panned(track.pan)} there`,
    ].filter(Boolean);
    const rest = track.volumeDb - wanted;
    const missing = [...track.leftOut, ...without, ...(rest ? [`${decibels(Math.abs(rest))} dB ${rest > 0 ? 'more' : 'less'} volume, because Logic's fader ends there`] : [])];
    return { off: off.length > 0 || strays, lines: [
      ...(namesOf(track).includes(name) ? [] : [`  in Patina it is called ${quoted(track.name, 60)}`]),
      ...(isPlayed(track) ? [] : [`  a sound file, because: ${quoted(track.why, 120)}`]),
      ...(notes ? [`  ${notes}`] : []),
      ...(fresh ? [] : ['  was there already, and what was on it was left as it is']),
      ...(off.length ? [`  not as in Patina: ${off.join('; ')}`] : []),
      ...(hidden && !beyond ? [`  its fader: at ${decibels(track.volumeDb)} dB in Patina, and here nobody knows it exactly until logic_set_track has set it`] : []),
      ...left.map((one) => `  ${one}`),
      ...(missing.length ? [`  left out: ${missing.map((one) => quoted(one, 240)).join(', ')}`] : []),
      ...again.map((call) => `  to draw it once that is mended: ${call}`),
    ] };
  };

  return {
    name: 'logic_open_patina_song',
    description: 'Lay a Patina song out in Logic, as a song that the person can go on with there. It makes a new song with the tempo, time signature and markers of this one. '
      + 'Each of its tracks gets one in Logic, with its plug-in and sound, its notes in the Piano Roll, its fader and pan, and its moving knobs as automation. What no plug-in can play comes as audio. '
      + 'It takes about a minute for each track, longer for one with moving knobs, and saves after each. If it stops on the way, call it again with the same path: it goes on from there, and makes no track twice. '
      + (opensWindows(ui) ? '' : `${needsWindow("Choosing each track's sound")}. Without that it begins no song. `)
      + 'The answer says what is on each track now, and what Patina does there that is left out in Logic. The open song is closed first, and only if it has nothing unsaved. If it plays, this asks first.'
      + (comparer ? ' With compare: true it lays nothing, and tells whether the finished song is as Patina meant it.' : ''),
    effect: 'edits',
    busy: 'A Patina song is being laid out or compared in Logic',
    checksItself: true,
    song: 'opens',
    args: {
      path: { type: 'string', minLength: 1, description: 'The whole path of the folder that `patina --play x.song --export-logic FOLDER` has written' },
      canWait: { type: 'boolean', description: `true begins what takes longer than about ${LONG} minutes too. Nobody can use Logic all that time` },
      goOn: { type: 'boolean', description: 'true goes on in the open song of that name, although it wasn\'t made since this server started. It is saved then, with whatever the person has changed in it' },
      ...(comparer && { compare: { type: 'boolean' as const, description: "true compares the song in front with Patina's, once all of its tracks are finished: the notes, the pedal and the pitch wheel of each, and where its sound files lie. "
        + 'It changes nothing in the song, saves nothing, and needs no goOn. It can take minutes, and once it was stopped, the same call goes on from there' } }),
      ...SURE,
    },
    required: ['path'],
    run: ({ path, goOn, canWait, compare, sure }: { path: string; goOn?: boolean; canWait?: boolean; compare?: boolean; sure?: boolean }, cancelled) => aside.during(async () => {
      const refuse = (why: string): never => { throw new Error(`${why}. Nothing was done.`); };
      replaced = [];
      zoomed = '';
      const song = await read(path).catch((error) => refuse(`${quoted(path, 300)} can't be laid out: ${reasonOf(error)}`));
      const home = join(folder, `${song.name}.logicx`), called = quoted(song.name, 100);
      const front = await ui.front().catch((error) => refuse(reasonOf(error)));
      const minutesOfRest = () => takesPlayback(desk, 'nothing can play in this song until it is done, which takes about a minute for each track', sure);
      if (compare && comparer) await minutesOfRest();
      if (compare) return comparer ? held(comparer, song, front, home, cancelled, canWait).catch((error) => (zoomed ? Promise.reject(new Error(`${reasonOf(error)}. Nothing else was done. ${zoomed}`)) : refuse(reasonOf(error)))) : refuse("Logic's Event List can't be read here, so nothing can be compared");
      const wanted = song.tracks.filter((track) => isPlayed(track) || audio), files = song.tracks.filter((track) => !wanted.includes(track));
      let made: string | undefined;
      if (isSong(front, home)) {
        if (!ours.has(front) && !goOn) refuse(`${called} is open in Logic, and it wasn't made since this server started. If it is the one that was begun from here, call again with goOn: true. Then what is missing goes below its last track, and the song is saved, with whatever else has changed in it`);
        await minutesOfRest();
      } else {
        const played = wanted.filter(isPlayed);
        if (played.length && !opensWindows(ui)) refuse(`${needsWindow(`Choosing the sound of ${played.length === 1 ? quoted(played[0]!.name, 60) : `${played.length} of its tracks`}`)}. What works without a window: a track with the plug-in's own first sound, with logic_sound, and its notes, with logic_write_part`);
        if (await disk.times(home)) refuse(`There is a song ${called} already in ${quoted(folder, 300)}. If it was begun from here, open it in Logic and call again with goOn: true`);
        const corners = wanted.flatMap((track) => (isPlayed(track) ? track.lanes : [])).filter(({ on }) => on || knobs).reduce((sum, { points }) => sum + points.length, 0);
        const minutes = Math.round(wanted.length + minutesFor(corners));
        if (minutes > LONG && !canWait) refuse(`This song takes about ${minutes} minutes, and nobody can use Logic all that time. It can be stopped at any point, and the next call goes on from there. If that is fine, call again with canWait: true`);
        const said = String(await use('logic_new_song', { name: song.name, from: song.midi, ...(sure && { sure }) }, cancelled));
        finished.delete(home);
        comparer?.forget(home);
        made = said.split('\n').filter((line) => !line.startsWith('All of that is from')).join('\n'); // it says that the notes stay out, and here they come next
      }

      // With something left to do, what is whole is only told as it was then: looking at it takes a while. Whoever asks when all is whole gets it as it is now.
      const before = finished.get(home) ?? new Map<string, Laid & { at: number }>();
      finished.set(home, before);
      const goesOn = before.size > 0 && wanted.some(({ name }) => !before.has(name));
      const there = goesOn ? await survey(home, cancelled).catch(() => undefined) : undefined; // if that fails, the next track says why
      const asBefore = (track: PatinaTrack): Laid | undefined => {
        const one = before.get(track.name);
        if (!one || !there?.tracks.some(({ number, name }) => number === one.number && name === one.name) || !there.holding(titlesOf(track)).includes(one.number)) return undefined;
        return { ...one, fresh: false, said: `${one.said}\n  as it was ${duration(clock.now() - one.at)} ago, when it was finished; not looked at since` };
      };

      // Logic's window never shows a file that is newer than its first look at a folder, and the first notes make it look. So all sound files are
      // copied before that. If one can't be, its own track says why, and the others are laid all the same.
      for (const track of wanted) if (!isPlayed(track) && !before.has(track.name) && !cancelled.aborted) await copied(track).catch(() => {});

      const done: Laid[] = [];
      for (const track of wanted) {
        try {
          const same = asBefore(track), laid = same ?? await doing(`track ${done.length + 1} of ${wanted.length}, ${quoted(track.name, 60)}`, () => lay(track, song, home, cancelled));
          done.push(laid);
          if (!same && laid.whole) before.set(track.name, { ...laid, at: clock.now() });
        } catch (error) {
          const names = (some: PatinaTrack[]) => some.map(({ name }) => quoted(name, 60)).join(', ');
          const saved = error instanceof NotLookedAt, why = reasonOf(error);
          const [ready, later] = [wanted.slice(0, done.length + Number(saved)), wanted.slice(done.length + 1)];
          // With goOn, an earlier server may have finished some that this one hasn't looked at.
          const none = goOn ? 'None of its tracks was finished in this call; some may have been before' : 'None of its tracks is finished';
          throw new Error(`Only in part: ${called} is open in Logic. ${ready.length ? `Finished and saved: ${names(ready)}` : none}. It stopped ${saved ? `before it could look at ${quoted(track.name, 60)} again` : `at ${quoted(track.name, 60)}`}: ${why}. `
            + `${later.length ? `${goOn ? 'Not looked at in this call' : 'Not begun'}: ${names(later)}. ` : ''}${/^Unknown|still may|may still/.test(why) ? 'That may still come, so look first. Then' : 'Once nothing is in the way,'} call this again with the same path, and it goes on from there.${[...replaced, ...(zoomed ? [zoomed] : [])].map((one) => ` ${one}`).join('')}`);
        }
      }
      const { tracks, holding } = await survey(home, cancelled).catch(() => ({ tracks: [] as Seat[], holding: () => [] as number[] }));
      const first = Math.min(...done.map(({ number }) => number));
      const empty = tracks.filter(({ number }) => number > first && !done.some((one) => one.number === number) && !holding().includes(number));
      const off = done.filter((one) => one.off).map(({ number, name }) => `track ${number} ${quoted(name, 60)}`);
      const but = off.length ? `, but ${off.length} ${off.length === 1 ? "isn't" : "aren't"} as in Patina: ${off.join(', ')}. Below it says what is different` : '';
      return [
        made ?? `${called} was open already, with ${done.filter(({ fresh }) => !fresh).length} of these tracks in it.`,
        `${files.length ? `${wanted.length} of the ${song.tracks.length}` : `All ${wanted.length}`} tracks of Patina's song are in it now, and it is saved${but}. Nobody has listened to it.`,
        ...files.flatMap((track) => (isPlayed(track) ? [] : [`${quoted(track.name, 60)} isn't in it: it comes as a sound file, and nothing here can bring one in yet. The person can drag it to the beginning of bar 1, below the last track: ${quoted(track.audio, 300)}`])),
        ...replaced, ...(zoomed ? [zoomed] : []),
        ...empty.map(({ number, name }) => `Track ${number} ${quoted(name, 60)} is empty and not from Patina, perhaps left from a try that failed. The person can delete it.`), '',
        ...done.map(({ said }) => said), ...(song.leftOut.length ? ['', `Left out of the whole song: ${song.leftOut.map((one) => quoted(one, 120)).join(', ')}.`] : []),
      ].join('\n');
    }),
  };
}

/** What it may be called in Logic. */
const namesOf = (track: PatinaTrack): string[] => [track.name, ...(isPlayed(track) ? [basename(track.sound, extname(track.sound))] : [])];

/** What its region may be called in Logic. */
const titlesOf = (track: PatinaTrack): string[] => (isPlayed(track) ? namesOf(track) : soundTitles(track));

/** Which tracks in Logic are this one of Patina's. If there are several, nobody can tell which one is meant. */
function seatsOf(track: PatinaTrack, { tracks, holding }: Survey): Seat[] {
  const full = holding(titlesOf(track));
  return tracks.filter(({ number, name }) => namesOf(track).includes(name) || full.includes(number));
}

const severalOf = (seats: Seat[]): string => `Logic has it ${seats.length} times, on tracks ${seats.map(({ number }) => number).join(' and ')}, and nobody can tell which one is meant. The person can delete those that aren't`;

const onFader = (db: number) => Math.min(HIGHEST, Math.max(LOWEST, db));

const isVolume = ({ on, knob }: Lane) => on !== undefined && knob === 'volume';
/** The fader and the pan are the track's own. A knob is called as its plug-in calls it. */
const its = ({ on, knob }: Lane) => (on ? `its ${knob}` : quoted(knob, 60));

/** Patina's volume can go higher than a fader. */
const withinReach = (lane: Lane): Lane => (isVolume(lane) ? { ...lane, points: lane.points.map(([at, db]) => [at, Math.min(HIGHEST, db)]) } : lane);

function valueOf({ on, knob, unit }: Lane, value: number): string {
  if (!on) return `${value}${unit ? ` ${unit}` : ''}`;
  return knob === 'pan' ? SCALES.pan.say(Math.round(value)) : SCALES.volume.say(value < LOWEST ? -Infinity : Math.min(HIGHEST, value));
}

/** For the picture of the track: the lines that logic_automate has drawn and read back. Of others we know nothing. */
function inWords(drawn: Lane[], { frame, bars }: PatinaSong): Pick<Known, 'lines'> {
  const { bar } = meter(frame.time);
  const barOf = (at: number) => Math.min(bars, Math.floor(at / bar) + 1);
  const lines = drawn.map((lane) => {
    const { knob, points } = lane, values = points.map(([, value]) => value);
    return { what: lane.on ? knob : quoted(knob, 60), from: barOf(points[0]![0]), to: barOf(points.at(-1)![0]), low: valueOf(lane, Math.min(...values)), high: valueOf(lane, Math.max(...values)) };
  });
  return lines.length ? { lines } : {};
}
