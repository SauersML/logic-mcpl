#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { whyNoEdits } from './logic.js';
import type { Session } from './logic.js';
import { Server } from './server.js';
import { sessionTool } from './tools/session.js';

/** Nothing is connected to Logic yet, so nothing is known. */
const session: Session = { transport: {}, tracks: [] };

const server = new Server({
  version: '0.0.1',
  whyNoEdits: () => whyNoEdits(session),
  log: (line) => console.error(`logic-mcpl: ${line}`), // stdout belongs to the protocol
}).add(
  sessionTool(() => session),
);

await server.serve(McplConnection.fromStreams(process.stdin, process.stdout));
