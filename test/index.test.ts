import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';
import { whyNoEdits } from '../src/logic.js';
import { onSignal } from '../src/signals.js';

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

test('a signal that comes twice in a moment is one signal; a second later it ends us at once', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = () => process.listenerCount('SIGUSR2');
  const before = listeners();
  let left = 0;
  onSignal(() => left++, ['SIGUSR2']); // the test runner listens to the usual ones itself
  process.emit('SIGUSR2');
  mock.timers.tick(999);
  process.emit('SIGUSR2');
  assert.equal(left, 1);
  assert.equal(listeners(), before + 1); // without a listener, it ends the program
  mock.timers.tick(1);
  assert.equal(listeners(), before);
});

test('edits are allowed only when Logic is known not to record', () => {
  const why = (state?: 'stopped' | 'playing' | 'recording') => whyNoEdits({ transport: { state }, tracks: [] });
  assert.equal(why('stopped'), undefined);
  assert.equal(why('playing'), undefined);
  assert.match(why('recording')!, /take is running/);
  assert.match(why(undefined)!, /hasn't said/);
});
