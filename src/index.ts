#!/usr/bin/env node
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from './app.js';
import { shelf } from './mac/shelf.js';
import { songFiles } from './mac/song-files.js';
import { reachLogic } from './mac/wires.js';
import { LEVELS } from './news.js';
import { decode } from './mac/decode.js';
import { findPatina, Patina } from './patina.js';
import { onSignal } from './signals.js';
import { PRETENDED, pretendLogic } from './sim/pretend.js';

const HELP = `logic-mcpl is an MCP server: your client starts it and speaks to it on stdin and stdout.

  logic-mcpl            works in the Logic Pro on this Mac. It opens MIDI ports that Logic sees at once.
  logic-mcpl --pretend  works in a pretended Logic with an empty song, to try the tools. Nothing real is touched.
`;

// Before anything is opened: a wrong word must not end up in the song somebody works on.
const [word, ...more] = process.argv.slice(2);
if (word === '--help' || word === '-h') {
  process.stdout.write(HELP);
  process.exit(0);
}
if (more.length || (word !== undefined && word !== '--pretend')) {
  process.stderr.write(`logic-mcpl doesn't know "${process.argv.slice(2).join(' ')}". Nothing was opened.\n\n${HELP}`);
  process.exit(1);
}

const log = (line: string) => console.error(`logic-mcpl: ${line}`); // stdout belongs to the protocol

const wish = process.env.LOGIC_MCPL_LISTEN;
const listening = LEVELS.find((level) => level === wish);
if (wish && !listening) log(`LOGIC_MCPL_LISTEN can be ${LEVELS.join(', ')}, not "${wish}". Going on with companion.`);

const stray = process.env.LOGIC_MCPL_STOP_STRAY;
if (stray && stray !== '1') log(`LOGIC_MCPL_STOP_STRAY can only be 1, not "${stray}". Going on without it.`);

const windows = process.env.LOGIC_MCPL_PLUGIN_WINDOWS;
if (windows && windows !== '1' && windows !== '0') log(`LOGIC_MCPL_PLUGIN_WINDOWS can be 1 or 0, not "${windows}". Plug-in windows stay shut.`);
const pluginWindows = !windows || windows === '1';

const program = findPatina(process.env);
if (process.env.LOGIC_MCPL_PATINA && !program) log(`LOGIC_MCPL_PATINA is "${process.env.LOGIC_MCPL_PATINA}", and that isn't the whole path of a program. Going on without Patina.`);
const patina = program ? new Patina(program) : undefined;

const conn = McplConnection.fromStreams(process.stdin, process.stdout);
onSignal(() => conn.close());

if (word === '--pretend') {
  // A folder of its own each time: its songs are new each time, too, and the names of old bounces would be taken.
  const { wires, bounces, songs, parts, listen } = pretendLogic(mkdtempSync(join(tmpdir(), 'logic-mcpl-pretend-')));
  log(`This Logic is only pretended. Its bounces go to ${bounces.folder}`);
  await serve(conn, wires, { log, listening, bounces, songs, parts, listen, patina, before: PRETENDED, pluginWindows });
} else {
  await serve(conn, await reachLogic(), { log, listening, bounces: { folder: process.env.LOGIC_MCPL_BOUNCES }, decode, songs: { shelf, files: songFiles() }, patina, stopStray: stray === '1', pluginWindows });
}
process.stdin.destroy(); // after a signal it is still open, and would keep us here
