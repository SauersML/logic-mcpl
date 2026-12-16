/** docs/automation.md: each of its examples is a call that works just as it stands there. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { together } from './together.js';

test('every example in docs/automation.md draws its line', async () => {
  const page = await readFile(new URL('../docs/automation.md', import.meta.url), 'utf8');
  const calls = [...page.matchAll(/```json\n(.*?)```/gs)].map(([, call]) => JSON.parse(call!) as { name: string; curve: string });
  assert.deepEqual(calls.map(({ name }) => name), ['Lead', 'Voice', 'Pad']);
  // The song that the page speaks of.
  const { ask, hangUp } = await together('mcp', { tracks: [{ name: 'Lead', instrument: null }, { name: 'Voice', volumeDb: -6 }, { name: 'Pad', volumeDb: -8 }] });
  await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Synthesizer > Retro Synth' });
  for (const call of calls) {
    const said = await ask('logic_automate', call);
    assert.match(said, / moves now, as a line on the track: /);
    assert.doesNotMatch(said, /nearest places/, 'the page has only values that are there');
  }
  await hangUp();
});
