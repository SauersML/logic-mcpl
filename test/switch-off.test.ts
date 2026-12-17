/** What a tool switches off for itself comes back, and stays whose it was. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SimLogic } from '../src/sim/logic.js';
import { switchOff } from '../src/switch-off.js';
import { atTheDesk } from './at-the-desk.js';

const CYCLE = 0x56, CLICK = 0x59;

/** The person has both on. `presses`: what we press of the two. */
async function setUp() {
  const logic = new SimLogic({ tracks: ['Drums', 'Bass'] });
  const { surface: wire } = logic.wires, { send } = wire, presses: number[] = [];
  wire.send = (message) => {
    const [status, button = 0, velocity = 0] = message;
    if (status === 0x90 && velocity > 0 && (button === CYCLE || button === CLICK)) presses.push(button);
    send(message);
  };
  const { desk } = atTheDesk(logic);
  logic.front.project = '/Songs/Porch.logicx';
  logic.click = true;
  logic.setCycle(true);
  await logic.clock.pass(2000);
  const ui = logic.wires.ui!, home = await ui.front();
  return { logic, desk, presses, ui, home, both: () => logic.clock.finish(switchOff(desk, ui, home, ['cycle', 'click'])) };
}

test('what was on is switched off and on again, and what was off is left alone', async () => {
  const { logic, desk, presses, ui, home, both } = await setUp();
  const off = await both();
  assert.deepEqual([off.any, logic.cycle.on, logic.click], [true, false, false]);
  assert.equal(await logic.clock.finish(off.giveBack()), '');
  assert.deepEqual([logic.cycle.on, logic.click, presses], [true, true, [CYCLE, CLICK, CYCLE, CLICK]]);

  logic.click = false;
  logic.setCycle(false);
  await logic.clock.pass(1000);
  const nothing = await logic.clock.finish(switchOff(desk, ui, home, ['cycle', 'click']));
  assert.deepEqual([nothing.any, nothing.left('Logic is busy'), await logic.clock.finish(nothing.giveBack())], [false, '', '']);
  assert.deepEqual([logic.cycle.on, logic.click, presses.length], [false, false, 4]);
});

test('the desk remembers who has switched it on, also after a tool had it off', async () => {
  const { logic, desk, ui, home } = await setUp();
  for (const ours of [false, true]) {
    logic.setCycle(false);
    await logic.clock.pass(500);
    assert.equal(desk.isOurs('cycle'), false);
    if (ours) await logic.clock.finish(desk.setCycle(true));
    else logic.setCycle(true);
    await logic.clock.pass(500);
    assert.equal(desk.isOurs('cycle'), ours);
    // Asked for once more, the person's is still theirs.
    assert.equal((await logic.clock.finish(desk.setCycle(true))).before, true);
    assert.equal(desk.isOurs('cycle'), ours);

    const off = await logic.clock.finish(switchOff(desk, ui, home, ['cycle']));
    assert.equal(logic.cycle.on, false);
    assert.equal(await logic.clock.finish(off.giveBack()), '');
    assert.deepEqual([logic.cycle.on, desk.isOurs('cycle')], [true, ours]);
  }
});

test('where it can not be switched on again, nothing is pressed, and that is said', async () => {
  const cases: [what: string, before: (logic: SimLogic) => void, why: string][] = [
    ['another song', (logic) => { logic.front.project = '/Songs/Other.logicx'; }, 'another project is in front now'],
    ['a dialog', (logic) => { logic.front.dialog = 'Save?'; }, 'a dialog is open in Logic: "Save?"'],
    ['the person plays', (logic) => logic.play(), "The person is playing; wait until they have stopped, and don't stop it for this"],
  ];
  for (const [what, before, why] of cases) {
    const { logic, presses, both } = await setUp();
    const off = await both();
    before(logic);
    await logic.clock.pass(500);
    assert.equal(await logic.clock.finish(off.giveBack()), `Cycle and the click were on before this, and are off now: ${why}. Once that is over, switch them on again with logic_transport.`, what);
    assert.deepEqual([logic.cycle.on, logic.click, presses.length], [false, false, 2], what);
  }
});

test('what the person has switched on again themselves is not pressed, and with a locked screen it comes back all the same', async () => {
  const { logic, presses, ui, both } = await setUp();
  const off = await both();
  logic.setCycle(true);
  await logic.clock.pass(500);
  assert.equal(off.left(), 'The click was on before this, and is off now. Switch it on again with logic_transport.');
  ui.front = async () => { throw new Error('The screen is locked'); };
  assert.equal(await logic.clock.finish(off.giveBack()), '');
  assert.deepEqual([logic.cycle.on, logic.click, presses], [true, true, [CYCLE, CLICK, CLICK]]);
});

test('if Logic does not show that it went off, that is said, and what went off before comes back', async () => {
  const { logic, desk, both } = await setUp();
  const { turn } = desk;
  desk.turn = async (which, on, ours) => (which === 'click' ? { before: true, after: true, confirmed: false } : turn.call(desk, which, on, ours));
  await assert.rejects(both(), /^Error: The click has to be off for this\. It was switched off once, and Logic hasn't shown that it is off\. Look with logic_session, and switch it on again with logic_transport if it is$/);
  assert.equal(logic.cycle.on, true);
  desk.turn = async (which, on, ours) => (which === 'click' ? Promise.reject(new Error('Logic is showing a dialog. Nothing was done.')) : turn.call(desk, which, on, ours));
  await assert.rejects(both(), /^Error: The click is on, and can't be switched off for this: Logic is showing a dialog$/);
  assert.equal(logic.cycle.on, true);
});
