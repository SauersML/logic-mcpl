import { Desk } from './desk.js';
import { gather } from './events.js';
import { whyNoEdits } from './logic.js';
import type { Session } from './logic.js';
import { MackieSurface } from './mackie.js';
import { Server } from './server.js';
import { State } from './state.js';
import { sessionTool } from './tools/session.js';
import { transportTool } from './tools/transport.js';
import type { Wires } from './wires.js';

/** The server on these wires, real or simulated. Without any, nothing is known and there is only the look. */
export function serverOn(wires: Wires | undefined, log?: (line: string) => void): Server {
  let session = (): Session => ({ transport: {}, tracks: [] });
  const server = new Server({ version: '0.0.1', whyNoEdits: () => whyNoEdits(session()), log });
  server.add(sessionTool(() => session()));
  if (!wires) return server;

  const { clock } = wires;
  const surface = new MackieSurface(wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const state = new State(clock);
  // The state hears of the transport only once it is still. Looking and refusing need it as it is now.
  session = () => ({ ...state.session, transport: desk.transport });
  desk.onTransport((seen, ours) => state.heard('surface', { transport: seen }, { ours }));
  gather(state, clock, (news) => {
    if (news.level !== 'busy') void server.push(news);
  });
  surface.hello();
  return server.add(transportTool(desk));
}
