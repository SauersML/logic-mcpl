import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { McplConnection } from '@animalabs/mcpl-core';
import type { Disk } from './bounce.js';
import { canHearClips, Clips } from './clips.js';
import { closedYet } from './closed.js';
import { canCompare, songComparer } from './compare-song.js';
import { Desk } from './desk.js';
import { gather } from './events.js';
import type { Listening } from './events.js';
import { Lines } from './lines.js';
import { notAtRest } from './logic.js';
import type { Session, Track } from './logic.js';
import type { Instrument, Setting } from './instruments.js';
import { withPacks } from './mac/packs.js';
import { readSounds } from './mac/patches.js';
import { readSettings, settingsAsSounds } from './mac/settings.js';
import { readTexts } from './mac/texts.js';
import type { Texts } from './mac/texts.js';
import { MackieSurface } from './mackie.js';
import { Mixer } from './mixer.js';
import { canMove } from './move-region.js';
import { nearIn } from './nearby.js';
import type { Near } from './nearby.js';
import { NewsStand } from './news.js';
import { OurTracks } from './ours.js';
import { eyesOn } from './picture.js';
import { SameSong } from './same-song.js';
import { Server, type Tool } from './server.js';
import type { SongFiles } from './song-files.js';
import { OurSongs } from './songs.js';
import type { Patina } from './patina.js';
import type { Sound } from './sounds.js';
import { State } from './state.js';
import { Beside } from './beside.js';
import { Gap } from './gap.js';
import { Somebody } from './somebody.js';
import { stopStrays } from './stray.js';
import { addTrackTool, notNow } from './tools/add-track.js';
import { automateElsewhere, automateTool, canDraw } from './tools/automate.js';
import type { Saw } from './tools/add-track.js';
import { bounceTools } from './tools/bounce.js';
import { checkTool } from './tools/check.js';
import { doTool } from './tools/do.js';
import { canAddEffects, effectTool } from './tools/effect.js';
import { listenTool } from './tools/listen.js';
import type { Decode } from './tools/listen.js';
import { findTool } from './tools/find.js';
import { canImportAudio, importAudioTool } from './tools/import-audio.js';
import type { Listen } from './tools/import-audio.js';
import { ONLY_IN_COPY, inCopy, trackPlan } from './tools/in-copy.js';
import { LINE_IN_COPY, linePlan } from './tools/line-in-copy.js';
import { canSetLocators, locatorsTool } from './tools/locators.js';
import { lookTool } from './tools/look.js';
import { canMark, markersTool } from './tools/markers.js';
import { newSongTool } from './tools/new-song.js';
import type { Saved, Shelf } from './tools/new-song.js';
import { notifyTool } from './tools/notify.js';
import { canLay, openPatinaTool } from './tools/open-patina.js';
import { openSongTool } from './tools/open-song.js';
import { canPlayThrough, playThroughTool } from './tools/play-through.js';
import { canGo, playheadTool } from './tools/playhead.js';
import { canTurn, tempoTool } from './tools/tempo.js';
import { patinaTools } from './tools/patina.js';
import { canReadPitches, pitchNotesTool } from './tools/pitch-notes.js';
import { Changed } from './panes.js';
import { canTurnKnobs, hasStrip, knobsInWindows, windowsShut } from './plug-in.js';
import { pluginTool } from './tools/plugin.js';
import { canRead, readPartTool } from './tools/read-part.js';
import { songTools } from './tools/read-song.js';
import { renamer } from './tools/rename.js';
import { regionPlan, regionTool } from './tools/region.js';
import { canRemove, removeTrackTool } from './tools/remove-track.js';
import { saveTool } from './tools/save.js';
import { canSelect, selectTool } from './tools/select.js';
import { canCutSections, sectionTool } from './tools/section.js';
import { canSend, sendTool } from './tools/send.js';
import { sessionTool } from './tools/session.js';
import { setTrackTool } from './tools/set-track.js';
import { canShow, showTool } from './tools/show.js';
import { Placed, soundTool } from './tools/sound.js';
import { togetherTool } from './tools/together.js';
import { transportTool } from './tools/transport.js';
import { canPlace, keepIn } from './tools/place-part.js';
import type { Placing } from './tools/place-part.js';
import { reusePartTool } from './tools/reuse-part.js';
import { Written } from './rubs.js';
import type { Keep } from './tools/place-part.js';
import { placePartTool, writePartTool } from './tools/write-part.js';
import type { Timed } from './tools/write-part.js';
import { TrackList } from './tracklist.js';
import { welcome } from './welcome.js';
import type { Wires } from './wires.js';

