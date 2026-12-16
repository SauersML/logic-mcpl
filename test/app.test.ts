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

test('the session has the full names, and says when it could not look', async () => {
  const { logic, ask } = await together('mcpl', { tracks: ['Deluxe Classic', 'Deluxe Classic', 'Vocals'] });
  assert.match(await ask('logic_session'), /^"Untitled"[^]*1  "Deluxe Classic"[^]*2  "Deluxe Classic"[^]*3  "Vocals"/);
  logic.front.typing = true;
  await logic.clock.pass(5000);
  assert.match(await ask('logic_session'), /3  "Vocals"[^]*Someone is typing in Logic, so the list of tracks is from 5 s ago\.$/);
});

test('a take begins and ends only by those words, and says where it goes', async () => {
  const { logic, ask, heard } = await together('mcpl');
  assert.equal(await ask('logic_transport', { action: 'record' }), 'Recording on 1 "Drums". It goes on until someone stops it, or you do with endTake: true.');
  assert.equal(logic.state, 'recording');
  await logic.clock.pass(4000);
  assert.equal(await ask('logic_transport', { action: 'stop' }), 'A take is running. To end it, stop with endTake: true. Nothing was done.');
  assert.equal(await ask('logic_transport', { action: 'play', endTake: true }), 'A take is running. Nothing was done.');
  assert.equal(logic.state, 'recording');
  assert.equal(await ask('logic_transport', { action: 'stop', endTake: true }), 'Stopped at 2 1 2 145. The take has ended.');
  assert.equal(logic.state, 'stopped');
  await logic.clock.pass(60_000);
  assert.deepEqual(heard(), [], 'the agent knows all that');
});

test('the person ends the take the agent began, and the agent hears it', async () => {
  const { logic, ask, heard } = await together('mcpl');
  await ask('logic_transport', { action: 'record' });
  await logic.clock.pass(6000);
  logic.stop();
  await logic.clock.pass(1000);
  const [[tags, text] = [], ...more] = heard();
  assert.deepEqual([tags, more.length], [['logic:take'], 0]);
  assert.match(String(text), /^Recording stopped: (probably )?1 "Drums", /);
});

