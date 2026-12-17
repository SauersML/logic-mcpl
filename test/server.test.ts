import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import type { PushEventParams } from '@animalabs/mcpl-core';
import { Server } from '../src/server.js';
import type { Tool } from '../src/server.js';
import { findTool } from '../src/tools/find.js';

const take = { text: 'Recording stopped: Vocals, bars 9 to 17.', tags: ['logic:take' as const] };

async function connect(client: 'mcp' | 'mcpl', ...tools: Tool[]) {
  let whyNot: string | undefined;
  const server = new Server({ version: '1.2.3', whyNoEdits: () => whyNot }).add(...tools);
  return { ...await plugIn(server, client), record: (on: boolean) => { whyNot = on ? 'A take is running' : undefined; } };
}

/** A client at the other end of the server's pipes. */
async function plugIn(server: Server, client: 'mcp' | 'mcpl') {
  const up = new PassThrough();
  const down = new PassThrough();
  const served = server.serve(McplConnection.fromStreams(up, down));
  const host = McplConnection.fromStreams(down, up);
  const ids = new Map<string, number>(); // by tool: the id of its latest call
  up.on('data', (lines) => {
    for (const line of String(lines).trim().split('\n')) {
      const { id, params } = JSON.parse(line);
      if (params?.name) ids.set(params.name, id);
    }
  });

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
    ask: (name: string, params?: unknown) => host.sendRequest(name, params) as Promise<any>,
    call: (name: string, args?: unknown) => host.sendRequest('tools/call', { name, arguments: args }) as Promise<any>,
    cancel: (tool: string) => host.sendNotification('notifications/cancelled', { requestId: ids.get(tool) }),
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

/** Tools that write down what they did. `slow` and `bounce` take until `finish()` is called. */
function desk() {
  const log: string[] = [];
  let end = () => {};
  const session: Tool = { name: 'session', description: 'Look.', effect: 'reads', run: () => { log.push('session'); return 'Fine.'; } };
  const transport: Tool = {
    name: 'transport', description: 'Play or stop.', effect: 'edits', args: { action: { enum: ['play', 'stop'] } },
    duringTake: ({ action }) => action === 'stop',
    run: ({ action }) => { log.push(action); return action; },
  };
  const long = (name: string, busy?: string): Tool => ({
    name, description: 'Something long.', effect: 'edits', busy,
    run: async (_, cancelled) => {
      log.push(`${name} starts`);
      await new Promise<void>((resolve) => { end = resolve; });
      log.push(cancelled.aborted ? `${name} lets go` : `${name} ends`);
      return 'Done.';
    },
  });
  const loud: Tool = { ...louder, run: () => { log.push('louder'); return 'Louder.'; } };
  return { log, finish: () => end(), tools: [session, transport, long('slow'), long('bounce', 'Logic is bouncing'), loud] };
}

test('a look between edits: not during one, and none starts before it is over', async () => {
  const { log, finish, tools } = desk();
  const { server, call } = await connect('mcp', ...tools);
  const look = (end: Promise<void>) => server.between(async () => { log.push('look'); await end; log.push('look ends'); return 'seen'; }, () => 'busy');

  const slow = call('slow');
  while (!log.length) await new Promise(setImmediate); // until the slow one has started
  await call('session');
  assert.equal(await look(Promise.resolve()), 'busy');
  finish();
  await slow;

  let end = () => {};
  const looking = look(new Promise((resolve) => { end = resolve; }));
  const louder = call('louder', { db: 1 });
  await call('session'); // reads don't wait
  end();
  assert.equal(await looking, 'seen');
  await louder;
  assert.deepEqual(log, ['slow starts', 'session', 'slow ends', 'look', 'session', 'look ends', 'louder']);
});

test('a tool that is made of others runs them within its own turn, on the terms that hold for everybody', async () => {
  const { log, tools } = desk();
  const { server, call } = await connect('mcp', ...tools);
  const left = new AbortController();
  server.add({ name: 'medley', description: 'Several.', effect: 'edits', run: async () => {
    log.push('medley');
    await server.within('louder', { db: 1 }, left.signal);
    await assert.rejects(server.within('louder', { db: 'much' }, left.signal), /Nothing was done\.$/);
    await assert.rejects(server.within('softer', {}, left.signal), /^Error: There is no softer here\. Nothing was done\.$/);
    left.abort();
    await assert.rejects(server.within('louder', { db: 1 }, left.signal), /^Error: Cancelled\. Nothing was done\.$/);
    log.push('medley ends');
    return 'Sung.';
  } });
  await Promise.all([call('medley'), call('louder', { db: 2 })]);
  assert.deepEqual(log, ['medley', 'louder', 'medley ends', 'louder']);
});

test('logic_find looks nothing up while an edit runs or waits', async () => {
  const { finish, tools } = desk();
  const { server, call } = await connect('mcp', ...tools);
  let read = 0;
  server.add(findTool(() => { read++; return { commands: [{ name: 'Sing', keys: ['Global'], menus: [] }] }; }, server));

  const slow = call('slow');
  await call('session'); // by now the slow one has started
  assert.match(JSON.stringify(await call('logic_find', { for: 'sing' })), /An edit is under way in Logic.*Nothing was looked up/);
  assert.equal(read, 0, "Logic's files weren't even opened");
  finish();
  await slow;
  assert.match(JSON.stringify(await call('logic_find', { for: 'sing' })), /1\. Sing - key command/);
});

test('a plain MCP client gets the tools and is never sent an event', async () => {
  const { server, hello, ask, call, events, hangUp } = await connect('mcp', louder);
  assert.deepEqual(hello.capabilities, { tools: {} });
  assert.deepEqual(hello.serverInfo, { name: 'logic-mcpl', version: '1.2.3' });

  const { tools } = await ask('tools/list');
  assert.deepEqual([server.has('louder'), server.has('louder', 'db'), server.has('louder', 'remove'), server.has('softer', 'db')], [true, true, false, false]);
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

test('a new connection starts without the last one\'s right to push', async () => {
  const first = await connect('mcpl');
  await first.allow();
  assert.equal(await first.server.push(take), true);
  await first.hangUp();

  const second = await plugIn(first.server, 'mcpl');
  assert.equal(await first.server.push(take), false);
  await second.ask('ping');
  assert.equal(second.events.length, 0);
  await second.hangUp();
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
  const { log, tools } = desk();
  const { call, record, hangUp } = await connect('mcp', ...tools);

  record(true);
  const refused = { content: [{ type: 'text', text: 'A take is running. Nothing was done.' }], isError: true };
  assert.deepEqual(await call('louder', { db: 1 }), refused);
  assert.deepEqual(await call('transport', { action: 'play' }), refused);
  await call('session');
  await call('transport', { action: 'stop' });
  assert.deepEqual(log, ['session', 'stop']);

  record(false);
  await call('louder', { db: 1 });
  assert.deepEqual(log, ['session', 'stop', 'louder']);
  await hangUp();
});

test('edits take turns, looking and stopping do not wait, and a take that starts meanwhile counts', async () => {
  const { log, finish, tools } = desk();
  const { call, record, hangUp } = await connect('mcp', ...tools);
  const slow = call('slow');
  const waiting = call('louder', { db: 1 });
  await call('session');
  await call('transport', { action: 'stop' });
  assert.deepEqual(log, ['slow starts', 'session', 'stop']);

  record(true);
  finish();
  assert.equal((await slow).isError, undefined);
  assert.equal((await waiting).isError, true);
  assert.deepEqual(log, ['slow starts', 'session', 'stop', 'slow ends']);

  record(false);
  await call('louder', { db: 1 });
  assert.equal(log.at(-1), 'louder');
  await hangUp();
});

test('after a hang-up, the edit under way lets go and the next one never starts', async () => {
  const { log, finish, tools } = desk();
  const { call, hangUp } = await connect('mcp', ...tools);
  const slow = call('slow');
  const waiting = call('louder', { db: 1 });
  await call('session');

  let over = false;
  const gone = hangUp().then(() => { over = true; });
  await Promise.all([assert.rejects(slow), assert.rejects(waiting)]);
  await new Promise(setImmediate);
  assert.equal(over, false);

  finish();
  await gone;
  assert.deepEqual(log, ['slow starts', 'session', 'slow lets go']);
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

test('what is to be done after a tool is done however it went, and its answer tells of it', async () => {
  const { log, tools } = desk();
  let more: string | undefined, fails = false;
  const server = new Server({ version: '0', whyNoEdits: () => undefined, log: (line) => log.push(line), afterwards: async () => {
    log.push('after');
    if (fails) throw new Error('no idea');
    return more;
  } }).add(...tools, { name: 'broken', description: 'Break.', effect: 'edits', run: () => { throw new Error('It broke.'); } });
  const { call, hangUp } = await plugIn(server, 'mcp');
  const says = async (name: string, args?: object) => { const { content, isError } = await call(name, args); return [content[0].text, isError]; };
  assert.deepEqual(await says('louder', { db: 1 }), ['Louder.', undefined]);
  more = 'And the lights are on.';
  assert.deepEqual(await says('louder', { db: 1 }), ['Louder.\nAnd the lights are on.', undefined]);
  assert.deepEqual(await says('broken'), ['It broke. And the lights are on.', true]);
  assert.deepEqual(await says('session'), ['Fine.\nAnd the lights are on.', undefined]); // reading can open a list, too
  assert.deepEqual(await says('transport', { action: 'stop' }), ['stop', undefined]); // another edit may be in the middle of something
  fails = true;
  assert.deepEqual(await says('louder', { db: 1 }), ['Louder.', undefined]);
  assert.deepEqual(log, ['louder', 'after', 'louder', 'after', 'after', 'session', 'after', 'stop', 'louder', 'after', 'afterwards: no idea']);
  await hangUp();
});

test('two tools cannot share a name', () => {
  const server = new Server({ version: '0', whyNoEdits: () => undefined });
  assert.throws(() => server.add(louder, louder), /louder/);
});

test('a cancelled call sends Logic nothing more, or never starts, and gets no answer', async () => {
  const { log, finish, tools } = desk();
  const { ask, call, cancel, hangUp } = await connect('mcp', ...tools);
  const slow = assert.rejects(call('slow'), { name: 'ConnectionClosedError' });
  const waiting = assert.rejects(call('louder', { db: 1 }), { name: 'ConnectionClosedError' });
  await call('session');

  cancel('louder');
  cancel('slow');
  cancel('nobody');
  await ask('ping');
  finish();
  await call('transport', { action: 'play' });
  assert.deepEqual(log, ['slow starts', 'session', 'slow lets go', 'play']);
  await hangUp();
  await Promise.all([slow, waiting]);
});

test('what an edit has to say after the client has left goes to the log', async () => {
  const said: string[] = [];
  const stuck: Tool = {
    name: 'stuck',
    description: 'Record.',
    effect: 'edits',
    run: (_, cancelled) => new Promise((_done, fail) => {
      cancelled.addEventListener('abort', () => fail(new Error('Unknown: a dialog is open, so the take may still run.')));
    }),
  };
  const server = new Server({ version: '1.2.3', whyNoEdits: () => undefined, log: (line) => said.push(line) }).add(stuck, ...desk().tools);
  const { call, hangUp } = await plugIn(server, 'mcp');
  const cutOff = assert.rejects(call('stuck'), { name: 'ConnectionClosedError' });
  await call('session');
  await hangUp();
  await cutOff;
  assert.deepEqual(said, ['stuck, cut off: Unknown: a dialog is open, so the take may still run.']);
});

test('during a bounce, edits are told so at once, from the moment it is asked for until it ends', async () => {
  const { log, finish, tools } = desk();
  const { call, hangUp } = await connect('mcp', ...tools);
  const bouncing = { content: [{ type: 'text', text: 'Logic is bouncing. Nothing was done.' }], isError: true };
  const slow = call('slow');
  const bounce = call('bounce');
  assert.deepEqual(await call('louder', { db: 1 }), bouncing);

  finish();
  await slow;
  await call('session');
  assert.deepEqual(await call('louder', { db: 1 }), bouncing);
  await call('transport', { action: 'stop' });

  finish();
  await bounce;
  await call('louder', { db: 1 });
  assert.deepEqual(log, ['slow starts', 'slow ends', 'bounce starts', 'session', 'stop', 'bounce ends', 'louder']);
  await hangUp();
});
