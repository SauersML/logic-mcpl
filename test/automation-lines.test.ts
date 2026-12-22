/** Lines as somebody would draw them: a filter that opens, a ride for a voice, a duck before a drop. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const LINES = [
  {"name": "Lead", "what": "Cutoff", "curve": "9 0.15 ~ 13 0.25 ~ 16 0.5 ~ 17 0.85"},
  {"name": "Voice", "what": "volume", "curve": "10.4 -6 ~ 11 -4.5 ~ 12.3 -4.5 ~ 13 as before\n14.4 -6 ~ 15 -5 ~ 16.3 -5 ~ 17 as before"},
  {"name": "Pad", "what": "volume", "curve": "16.3 -8 ~ 16.4 -20, 17 as before"},
];

test('a filter, a ride and a duck draw their lines', async () => {
  const { ask, hangUp } = await together('mcp', { tracks: [{ name: 'Lead', instrument: null }, { name: 'Voice', volumeDb: -6 }, { name: 'Pad', volumeDb: -8 }] });
  await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Synthesizer > Retro Synth' });
  for (const call of LINES) {
    const said = await ask('logic_automate', call);
    assert.match(said, / moves now, as a line on the track: /);
    assert.doesNotMatch(said, /nearest places/, 'only values that are there');
  }
  await hangUp();
});
