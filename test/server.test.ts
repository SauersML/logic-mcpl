import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import type { PushEventParams } from '@animalabs/mcpl-core';
import { Server } from '../src/server.js';
import type { Tool } from '../src/server.js';

const take = { text: 'Recording stopped: Vocals, bars 9 to 17.', tags: ['logic:take' as const] };

/** A server and the client at the other end of its pipes. */
async function connect(client: 'mcp' | 'mcpl', ...tools: Tool[]) {
  const up = new PassThrough();
  const down = new PassThrough();
  let whyNot: string | undefined;
  const server = new Server({ version: '1.2.3', whyNoEdits: () => whyNot }).add(...tools);
  const served = server.serve(McplConnection.fromStreams(up, down));
  const host = McplConnection.fromStreams(down, up);

  const events: PushEventParams[] = [];
  let accepted = true;
  host.on('request', (request) => {
    events.push(request.params as PushEventParams);
    host.sendResponse(request.id, { accepted });
  });

  const hello = await host.sendRequest('initialize', {
    protocolVersion: '2024-11-05',
    clientInfo: { name: 'test', version: '0' },
    capabilities: client === 'mcpl' ? { experimental: { mcpl: { version: '0.5', pushEvents: true } } } : {},
  }) as any;
  return {
    server, host, hello, events,
    refuse: () => { accepted = false; },
    record: (on: boolean) => { whyNot = on ? 'A take is running' : undefined; },
    ask: (name: string, params?: unknown) => host.sendRequest(name, params) as Promise<any>,
    call: (name: string, args?: unknown) => host.sendRequest('tools/call', { name, arguments: args }) as Promise<any>,
    allow: (policy: object = {}) =>
      host.sendRequest('featureSets/update', { effectiveCapabilities: ['tools', 'pushEvents'], ...policy }) as Promise<any>,
    hangUp: async () => { up.end(); await served; },
  };
}

const louder: Tool = {
  name: 'louder',
  description: 'Turn it up.',
  effect: 'edits',
  args: { db: { type: 'number', maximum: 6 } },
  required: ['db'],
  run: ({ db }) => `Up ${db} dB.`,
};

test('a plain MCP client gets the tools and is never sent an event', async () => {
  const { server, hello, ask, call, events, hangUp } = await connect('mcp', louder);
  assert.deepEqual(hello.capabilities, { tools: {} });
  assert.deepEqual(hello.serverInfo, { name: 'logic-mcpl', version: '1.2.3' });

  const { tools } = await ask('tools/list');
  assert.equal(tools[0].name, 'louder');
  assert.deepEqual(tools[0].annotations, { readOnlyHint: false });
  assert.deepEqual(await call('louder', { db: 3 }), { content: [{ type: 'text', text: 'Up 3 dB.' }] });

  assert.equal(await server.push(take), false);
  await ask('ping');
  assert.equal(events.length, 0);
  await hangUp();
});

test('an MCPL host is sent events once it has allowed them, and not before', async () => {
  const { server, hello, ask, allow, events, refuse, hangUp } = await connect('mcpl');
  const { mcpl } = hello.capabilities.experimental;
  assert.equal(mcpl.pushEvents, true);
  assert.ok(mcpl.featureSets['logic.events'].tagOntology.tags['logic:take']);

  assert.equal(await server.push(take), false);
  await ask('ping');
  assert.equal(events.length, 0);

  assert.deepEqual(await allow(), { accepted: true });
  assert.equal(await server.push({ ...take, at: new Date(0) }), true);
  const { eventId, ...event } = events[0]!;
  assert.ok(eventId);
  assert.deepEqual(event, {
    featureSet: 'logic.events',
    timestamp: '1970-01-01T00:00:00.000Z',
    tags: ['logic:take'],
    payload: { content: [{ type: 'text', text: take.text }] },
  });

  refuse();
  assert.equal(await server.push(take), false);
  assert.notEqual(events[1]!.eventId, eventId);
  await hangUp();
  assert.equal(await server.push(take), false);
});

test('without the right to push, the server says what is lost and stays quiet', async () => {
  const { server, ask, allow, events, hangUp } = await connect('mcpl');
  const receipt = await allow({ effectiveCapabilities: ['tools'] });
  assert.equal(receipt.accepted, true);
  assert.equal(receipt.mode, 'degraded');
  assert.deepEqual(receipt.unavailableFeatures, [
    { featureSet: 'logic.events', missingCapabilities: ['pushEvents'], effect: 'disabled' },
  ]);
  assert.equal(await server.push(take), false);

  assert.equal((await allow({ enabled: [] })).mode, 'degraded');
  assert.equal(await server.push(take), false);
  await ask('ping');
  assert.equal(events.length, 0);
  await hangUp();
});

test('a right to push can be taken back, also by a broken policy', async () => {
  const { server, host, ask, allow, events, hangUp } = await connect('mcpl');
  await allow();
  host.sendNotification('featureSets/update', { disabled: ['logic.events'] });
  await ask('ping');
  assert.equal(await server.push(take), false);

  await allow();
  await assert.rejects(allow({ deniedCapabilities: ['pushEvents'] }), { code: -32602 });
  assert.equal(await server.push(take), false);

  await allow();
  await assert.rejects(allow({ disabled: 5 }));
  assert.equal(await server.push(take), false);
  assert.equal(events.length, 0);
  await hangUp();
});

test('wrong arguments are refused before the tool runs', async () => {
  let runs = 0;
  const { call, hangUp } = await connect('mcp', { ...louder, run: () => { runs += 1; return 'done'; } });
  for (const args of [undefined, {}, { db: 'lots' }, { db: 40 }, { db: 1, dB: 2 }]) {
    const result = await call('louder', args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Nothing was done/);
  }
  assert.equal(runs, 0);
  await hangUp();
});

test('while the person records, tools can look and stop, and nothing else', async () => {
  const ran: string[] = [];
  const { call, record, hangUp } = await connect('mcp',
    { name: 'session', description: 'Look.', effect: 'reads', run: () => { ran.push('session'); return 'Recording.'; } },
    {
      name: 'transport', description: 'Play or stop.', effect: 'edits', args: { action: { enum: ['play', 'stop'] } },
      duringTake: ({ action }) => action === 'stop',
      run: ({ action }) => { ran.push(action); return action; },
    },
    { ...louder, run: () => { ran.push('louder'); return 'Louder.'; } });

  record(true);
  const refused = { content: [{ type: 'text', text: 'A take is running. Nothing was done.' }], isError: true };
  assert.deepEqual(await call('louder', { db: 1 }), refused);
  assert.deepEqual(await call('transport', { action: 'play' }), refused);
  await call('session');
  await call('transport', { action: 'stop' });
  assert.deepEqual(ran, ['session', 'stop']);

  record(false);
  await call('louder', { db: 1 });
  assert.deepEqual(ran, ['session', 'stop', 'louder']);
  await hangUp();
});

test('a tool that fails says why, and the server carries on', async () => {
  const { ask, call, hangUp } = await connect('mcp', {
    ...louder, args: {}, required: [], run: async () => { throw new Error('Logic did not move the fader.'); },
  });
  assert.deepEqual(await call('louder'), {
    content: [{ type: 'text', text: 'Logic did not move the fader.' }], isError: true,
  });
  await assert.rejects(call('quieter'), { code: -32602 });
  await assert.rejects(ask('resources/list'), { code: -32601 });
  assert.deepEqual(await ask('ping'), {});
  await hangUp();
});

test('two tools cannot share a name', () => {
  const server = new Server({ version: '0', whyNoEdits: () => undefined });
  assert.throws(() => server.add(louder, louder), /louder/);
});
