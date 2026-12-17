/**
 * A tool that needs another track, or the Event List, gives the person's selected regions back, too. An agent and a person are at the
 * same simulated Logic. It says nothing about what the real one does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const verses = (name: string) => [1, 5, 9].map((bar, i) => ({ name: `${name} ${i + 1}`, bar, bars: 4 }));
const REVERB = { track: 2, name: 'Bass', effect: 'ChromaVerb' };

async function studio(...names: string[]) {
  const song = await together('mcp', { tracks: ['Drums', 'Bass', 'Choir'].map((name) => ({ name, regions: verses(name) })) }, undefined, undefined, { settings: () => [], texts: () => ({ commands: [] }) });
  const { logic } = song;
  logic.select(logic.tracks[0]!);
  pick(logic, ...names);
  await logic.clock.pass(3000);
  return song;
}
const pick = ({ regions }: SimLogic, ...names: string[]) => regions.repick(regions.regions().filter(({ name }) => names.includes(name)));
const picked = ({ regions }: SimLogic) => regions.regions().filter(({ selected }) => selected).map(({ name }) => name);

test('the regions are selected as before, whichever they were', async () => {
  for (const names of [[], ['Drums 2'], ['Drums 1', 'Choir 3'], ['Drums 1', 'Drums 2', 'Drums 3']]) {
    const { logic, ask, hangUp } = await studio(...names);
    const said = await ask('logic_effect', REVERB);
    assert.match(said, /^Track 2 "Bass" has /);
    assert.doesNotMatch(said, /The person/);
    assert.deepEqual([logic.selected.name, picked(logic)], ['Drums', names]);
    await hangUp();
  }
});

test('if that does not work, the answer says what was selected and what is now', async () => {
  for (const [names, had] of [[[], 'no region'], [['Drums 2'], 'only the region "Drums 2"'], [['Drums 1', 'Choir 3'], 'the regions "Drums 1" and "Choir 3"']] as const) {
    for (const spoil of [(logic: SimLogic) => { logic.regions.stiff = true; }, (logic: SimLogic) => { delete logic.wires.ui!.repick; }]) {
      const { logic, ask, hangUp } = await studio(...names);
      spoil(logic);
      const said = await ask('logic_effect', REVERB);
      assert.ok(said.endsWith(`The person had ${had} selected before this, and has the regions "Drums 1", "Drums 2" and "Drums 3" selected now. Tell them.`), said);
      await hangUp();
    }
  }
});

test('what the person selects meanwhile stays', async () => {
  const { logic, ask, hangUp } = await studio('Drums 2');
  const { slots } = logic, add = slots.add.bind(slots);
  slots.add = async (...what) => {
    pick(logic, 'Bass 3');
    return add(...what);
  };
  assert.doesNotMatch(await ask('logic_effect', REVERB), /The person had/);
  assert.deepEqual([logic.selected.name, picked(logic)], ['Bass', ['Bass 3']]);
  await hangUp();
});

test('a part onto the track that the person has selected gives them back, too', async () => {
  for (const names of [[], ['Drums 2'], ['Drums 1', 'Choir 3']]) {
    const { logic, ask, hangUp } = await studio(...names);
    const said = await ask('logic_write_part', { track: 1, name: 'Drums', part: 'time 4/4\n20 | C3 . . . |' });
    assert.match(said, /^1 note is on track 1 "Drums", bar 20: /);
    assert.doesNotMatch(said, /The person/);
    assert.deepEqual([logic.selected.name, picked(logic)], ['Drums', names]);
    await hangUp();
  }
  const { logic, ask, hangUp } = await studio('Drums 2');
  delete logic.wires.ui!.repick;
  assert.match(await ask('logic_write_part', { track: 1, name: 'Drums', part: 'time 4/4\n20 | C3 . . . |' }), /The person had only the region "Drums 2" selected before this, and has .* selected now\. Tell them\.$/);
  await hangUp();
});

test('reading notes in the Event List gives them back as well', async () => {
  const { logic, ask, hangUp } = await studio('Drums 2', 'Choir 1');
  logic.tracks[1]!.regions = verses('Bass').slice(0, 1);
  logic.tracks[1]!.notes.push({ at: 0, length: 960, pitch: 40, velocity: 80 });
  assert.match(await ask('logic_read_part', { track: 2, name: 'Bass', time: '4/4' }), /1 note/);
  assert.deepEqual(picked(logic), ['Drums 2', 'Choir 1']);
  await hangUp();
});
