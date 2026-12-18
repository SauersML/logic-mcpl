import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECKED, welcome } from '../src/welcome.js';
import { together } from './together.js';

test('an agent hears on arrival what is not possible here', async () => {
  const { told, offered, hangUp } = await together('mcp');
  const tools = await offered();
  await hangUp();
  assert.equal(told, welcome((tool) => tools.includes(tool)));
  assert.match(told!, /^This is Logic Pro on somebody's Mac, .* Not possible here yet: .*setting the tempo of a song that is there to more than one.*\. If that is what they want, say so right away/);
  assert.ok(told!.length < 700, `${told!.length} letters, and every agent reads them`);
  for (const tool of tools) assert.ok(CHECKED.includes(tool), `${tool} is new. Does it make something in src/welcome.ts possible? Say so there, and add it to CHECKED`);
});

test('what a tool brings is no longer called impossible', () => {
  const without = welcome(() => true);
  assert.match(welcome((tool) => tool !== 'logic_bounce'), /bouncing the song to a file/);
  assert.match(welcome((tool) => tool !== 'logic_do'), /, and whatever else is only in Logic's menus, [^.]*undo\. If/);
  assert.doesNotMatch(without, /bouncing|choosing the sound|menus/);
  assert.match(welcome((tool) => tool !== 'logic_bounce_tracks'), /exporting single tracks/);
  assert.doesNotMatch(without, /exporting/);
  assert.doesNotMatch(without, /removing a track/, 'logic_do has Delete Track');
  assert.match(welcome((tool) => tool !== 'logic_do'), /removing a track of the person's/);
  assert.doesNotMatch(welcome((tool) => tool !== 'logic_do') + welcome((tool) => tool !== 'logic_remove_track'), /taking back/, 'either of them can do that');
  assert.match(welcome((tool) => !['logic_do', 'logic_remove_track'].includes(tool)), /taking back a part, removing a track/);
});

test('an effect of its own counts as possible only where logic_effect can take it out', () => {
  assert.match(welcome(() => true), /, taking out an effect that you haven't put there, /);
  assert.match(welcome((_tool, arg) => arg === undefined), /, taking out an effect, /);
});

test('the way to a whole song names only tools that are here', () => {
  assert.match(welcome(() => true), / A song from nothing: logic_new_song, logic_write_part for each part, logic_sound, logic_set_track for the levels, logic_play_through to check them, logic_bounce for the file\. /);
  assert.doesNotMatch(welcome((tool) => tool !== 'logic_sound'), /logic_sound/);
  assert.doesNotMatch(welcome((tool) => tool !== 'logic_new_song'), /from nothing/);
});

test('without Logic there is no list of what is missing', () => {
  assert.equal(welcome((tool) => tool === 'logic_session'), "Logic Pro can't be reached, so nothing in it can be changed from here. logic_session says why.");
});
