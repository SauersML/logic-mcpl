import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const BAR = 3840;

/** `during` happens so many ms after the call. */
async function setUp({ from = 1, to = 5, cycle = false, showsPlace = true, prepare }: { from?: number; to?: number; cycle?: boolean; showsPlace?: boolean; prepare?: (logic: SimLogic) => void } = {}) {
  const song = await together('mcpl', { tracks: ['Drums'], tempo: 120, showsPlace }, undefined, (logic) => {
    logic.cycle = { on: cycle, from: (from - 1) * BAR, to: (to - 1) * BAR };
    prepare?.(logic);
  });
  const { logic, ask, heard } = song;
  heard();
  return {
    ...song,
    set: (left?: number, right?: number, ...during: [ms: number, what: () => void][]) => {
      for (const [ms, what] of during) logic.clock.after(ms, what);
      return ask('logic_locators', { left, right });
    },
    /** In bars, as Logic has them. */
    there: () => [logic.cycle.from / BAR + 1, logic.cycle.to / BAR + 1, logic.cycle.on],
  };
}

test('both ends go where they are wanted, are seen there, and cycle stays as it was', async () => {
  for (const cycle of [false, true]) {
    const { logic, set, there, heard, hangUp } = await setUp({ cycle });
    const said = await set(9, 17);
    assert.equal(said, `The left locator is at bar 9, the right one at bar 17. Before, they were at bar 1 and bar 5. Cycle is ${cycle ? 'on' : 'off'}, as before.`);
    assert.deepEqual(there(), [9, 17, cycle]);
    await logic.clock.pass(3000);
    assert.deepEqual(heard(), [], 'what we do ourselves is no news');
    await hangUp();
  }
});

test('they never pass each other on the way, wherever they were', async () => {
  for (const [from, to] of [[1, 5], [33, 41], [9, 12], [12, 17], [10, 11], [1, 99], [17, 20], [5, 9]] as const) {
    const { logic, set, there, hangUp } = await setUp({ from, to });
    const { surface } = logic.wires, { send } = surface;
    surface.send = (...message) => {
      send(...message);
      assert.ok(logic.cycle.from < logic.cycle.to, `from ${from}-${to}: ${there()}`);
    };
    assert.match(await set(9, 17), /^The left locator is at bar 9, the right one at bar 17\. Before, /);
    assert.deepEqual(there(), [9, 17, false]);
    await hangUp();
  }
});

test('one that is right already is left alone, and both together, too', async () => {
  const { logic, set, hangUp } = await setUp({ from: 9, to: 12 });
  const pressed: number[] = [];
  const { surface } = logic.wires, { send } = surface;
  surface.send = (...message) => {
    const [status, button = 0, down] = message[0];
    if (status === 0x90 && down) pressed.push(button);
    send(...message);
  };
  await set(9, 17);
  assert.deepEqual(pressed, [0x56, 0x5c, 0x56], 'the right one, and cycle off again');
  assert.match(await set(9, 17), /^The left locator is at bar 9, the right one at bar 17\. They were there already, and nothing was changed\.$/);
  assert.equal(pressed.length, 3);
  await hangUp();
});

test('without a wish it only says where they are, also if the playhead stands on one of them', async () => {
  for (const at of [1, 5, 30]) {
    const { logic, set, there, hangUp } = await setUp();
    logic.locate((at - 1) * BAR);
    await logic.clock.pass(1000);
    assert.equal(await set(), 'The left locator is at bar 1, the right one at bar 5.', `playhead at ${at}`);
    assert.deepEqual([there(), logic.position], [[1, 5, false], (at - 1) * BAR], 'and it is back there');
    await hangUp();
  }
  const { logic, set, hangUp } = await setUp({ from: 9, to: 5 });
  assert.match(await set(), /^The left locator is at bar 9, the right one at bar 5\. The left one comes after the right one: with cycle on, Logic skips what is between them\.$/);
  logic.cycle.to = 9 * BAR + 960;
  assert.match(await set(), /^The left locator is at bar 9, the right one at "10 2 1 1"\.$/);
  await hangUp();
});

test('an end can be at a beat, and in the same bar as the other', async () => {
  const { logic, ask, hangUp } = await setUp();
  assert.match(await ask('logic_locators', { left: 9, leftBeat: 3, right: 17 }), /^The left locator is at "9 3 1 1", the right one at bar 17\. Before, they were at bar 1 and bar 5\. Cycle is off, as before\./);
  assert.deepEqual([logic.cycle.from, logic.cycle.to], [8 * BAR + 2 * 960, 16 * BAR]);
  assert.match(await ask('logic_locators', { left: 9, leftBeat: 2, right: 9, rightBeat: 4 }), /^The left locator is at "9 2 1 1", the right one at "9 4 1 1"\. Before, /);
  assert.match(await ask('logic_locators', { left: 9, leftBeat: 4, right: 9, rightBeat: 4 }), /^The left locator has to come before the right one, and "9 4 1 1" doesn't come before "9 4 1 1"\. Nothing was done\.$/);
  assert.match(await ask('logic_locators', { leftBeat: 2 }), /^Say both, left and right, or neither/);
  await hangUp();
});

test('while the person plays they are set all the same, and it plays on', async () => {
  const { logic, set, there, hangUp } = await setUp();
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await set(9, 17), /^The left locator is at bar 9, the right one at bar 17\.[^]*The person was playing: .*playback stood still for \d+\.\d s\.$/);
  assert.deepEqual([logic.state, there()], ['playing', [9, 17, false]]);
  await hangUp();
});

