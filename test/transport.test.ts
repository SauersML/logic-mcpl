import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import type { Session } from '../src/logic.js';
import { MackieSurface } from '../src/mackie.js';
import { SimLogic } from '../src/sim/logic.js';
import { State } from '../src/state.js';
import { transportTool } from '../src/tools/transport.js';
import { TrackList } from '../src/tracklist.js';

/** The tool alone, without a server, because a server makes text of its errors. */
async function studio() {
  const logic = new SimLogic({ tracks: ['Drums', 'Bass'] });
  const { clock } = logic;
  const surface = new MackieSurface(logic.wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const state = new State(clock);
  const session = (): Session => ({ ...state.session, transport: desk.transport });
  const tool = transportTool(desk, new TrackList(logic.wires.ui, state, desk, clock), session);
  surface.hello();
  await clock.pass(3000);
  const ask = async (action: string, endTake?: boolean) => await tool.run({ action, endTake }, new AbortController().signal) as string;
  const run = (action: string, endTake?: boolean) => clock.finish(ask(action, endTake));
  return { logic, clock, ask, run };
}

test('a press that Logic never answers is an error, whatever was pressed', async () => {
  for (const action of ['play', 'record', 'to start', 'cycle on', 'click on']) {
    const { logic, clock, run } = await studio();
    if (action === 'to start') { // it has to be somewhere else first
      await run('play');
      await clock.pass(3000);
      await run('stop');
    }
    logic.wires.surface.send = () => {};
    await assert.rejects(run(action), new RegExp(`^Error: Unknown: "${action}" was pressed once, .*logic_session before you try again\\.${action === 'record' ? ' If a take is running then, only stop with endTake: true ends it\\.' : ''}$`), action);
  }
});

test('to start: bar 1 from anywhere, and nothing is pressed where it would do something else', async () => {
  const { logic, clock, run } = await studio();
  assert.equal(await run('play'), 'Playing.');
  await clock.pass(5000);
  await assert.rejects(run('to start'), /You started playback; stop it with logic_transport first\. Nothing was done/);
  await run('stop');
  assert.equal(await run('to start'), 'At bar 1.');
  assert.equal(await run('to start'), 'At bar 1 already. Nothing was pressed.');
  logic.setCycle(true);
  await clock.pass(1000);
  await assert.rejects(run('to start'), /Cycle is on.*Nothing was done/);
});

test('a stop calls off a take that has not begun, at any moment while the list is read', async () => {
  const counts = { calledOff: 0, begun: 0 };
  for (const endTake of [false, true]) {
    for (let at = 0; at <= 1500; at += 20) {
      const { logic, clock, ask, run } = await studio();
      const { ui } = logic.wires;
      const read = ui!.tracks.bind(ui);
      ui!.tracks = async (seen) => {
        await new Promise<void>((resolve) => clock.after(1000, resolve));
        return read(seen);
      };
      let stopping: Promise<string> | undefined;
      clock.after(at, () => { stopping = ask('stop', endTake).then(String, String); });
      const answer = await run('record').then(String, String);
      await clock.pass(3000);
      const stopped = await stopping;
      if (answer === 'Error: Stopped before it began. Nothing was done.') {
        counts.calledOff++;
        assert.equal(stopped, 'Stopped already at 1 1 1 1. Nothing was pressed.');
        assert.equal(logic.state, 'stopped', `${at} ms`);
      } else {
        counts.begun++;
        assert.match(answer, /^Recording on 1 /);
        assert.ok(at >= 1000, `${at} ms: ${stopped}`);
        assert.equal(logic.state, endTake ? 'stopped' : 'recording', `${at} ms: ${stopped}`);
      }
    }
  }
  assert.ok(counts.calledOff >= 100 && counts.begun >= 40, JSON.stringify(counts));
});

test('a stop that came earlier does not call off the next take', async () => {
  const { logic, run } = await studio();
  await run('stop');
  assert.match(await run('record'), /^Recording on 1 "Drums"/);
  assert.equal(logic.state, 'recording');
});

test('a take says where it begins, or that the cycle is on', async () => {
  const { logic, clock, run } = await studio();
  await run('play');
  await clock.pass(5000);
  const [, at] = /^Stopped at ([\d ]+)\.$/.exec(await run('stop'))!;
  assert.equal(await run('record'), `Recording on 1 "Drums" from ${at}. It goes on until someone stops it, or you do with endTake: true.`);

  await run('stop', true);
  logic.setCycle(true);
  await clock.pass(1000);
  assert.match(await run('record'), /^Recording on 1 "Drums"\. Cycle is on: then the take can go round, and needn't begin at the playhead\. It goes on/);
});
