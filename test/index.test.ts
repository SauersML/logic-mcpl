import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';
import { onSignal } from '../src/signals.js';

/** Always with ports of cardboard: the real ones would show up in the Logic of whoever runs the tests. */
function start(t: TestContext, cardboard = 'silent', more = {}) {
  const program = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))], {
    stdio: ['pipe', 'pipe', 'inherit'],
    detached: true, // a group of its own, as in a terminal
    env: { ...process.env, LOGIC_MCPL_HELPER: fileURLToPath(new URL('./cardboard.py', import.meta.url)), CARDBOARD: cardboard, ...more },
  });
  t.after(() => program.kill('SIGKILL')); // if the test fails half way, nothing stays behind
  return program;
}

test('the program starts, shows what the window says while the desk is silent, and leaves when the client does', async (t) => {
  const program = start(t);
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);

  const hello = await client.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as any;
  assert.equal(hello.serverInfo.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  const answer = await client.sendRequest('tools/call', { name: 'logic_session', arguments: { count: 8 } }) as any;
  assert.match(answer.content[0].text, /^"Untitled"/);
  assert.match(answer.content[0].text, /Bass/);
  assert.match(answer.content[0].text, /Logic has not said anything on the MIDI ports "logic-mcpl" yet\./);

  program.stdin.end();
  assert.deepEqual(await exit, [0, null]);
});

test('with LOGIC_MCPL_QUIET, a client that goes while a press waits takes the whole program with it', async (t) => {
  for (const goes of ['hangs up', 'SIGTERM'] as const) {
    const program = start(t, 'typing', { LOGIC_MCPL_QUIET: '60' });
    const exit = once(program, 'exit');
    const client = McplConnection.fromStreams(program.stdout, program.stdin);
    const answer = client.sendRequest('tools/call', { name: 'logic_add_track', arguments: {} }).then((said) => JSON.stringify(said), () => 'nobody waits');
    const seen = async (): Promise<string> => ((await client.sendRequest('tools/call', { name: 'logic_check', arguments: {} })) as any).content[0].text;
    let said = '';
    for (let look = 0; look < 40 && !/once nobody has touched this Mac for 60 s/.test(said); look++) { await wait(100); said = await seen(); }
    assert.match(said, /logic_add_track, .* so far\. For .* now: .*pressing something, once nobody has touched this Mac for 60 s\./);
    if (goes === 'SIGTERM') program.kill(goes);
    else program.stdin.end();
    assert.deepEqual(await Promise.race([exit, wait(8000, 'it still runs', { ref: false })]), [0, null], goes);
    assert.equal(await answer, 'nobody waits');
  }
});

test('the program offers every tool, and logic_check asks this Mac', async (t) => {
  const program = start(t);
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  const { tools } = await client.sendRequest('tools/list', {}) as { tools: { name: string }[] };
  const offered = tools.map(({ name }) => name);
  // One lost line in app.ts takes a tool away, and nothing else would notice.
  for (const name of [
    'logic_add_track',
    'logic_check',
    'logic_find',
    'logic_notify',
    'logic_session',
    'logic_set_track',
    'logic_transport',
    'logic_write_part',
  ]) assert.ok(offered.includes(name), name);
  const answer = await client.sendRequest('tools/call', { name: 'logic_check', arguments: {} }) as any;
  assert.match(answer.content[0].text, /^Logic Pro is running\.\nPlay, record and faders: closed\..*\nTrack names and menus: open\.\nRecord enable is on at 2 "Bass": .* logic_set_track with all: true and arm: false switches it off everywhere\.\nOn the screen: one window of Logic's, .*\nSlow: something on this Mac gives Logic Pro less computing time/);
  program.stdin.end();
  assert.deepEqual(await exit, [0, null]);
});

test('without ports there is still the look, and it says what is wrong', async (t) => {
  const program = start(t, 'taken');
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  for (const name of ['logic_session', 'logic_check']) {
    const answer = await client.sendRequest('tools/call', { name, arguments: {} }) as any;
    assert.match(answer.content[0].text, /Logic can't be reached\. Another program has our MIDI ports/, name);
  }
  program.stdin.end();
  assert.deepEqual(await exit, [0, null]);
});

test('a signal ends the program as if the client had left', async (t) => {
  const program = start(t);
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  await client.sendRequest('ping', {});
  program.kill('SIGTERM');
  assert.deepEqual(await exit, [0, null]);
});

test('a signal that comes twice in a moment is one signal; a second later it ends us at once', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = () => process.listenerCount('SIGCONT');
  const before = listeners();
  let left = 0;
  onSignal(() => left++, ['SIGCONT']); // the test runner listens to the usual ones itself, and Node to SIGUSR2
  process.emit('SIGCONT');
  mock.timers.tick(999);
  process.emit('SIGCONT');
  assert.equal(left, 1);
  assert.equal(listeners(), before + 1); // without a listener, it ends the program
  mock.timers.tick(1);
  assert.equal(listeners(), before);
});

test('a Ctrl-C goes to everyone in the terminal, and may come twice: everything is still let go first', async (t) => {
  const program = start(t);
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  await client.sendRequest('ping', {});
  process.kill(-program.pid!, 'SIGINT');
  await wait(5);
  process.kill(-program.pid!, 'SIGINT');
  assert.deepEqual(await exit, [0, null]);
});
