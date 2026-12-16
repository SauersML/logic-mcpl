#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';
import { shelf } from './mac/shelf.js';
import { reachLogic } from './mac/wires.js';
import { LEVELS } from './news.js';
import { onSignal } from './signals.js';

const log = (line: string) => console.error(`logic-mcpl: ${line}`); // stdout belongs to the protocol

const wish = process.env.LOGIC_MCPL_LISTEN;
const listening = LEVELS.find((level) => level === wish);
if (wish && !listening) log(`LOGIC_MCPL_LISTEN can be ${LEVELS.join(', ')}, not "${wish}". Going on with companion.`);

const conn = McplConnection.fromStreams(process.stdin, process.stdout);
onSignal(() => conn.close());

await serve(conn, await reachLogic(), { log, listening, bounces: { folder: process.env.LOGIC_MCPL_BOUNCES }, songs: { shelf } });
process.stdin.destroy(); // after a signal it is still open, and would keep us here
