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
  const run = (action: string) => clock.finish((async () => tool.run({ action }, new AbortController().signal))());
  return { logic, clock, run };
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
    await assert.rejects(run(action), new RegExp(`^Error: Unknown: "${action}" was pressed once, .*logic_session`), action);
  }
});

test('to start: bar 1 from anywhere, and nothing is pressed where it would do something else', async () => {
  const { logic, clock, run } = await studio();
  assert.equal(await run('play'), 'Playing.');
  await clock.pass(5000);
  await assert.rejects(run('to start'), /Logic is playing.*Nothing was done/);
  await run('stop');
  assert.equal(await run('to start'), 'At bar 1.');
  assert.equal(await run('to start'), 'At bar 1 already. Nothing was pressed.');
  logic.setCycle(true);
  await clock.pass(1000);
  await assert.rejects(run('to start'), /Cycle is on.*Nothing was done/);
});
