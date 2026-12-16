import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { McplConnection } from '@animalabs/mcpl-core';
import type { Disk } from './bounce.js';
import { Desk } from './desk.js';
import { gather } from './events.js';
import type { Listening } from './events.js';
import { whyNoEdits } from './logic.js';
import type { Session } from './logic.js';
import { readSounds } from './mac/patches.js';
import { readTexts } from './mac/texts.js';
import type { Texts } from './mac/texts.js';
import { MackieSurface } from './mackie.js';
import { Mixer } from './mixer.js';
import { NewsStand } from './news.js';
import { Server } from './server.js';
import type { Sound } from './sounds.js';
import { State } from './state.js';
import { addTrackTool } from './tools/add-track.js';
import { automateTool, canDraw } from './tools/automate.js';
import type { Saw } from './tools/add-track.js';
import { bounceTool } from './tools/bounce.js';
import { checkTool } from './tools/check.js';
import { findTool } from './tools/find.js';
import { canImportAudio, importAudioTool } from './tools/import-audio.js';
import type { Listen } from './tools/import-audio.js';
import { listenTool } from './tools/listen.js';
import { sessionTool } from './tools/session.js';
import { setTrackTool } from './tools/set-track.js';
import { transportTool } from './tools/transport.js';
import { canPlace, keepIn } from './tools/place-part.js';
import type { Keep } from './tools/place-part.js';
import { placePartTool, writePartTool } from './tools/write-part.js';
import type { Timed } from './tools/write-part.js';
import { TrackList } from './tracklist.js';
import { welcome } from './welcome.js';
import type { Wires } from './wires.js';

const SILENT = 'Logic has not said anything on the MIDI ports "logic-mcpl" yet. If it is running, it may have no Mackie Control there: '
  + 'the person can add one in Logic Pro > Control Surfaces > Setup.';

/**
 * Serves one client on these wires, real or simulated, until it leaves. Then
 * nothing in Logic is held any more, and the wires are closed. If there are
 * none, there is only the look, and it says why.
 */
export async function serve(conn: McplConnection, wires: Wires | { problem: string }, { log, listening, bounces = {}, parts = {}, listen, texts = readTexts, sounds = readSounds }: {
  log?(line: string): void;
  /** How much is sent as events until the agent says otherwise. */
  listening?: Listening;
  /** Where bounces go; Logic's own folder for them if nothing is said. */
  bounces?: { folder?: string; disk?: Disk };
  /** Keeps the MIDI files that Logic takes in; next to Logic's songs if nothing is said, because its window mostly stands there. */
  parts?: { keep?: Keep; read?(path: string): Promise<Uint8Array> };
  /** How audio files are measured. */
  listen?: Listen;
  /** Where the names of Logic's commands come from. */
  texts?(): Texts;
  /** Which sounds there are. */
  sounds?(): Sound[];
} = {}): Promise<void> {
  const nothing: Session = { transport: {}, tracks: [] };
  /** Why Logic can't be reached. Then nothing we knew counts any more. */
  let gone = 'problem' in wires ? wires.problem : undefined;
  const about = (session: () => Session) => ({ version: '0.0.1', instructions: welcome, whyNoEdits: () => gone?.replace(/\.$/, '') ?? whyNoEdits(session()), log });
  if ('problem' in wires) {
    const { problem } = wires;
    const server = new Server(about(() => nothing));
    return server.add(sessionTool(() => nothing, async () => [problem]), checkTool(async () => problem), findTool(texts, server, sounds)).serve(conn);
  }

  const { clock, check } = wires;
  const surface = new MackieSurface(wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const state = new State(clock);
  const list = new TrackList(wires.ui, state, desk, clock);
  // The state hears of the transport only once it is still. Looking and refusing need it as it is now.
  const session = (): Session => (gone ? nothing : { ...state.session, transport: desk.transport, tempoAge: state.source('song', 'tempo')?.age });

  const server = new Server(about(session));
  const news = new NewsStand((event) => server.push(event), clock, listening);
  const flush = gather(state, clock, (item) => news.tell(item));
  let silent = true;
  wires.surface.onMessage(() => { silent = false; });
  wires.onGone?.((why) => {
    gone = why;
    news.tell({ text: why, tags: ['logic:trouble'], level: 'quiet' });
  });
  const look = () => server.between(() => list.read(), () => list.old('An edit is under way'));
  const refresh = async () => {
    if (gone) return [gone, news.collect(flush)];
    const problem = await look();
    return [silent ? SILENT : undefined, problem, news.collect(flush)];
  };
  const saw: Saw = (front, tracks, ours) => list.saw(front, tracks, ours);
  const mixer = new Mixer(surface, desk, wires.ui, clock);
  // Logic never tells us the tempo, but its clock shows it while we play.
  const timed: Timed = (tempo) => state.heard('surface', { song: { tempo } }, { ours: true });
  server.add(
    sessionTool(session, refresh), listenTool(news, () => server.mayPush),
    transportTool(desk, list, session), addTrackTool(wires, saw),
    canPlace(wires.ui) ? placePartTool({ ui: wires.ui, desk, mixer, clock, keep: parts.keep ?? keepIn(join(homedir(), 'Music/Logic/logic-mcpl parts')), read: parts.read ?? ((path) => readFile(path)), saw }) : writePartTool(wires, desk, session, saw, timed),
    findTool(texts, server, sounds),
  );
  const left = new AbortController();
  if (wires.ui?.dialog) {
    const folder = bounces.folder ?? join(homedir(), 'Music/Logic/Bounces');
    server.add(bounceTool(wires.ui, wires.ui.dialog, clock, session, () => surface.isLit('anySolo'), news, { folder, left: left.signal, disk: bounces.disk }));
  }
  if (canImportAudio(wires.ui)) server.add(importAudioTool(wires.ui, desk, clock, saw, listen));
  if (canDraw(wires.ui)) server.add(automateTool({ ui: wires.ui, desk, mixer, clock }));
  if (check) server.add(checkTool(async () => gone ?? check(), look));
  desk.onTransport((seen, ours) => state.heard('surface', { transport: seen }, { ours }));
  server.add(setTrackTool(mixer));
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
