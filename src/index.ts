#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';

const wires = undefined; // the way to the real Logic isn't built yet

const conn = McplConnection.fromStreams(process.stdin, process.stdout);
// Whoever ends us: first let go of everything in Logic. A second signal ends us at once.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => conn.close());

// stdout belongs to the protocol, so we talk on stderr.
await serve(conn, wires, (line) => console.error(`logic-mcpl: ${line}`));
process.stdin.destroy(); // after a signal it is still open, and would keep us here
