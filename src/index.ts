#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';
import { LEVELS } from './news.js';

const log = (line: string) => console.error(`logic-mcpl: ${line}`); // stdout belongs to the protocol
const wires = undefined; // the way to the real Logic isn't built yet

const wish = process.env.LOGIC_MCPL_LISTEN;
const listening = LEVELS.find((level) => level === wish);
if (wish && !listening) log(`LOGIC_MCPL_LISTEN can be ${LEVELS.join(', ')}, not "${wish}". Going on with companion.`);

await serve(McplConnection.fromStreams(process.stdin, process.stdout), wires, { log, listening });
