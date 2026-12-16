import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';
import { whyNoEdits } from '../src/logic.js';

const start = () => spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
  stdio: ['pipe', 'pipe', 'inherit'],
});

test('the program starts, shows a session it knows nothing about, and leaves when the client does', async () => {
  const program = start();
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);

  const hello = await client.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as any;
  assert.equal(hello.serverInfo.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  const answer = await client.sendRequest('tools/call', { name: 'logic_session', arguments: { count: 8 } }) as any;
  assert.match(answer.content[0].text, /^Project \?/);
  assert.match(answer.content[0].text, /No tracks seen yet\./);

  program.stdin.end();
  assert.deepEqual(await exit, [0, null]);
});

test('a signal ends the program as if the client had left', async () => {
  const program = start();
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  await client.sendRequest('ping', {});
  program.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
});

test('edits are allowed only when Logic is known not to record', () => {
  const why = (state?: 'stopped' | 'playing' | 'recording') => whyNoEdits({ transport: { state }, tracks: [] });
  assert.equal(why('stopped'), undefined);
  assert.equal(why('playing'), undefined);
  assert.match(why('recording')!, /take is running/);
  assert.match(why(undefined)!, /hasn't said/);
});
