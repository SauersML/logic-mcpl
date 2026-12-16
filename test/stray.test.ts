import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const STOPPED = 'Logic began to play, and nobody here had asked for it. It was stopped.';

async function studio(stopStray = true) {
  const all = await together('mcpl', undefined, undefined, undefined, { stopStray });
  await all.logic.clock.pass(2000);
  all.heard();
  return { ...all, said: () => all.heard().map(([, text]) => text).filter((text) => /nobody here|left alone/.test(String(text))) };
}

test('playback that nobody asked for is stopped, once', async () => {
  const { logic, said, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(2000);
  assert.deepEqual([logic.state, said()], ['stopped', [STOPPED]]);
  await logic.clock.pass(10_000);
  logic.play(); // whoever does that so soon means it
  await logic.clock.pass(5000);
  assert.deepEqual([logic.state, said()], ['playing', ["Logic plays again. It was stopped a moment ago, so this time it's left alone."]]);
  logic.stop();
  await logic.clock.pass(60_000);
  logic.play();
  await logic.clock.pass(2000);
  assert.deepEqual([logic.state, said()], ['stopped', [STOPPED]]);
  await hangUp();
});

test('unless the switch is on, everybody may play', async () => {
  const { logic, said, hangUp } = await studio(false);
  logic.play();
  await logic.clock.pass(5000);
  assert.deepEqual([logic.state, said()], ['playing', []]);
  await hangUp();
});

test('what we play, a take, and a person at work in Logic are left alone', async () => {
  const { logic, ask, said, hangUp } = await studio();
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(5000);
  assert.equal(logic.state, 'playing');
  await ask('logic_transport', { action: 'stop' });
  logic.record();
  await logic.clock.pass(5000);
  assert.equal(logic.state, 'recording');
  logic.record(); // that ends the take, and Logic plays on
  await logic.clock.pass(5000);
  assert.equal(logic.state, 'playing');
  logic.stop();
  logic.person = true;
  await logic.clock.pass(1000);
  logic.play();
  await logic.clock.pass(5000);
  assert.deepEqual([logic.state, said()], ['playing', []]);
  await hangUp();
});

test('if Logic does not stop, Stop is not pressed again', async () => {
  const { logic, said, hangUp } = await studio();
  let stops = 0;
  logic.stop = () => { stops++; };
  logic.play();
  await logic.clock.pass(30_000);
  assert.deepEqual([stops, said()], [1, ["Logic began to play, and nobody here had asked for it. Stop was pressed once, but it can't be seen that it stopped."]]);
  await hangUp();
});
