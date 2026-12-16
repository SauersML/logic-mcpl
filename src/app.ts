import type { McplConnection } from '@animalabs/mcpl-core';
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

/**
 * Serves one client on these wires, real or simulated, until it leaves. Then
 * nothing in Logic is held any more, and the wires are closed. Without wires
 * nothing is known, and there is only the look.
 */
export async function serve(conn: McplConnection, wires?: Wires, log?: (line: string) => void): Promise<void> {
  let session = (): Session => ({ transport: {}, tracks: [] });
  const server = new Server({ version: '0.0.1', whyNoEdits: () => whyNoEdits(session()), log });
  server.add(sessionTool(() => session()));
  if (!wires) return server.serve(conn);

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
  server.add(transportTool(desk));
  try {
    surface.hello();
    await server.serve(conn);
  } finally {
    try {
      surface.letGo();
    } finally {
      await wires.close();
    }
  }
}
