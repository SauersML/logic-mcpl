import { basename, extname, join } from 'node:path';
import { lineText, SCALES } from '../automation.js';
import { GIVEN } from '../instruments.js';
import type { Session } from '../logic.js';
import { meter, pitchName } from '../notes.js';
import { turnLanes } from '../panes.js';
import { isPlayed } from '../patina-folder.js';
import type { Lane, PatinaSong, PatinaTrack } from '../patina-folder.js';
import type { Known, LookAt } from '../picture.js';
import type { Answer, Tool } from '../server.js';
import { isSong, until } from '../songs.js';
import type { OurSongs, SongDisk } from '../songs.js';
import { outOfSight } from '../tracklist.js';
import { decibels, panned, quoted } from '../view.js';
import type { Clock, Front, Marks, UiWire } from '../wires.js';
import { addTrack, notNow } from './add-track.js';
import type { Saw } from './add-track.js';
import { HalfALine } from './automate.js';
import { reasonOf } from './bounce.js';

/** How long Logic may take to show what one step has done. Guess. */
const SHOWS_MS = 20_000;
/** Where Logic's faders end. */
const [LOWEST, HIGHEST] = [-60, 6];
/** So far apart, two volumes are not the same. */
const NEAR_DB = 0.15;

type LayUi = UiWire & Required<Pick<UiWire, 'regions' | 'tempo' | 'strip' | 'offer' | 'understudy'>>;
export const canLay = (ui: UiWire | undefined): ui is LayUi => ui?.regions !== undefined && ui.tempo !== undefined && ui.strip !== undefined && ui.offer !== undefined && ui.understudy !== undefined;

