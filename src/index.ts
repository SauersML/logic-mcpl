#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';
import { LEVELS } from './news.js';

const log = (line: string) => console.error(`logic-mcpl: ${line}`); // stdout belongs to the protocol
const wires = undefined; // the way to the real Logic isn't built yet

const wish = process.env.LOGIC_MCPL_LISTEN;
const listening = LEVELS.find((level) => level === wish);
if (wish && !listening) log(`LOGIC_MCPL_LISTEN can be ${LEVELS.join(', ')}, not "${wish}". Going on with companion.`);

const conn = McplConnection.fromStreams(process.stdin, process.stdout);
// Whoever ends us: first let go of everything in Logic. A second signal ends us at once.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => conn.close());

await serve(conn, wires, { log, listening });
process.stdin.destroy(); // after a signal it is still open, and would keep us here
