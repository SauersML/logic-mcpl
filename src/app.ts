import type { McplConnection } from '@animalabs/mcpl-core';
import { Desk } from './desk.js';
import { gather } from './events.js';
import type { Listening } from './events.js';
import { whyNoEdits } from './logic.js';
import type { Session } from './logic.js';
import { MackieSurface } from './mackie.js';
import { Mixer } from './mixer.js';
import { NewsStand } from './news.js';
import { Server } from './server.js';
import { State } from './state.js';
import { listenTool } from './tools/listen.js';
import { sessionTool } from './tools/session.js';
import { setTrackTool } from './tools/set-track.js';
import { transportTool } from './tools/transport.js';
import { TrackList } from './tracklist.js';
import type { Wires } from './wires.js';

/**
 * Serves one client on these wires, real or simulated, until it leaves. Then
 * nothing in Logic is held any more, and the wires are closed. Without wires
 * nothing is known, and there is only the look.
 */
export async function serve(conn: McplConnection, wires?: Wires, { log, listening }: {
  log?(line: string): void;
  /** How much is sent as events until the agent says otherwise. */
  listening?: Listening;
} = {}): Promise<void> {
  const about = (session: () => Session) => ({ version: '0.0.1', whyNoEdits: () => whyNoEdits(session()), log });
  if (!wires) {
    const nothing = (): Session => ({ transport: {}, tracks: [] });
    return new Server(about(nothing)).add(sessionTool(nothing)).serve(conn);
  }

  const { clock } = wires;
  const surface = new MackieSurface(wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const mixer = new Mixer(surface, desk, wires.ui, clock);
  const state = new State(clock);
  const list = new TrackList(wires.ui, state, desk, clock);
  // The state hears of the transport only once it is still. Looking and refusing need it as it is now.
  const session = (): Session => ({ ...state.session, transport: desk.transport });

  const server = new Server(about(session));
  const news = new NewsStand((event) => server.push(event), clock, listening);
  const flush = gather(state, clock, (item) => news.tell(item));
  const refresh = async () => {
    const problem = await server.between(() => list.read(), () => list.old('An edit is under way'));
    return [problem, news.collect(flush)];
  };
  server.add(sessionTool(session, refresh), transportTool(desk), setTrackTool(mixer), listenTool(news, () => server.mayPush));
  desk.onTransport((seen, ours) => state.heard('surface', { transport: seen }, { ours }));
  try {
    surface.hello();
    await server.serve(conn);
  } finally {
    surface.letGo();
    await wires.close();
  }
}
