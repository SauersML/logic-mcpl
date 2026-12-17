/**
 * An agent and a person are at the same Logic, here the simulated one. Every edit happens at once, and the person gets back what it
 * takes from them. Or it comes in a gap of a few seconds, if the agent wants that. It says nothing about what the real Logic does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const LATER = { when: 'next gap' };

/** Notes when a menu item is pressed. */
async function studio() {
  const song = await together('mcp', { tracks: ['Drums', 'Waltz', 'Bass'] }), { logic } = song, { menu } = logic.wires.ui!;
  await logic.clock.pass(5000);
  const pressed: number[] = [];
  logic.wires.ui!.menu = (path, seen) => { pressed.push(logic.clock.now()); return menu(path, seen); };
  return { ...song, pressed, names: () => logic.tracks.map(({ name }) => name) };
}

/** Somebody touches the mouse in Logic now, and then every second, `times` times in all. Returns when the last one is. */
function works({ clock, touch }: SimLogic, times: number): number {
  touch();
  for (let i = 1; i < times; i++) clock.after(i * 1000, touch);
  return clock.now() + (times - 1) * 1000;
}

test('while the person plays, a new track comes at once: they play on, and have their track again', async () => {
  const { logic, ask, names, hangUp } = await studio(), { name } = logic.selected;
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 4" is new[^]*The person was playing: their selected track was another one for \d+\.\d s\.$/);
  assert.deepEqual([logic.state, logic.selected.name, names()], ['playing', name, ['Drums', 'Inst 4', 'Waltz', 'Bass']]);
  await hangUp();
});

test('what needs the playhead lets playback stand still, and it goes on from the beat it was in', async () => {
  const { logic, ask, names, hangUp } = await studio(), { name } = logic.selected;
  logic.play();
  await logic.clock.pass(9300);
  const said = await ask('logic_write_part', { name: 'Low', part: '1 | C3 |' });
  assert.match(said, /The person was playing: .*playback stood still for \d+\.\d s\.$/);
  assert.deepEqual([logic.state, logic.selected.name, names().includes('Low')], ['playing', name, true]);
  await hangUp();
});

test('what is wrong with the notes is said before anything stands still, and to look at a section nothing has to', async () => {
  const { logic, ask, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(3000);
  let stood = 0;
  for (let i = 1; i < 600; i++) logic.clock.after(i * 50, () => { if (logic.state !== 'playing') stood++; });
  const wrong = await ask('logic_write_part', { part: '1 | H9 |' });
  assert.match(wrong, /Nothing was done\. The person was playing\.$/);
  assert.match(await ask('logic_section', { bars: '1-2' }), /Nothing was changed\.\s+The person was playing\.$/);
  assert.deepEqual([logic.state, stood], ['playing', 0]);
  await hangUp();
});

test('a Cut in Logic takes what the person had copied there, and the answer says so, but only then', async () => {
  const { raw, hangUp } = await studio();
  const again = /\sIf the person had copied something in Logic, they have to copy it again\.$/;
  const said = async (tool: string, args: object) => (await raw(tool, args)).content.at(-1)!.text!;
  assert.match(await said('logic_write_part', { name: 'Low', part: '1 | C3 |' }), again);
  assert.doesNotMatch(await said('logic_add_track', {}), again);
  assert.doesNotMatch(await said('logic_write_part', { part: '1 | H9 |' }), again);
  await hangUp();
});

test('in a take, what needs the playhead is refused with the reason, all else is done, and the take runs on', async () => {
  const { logic, ask, names, hangUp } = await studio();
  logic.record();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_write_part', { part: '1 | C3 |' }), /^A take is running, and this needs the playhead\. Logic has only one, so it would end the take\. If that is wanted, end it with logic_transport, stop and endTake: true, and call again\. Nothing was done\. The person was recording\.$/);
  assert.match(await ask('logic_set_track', { track: 3, name: 'Bass', mute: true }), /^Track 3 "Bass": muted\. Logic plays, so this could be heard at once\./);
  assert.deepEqual([logic.state, logic.tracks[2]!.mute, names()], ['recording', true, ['Drums', 'Waltz', 'Bass']]);
  await hangUp();
});

test('somebody who clicks around hears for how long their track was gone', async () => {
  const { logic, ask, hangUp } = await studio(), { name } = logic.selected;
  works(logic, 30);
  const asked = logic.clock.now();
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 4" is new[^]*The person was at work in Logic: their selected track was another one for \d+\.\d s\.$/);
  assert.ok(logic.clock.now() - asked < 20_000, `it took ${logic.clock.now() - asked} ms`);
  assert.equal(logic.selected.name, name);
  await hangUp();
});

test('what the agent plays itself stands still for it, too, and is still the agent\'s afterwards', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  assert.match(await ask('logic_write_part', { part: '1 | C3 |' }), /For this, playback stood still for \d+\.\d s\.$/);
  assert.equal(logic.state, 'playing');
  assert.match(await ask('logic_write_part', { part: '1 | E3 |' }), /For this, playback stood still/);
  await hangUp();
});

