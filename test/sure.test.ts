/** What would end or lose something of the person's asks once, and is then done. Here with the simulated Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const OLD = { tempo: 90, beats: 3, unit: 4, markers: [], tracks: 2 };
const NIGHT_BUS = '/Music/Logic/Night Bus.logicx', WALTZ = '/Music/Logic/Waltz.logicx';

/** Somebody's song is open, and another one lies beside it. */
async function studio() {
  const all = await together('mcpl', {}), { songs, clock, front } = all.logic;
  for (const path of [NIGHT_BUS, WALTZ]) songs.put(path, { song: OLD });
  songs.show(OLD, NIGHT_BUS);
  await clock.pass(1000);
  return { ...all, songs, inFront: () => front.project?.replace(/\/$/, '') };
}

test('another song while the person plays: asked once with what ends, and then opened or made', async () => {
  for (const [tool, args, does] of [
    ['logic_open_song', { song: 'Waltz' }, /^"Waltz" is open, .*"Night Bus" is closed\./], ['logic_new_song', { name: 'Solo', tempo: 126 }, /^Made "Solo"/],
  ] as const) {
    const { logic, ask, inFront, hangUp } = await studio();
    logic.play();
    await logic.clock.pass(1000);
    assert.match(await ask(tool, args), /^The person is playing, and this closes "Night Bus".*\. If that is all right, call again with sure: true\. Nothing was done\./);
    assert.deepEqual([logic.state, inFront()], ['playing', NIGHT_BUS]);
    assert.match(await ask(tool, { ...args, sure: true }), does);
    assert.notEqual(inFront(), NIGHT_BUS);
    assert.equal(logic.state, 'stopped', 'nobody has asked to hear the other song');
    await hangUp();
  }
});

test('a song with something unsaved stays open however sure somebody is, and plays on', async () => {
  const { logic, songs, ask, inFront, hangUp } = await studio();
  songs.edited = true;
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_open_song', { song: 'Waltz', sure: true }), /^"Night Bus" is still open, .*logic_save does that .*Playback stood still for this, and goes on\./);
  assert.deepEqual([logic.state, inFront(), songs.edited], ['playing', NIGHT_BUS, true]);
  await hangUp();
});

test('a take isn\'t ended for it, and the answer names the way', async () => {
  const { logic, ask, inFront, hangUp } = await studio();
  logic.record();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_open_song', { song: 'Waltz', sure: true }), /^A take is running, and this closes "Night Bus".* so it would be lost\. If it may end, end it with logic_transport, .*Nothing was done\./);
  assert.deepEqual([logic.state, inFront()], ['recording', NIGHT_BUS]);
  await hangUp();
});

test('a bounce takes their playback only after a yes, and what the agent plays needs none', async () => {
  const { logic, ask, hangUp } = await together('mcpl', { tracks: ['Drums', 'Bass'], tempo: 120 }), { bounce, clock } = logic;
  await clock.pass(3000);
  logic.play();
  await clock.pass(1000);
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^The person is playing, and nothing can play until the file is written, .*call again with sure: true\. Nothing was done\./);
  assert.deepEqual([logic.state, bounce.made.length, bounce.open], ['playing', 0, undefined]);
  logic.stop();
  await clock.pass(3000);
  await ask('logic_transport', { action: 'play' });
  assert.doesNotMatch(await ask('logic_play_through', { lastBar: 1 }), /sure: true/);
  await hangUp();
});
