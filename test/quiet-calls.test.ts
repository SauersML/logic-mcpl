import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import { waiting } from '../src/doing.js';
import { pretendLogic } from '../src/sim/pretend.js';
import { eachPress } from './each-press.js';

test('somebody types again and again, so every other press waits a minute: the parts are laid and the bounce is heard of all the same', { timeout: 300_000 }, async (t) => {
  const { wires, bounces, songs, parts, listen } = pretendLogic(mkdtempSync(join(tmpdir(), 'quiet-')), () => []);
  let presses = 0, minutes = 0;
  const quiet = async (): Promise<boolean> => {
    if (presses++ % 2) return false;
    minutes++;
    await waiting('waiting for a quiet minute', () => new Promise<void>((done) => { wires.clock.after(60_000, done); }));
    return true;
  };
  const up = new PassThrough(), down = new PassThrough();
  const served = serve(McplConnection.fromStreams(up, down), { ...wires, ui: eachPress(wires.ui, quiet), quiet }, { log: () => {}, bounces, songs, parts, listen });
  t.after(() => { up.end(); return served; }); // also if it fails: otherwise node never ends
  const host = McplConnection.fromStreams(down, up);
  await host.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  const ask = async (name: string, args: object = {}) => (await host.sendRequest('tools/call', { name, arguments: args }, 0) as { content: { text: string }[] }).content[0]!.text;
  for (let look = ''; !look.includes('Stopped');) look = await ask('logic_session');

  assert.match(await ask('logic_write_part', { part: '1-2 | C3 . E3 . | G3 . C4 . |' }), /^\d+ notes are on track 1/);
  assert.match(await ask('logic_write_part', { part: '1-2 | C2 _ _ _ | G2 _ _ _ |' }), /^\d+ notes are on track 2/); // now Logic asks about the tempo while we wait for the notes
  assert.match(await ask('logic_bounce', { name: 'Mix' }), /Peak -?[\d.]+ dB/);
  assert.ok(minutes > 3, `only ${minutes}`);
});
