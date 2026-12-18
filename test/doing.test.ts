import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import { Call, doing, inCall, waiting, workTime } from '../src/doing.js';
import { Server } from '../src/server.js';
import type { Tool } from '../src/server.js';
import { HandClock } from '../src/sim/clock.js';
import { checkTool } from '../src/tools/check.js';

/** `open` takes 65 s, and `louder` no time at all. */
async function connect() {
  const clock = new HandClock();
  const tick = () => { clock.after(1000, tick); }; // so that time goes on until an answer has arrived
  tick();
  const takes = (ms: number) => new Promise<void>((resolve) => { clock.after(ms, resolve); });
  const open: Tool = {
    name: 'open', description: 'Open a song.', effect: 'edits',
    run: () => doing('track 1 of 2', async () => {
      await doing('Logic is loading "Porch Light"', () => takes(50_000));
      await takes(15_000);
      return 'It is open.';
    }),
  };
  const louder: Tool = { name: 'louder', description: 'Turn it up.', effect: 'edits', run: () => 'Louder.' };
  const server = new Server({ version: '1.2.3', whyNoEdits: () => undefined, clock }).add(open, louder);
  const up = new PassThrough(), down = new PassThrough();
  const served = server.serve(McplConnection.fromStreams(up, down));
  const host = McplConnection.fromStreams(down, up);
  const heard: unknown[] = [], ids: unknown[] = [];
  up.on('data', (lines) => { for (const line of String(lines).trim().split('\n')) ids.push(JSON.parse(line).id); });
  host.on('notification', ({ method, params }) => { heard.push([method, params]); });
  await host.sendRequest('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '0' }, capabilities: {} });
  return {
    clock, server, host, heard, ids,
    /** With a token, as a client sends it that wants to hear how far a call is. */
    call: (name: string, progressToken?: unknown) => host.sendRequest('tools/call', { name, ...(progressToken !== undefined && { _meta: { progressToken } }) }) as Promise<{ content: { text: string }[] }>,
    /** Once this is answered, everything sent before it has arrived. */
    arrived: () => host.sendRequest('ping'),
    hangUp: async () => { up.end(); await served; },
  };
}

const sign = (progressToken: unknown, progress: number, message: string) => ['notifications/progress', { progressToken, progress, message }];

test('whoever waits for a long call hears every 20 seconds what it is at, and for how long', async () => {
  const { clock, server, heard, call, arrived, hangUp } = await connect();
  const both = Promise.all([call('open', 0), call('louder', 'up')]);
  await arrived();
  assert.match(server.atWork!, /^open, 0 s so far\. For 0 s now: track 1 of 2: Logic is loading "Porch Light"\.$/);
  const [opened, louder] = await clock.finish(both, 100_000);
  assert.equal(opened.content[0]!.text, 'It is open.');
  assert.equal(louder.content[0]!.text, 'Louder.');
  assert.deepEqual(heard, [
    sign(0, 20, 'open, 20 s so far. For 20 s now: track 1 of 2: Logic is loading "Porch Light".'),
    sign('up', 20, 'louder, 20 s so far. For 20 s now: waiting until open is done.'),
    sign(0, 40, 'open, 40 s so far. For 40 s now: track 1 of 2: Logic is loading "Porch Light".'),
    sign('up', 40, 'louder, 40 s so far. For 40 s now: waiting until open is done.'),
    sign(0, 60, 'open, 60 s so far. For 60 s now: track 1 of 2.'),
    sign('up', 60, 'louder, 60 s so far. For 60 s now: waiting until open is done.'),
  ]);
  assert.equal(server.atWork, undefined);
  await clock.pass(60_000);
  assert.equal(heard.length, 6, 'nothing comes after the answer');
  await hangUp();
});

test('without a token nobody has asked, so nothing is sent', async () => {
  const { clock, heard, call, arrived, hangUp } = await connect();
  const opened = call('open');
  await arrived();
  await clock.finish(opened, 100_000);
  assert.deepEqual(heard, []);
  await hangUp();
});

test('nothing more is sent once the call was taken back, but it is at work until it has let go', async () => {
  const { clock, server, host, heard, ids, call, arrived, hangUp } = await connect();
  const opened = assert.rejects(call('open', 7), { name: 'ConnectionClosedError' }); // it is never answered
  await arrived();
  await clock.pass(25_000);
  assert.equal(heard.length, 1);
  host.sendNotification('notifications/cancelled', { requestId: ids.at(-2) }); // the last one was the ping
  await arrived();
  await clock.pass(20_000);
  assert.equal(heard.length, 1);
  assert.match(server.atWork!, /^open, 45 s so far\./);
  await clock.pass(30_000);
  assert.equal(server.atWork, undefined);
  await hangUp();
  await opened;
});

test('logic_check begins with what is at work', async () => {
  const fine = { running: 1, greeted: true, locked: false, allowed: true, lowered: [] };
  const says = async (atWork?: string) => String(await checkTool(async () => fine, undefined, [], false, () => atWork).run({}, new AbortController().signal));
  assert.match(await says('logic_bounce, 40 s so far. For 35 s now: Logic is writing "Mix 3".'), /^At work: logic_bounce, 40 s so far\. .*"Mix 3"\. Don't send that call again before it is done\.\nLogic Pro is running\./);
  assert.match(await says(), /^Logic Pro is running\./);
});

test('the time for limits stands still while a press waits until nobody touches this Mac', async () => {
  let now = 1000;
  const clock = { now: () => now }, call = new Call('test', clock.now);
  await inCall(call, async () => {
    const began = workTime(clock);
    now += 5;
    await waiting('waiting', async () => { now += 60_000; });
    await waiting('waiting', async () => { now += 60_000; throw new Error('Nobody left the keyboard alone'); }).catch(() => {});
    now += 7;
    assert.equal(workTime(clock) - began, 12);
  });
  assert.equal(call.tookMs, 120_012);
  assert.equal(workTime(clock), now); // outside of a call nothing has waited
});

test('while an edit is at work, logic_check does not stand in line behind it', async () => {
  const fine = { running: 1, greeted: true, locked: false, allowed: true, lowered: [], screen: { windows: 1, front: false } };
  let asked = 0;
  const front = async () => { asked++; return { title: 'Porch Light' }; };
  const says = async (atWork?: string) => String(await checkTool(async () => fine, undefined, [], false, () => atWork, front).run({}, new AbortController().signal));
  assert.match(await says('logic_bounce, 40 s so far.'), /On the screen: one window of Logic's\./);
  assert.equal(asked, 0);
  assert.match(await says(), /the one called "Porch Light"/);
});

test('outside of a call the work is simply done', async () => {
  assert.equal(await doing('nothing much', async () => 5), 5);
});