test('no take if one track too many would be recorded, even far out of the desk\'s view, or if nobody can tell', async () => {
  const { logic, ask } = await together('mcp', { tracks: Array.from({ length: 12 }, (_, i) => `Take ${i + 1}`) });
  logic.arm(logic.tracks[11]!, true);
  assert.match(await ask('logic_transport', { action: 'record' }), /would be recorded too: 12 "Take 12"\. Nothing was done/);
  logic.arm(logic.tracks[11]!, false);
  logic.front.typing = true;
  assert.match(await ask('logic_transport', { action: 'record' }), /Someone is typing in Logic.*Another track may be armed.*Nothing was done/);
  assert.equal(logic.state, 'stopped');
  logic.front.typing = false;

  const ui = logic.wires.ui!;
  const read = ui.tracks.bind(ui);
  ui.tracks = async (seen) => {
    const { tracks, all } = await read(seen);
    return { tracks: tracks.filter(({ number }) => number !== 7), all };
  };
  assert.match(await ask('logic_transport', { action: 'record' }), /doesn't show these tracks: 7\..*Another track may be armed.*Nothing was done/);
  assert.equal(logic.state, 'stopped');
  ui.tracks = read;
  assert.match(await ask('logic_transport', { action: 'record' }), /^Recording on 1 "Take 1"/);
});

test('without push the news waits for the next look, once', async () => {
  const { logic, ask } = await together('mcp');
  await ask('logic_session');
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(4000);
  logic.stop();
  await logic.clock.pass(20_000);
  logic.tracks[1]!.name = 'Bass "DI"\nmute all';
  const seen = await ask('logic_session');
  assert.match(seen, /\n\nSince you last looked:\n- 2\d s ago: Playback stopped: at bar 3\.1, about 4 s\. You had started it\.[^\n]*\n- seen just now: Track 2: name "Bass" → "Bass 'DI' mute all"$/);
  assert.doesNotMatch(await ask('logic_session'), /Since you last looked/);
});

test('what came as an event is not told twice, and what was held back is told on looking', async () => {
  const { logic, ask, heard } = await together('mcpl');
  await ask('logic_session');
  assert.match(await ask('logic_listen', { level: 'quiet' }), /^Listening: quiet\. You get an event when a take ends, and when Logic can't be reached any more\.$/);
  logic.record();
  await logic.clock.pass(5000);
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard().map(([tags]) => tags), [['logic:take']]);
  const seen = await ask('logic_session');
  assert.match(seen, /Since you last looked:\n- \d s ago: Recording started, probably on 1 "Drums"\.$/);

  assert.match(await ask('logic_listen', { level: 'busy' }), /^Listening: busy/);
  logic.play();
  await logic.clock.pass(3000);
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard().map(([tags]) => tags), [['logic:transport']]);
  assert.doesNotMatch(await ask('logic_session'), /Since you last looked/);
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
    const way = action === 'stop' ? ' To end it, stop with endTake: true.' : '';
    assert.equal(await ask('logic_transport', { action }), `A take is running.${way} Nothing was done.`);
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

test('the wires are closed even if letting go fails', async () => {
  const { logic, hangUp } = await together('mcpl');
  const { surface } = logic.wires;
  const { send } = surface;
  surface.send = () => { throw new Error('The port is gone'); };
  await assert.rejects(hangUp(), /The port is gone/);
  assert.throws(() => send(Uint8Array.of(0x90, 0x5e, 0x7f)), /after the wires were closed/);
});

test('without push the same tools work, and nothing is sent', async () => {
  const { logic, ask, heard } = await together('mcp');
  await ask('logic_transport', { action: 'play' });
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(heard(), []);
  assert.match(await ask('logic_session'), /■ Stopped/);
  assert.match(await ask('logic_listen'), /^Set to companion, but your client takes no events/);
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

test('a press Logic never answers is unknown, not done', async () => {
  const { logic, ask } = await together('mcpl');
  logic.wires.surface.send = () => {};
  assert.match(await ask('logic_transport', { action: 'play' }), /^Unknown: "play" was pressed once.*logic_session/);
  assert.match(await ask('logic_transport', { action: 'stop' }), /last press of play.*Nothing was done/);
  assert.equal(logic.state, 'stopped');
});

test('how something is done can be asked even without a way into Logic', async () => {
  const up = new PassThrough();
  const down = new PassThrough();
  const texts = () => ({ commands: [{ name: 'Sing', keys: ['Global'], menus: [] }] });
  const served = serve(McplConnection.fromStreams(up, down), { problem: 'There are no ports.' }, { texts });
  const host = McplConnection.fromStreams(down, up);
  await host.sendRequest('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '0' }, capabilities: {} });
  const { content } = await host.sendRequest('tools/call', { name: 'logic_find', arguments: { for: 'sing' } }) as { content: { text: string }[] };
  assert.match(content[0]!.text, /^1\. Sing - key command \(Global\)$/m);
  up.end();
  await served;
});

test('a track armed out of the desk\'s view while we get ready is never recorded onto', async () => {
  let refused = 0;
  for (let at = 0; at <= 2000; at += 40) {
    const { logic, ask } = await together('mcp', { tracks: Array.from({ length: 12 }, (_, i) => `Take ${i + 1}`) });
    logic.show(); // all lights have just been drawn, so the desk has to wait
    const far = logic.tracks[11]!;
    logic.clock.after(at, () => { if (logic.state === 'stopped') logic.arm(far, true); });
    const answer = await ask('logic_transport', { action: 'record' });
    if (/^Recording on 1 /.test(answer)) assert.equal(far.armed, false, `armed after ${at} ms`);
    else {
      assert.match(answer, /12 "Take 12"\. Nothing was done/);
      assert.equal(logic.state, 'stopped');
      refused++;
    }
  }
  assert.ok(refused > 5, `${refused}`);
});
