#!/usr/bin/env node
import { McplConnection } from '@animalabs/mcpl-core';
import { serverOn } from './app.js';

const wires = undefined; // the way to the real Logic isn't built yet
const server = serverOn(wires, (line) => console.error(`logic-mcpl: ${line}`)); // stdout belongs to the protocol

await server.serve(McplConnection.fromStreams(process.stdin, process.stdout));
