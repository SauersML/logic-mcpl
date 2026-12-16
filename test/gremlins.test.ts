import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import type { Change } from '../src/logic.js';
import { MackieSurface } from '../src/mackie.js';
import { SimLogic, type Fate } from '../src/sim/logic.js';

async function connect() {
  const logic = new SimLogic({ tracks: ['Drums', 'Bass', 'Bass'] });
  const surface = new MackieSurface(logic.wires.surface, () => logic.clock.now());
  await logic.clock.pass(300);
  return { logic, desk: new Desk(surface, logic.clock) };
}

/** The same numbers for the same seed, so that a failure can be looked at again. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % sides;
  };
}

test('late messages keep their order, doubled ones come twice, lost ones never', async () => {
  const { logic } = await connect();
  const heard: number[] = [];
  logic.wires.surface.onMessage(([status, id = 0]) => void (status === 0x90 && heard.push(id)));
  const fates: Fate[] = [{ late: 500 }, 'arrives', 'twice', 'lost'];
  logic.gremlin = (message, to) => (to === 'surface' && message[0] === 0x90 && fates.shift()) || 'arrives';
  logic.cycle.on = true;
  logic.click = true;
  logic.play(); // cycle and click go on, stop goes off, play goes on, in this order
  await logic.clock.pass(400);
  assert.deepEqual([...heard], []);
  await logic.clock.pass(200);
  assert.deepEqual(heard.slice(0, 4), [0x56, 0x59, 0x5d, 0x5d]);
  assert.ok(!heard.includes(0x5e));
});

/**
 * What the desk can't survive, so no gremlin below does it:
 * - A light that is lost. The desk goes on believing the old one.
 * - A hold-up of more than 150 ms in the middle of one answer. When a dialog
 *   puts out "cycle" and only much later "stop", cycle seems to be off.
 * - The person doing the same as we do while our press is held up. We take it
 *   for our doing, and then our press undoes it.
 */
const SEEDS = 40;
/** An answer is held up for less than this. Nobody can know of a change whose lights are still on their way. */
const LATE_ANSWER = 650;
/** A press for less than this. Mostly longer than the desk waits for its answer: that is where the trap is. */
const LATE_PRESS = 5000;

type Trouble = 'late answers, and the person has hands' | 'late presses';

/** Twelve random calls, each while something else happens. Returns how many were confirmed. */
async function story(seed: number, trouble: Trouble): Promise<number> {
  const { logic, desk } = await connect();
  const { clock } = logic;
  const roll = dice(seed);
  const told: string[] = [];
  let confirmed = 0;
  let presses = 0;
  let line = 0; // when the last press on its way arrives: whatever comes after it waits too
  const arrives: Record<string, number> = { state: 0, cycle: 0, click: 0 }; // the same for the last press that changes this

  logic.drawsFirst = roll(2) ? 'lights' : 'display'; // a dialog may put the lights out before it says that it is there
  let answer: { at: number; fate: Fate } = { at: -1, fate: 'arrives' };
  logic.gremlin = (message, to) => {
    if (to === 'surface') {
      const late = trouble !== 'late presses' && !roll(6);
      if (answer.at !== clock.now()) answer = { at: clock.now(), fate: late ? { late: 50 + roll(LATE_ANSWER - 50) } : 'arrives' };
      return answer.fate === 'arrives' && !roll(20) ? 'twice' : answer.fate;
    }
    if (message[0] !== 0x90 || !message[2]) return 'arrives';
    presses++;
    const luck = roll(6);
    if (luck === 0) return 'lost';
    const late = luck < 3 && trouble === 'late presses' ? 50 + roll(LATE_PRESS - 50) : 0;
    line = Math.max(line, clock.now() + late);
    arrives[message[1] === 0x56 ? 'cycle' : message[1] === 0x59 ? 'click' : 'state'] = line;
    return late ? { late } : luck === 3 ? 'twice' : 'arrives';
  };

  const lastSo = new Map<string, number>();
  const watch = () => {
    for (const so of [`state ${logic.state}`, `cycle ${logic.cycle.on}`, `click ${logic.click}`]) lastSo.set(so, clock.now());
    clock.after(5, watch);
  };
  watch();

  const deeds: [string, () => void][] = [['opens a dialog', () => logic.openDialog('Save?')], ['closes it', () => logic.closeDialog()]];
  if (trouble === 'late presses') {
    deeds.push(['closes it', () => logic.closeDialog()], ['listens', () => {}], ['listens', () => {}], ['listens', () => {}]);
  } else {
    deeds.push(['plays', () => logic.play()], ['stops', () => logic.stop()], ['turns cycle', () => logic.setCycle(!logic.cycle.on)]);
  }
  const calls: [string, () => Promise<Change<unknown>>][] = [
    ['state playing', () => desk.play()], ['state stopped', () => desk.stop()],
    ['cycle true', () => desk.setCycle(true)], ['cycle false', () => desk.setCycle(false)],
    ['click true', () => desk.setClick(true)], ['click false', () => desk.setClick(false)],
  ];
  for (let step = 0; step < 12; step++) {
    await clock.pass(roll(3) * 400);
    const [deed, act] = deeds[roll(deeds.length)]!;
    const [want, call] = calls[roll(calls.length)]!;
    const wait = roll(150);
    clock.after(wait, act);
    const [start, before] = [clock.now(), presses];
    const result = await clock.finish(call().catch((error: Error) => error.message));

    told.push(`at ${start} ms: ${want}? ${wait} ms later the person ${deed}. ${JSON.stringify(result)}, last so at ${lastSo.get(want)} ms`);
    const tale = `${trouble}, seed ${seed}\n${told.join('\n')}`;
    assert.ok(presses - before <= (typeof result === 'string' ? 0 : 1), `${presses - before} presses: ${tale}`);
    if (typeof result === 'string' || !result.confirmed) continue;
    confirmed++;
    assert.ok((lastSo.get(want) ?? -Infinity) >= start - LATE_ANSWER - 100, `Confirmed, but it was not so: ${tale}`); // 100 ms: Logic's own time to answer
    assert.ok(arrives[want.split(' ')[0]!]! <= clock.now(), `Confirmed, but a press of ours is still on its way: ${tale}`);
  }
  return confirmed;
}

for (const trouble of ['late answers, and the person has hands', 'late presses'] as const) {
  test(`"confirmed" is only said of what was so: ${trouble}`, async () => {
    let confirmed = 0;
    for (let seed = 1; seed <= SEEDS; seed++) confirmed += await story(seed, trouble);
    assert.ok(confirmed > 2 * SEEDS, `only ${confirmed} were confirmed, which proves little`);
  });
}

test('when Logic is gone, a press is not confirmed and the menus say so', async () => {
  const { logic, desk } = await connect();
  assert.equal((await logic.clock.finish(desk.play())).confirmed, true);
  logic.quit();
  assert.equal((await logic.clock.finish(desk.stop())).confirmed, false);
  await assert.rejects(logic.wires.ui!.front(), /not running/);
});