const SILENT = 'Logic has not said anything on the MIDI ports "logic-mcpl" yet. If it is running, it may have no Mackie Control there: '
  + 'the person can add one in Logic Pro > Control Surfaces > Setup.';

/** Longer than a look takes. What is older than this was seen some other time. */
const NEW_MS = 5000;
/** Where everything lies that we bring into Logic. */
const OURS = join(homedir(), 'Music/Logic/logic-mcpl parts');

/**
 * Serves one client on these wires, real or simulated, until it leaves. Then
 * nothing in Logic is held any more, and the wires are closed. If there are
 * none, there is only the look, and it says why.
 */
export async function serve(conn: McplConnection, reached: Wires | { problem: string }, { log, listening, bounces = {}, songs = {}, parts = {}, listen, decode, stopStray = false, pluginWindows = false, texts = readTexts, sounds = () => [...withPacks(readSounds()), ...settingsAsSounds()], settings = readSettings, patina, before = '' }: {
  log?(line: string): void;
  /** How much is sent as events until the agent says otherwise. */
  listening?: Listening;
  /** Where bounces go; Logic's own folder for them if nothing is said. */
  bounces?: { folder?: string; disk?: Disk; about?: string };
  /** Keeps the MIDI files that Logic takes in; next to Logic's songs if nothing is said, because its window mostly stands there. */
  parts?: { keep?: Keep; read?(path: string): Promise<Uint8Array>; /** The same for the sound files of a Patina song. */ near?: Near };
  /** Where songs are saved; Logic's own folder for them if nothing is said. Without a shelf, no song can be made. */
  songs?: { folder?: string; shelf?: Shelf; /** Reads and copies saved songs. That needs no Logic. */ files?: SongFiles };
  /** How audio files are measured. */
  listen?: Listen;
  /** Reads sound files that are no WAVE files. */
  decode?: Decode;
  /** Whether playback that nobody here has started is stopped. */
  stopStray?: boolean;
  /** Whether a plug-in's window may open for a setting or a knob. It comes up in front of the person. */
  pluginWindows?: boolean;
  /** Where the names of Logic's commands come from. */
  texts?(): Texts;
  /** Which sounds there are. */
  sounds?(): Sound[];
  /** Which settings an instrument has. */
  settings?(instrument: Instrument): Setting[];
  /** Another synthesizer, for sounds that are made as text. Its tools work without Logic, too. */
  patina?: Patina;
  /** What the agent reads before the welcome. */
  before?: string;
} = {}): Promise<void> {
  const wires = pluginWindows || 'problem' in reached ? reached : windowsShut(reached);
  const nothing: Session = { transport: {}, tracks: [] };
  /** Why Logic can't be reached. Then nothing we knew counts any more. */
  let gone = 'problem' in wires ? wires.problem : undefined;
  const about = { version: '0.1.0', instructions: (has: (tool: string, arg?: string) => boolean) => before + welcome(has, pluginWindows), whyNoEdits: () => gone?.replace(/\.$/, ''), log, ...(!('problem' in wires) && { clock: wires.clock }) };
  const bounced = bounces.folder ?? join(homedir(), 'Music/Logic/Bounces');
  const onDisk = [listenTool(bounced, decode), ...(songs.files && songs.shelf?.timeLine ? songTools({ folder: songs.folder ?? join(homedir(), 'Music/Logic'), files: songs.files, shelf: songs.shelf }) : [])];
  if ('problem' in wires) {
    const { problem } = wires;
    const server = new Server(about).add(...(patina ? patinaTools(patina) : []), ...onDisk);
    return server.add(sessionTool(() => nothing, async () => [problem]), checkTool(async () => problem), findTool(texts, server, sounds, pluginWindows)).serve(conn);
  }

  const { clock, check } = wires;
  const surface = new MackieSurface(wires.surface, () => clock.now());
  const desk = new Desk(surface, clock, wires.quiet);
  const state = new State(clock);
  const tracks = new OurTracks();
  const list = new TrackList(wires.ui, state, desk, clock, tracks);
  state.onForget((track) => { if (track === undefined) tracks.forget(); });
  const same: SameSong = new SameSong(wires.ui, () => server.has('logic_open_song'));
  const mixer = new Mixer(surface, desk, wires.ui, clock, (now) => same.elsewhere(now), () => tracks.chosen());
  const lines = new Lines();
  state.onForget((track) => { if (track === undefined) lines.maybeGone(); });
  // The state hears of the transport only once it is still. Looking and refusing need it as it is now.
  const session = (): Session => (gone ? nothing : {
    ...state.session,
    transport: desk.transport,
    tempoAge: state.source('song', 'tempo')?.age,
    tempoHere: list.tempoHere,
    tracks: state.session.tracks.map((track) => {
      const age = Math.max(...(['volumeDb', 'pan'] as const).map((field) => (track[field] === undefined ? 0 : state.source(track.number, field)?.age ?? 0)));
      const moves = lines.of(track, state.session), mayMove = lines.of(track, state.session, true);
      return { ...track, ...(age > NEW_MS && { levelAge: age }), ...(moves.length && { moves }), ...(mayMove.length && { mayMove }) };
    }),
  });

  const { ui } = wires;
  const gap = new Gap(clock, desk, ui), beside = new Beside(clock, desk, mixer, ui);
  const server: Server = new Server({ ...about, sameSong: same, gap: (cancelled) => gap.comes(cancelled), begins: () => beside.begins(), givesBack: async () => (gone ? undefined : beside.ends()), ...ui?.back && { afterwards: async () => (gone ? undefined : ui.back!()) } });
  const news = new NewsStand((event) => server.push(event), clock, listening);
  const clips = canHearClips(wires.ui) ? new Clips(wires.ui, clock, desk, state, (look) => server.between(look, () => undefined)) : undefined;
  const flush = gather(state, clock, (item) => news.tell(item), (where) => void clips?.ended(where).then((item) => item && news.tell(item)));
  let silent = true;
  const somebody = new Somebody(clock, () => server.isBusy, wires.ui);
  wires.surface.onMessage((message) => { silent = false; somebody.heard(message); });
  wires.onGone?.((why) => {
    gone = why;
    news.tell({ text: why, tags: ['logic:trouble'], level: 'quiet' });
  });
  const lookOnce = async () => {
    await mixer.goHome(); // usually it is there
    const levels = mixer.levels();
    const problem = await list.read();
    // As ours, so that it is no news: automation moves faders too, and so does our own scale when it learns.
    for (const track of list.latest ? await levels(list.latest) : []) state.heard('surface', { track }, { ours: true });
    if (list.latest) await clips?.look();
    return problem;
  };
  /** For a tool that is an edit itself. Everybody else waits for a moment between two edits. */
  const lookNow = async () => {
    const problem = await lookOnce();
    // Worth two seconds only if there is a track that we know nothing of.
    const blank = state.session.tracks.some(({ volumeDb, pan }) => volumeDb === undefined && pan === undefined);
    return blank && await mixer.unclear() ? lookOnce() : problem;
  };
  const look = () => server.between(() => desk.speaks().then(lookNow), () => list.old('An edit is under way'));
  const refresh = async () => {
    if (gone) return [gone, news.collect(flush)];
    const problem = await look();
    same.knows(list.front);
    return [silent ? SILENT : undefined, problem, news.collect(flush)];
  };
  const placed = new Placed(tracks);
  const saw: Saw = (front, read, ours, did) => {
    list.saw(front, read, ours, did);
    // Only a new track has the sound that Logic gives it.
    const fresh = did && 'added' in did && read.tracks.find(({ number }) => number === did.added);
    if (fresh) placed.note(front, fresh);
  };
  /** For a tool that works in a new song of its own: there is no selection and no playhead of a person's to give back. */
  const inItsOwn = (tool: Tool): Tool => ({ ...tool, run: async (args, cancelled) => {
    try {
      return await tool.run(args, cancelled);
    } finally {
      mixer.keeps();
      desk.takesBack();
    }
  } });
  const rename = wires.ui?.rename && renamer({ ui: { ...wires.ui, rename: wires.ui.rename }, clock }, {
    renamed: (which, to) => { placed.renamed(which, to); mixer.renamed(which, to); },
    gave: (front, track) => placed.gave(front, track),
  }, saw);
  /** For every tool that changes a track: the last lines of its answer. */
  const lookAt = eyesOn(wires.ui, session);
  // Logic never tells us the tempo, but its clock shows it while we play.
  const placing: Placing | undefined = canPlace(wires.ui) ? { ui: wires.ui, desk, mixer, clock, keep: parts.keep ?? keepIn(OURS), read: parts.read ?? ((path) => readFile(path)), lookAt, saw, ours: tracks, rename, written: new Written(), time: () => session().timeSignature } : undefined;
  const timed: Timed = (tempo) => state.heard('surface', { song: { tempo } }, { ours: true });
  server.add(
    sessionTool(session, refresh), notifyTool(news, () => server.mayPush),
    transportTool(desk, list, session, mixer.canArm), addTrackTool(wires, saw, mixer, rename, tracks),
    placing ? placePartTool(placing) : writePartTool(wires, desk, session, saw, timed, mixer, tracks),
    findTool(texts, server, sounds, pluginWindows),
  );
  if (wires.ui?.regions) server.add(lookTool({ ui: wires.ui, clock, server }, session, lookAt, look, songs.shelf));
  const left = new AbortController();
  if (wires.ui?.dialog) {
    const solo = async (which: { number: number; name: string }, on: boolean) => {
      const change = await mixer.setSolo(which, on);
      if (change.confirmed) state.heard('surface', { track: { number: which.number, solo: change.after } }, { ours: true });
      return change;
    };
    server.add(...bounceTools(wires.ui, wires.ui.dialog, clock, desk, session, () => surface.isLit('anySolo'), news, { solo }, { folder: bounced, usual: bounces.folder === undefined, left: left.signal, disk: bounces.disk, about: bounces.about, timeLine: songs.shelf?.timeLine?.bind(songs.shelf) }));
  }
  if (canRead(wires.ui)) server.add(readPartTool(wires.ui, clock, session, saw));
  if (wires.ui && canReadPitches(songs.shelf)) server.add(pitchNotesTool(wires.ui, session, songs.shelf));
  if (canMark(wires.ui)) server.add(markersTool({ ui: wires.ui, desk, clock }));
  const changed = new Changed();
  if (canShow(wires.ui)) server.add(showTool({ ui: wires.ui, clock, ours: changed }, session, lookNow, lookAt));
  if (canSetLocators(wires.ui)) server.add(locatorsTool(wires.ui, desk));
  if (canCutSections(wires.ui)) server.add(sectionTool({ ui: wires.ui, desk, clock, forget: () => lines.maybeGone(), line: songs.shelf?.timeLine?.bind(songs.shelf) }));
  if (canPlayThrough(wires.ui)) server.add(playThroughTool(wires.ui, clock, desk));
  if (canGo(wires.ui)) server.add(playheadTool(wires.ui, desk));
  if (canTurn(wires.ui)) server.add(tempoTool(wires.ui, desk, timed, songs.shelf?.timeLine?.bind(songs.shelf)));
  if (canSelect(wires.ui)) server.add(selectTool(wires.ui, clock));
  const turning = canTurnKnobs(wires.ui) ? wires.ui : undefined;
  const knobs = turning && knobsInWindows(turning, async () => {
    const front = await turning.front(), why = notNow(front);
    if (why) throw new Error(why);
    return front;
  }, () => notAtRest(desk.transport));
  const ours = new OurSongs();
  if (wires.ui?.dialog && wires.ui.open && songs.shelf) {
    const folder = songs.folder ?? join(homedir(), 'Music/Logic');
    const told = ({ tempo, time }: Saved) => state.heard('file', { song: { tempo, timeSignature: time } }, { ours: true });
    server.add(saveTool({ ui: wires.ui, clock, disk: songs.shelf, unsaved: () => surface.isLit('save') }, desk, ours, saw), inItsOwn(newSongTool({ ui: wires.ui, dialog: wires.ui.dialog, clock }, desk, {
      folder, shelf: songs.shelf, ours, saw, told, select: (which) => mixer.select(which),
      cameWith: canRemove(wires.ui) ? (...came) => tracks.cameWith(...came) : undefined,
    })));
    const shelf = songs.shelf, { patina } = shelf;
    server.add(openSongTool({ ui: wires.ui, clock }, desk, { folder, copies: () => server.has('logic_together'), shelf, files: songs.files, ours, saw, told, forget: () => lines.maybeGone(), knows: (now) => ({
      ...(canDraw(wires.ui) && { line: now.tracks.some((track) => [false, true].some((unsure) => lines.of(track, state.session, unsure).length > 0)) }),
      ...(canRemove(wires.ui) && { track: now.tracks.some(({ number }) => tracks.made(number)) }),
    }) }));
    if (canLay(wires.ui) && patina) server.add(inItsOwn(openPatinaTool({ ui: wires.ui, knobs: knobs !== undefined, audio: canImportAudio(wires.ui), ...(canCompare(wires.ui) && { comparer: songComparer({ ui: wires.ui, clock, midi: (path) => shelf.midi(path) }) }), clock, desk, session, refresh: lookNow, folder, disk: shelf, near: parts.near ?? nearIn(OURS), read: patina, ours, use: (...call) => server.within(...call), saw, lookAt })));
  }
  server.add(...onDisk);
  if (placing && songs.files && songs.shelf?.timeLine) server.add(reusePartTool(placing, { folder: songs.folder ?? join(homedir(), 'Music/Logic'), files: songs.files, shelf: songs.shelf, unsaved: () => surface.isLit('save') }));
  const movers = canMove(wires.ui) ? { ui: wires.ui, desk, mixer, clock, ours: tracks, forget: () => lines.maybeGone(),
    drawn: (track: Track) => [...new Set([false, true].flatMap((unsure) => lines.of(track, state.session, unsure)))] } : undefined;
  if (canImportAudio(wires.ui)) server.add(importAudioTool(wires.ui, desk, clock, saw, listen, () => session().timeSignature, mixer, tracks, movers));
  const inCopies = songs.files && { folder: songs.folder ?? join(homedir(), 'Music/Logic'), files: songs.files, ui: wires.ui };
  const inTheSong = canDraw(wires.ui) ? automateTool({ ui: wires.ui, desk, mixer, knobs, clock, log, time: () => session().timeSignature,
    lines,
    lookAt: async (...track) => { await lookNow(); return lookAt(...track); } }) : undefined; // its fader stands where the line is now
  const timeLine = songs.shelf?.timeLine?.bind(songs.shelf);
  const plans = { logic_set_track: trackPlan, ...(timeLine && { logic_automate: linePlan(timeLine), logic_region: regionPlan(timeLine) }) };
  if (inCopies && plans.logic_automate) server.add(inCopy(inTheSong ?? automateElsewhere(), inCopies, plans.logic_automate, { about: LINE_IN_COPY }));
  else if (inTheSong) server.add(inTheSong);
  if (inCopies && plans.logic_region) server.add(inCopy(regionTool(movers), inCopies, plans.logic_region));
  else if (movers) server.add(regionTool(movers));
  if (wires.ui?.more && wires.ui.dialog) server.add(doTool({ ui: wires.ui, clock, saw, server, texts, undone: () => lines.maybeGone(), copied: () => desk.takesClipboard() }));
  if (check) server.add(checkTool(async () => gone ?? check(), look, closedYet(wires.ui), hasStrip(wires.ui) && !pluginWindows, () => server.atWork, wires.ui && (() => wires.ui!.front()), { tracks: () => session().tracks, canArm: mixer.canArm }));
  if (patina) server.add(...patinaTools(patina, () => session().transport.state === 'recording'));
  desk.onTransport((seen, ours) => {
    if (seen.state === 'recording') tracks.recording();
    state.heard('surface', { transport: seen }, { ours });
  });
  if (stopStray) stopStrays({ desk, clock, person: ui?.person, busy: () => server.isBusy, tell: (text) => news.tell({ text, tags: ['logic:transport'], level: 'quiet' }) });
  const setTrack = setTrackTool(mixer, (track) => state.heard('surface', { track }, { ours: true }),
    (number) => session().tracks.find((track) => track.number === number) ?? {},
    rename);
  server.add(inCopies ? inCopy(setTrack, inCopies, plans.logic_set_track, { more: ONLY_IN_COPY }) : setTrack);
  if (inCopies) {
    server.add(togetherTool(inCopies, plans, (tool, args) => server.wrong(tool, args), wires.ui?.dialog && wires.ui.open && songs.shelf
      ? { stage: { ui: wires.ui, clock, disk: songs.shelf }, desk, ours, forget: () => lines.maybeGone(), somebody: () => somebody.here(),
        beside: { args: ['track', 'name', 'volumeDb', 'pan', 'mute', ...(mixer.canArm ? ['monitor'] : [])], run: async (front, args, cancelled) => String(await same.during(front, async () => setTrack.run(args, cancelled))) } } : undefined));
  }
  if (canRemove(wires.ui)) server.add(removeTrackTool(wires.ui, clock, mixer, tracks, saw));
  if (hasStrip(wires.ui)) server.add(pluginTool(wires.ui, mixer));
  if (wires.ui?.strip) server.add(soundTool({ ui: { ...wires.ui, strip: wires.ui.strip }, clock }, settings, mixer, placed, lookAt, saw, rename));
  if (canAddEffects(wires.ui)) server.add(effectTool({ ui: wires.ui, clock }, settings, mixer, placed, lookAt, canSend(wires.ui)));
  if (canSend(wires.ui)) server.add(sendTool({ ui: wires.ui, clock }, settings, mixer));
  try {
    surface.hello();
    await server.serve(conn);
  } finally {
    left.abort();
    try {
      if (!gone) surface.letGo();
    } finally {
      await wires.close();
    }
  }
}
