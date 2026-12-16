import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECKED, welcome } from '../src/welcome.js';
import { together } from './together.js';

test('an agent hears on arrival what is not possible here', async () => {
  const { told, offered, hangUp } = await together('mcp');
  const tools = await offered();
  await hangUp();
  assert.equal(told, welcome((tool) => tools.includes(tool)));
  assert.match(told!, /^This is Logic Pro on somebody's Mac, .* Not possible here yet: .*setting the tempo.*\. If that is what they want, say so right away/);
  assert.ok(told!.length < 700, `${told!.length} letters, and every agent reads them`);
  for (const tool of tools) assert.ok(CHECKED.includes(tool), `${tool} is new. Does it make something in src/welcome.ts possible? Say so there, and add it to CHECKED`);
});

test('what a tool brings is no longer called impossible', () => {
  const without = welcome(() => true);
  assert.match(welcome((tool) => tool !== 'logic_bounce'), /bouncing the song to a file/);
  assert.match(welcome((tool) => tool !== 'logic_do'), /, and whatever else is only in Logic's menus, [^.]*undo\. If/);
  assert.doesNotMatch(without, /bouncing|choosing the sound|menus/);
  assert.match(without, /exporting single tracks/);
  assert.doesNotMatch(without, /removing a track/, 'logic_do has Delete Track');
  assert.match(welcome((tool) => tool !== 'logic_do'), /removing a track of the person's/);
  assert.doesNotMatch(welcome((tool) => tool !== 'logic_do') + welcome((tool) => tool !== 'logic_remove_part'), /taking back/, 'either of them can do that');
  assert.match(welcome((tool) => !['logic_do', 'logic_remove_part'].includes(tool)), /taking back a part, removing a track/);
});

test('without Logic there is no list of what is missing', () => {
  assert.equal(welcome((tool) => tool === 'logic_session'), "Logic Pro can't be reached, so nothing in it can be changed from here. logic_session says why.");
});