export interface Means {
  ui: LayUi;
  /** Whether logic_automate can turn the knobs of plug-ins. */
  knobs: boolean;
  clock: Clock;
  session(): Session;
  /** Reads the tracks and what the desk shows of them, for session(). */
  refresh(): Promise<unknown>;
  /** Where songs are saved, and what is there. */
  folder: string;
  disk: Pick<SongDisk, 'times'>;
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
/** A track of ours as it is now. `fresh`: this call has made it, or finished it. */
interface Laid { number: number; said: string; fresh: boolean }

/**
 * Lays a whole Patina song out in Logic. It is made of the other tools: this
 * file only knows in which order. What is there already is read from Logic each
 * time, so it can stop anywhere and go on later. A track belongs to one of
 * Patina's if it, or a region on it, has the name of that one or of its sound,
 * which Logic gives to a new track; or a region with the name of its audio file.
 */
export function openPatinaTool({ ui, knobs, clock, session, refresh, folder, disk, read, ours, use, saw, lookAt }: Means): Tool {
  /** A track that was begun and isn't finished, for the next call. Logic may still call it "Inst 3", and without a name nobody has seen yet whether it came. */
  let begun: { home: string; track: string; number: number; name?: string } | undefined;

  /** Each line leaves automation shown, and then Logic doesn't say which regions there are. So it stays hidden while we work, and comes back at the end. */
  let hid = false;
  const hideLanes = async (home: string, cancelled: AbortSignal): Promise<void> => {
    if (await turnLanes({ ui, clock }, () => calm(home, cancelled), false)) hid = true;
  };
  const showLanes = async (home: string): Promise<string> => {
    if (!hid) return '';
    hid = false;
    return turnLanes({ ui, clock }, () => calm(home, new AbortController().signal), true).then(() => '', () => ' Automation is hidden now; logic_show shows it.');
  };

  /** What is in front, if it is this song and Logic may be touched. */
  const calm = async (home: string, cancelled: AbortSignal): Promise<Front> => {
    if (cancelled.aborted) throw new Error('Cancelled');
    const front = await ui.front();
    const why = notNow(front);
    if (why) throw new Error(why);
    if (!isSong(front, home)) throw new Error('Another project is in front now');
    const { state } = session().transport;
    if (state !== 'stopped') throw new Error(state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first');
    return front;
  };

  /** All tracks, and which of them have a region with one of these names. */
  const survey = async (home: string, cancelled: AbortSignal): Promise<{ tracks: Seat[]; holding(titles?: string[]): number[] }> => {
    await hideLanes(home, cancelled);
    const front = await calm(home, cancelled), list = await ui.tracks(front);
    saw(front, list, false);
    if (!list.all || list.more || outOfSight(list)) throw new Error("Logic doesn't show all of its tracks, so nobody can tell what is there already. The person can open closed stacks and make the window higher");
    const regions = await ui.regions(front);
    return {
      tracks: list.tracks.map(({ number, name = '' }) => ({ number, name })),
      holding: (titles) => regions.flatMap(({ name, track }) => (track !== undefined && (titles?.includes(name) ?? true) ? [track] : [])),
    };
  };

  const lay = async (track: PatinaTrack, song: PatinaSong, home: string, cancelled: AbortSignal): Promise<Laid> => {
    const now = () => survey(home, cancelled);
    /** The notes on the selected track. */
    const look = async () => ui.understudy.look(await calm(home, cancelled));
    /** Does one thing once, and waits until Logic shows it. */
    const step = async (what: string, press: (front: Front) => Promise<unknown>, is: (has: Marks) => boolean): Promise<void> => {
      await press(await calm(home, cancelled));
      if (!await until(clock, SHOWS_MS, cancelled, async () => is(await look()) || undefined)) throw new Error(`Unknown: ${what} was asked for once, and Logic doesn't show it`);
    };
    const select = ({ number, name }: Seat) => use('logic_set_track', { track: number, name, select: true }, cancelled);
    const begin = (at: { number: number; name?: string }) => { begun = { home, track: track.name, ...at }; };

    // Where is it, or where does it go?
    const titles = isPlayed(track) ? namesOf(track) : [basename(track.audio, extname(track.audio))];
    const { tracks, holding } = await now();
    const mine = tracks.filter(({ number, name }) => namesOf(track).includes(name) || holding(titles).includes(number));
    if (mine.length > 1) throw new Error(`Logic has it ${mine.length} times, on tracks ${mine.map(({ number }) => number).join(' and ')}, and nobody can tell which one is meant`);
    const half = begun?.home === home && begun.track === track.name ? begun : undefined;
    let seat = mine[0] ?? (isPlayed(track) ? tracks.find(({ number, name }) => number === half?.number && (half.name ?? name) === name && !holding().includes(number)) : undefined);
    const full = seat !== undefined && holding(titles).includes(seat.number), fresh = !full || seat?.number === half?.number;
    if (seat) await select(seat);
    else {
      const last = tracks.at(-1);
      if (!last) throw new Error('The song has no track that a new one could go below');
      await select(last);
      begin({ number: last.number + 1 });
      if (isPlayed(track)) {
        const added = await addTrack({ ui, clock }, cancelled, saw);
        if ('unknown' in added) throw new Error(`Unknown: a new track was asked for once, but ${added.unknown}`);
        seat = { number: added.track.number, name: added.track.name ?? '' };
      } else {
        await use('logic_transport', { action: 'to start' }, cancelled); // the files go there, and Logic shows the tempo of that place
        const tempo = await ui.tempo(await calm(home, cancelled)), first = song.frame.tempos[0]!.bpm;
        if (Math.abs(tempo - first) >= 0.01) throw new Error(`Logic shows ${tempo} bpm at bar 1, and Patina's song begins at ${Math.round(first * 100) / 100}`);
        await use('logic_import_audio', { files: [track.audio], tempo }, cancelled);
        const after = await now(), [number] = after.holding(titles);
        seat = after.tracks.find((one) => one.number === number);
        if (!seat) throw new Error('Unknown: the file was brought in, and its track has gone from the list');
      }
    }
    if (fresh) begin(seat);

    // The notes come last. So a track with notes has its sound and its place in the mix, and is left as it is.
    const levels = ({ number, name }: Seat) => use('logic_set_track', { track: number, name, volumeDb: onFader(track.volumeDb), pan: track.pan }, cancelled);
    let setting: string | undefined;
    const drawn: Lane[] = [], kept: Lane[] = [], without: string[] = [], again: string[] = [];
    if (isPlayed(track)) {
      if (!full) {
        const { makerName, name: plugIn } = track.plugIn, place = await ui.offer(track.sound, track.plugIn, song.name);
        // What Logic puts into a new track may go, and an earlier try with the same plug-in. Anything else is somebody's.
        const { instrument } = await ui.strip.look(await calm(home, cancelled)), replaces = !mine.length && instrument === GIVEN ? GIVEN : plugIn;
        await use('logic_sound', { track: seat.number, name: seat.name, sound: ['AU Instruments', makerName, plugIn, ...place].join(' > '), replaces }, cancelled);
        setting = place.at(-1);
        const { number } = seat;
        seat = (await now()).tracks.find((one) => one.number === number) ?? seat; // Logic may have given it the name of the sound
        begin(seat);
        await levels(seat);
        await step(`its ${track.notes} notes`, (front) => ui.understudy.notes(front, song.midi, track.name), ({ notes }) => notes.length > 0);
      }
      for (const lane of track.lanes) {
        if (!lane.on && !knobs) {
          without.push(`how ${its(lane)} moves (nothing here can turn a plug-in's knob yet)`);
          continue;
        }
        await use('logic_transport', { action: 'to start' }, cancelled); // logic_automate goes back there, and then its fader says how the song begins
        const line = { track: seat.number, name: seat.name, what: lane.knob, ...(!lane.on && { plugin: track.plugIn.name }), curve: lineText(withinReach(lane), song.frame.time) };
        const call = `logic_automate ${JSON.stringify(line)}`;
        try {
          await use('logic_automate', line, cancelled);
          drawn.push(lane);
          if (isVolume(lane) && lane.points.some(([, db]) => db > HIGHEST)) without.push(`its volume above ${HIGHEST} dB, because Logic's fader ends there`);
        } catch (error) {
          if (error instanceof HalfALine) throw new Error(`${reasonOf(error)}. To draw the whole line again after that: ${call}`);
          if (cancelled.aborted) throw error;
          if (/ moves already where /.test(reasonOf(error))) kept.push(lane);
          else { // nothing of it was drawn, and the next time it is tried again
            without.push(`how ${its(lane)} moves (${reasonOf(error)})`);
            again.push(call);
          }
        }
      }
    } else if (fresh) await levels(seat);
    await use('logic_save', { name: song.name }, cancelled);
    if (fresh) begun = undefined; // one that was finished before says nothing about the one that wasn't

    if (!fresh || drawn.length) await refresh(); // somebody may have moved its fader since, or now its line does
    await hideLanes(home, cancelled);
    const marks = await look(), { instrument, effects } = await ui.strip.look(await calm(home, cancelled));
    const picture = await lookAt(seat, { ...inWords(marks, drawn, song), ...(fresh && !kept.length && !drawn.length && { lines: [] }), effects, ...(instrument && { sound: { instrument, ...(setting !== undefined && { setting }) } }) });
    return { number: seat.number, fresh, said: [picture, ...remarks(track, seat, marks, instrument, { drawn, kept, without, again, fresh })].join('\n') };
  };

  /** What isn't as in Patina, and what Logic doesn't do of it. It goes below the picture that every tool gives of a track. */
  const remarks = (track: PatinaTrack, { number, name }: Seat, { notes }: Marks, instrument: string | null | undefined, { drawn, kept, without, again, fresh }: { drawn: Lane[]; kept: Lane[]; without: string[]; again: string[]; fresh: boolean }): string[] => {
    const { volumeDb, pan } = session().tracks.find((one) => one.number === number) ?? {};
    const rides = (knob: string) => [...drawn, ...kept].some((lane) => lane.on && lane.knob === knob); // then it stands wherever its line is
    const off = [
      isPlayed(track) && notes.length !== track.notes && `it has ${track.notes} notes there`,
      isPlayed(track) && instrument !== track.plugIn.name && `it has ${quoted(track.plugIn.name, 60)} there`,
      volumeDb !== undefined && !rides('volume') && Math.abs(volumeDb - onFader(track.volumeDb)) > NEAR_DB && `it is at ${decibels(track.volumeDb)} dB there`,
      pan !== undefined && !rides('pan') && pan !== track.pan && `its pan is ${panned(track.pan)} there`,
    ].filter(Boolean);
    const rest = track.volumeDb - onFader(track.volumeDb);
    const missing = [...track.leftOut, ...without, ...(rest ? [`${decibels(Math.abs(rest))} dB ${rest > 0 ? 'more' : 'less'} volume, because Logic's fader ends there`] : [])];
    return [
      ...(namesOf(track).includes(name) ? [] : [`  in Patina it is called ${quoted(track.name, 60)}`]),
      ...(isPlayed(track) ? [] : [`  a sound file, because: ${quoted(track.why, 120)}`]),
      ...(fresh ? [] : ['  was there already, and what was on it was left as it is']),
      ...(off.length ? [`  not as in Patina: ${off.join('; ')}`] : []),
      ...kept.map((lane) => `  ${its(lane)} moved already. That line was left as it is, and nobody has compared it with Patina's`),
      ...(missing.length ? [`  left out: ${missing.map((one) => quoted(one, 240)).join(', ')}`] : []),
      ...again.map((call) => `  to draw it once that is mended: ${call}`),
    ];
  };

  return {
    name: 'logic_open_patina_song',
    description: 'Lay a Patina song out in Logic, as a song that the person can go on with there. It makes a new song with the tempo, time signature and markers of this one. '
      + 'Each of its tracks gets one in Logic, with its plug-in and sound, its notes in the Piano Roll, its fader and pan, and its moving knobs as automation. What no plug-in can play comes as audio. '
      + 'It takes about a minute for each track, longer for one with moving knobs, and saves after each. If it stops on the way, call it again with the same path: it goes on from there, and makes no track twice. '
      + 'The answer says what is on each track now, and what Patina does there that is left out in Logic. The open song is closed first, and only if it has nothing unsaved.',
    effect: 'edits',
    busy: 'A Patina song is being laid out in Logic',
    checksItself: true,
    args: {
      path: { type: 'string', minLength: 1, description: 'The whole path of the folder that `patina --play x.song --export-logic FOLDER` has written' },
      goOn: { type: 'boolean', description: 'true goes on in the open song of that name, although it wasn\'t made since this server started. It is saved then, with whatever the person has changed in it' },
    },
    required: ['path'],
    run: async ({ path, goOn }: { path: string; goOn?: boolean }, cancelled) => {
      const refuse = (why: string): never => { throw new Error(`${why}. Nothing was done.`); };
      const song = await read(path).catch((error) => refuse(`${quoted(path, 300)} can't be laid out: ${reasonOf(error)}`));
      const home = join(folder, `${song.name}.logicx`), called = quoted(song.name, 100);
      const front = await ui.front().catch((error) => refuse(reasonOf(error)));
      let made: string | undefined;
      if (isSong(front, home)) {
        if (!ours.has(front) && !goOn) refuse(`${called} is open in Logic, and it wasn't made since this server started. If it is the one that was begun from here, call again with goOn: true. Then what is missing goes below its last track, and the song is saved, with whatever else has changed in it`);
      } else {
        if (await disk.times(home)) refuse(`There is a song ${called} already in ${quoted(folder, 300)}. If it was begun from here, open it in Logic and call again with goOn: true`);
        const said = String(await use('logic_new_song', { name: song.name, from: song.midi }, cancelled));
        made = said.split('\n').filter((line) => !line.startsWith('All of that is from')).join('\n'); // it says that the notes stay out, and here they come next
      }

      const done: Laid[] = [];
      for (const track of song.tracks) {
        try {
          done.push(await lay(track, song, home, cancelled));
        } catch (error) {
          const names = (some: PatinaTrack[]) => some.map(({ name }) => quoted(name, 60)).join(', ');
          const [ready, later] = [song.tracks.slice(0, done.length), song.tracks.slice(done.length + 1)], why = reasonOf(error);
          throw new Error(`Only in part: ${called} is open in Logic. ${ready.length ? `Finished and saved: ${names(ready)}` : 'None of its tracks is finished'}. It stopped at ${quoted(track.name, 60)}: ${why}. `
            + `${later.length ? `Not begun: ${names(later)}. ` : ''}${/^Unknown|still may|may still/.test(why) ? 'That may still come, so look first. Then' : 'Once nothing is in the way,'} call this again with the same path, and it goes on from there.${await showLanes(home)}`);
        }
      }
      const { tracks, holding } = await survey(home, cancelled).catch(() => ({ tracks: [] as Seat[], holding: () => [] as number[] }));
      const hidden = await showLanes(home);
      const first = Math.min(...done.map(({ number }) => number));
      const empty = tracks.filter(({ number }) => number > first && !done.some((one) => one.number === number) && !holding().includes(number));
      return [
        made ?? `${called} was open already, with ${done.filter(({ fresh }) => !fresh).length} of these tracks in it.`,
        `All ${song.tracks.length} tracks of Patina's song are in it now, and it is saved. Nobody has listened to it.${hidden}`,
        ...empty.map(({ number, name }) => `Track ${number} ${quoted(name, 60)} is empty and not from Patina, perhaps left from a try that failed. The person can delete it.`), '',
        ...done.map(({ said }) => said), ...(song.leftOut.length ? ['', `Left out of the whole song: ${song.leftOut.map((one) => quoted(one, 120)).join(', ')}.`] : []),
      ].join('\n');
    },
  };
}

/** What it may be called in Logic. */
const namesOf = (track: PatinaTrack): string[] => [track.name, ...(isPlayed(track) ? [basename(track.sound, extname(track.sound))] : [])];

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

/** What was read from Logic, for the picture of the track. The lines are those that logic_automate has drawn and read back. Of others we know nothing. */
function inWords({ notes }: Marks, drawn: Lane[], { frame, bars }: PatinaSong): Pick<Known, 'notes' | 'lines'> {
  const { bar } = meter(frame.time);
  const barOf = (at: number) => Math.min(bars, Math.floor(at / bar) + 1);
  const [places, pitches] = [notes.map(({ at }) => barOf(at)), notes.map(({ pitch }) => pitch)];
  const lines = drawn.map((lane) => {
    const { knob, points } = lane, values = points.map(([, value]) => value);
    return { what: lane.on ? knob : quoted(knob, 60), from: barOf(points[0]![0]), to: barOf(points.at(-1)![0]), low: valueOf(lane, Math.min(...values)), high: valueOf(lane, Math.max(...values)) };
  });
  return {
    notes: notes.length ? [{ from: Math.min(...places), to: Math.max(...places), count: notes.length, low: pitchName(Math.min(...pitches)), high: pitchName(Math.max(...pitches)) }] : [],
    ...(lines.length && { lines }),
  };
}
