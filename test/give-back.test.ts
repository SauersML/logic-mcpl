/**
 * A tool that needs the selection gives it back. An agent and a person are at the same Logic, here the simulated one, and what is
 * looked at is which track the person has selected in the end. It says nothing about what the real Logic does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const BAND = ['Drums', 'Waltz', 'Choir', 'Bass'];
const WALTZ = { track: 2, name: 'Waltz' };
const REVERB = { ...WALTZ, effect: 'ChromaVerb' };
const DONE = /^Track 2 "Waltz" has /;

async function studio(selected = 1, tracks: string[] = BAND) {
  const song = await together('mcp', { tracks }, undefined, undefined, { settings: () => [], texts: () => ({ commands: [] }) });
  const { logic } = song;
  logic.select(logic.tracks[selected - 1]!);
  await logic.clock.pass(3000);
  const path: string[] = [];
  const select = logic.select.bind(logic);
  logic.select = (target) => { path.push(target.name); select(target); };
  return { ...song, path };
}

test('a tool that needs another track gives the selection back, and nothing is selected in between but that one', async () => {
  for (const selected of [1, 3, 4]) {
    const { logic, ask, path, hangUp } = await studio(selected);
    const theirs = BAND[selected - 1]!;
    assert.match(await ask('logic_effect', REVERB), DONE);
    assert.deepEqual([logic.selected.name, path], [theirs, ['Waltz', theirs]]);
    assert.match(await ask('logic_sound', { ...WALTZ, sound: 'ES2', replaces: 'E-Piano' }), DONE);
    assert.equal(logic.selected.name, theirs);
    await hangUp();
  }
});

test('if it is the selected one already, nothing is selected at all', async () => {
  const { logic, ask, path, hangUp } = await studio(2);
  assert.match(await ask('logic_effect', REVERB), DONE);
  assert.deepEqual([logic.selected.name, path], ['Waltz', []]);
  await hangUp();
});

test('a selection that was asked for stays, and one for a name does not', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_set_track', { track: 3, name: 'Choir', newName: 'Voices' }), 'Track 3 "Choir": called "Voices" now.');
  assert.equal(logic.selected.name, 'Drums');
  assert.equal(await ask('logic_set_track', { ...WALTZ, select: true }), 'Track 2 "Waltz": selected.');
  await logic.clock.pass(5000);
  assert.equal(logic.selected.name, 'Waltz');
  assert.match(await ask('logic_effect', { track: 4, name: 'Bass', effect: 'ChromaVerb' }), /^Track 4 "Bass" has /);
  assert.equal(logic.selected.name, 'Waltz', 'from then on that is what the person has');
  await hangUp();
});

test('the person chooses another track while the tool works: that one stays, whatever becomes of the tool', async () => {
  const late: number[] = [];
  for (let wait = 0; wait <= 6000; wait += 100) {
    const { logic, ask, hangUp } = await studio();
    logic.clock.after(wait, () => logic.select(logic.tracks[2]!));
    await ask('logic_effect', REVERB);
    await logic.clock.pass(7000); // the call is over long before the last of these clicks
    if (logic.selected.name !== 'Choir') late.push(wait);
    await hangUp();
  }
  // The last look comes right before our press, in the same step of the helper. In the real Logic a few milliseconds are left between the two [estimated, not measured].
  assert.deepEqual(late, [], `lost if they click after ${late.join(', ')} ms`);
});

test('what the person has chosen meanwhile stays, and the answer says so in one sentence', async () => {
  const { logic, ask, hangUp } = await studio();
  const { slots } = logic, add = slots.add.bind(slots);
  slots.add = async (...what) => {
    logic.select(logic.tracks[2]!);
    return add(...what);
  };
  assert.match(await ask('logic_effect', REVERB), / The person has selected track 3 "Choir" meanwhile, and that stays\.$/);
  assert.equal(logic.selected.name, 'Choir');
  await hangUp();
});

test('while Logic is hidden its headers select nothing, and the desk does it, there and back', async () => {
  const { logic, ask, path, hangUp } = await studio();
  logic.deaf.add('Has Focus');
  assert.match(await ask('logic_effect', REVERB), DONE);
  assert.deepEqual([logic.selected.name, path], ['Drums', ['Waltz', 'Drums']]);
  await hangUp();
});

test('while Logic is hidden, of two tracks with one name the desk finds neither: then the answer says that the person\'s isn\'t back, and not that they have chosen the last one we had', async () => {
  const { logic, ask, hangUp } = await studio(3, ['GM Device 1', 'Waltz', 'Choir', 'Bass']);
  logic.deaf.add('Has Focus');
  const said = await ask('logic_write_part', { ...WALTZ, part: '1 | C3 |' });
  assert.match(said, /^Track 5 "GM Device 1" was selected once, and Logic doesn't show that it is\. /);
  assert.match(said, / The person had track 3 "Choir" selected before this, and it couldn't be selected again: /);
  assert.doesNotMatch(said, /The person has selected/);
  assert.equal(logic.selected.name, 'Waltz');
  await hangUp();
});

test('it comes back although a tool has failed, or was called off', async () => {
  const { logic, ask, giveUp, hangUp } = await studio();
  assert.match(await ask('logic_sound', { ...WALTZ, sound: 'ES2' }), /it didn't get that from you\. Nothing was changed\./);
  await logic.clock.pass(3000);
  assert.equal(logic.selected.name, 'Drums');
  await giveUp('logic_effect', REVERB, new Promise((resolve) => { logic.clock.after(500, resolve); }));
  assert.equal(logic.selected.name, 'Drums');
  await hangUp();
});

test('a track above theirs goes, and theirs has another number', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 5" is new and empty\. /);
  logic.select(logic.tracks[3]!);
  await logic.clock.pass(3000);
  assert.equal(logic.selected.name, 'Choir');
  assert.match(await ask('logic_remove_track', { track: 2, name: 'Inst 5' }), /^Took back track 2 /);
  assert.deepEqual([logic.tracks.map(({ name }) => name), logic.selected.name], [BAND, 'Choir']);
  await hangUp();
});

test('after a new track, too, and several new ones stand below theirs in the order in which they came', async () => {
  const { logic, ask, hangUp } = await studio(2);
  const names = () => logic.tracks.map(({ name }) => name);
  assert.match(await ask('logic_add_track', { name: 'Kick' }), /^Track 3 "Kick" is new and empty\. /);
  assert.equal(logic.selected.name, 'Waltz', 'or their keyboard would play the new one');
  assert.match(await ask('logic_write_part', { part: '1 | C3 |', name: 'Snare' }), /^1 note is on track 4 "Snare"/);
  assert.equal(logic.selected.name, 'Waltz', 'although it was given a name, and Logic had one track more for the notes meanwhile');
  assert.match(await ask('logic_add_track', { name: 'Hat' }), /^Track 5 "Hat" /);
  assert.deepEqual([names(), logic.selected.name], [['Drums', 'Waltz', 'Kick', 'Snare', 'Hat', 'Choir', 'Bass'], 'Waltz']);

  logic.select(logic.tracks[0]!); // whoever selects another one chooses the place, too
  await logic.clock.pass(3000);
  assert.match(await ask('logic_add_track', { name: 'Shaker' }), /^Track 2 "Shaker" /);
  assert.equal(logic.selected.name, 'Drums');
  assert.equal(await ask('logic_set_track', { track: 2, name: 'Shaker', select: true }), 'Track 2 "Shaker": selected.');
  assert.equal(logic.selected.name, 'Shaker', 'if it is asked for, they have the new one');
  await hangUp();
});

test('a person who selects another track while a new one comes keeps that one, or the answer says that it is not clear', async () => {
  let clear = 0;
  for (let wait = 0; wait <= 5000; wait += 100) {
    const { logic, ask, hangUp } = await studio();
    logic.clock.after(wait, () => logic.select(logic.tracks.find(({ name }) => name === 'Choir')!));
    const said = await ask('logic_add_track');
    await logic.clock.pass(7000);
    if (!said.startsWith('Unknown: ')) {
      clear++;
      assert.equal(logic.selected.name, 'Choir', `after ${wait} ms: ${said}`);
    }
    await hangUp();
  }
  assert.ok(clear > 30, `${clear} times clear`);
});

test('several selected tracks can not be put back: it is done all the same, and the answer says so', async () => {
  const { logic, ask, path, hangUp } = await studio();
  const { ui } = logic.wires;
  const tracks = ui!.tracks.bind(ui);
  ui!.tracks = async (seen) => {
    const list = await tracks(seen);
    return path.length ? list : { ...list, tracks: list.tracks.map((track) => ({ ...track, selected: track.number !== 2 })) };
  };
  ui!.calm = async () => {}; // the pretended Logic itself has only one of them selected
  const said = await ask('logic_effect', REVERB);
  assert.match(said, DONE);
  assert.match(said, /The person had .* selected before this, and several can't be selected again from here\. Tell them\./);
  assert.deepEqual(path, ['Waltz']);
  await hangUp();
});

test('if it can not come back, the answer says so, and what the tool has done still stands there', async () => {
  const spoiled = async (spoil: (logic: SimLogic) => void) => {
    const { logic, ask, hangUp } = await studio();
    const { ui } = logic.wires;
    const track = ui!.track!.bind(ui);
    let presses = 0;
    ui!.track = async (...what) => {
      if (++presses === 1) return track(...what);
      spoil(logic);
      throw new Error('Someone is typing in Logic. Nothing was pressed.');
    };
    const said = await ask('logic_effect', REVERB);
    assert.equal(logic.selected.name, 'Waltz');
    await hangUp();
    return said;
  };
  const said = await spoiled(() => {});
  assert.match(said, DONE);
  assert.match(said, /The person had track 1 "Drums" selected before this, and it couldn't be selected again: Someone is typing in Logic\..* Tell them, or select it with logic_set_track\.$/);
  assert.match(await spoiled((logic) => logic.record()), /couldn't be selected again: /, 'nothing is selected in the middle of a take');
});

test('what Logic selects by itself while a tool works is not taken for the person\'s choice', async () => {
  const { logic, ask, hangUp } = await studio();
  // The notes come in on a track of their own. When that goes, Logic takes its neighbour.
  assert.match(await ask('logic_write_part', { track: 2, name: 'Waltz', part: '1 | C3 |' }), /^1 note is on track 2 "Waltz"/);
  assert.deepEqual([logic.tracks.map(({ name }) => name), logic.selected.name], [BAND, 'Drums']);
  await hangUp();
});