test('with "next gap" nothing begins while somebody is at work, and it comes right after a gap of three seconds', async () => {
  const { logic, ask, pressed, hangUp } = await studio();
  const last = works(logic, 8);
  assert.match(await ask('logic_add_track', LATER), /^Track 2 "Inst 4" is new/);
  assert.equal(pressed.length, 1);
  assert.ok(pressed[0]! >= last + 3000 && pressed[0]! < last + 5000, `${pressed[0]! - last} ms after the last touch`);
  await hangUp();
});

test('if no gap comes, nothing is done, whatever was asked for, and the answer names the other way', async () => {
  for (const [tool, args] of [
    ['logic_add_track', {}], ['logic_set_track', { track: 3, name: 'Bass', select: true }], ['logic_set_track', { track: 3, name: 'Bass', newName: 'Low' }],
    ['logic_set_track', { track: 3, name: 'Bass', mute: true }], ['logic_show', { what: 'mixer' }], ['logic_transport', { action: 'cycle on' }],
  ] as const) {
    for (const [begin, why] of [[(logic: SimLogic) => logic.play(), 'the person is playing'], [(logic: SimLogic) => logic.record(), 'the person is recording'], [(logic: SimLogic) => works(logic, 60), 'somebody is at work in Logic']] as const) {
      const { logic, ask, pressed, names, hangUp } = await studio();
      begin(logic);
      await logic.clock.pass(1000);
      const all = () => [logic.state, names(), logic.selected.name, { ...logic.panes }, logic.cycle.on, logic.tracks[2]!.mute, pressed.length], before = all();
      const said = await ask(tool, { ...args, ...LATER }), what = `${JSON.stringify(args)}, ${why}: ${said}`;
      assert.match(said, new RegExp(`^No gap has come in 2\\d s: ${why}\\. Nothing was done\\. With when: "now" it is done at once\\.$`), what);
      assert.deepEqual(all(), before, what);
      await hangUp();
    }
  }
});

test('after they have played it comes three seconds later, and not if they have only just stopped when the time is up', async () => {
  const { logic, ask, pressed, names, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(1000);
  let stopped = 0;
  logic.clock.after(6000, () => { logic.stop(); stopped = logic.clock.now(); });
  assert.match(await ask('logic_add_track', LATER), /^Track 2 "Inst 4" is new/);
  assert.ok(pressed[0]! >= stopped + 3000 && pressed[0]! < stopped + 5000, `${pressed[0]! - stopped} ms after they stopped`);

  const before = names();
  for (let i = 0; i < 10; i++) {
    logic.clock.after(i * 4000, () => logic.play());
    logic.clock.after(i * 4000 + 2000, () => logic.stop());
  }
  await logic.clock.pass(3000);
  assert.match(await ask('logic_add_track', LATER), /^No gap has come in 2\d s: the person has only just stopped\. Nothing was done\./);
  assert.deepEqual([logic.state, names()], ['stopped', before]);
  await hangUp();
});

test('stop never waits', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  works(logic, 10);
  const asked = logic.clock.now();
  assert.match(await ask('logic_transport', { action: 'stop', ...LATER }), /^Stopped at /);
  assert.ok(logic.clock.now() - asked < 3000, `it took ${logic.clock.now() - asked} ms`);
  await hangUp();
});

test('a call that is taken back while it waits does nothing, and neither does a start after a stop', async () => {
  const { logic, ask, giveUp, pressed, hangUp } = await studio();
  works(logic, 5);
  await giveUp('logic_add_track', LATER, new Promise((resolve) => { logic.clock.after(2000, resolve); }));
  assert.deepEqual(pressed, []);

  works(logic, 5);
  let stopping: Promise<string> | undefined;
  logic.clock.after(1000, () => { stopping = ask('logic_transport', { action: 'stop' }); });
  assert.equal(await ask('logic_transport', { action: 'play', ...LATER }), 'Stopped before it began. Nothing was done.');
  assert.match((await stopping)!, /^Stopped already/);
  assert.equal(logic.state, 'stopped');
  await hangUp();
});
