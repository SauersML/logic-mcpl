#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';

const wires = undefined; // the way to the real Logic isn't built yet

// stdout belongs to the protocol, so we talk on stderr.
await serve(McplConnection.fromStreams(process.stdin, process.stdout), wires, (line) => console.error(`logic-mcpl: ${line}`));
