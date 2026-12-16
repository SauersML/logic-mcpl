import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import type { PushEventParams } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import { SimLogic } from '../src/sim/logic.js';
import type { SimOptions } from '../src/sim/logic.js';

/** An agent and a person at the same simulated Logic. The agent has only what a client has. */
async function together(client: 'mcp' | 'mcpl', options: SimOptions = { tracks: ['Drums', 'Bass'], tempo: 120 }) {
  const logic = new SimLogic(options);
  const up = new PassThrough();
  const down = new PassThrough();
  const served = serve(McplConnection.fromStreams(up, down), logic.wires);
  const host = McplConnection.fromStreams(down, up);
  const events: PushEventParams[] = [];
  host.on('request', (request) => {
    events.push(request.params as PushEventParams);
    host.sendResponse(request.id, { accepted: true });
  });
  await host.sendRequest('initialize', {
    protocolVersion: '2024-11-05',
    clientInfo: { name: 'test', version: '0' },
    capabilities: client === 'mcpl' ? { experimental: { mcpl: { version: '0.5', pushEvents: true } } } : {},
  });
  if (client === 'mcpl') await host.sendRequest('featureSets/update', { effectiveCapabilities: ['tools', 'pushEvents'] });
  await logic.clock.pass(1000);
  return {
    logic,
    hangUp: async () => { up.end(); await served; },
    /** What was pushed since the last time this was asked. */
    heard: () => events.splice(0).map(({ tags, payload }) => [tags, payload.content.map((block) => 'text' in block && block.text).join()]),
    ask: async (name: string, args: object = {}): Promise<string> => {
      const { content } = await logic.clock.finish(host.sendRequest('tools/call', { name, arguments: args })) as { content: { text: string }[] };
      return content[0]!.text;
    },
  };
}

test('the agent plays, the person presses stop, and the agent hears it', async () => {
  const { logic, ask, heard } = await together('mcpl');
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing already. Nothing was pressed.');
  await logic.clock.pass(16_000);
  assert.match(await ask('logic_session'), /▶ Playing at 9 1 /);
  assert.deepEqual(heard(), []);

  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard(), [[['logic:stopped'], 'Playback stopped: at bar 9.1, about 16 s. You had started it. Someone stopped it, or the song ended.']]);
  assert.match(await ask('logic_session'), /■ Stopped at 9 1 /);
});

test('what the agent stops itself, and what the person plays alone, wakes nobody', async () => {
  const { logic, ask, heard } = await together('mcpl');
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(2000);
  assert.match(await ask('logic_transport', { action: 'stop' }), /^Stopped at 2 /);
  assert.equal(await ask('logic_transport', { action: 'cycle on' }), 'Cycle on.');
  logic.play();
  await logic.clock.pass(3000);
  logic.stop();
  await logic.clock.pass(60_000);
  assert.deepEqual(heard(), []);
});

test('a take is announced, left alone, and told when it ends', async () => {
  const { logic, ask, heard } = await together('mcpl');
  logic.record();
  await logic.clock.pass(1000);
  assert.deepEqual(heard(), [[['logic:transport'], 'Recording started.']]);
  for (const action of ['play', 'stop', 'click on']) {
    assert.equal(await ask('logic_transport', { action }), 'A take is running. Nothing was done.');
  }
  assert.equal(logic.state, 'recording');
  assert.match(await ask('logic_session'), /● RECORDING/);
  await logic.clock.pass(9000);
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard(), [[['logic:take'], 'Recording stopped: at bar 5, about 10 s.']]);
});

for (const first of ['display', 'lights'] as const) {
  test(`a dialog in the middle of a take hides nothing for long, ${first} first`, async () => {
    const { logic, ask, heard } = await together('mcpl');
    logic.drawsFirst = first;
    logic.record();
    await logic.clock.pass(4000);
    logic.openDialog('The disk is too slow.', ['OK']);
    await logic.clock.pass(1000);
    assert.match(await ask('logic_session'), /Playing \?/);
    assert.equal(await ask('logic_transport', { action: 'play' }), "Logic hasn't said whether it is recording. Nothing was done.");
    assert.deepEqual(heard(), [[['logic:transport'], 'Recording started.']]);

    logic.closeDialog(); // the take still runs
    await logic.clock.pass(1000);
    assert.deepEqual(heard(), []);
    logic.openDialog('The disk is too slow.', ['OK']);
    await logic.clock.pass(100);
    logic.stop();
    await logic.clock.pass(1000);
    logic.closeDialog();
    await logic.clock.pass(1000);
    assert.deepEqual(heard(), [[['logic:take'], 'Recording stopped: at bar 3.1, at most 7 s.']]);
  });
}

test('when the client leaves, nothing is held and the wires are closed', async () => {
  const { logic, hangUp } = await together('mcpl');
  const { surface } = logic.wires;
  const last: string[] = [];
  const { send } = surface;
  surface.send = (message) => { last.push(Buffer.from(message).toString('hex')); send(message); };
  await hangUp();
  assert.ok(last.includes('904700') && last.includes('906800'), 'OPTION and the first fader are let go');
  assert.throws(() => send(Uint8Array.of(0x90, 0x5e, 0x7f)), /after the wires were closed/);
});

test('without push the same tools work, and nothing is sent', async () => {
  const { logic, ask, heard } = await together('mcp');
  await ask('logic_transport', { action: 'play' });
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard(), []);
  assert.match(await ask('logic_session'), /■ Stopped/);
});

test('a press Logic never answers is unknown, not done', async () => {
  const { logic, ask } = await together('mcpl');
  logic.wires.surface.send = () => {};
  assert.match(await ask('logic_transport', { action: 'play' }), /^Unknown: "play" was pressed once.*logic_session/);
  assert.match(await ask('logic_transport', { action: 'stop' }), /last press of play.*Nothing was done/);
  assert.equal(logic.state, 'stopped');
});

test('whoever was told "Playing." also hears that it ended, however soon', async () => {
  let checked = 0;
  for (let at = 0; at <= 800; at += 25) {
    const { logic, ask, heard } = await together('mcpl');
    logic.clock.after(at, () => logic.stop());
    const answer = await ask('logic_transport', { action: 'play' });
    await logic.clock.pass(2000);
    if (answer !== 'Playing.' || logic.state !== 'stopped') continue; // the stop came before our press, or before Logic had answered it
    assert.deepEqual(heard().map(([tags]) => tags), [['logic:stopped']], `stopped after ${at} ms`);
    checked++;
  }
  assert.ok(checked > 20, `${checked}`);
});
