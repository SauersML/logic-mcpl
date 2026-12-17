/**
 * An agent and a person are at the same Logic, here the simulated one. What opens a window or a menu, or needs the selection,
 * comes in a gap of a few seconds. It says nothing about what the real Logic does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import type { SongFiles } from '../src/song-files.js';
import { together } from './together.js';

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

test('while somebody is at work in Logic nothing begins, and it comes right after a gap of three seconds', async () => {
  const { logic, ask, pressed, hangUp } = await studio();
  const last = works(logic, 8);
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 4" is new/);
  assert.equal(pressed.length, 1);
  assert.ok(pressed[0]! >= last + 3000 && pressed[0]! < last + 5000, `${pressed[0]! - last} ms after the last touch`);
  await hangUp();
});

test('if there is none, nothing is done, the answer says so, and what they don\'t notice goes through at once', async () => {
  const { logic, ask, pressed, names, hangUp } = await studio(), before = names();
  works(logic, 60);
  assert.match(await ask('logic_add_track'), /^The person is at work in Logic, and this would get in their way\. It waits for 3 s without playback, a key or the mouse, and in 2\d s there were none\. They need not leave Logic for this: try it again later\. Nothing was done\. logic_set_track changes volume, pan, mute and solo here without waiting for that\.$/);
  assert.deepEqual([pressed, names()], [[], before]);

  const asked = logic.clock.now();
  assert.match(await ask('logic_set_track', { track: 3, name: 'Bass', mute: true }), /^Track 3 "Bass": muted/);
  assert.ok(logic.clock.now() - asked < 10_000, `it took ${logic.clock.now() - asked} ms`);
  assert.match(await ask('logic_set_track', { track: 3, name: 'Bass', select: true }), /^The person is at work in Logic/, 'their selection is no small thing');
  assert.equal(logic.tracks[2]!.mute, true);
  await hangUp();
});

test('after they have played it comes three seconds later, and if they play on, they are left alone', async () => {
  const { logic, ask, pressed, names, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(1000);
  let stopped = 0;
  logic.clock.after(6000, () => { logic.stop(); stopped = logic.clock.now(); });
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 4" is new/);
  assert.ok(pressed[0]! >= stopped + 3000 && pressed[0]! < stopped + 5000, `${pressed[0]! - stopped} ms after they stopped`);

  logic.play();
  await logic.clock.pass(1000);
  const before = names();
  assert.match(await ask('logic_write_part', { part: '1 | C3 |' }), /^The person is playing; wait until they have stopped, and don't stop it for this\. Nothing was done\.$/);
  assert.match(await ask('logic_add_track'), /^The person is playing; wait until they have stopped, and don't stop it for this\. Nothing was done\.$/, 'what they play on their keyboard would go to the new one');
  assert.deepEqual([logic.state, names()], ['playing', before]);
  await hangUp();
});

test('waiting for long never turns into doing it all the same, whatever was asked for', async () => {
  for (const [tool, args] of [
    ['logic_add_track', {}], ['logic_set_track', { track: 3, name: 'Bass', select: true }], ['logic_set_track', { track: 3, name: 'Bass', newName: 'Low' }],
    ['logic_show', { what: 'mixer' }], ['logic_transport', { action: 'cycle on' }], ['logic_transport', { action: 'click on' }],
  ] as const) {
    const { logic, ask, pressed, names, hangUp } = await studio();
    logic.play();
    await logic.clock.pass(1000);
    const all = () => [logic.state, names(), logic.selected.name, { ...logic.panes }, logic.cycle.on, logic.click, pressed.length], before = all();
    assert.match(await ask(tool, args), /^The person is playing; wait until they have stopped, and don't stop it for this\. Nothing was done\.$/, JSON.stringify(args));
    assert.deepEqual(all(), before, JSON.stringify(args));
    await hangUp();
  }

  // They play two seconds, stop for two, and so on: when the time is up they have only just stopped.
  const { logic, ask, pressed, names, hangUp } = await studio(), before = names();
  for (let i = 0; i < 10; i++) {
    logic.clock.after(i * 4000, () => logic.play());
    logic.clock.after(i * 4000 + 2000, () => logic.stop());
  }
  await logic.clock.pass(3000);
  assert.match(await ask('logic_add_track'), /^The person is at work in Logic, .* Nothing was done\./);
  assert.deepEqual([logic.state, pressed, names()], ['stopped', [], before]);
  await hangUp();
});

test('whoever is told to wait hears what works meanwhile: a new copy of the song', async () => {
  const more: NonNullable<Parameters<typeof together>[4]> = {};
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', 'Waltz', 'Bass'] }, undefined, ({ songs }) => {
    more.songs = { folder: '/Music/Logic', shelf: songs, files: {} as SongFiles };
  }, more);
  await logic.clock.pass(5000);
  const copy = /logic_together with "as" puts changes into a new copy of the song as it was last saved, without disturbing anybody\./;
  works(logic, 40);
  assert.match(await ask('logic_add_track'), new RegExp(`^The person is at work in Logic, .* Nothing was done\\. logic_set_track changes volume, pan, mute and solo here without waiting for that\\. ${copy.source}$`));
  await logic.clock.pass(40_000);
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_add_track'), new RegExp(`^The person is playing; .* Nothing was done\\. logic_set_track changes .* without waiting for that\\. ${copy.source} Go on there, and try this again later\\.$`));
  await hangUp();
});

test('nobody waits for what the agent plays itself, and stop never waits', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  let asked = logic.clock.now();
  assert.match(await ask('logic_write_part', { part: '1 | C3 |' }), /^You started playback; stop it with logic_transport first\. Nothing was done\.$/);
  assert.ok(logic.clock.now() - asked < 3000);
  works(logic, 10);
  asked = logic.clock.now();
  assert.match(await ask('logic_transport', { action: 'stop' }), /^Stopped at /);
  assert.ok(logic.clock.now() - asked < 3000, `it took ${logic.clock.now() - asked} ms`);
  await hangUp();
});

test('a call that is taken back while it waits does nothing, and neither does a start after a stop', async () => {
  const { logic, ask, giveUp, pressed, hangUp } = await studio();
  works(logic, 5);
  await giveUp('logic_add_track', {}, new Promise((resolve) => { logic.clock.after(2000, resolve); }));
  assert.deepEqual(pressed, []);

  works(logic, 5);
  let stopping: Promise<string> | undefined;
  logic.clock.after(1000, () => { stopping = ask('logic_transport', { action: 'stop' }); });
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Stopped before it began. Nothing was done.');
  assert.match((await stopping)!, /^Stopped already/);
  assert.equal(logic.state, 'stopped');
  await hangUp();
});