test('nothing is done if it makes no sense, or if Logic is busy with something else', async () => {
  const cases: [left: number | undefined, right: number | undefined, why: RegExp, prepare?: (logic: SimLogic) => void][] = [
    [9, undefined, /^Say both, left and right, or neither/], [17, 9, /^The left locator has to come before the right one, and bar 17 doesn't come before bar 9\./], [9, 9, /^The left locator has to come before/],
    [9, 17, /^A dialog is open in Logic, and only the person can answer it: "Save\?"\./, (logic) => { logic.front.dialog = 'Save?'; }],
    [9, 17, /^Someone is typing in Logic\./, (logic) => { logic.front.typing = true; }],
  ];
  for (const [left, right, why, prepare] of cases) {
    const { logic, set, there, hangUp } = await setUp();
    prepare?.(logic);
    await logic.clock.pass(1000);
    const said = await set(left, right);
    assert.match(said, why);
    assert.match(said, /Nothing was (?:done|pressed)\.$/);
    assert.deepEqual(there(), [1, 5, false]);
    await hangUp();
  }
});

test("if the desk's buttons do something else in Logic, that is seen, and cycle is as before", async () => {
  for (const [from, to, cycle, why] of [
    [9, 12, false, new RegExp(`^Only in part: they should be at bar 9 and bar 17\\. The left locator is at bar 9, the right one at bar 12\\. Before, they were at bar 9 and bar 12\\.$`)],
    [1, 5, false, /^Only in part: they should be at bar 9 and bar 17\. The left locator is at bar 1, the right one at bar 5\. Before, they were at bar 1 and bar 5\.$/],
    [1, 5, true, /^Only in part: they should be at bar 9 and bar 17\. The left locator is at bar 1, the right one at bar 5\. Before, they were at bar 1 and bar 5\.$/],
  ] as const) {
    const { logic, set, there, hangUp } = await setUp({ from, to, cycle });
    const { surface } = logic.wires, { send } = surface;
    surface.send = (message, at) => {
      if (message[1] !== 0x5b && message[1] !== 0x5c) send(message, at); // it only hears CYCLE
    };
    assert.match(await set(9, 17), why);
    assert.deepEqual(there(), [from, to, cycle]);
    await hangUp();
  }
});

test('if the ends move but the light of cycle never comes, they count, because both are looked at', async () => {
  const { logic, set, there, hangUp } = await setUp();
  const { surface } = logic.wires, { send } = surface;
  surface.send = (message, at) => {
    send(message, at);
    logic.cycle.on = false;
  };
  assert.match(await set(9, 17), /^The left locator is at bar 9, the right one at bar 17\. Before, they were at bar 1 and bar 5\. Cycle is off, as before\.$/);
  assert.deepEqual(there(), [9, 17, false]);
  await hangUp();
});

test('if somebody plays in between, it stops, and says what may have changed', async () => {
  let halves = 0;
  for (let ms = 0; ms <= 4000; ms += 100) {
    const { logic, set, there, hangUp } = await setUp();
    const said = await set(9, 17, [ms, () => logic.play()]);
    const [left, right] = there();
    if (/^The left locator is at bar 9, the right one at bar 17\./.test(said)) assert.deepEqual([left, right], [9, 17], said);
    else if (/Neither locator was moved|Nothing was done/.test(said)) assert.deepEqual([left, right], [1, 5], said);
    else {
      halves++;
      assert.match(said, /^(?:The person is playing|The playhead was sent to|Only in part: )/, `${ms} ms`);
    }
    await hangUp();
  }
  assert.ok(halves > 0);
});

test('if it stops after the first look, the playhead is back all the same', async () => {
  const { logic, set, there, hangUp } = await setUp();
  logic.locate(30 * BAR + 2 * 960);
  await logic.clock.pass(1000);
  const ui = logic.wires.ui!, { locator } = ui;
  ui.locator = async (seen, end) => (end === 'left' ? Promise.reject(new Error('Someone is typing in Logic. Nothing was pressed.')) : locator!(seen, end));
  assert.match(await set(9, 17), /^Someone is typing in Logic\. .*Neither locator was moved\.$/);
  assert.deepEqual([there(), logic.position], [[1, 5, false], 30 * BAR + 2 * 960]);

  ui.locator = async () => { throw new Error('Someone is typing in Logic. Nothing was pressed.'); };
  assert.match(await set(9, 17), /Neither locator was moved\.$/); // so this time the playhead stayed, too
  await hangUp();
});

test('a clock that shows no bars ends it early', async () => {
  const { logic, set, there, hangUp } = await setUp({ showsPlace: false });
  logic.wires.ui!.locator = async () => 'unknown';
  assert.match(await set(9, 17), /^The desk's clock doesn't say in which bar the playhead is\. .* Neither locator was moved\. The playhead may have moved, and where it was before this couldn't be read\.$/);
  assert.deepEqual(there(), [1, 5, false]);
  await hangUp();
});

test('it is offered on the Mac once the way to them is open', async () => {
  for (const [untried, there] of [['', false], ['locators', true]] as const) {
    const { offered, hangUp } = await together('mcpl', undefined, undefined, await onTheMac(untried));
    assert.equal((await offered()).includes('logic_locators'), there, untried);
    await hangUp();
  }
});
