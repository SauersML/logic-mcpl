/** logic_plugin against the simulated Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const LEAD = { track: 1, name: 'Lead' };
const TRACKS = [{ name: 'Lead', kind: 'instrument' as const, instrument: 'RetroSyn', effects: ['Comp', 'Chroma', 'Comp'] }, { name: 'Voice', kind: 'audio' as const }];

test('what is on a track', async () => {
  const { ask } = await together('mcp', { tracks: TRACKS });
  assert.equal(await ask('logic_plugin', LEAD), 'Track 1 "Lead". Instrument: "RetroSyn". Effects from the top: 1 "Comp", 2 "Chroma", 3 "Comp".');
  assert.equal(await ask('logic_plugin', { track: 2, name: 'Voice' }), 'Track 2 "Voice". It has no instrument slot. Effects from the top: none.');
});

test('every knob by name, in the words of Logic', async () => {
  const { ask } = await together('mcp', { tracks: TRACKS });
  const said = ['"RetroSyn" on track 1 "Lead", 8 knobs.', '"Oscillator 1 Shape (knob 1)": 0 %', '"Oscillator 1 Shape (knob 2)": 40 %', 'Filter:', '"Cutoff": 640 Hz', '"Filter Type": LP 24dB Lush',
    '"Mono": on', '"Filter State": Active (of Bypass, Active)', '"Width": at 25 % of its range', '"Bend": Logic doesn\'t say (Slider) (greyed out)'].join('\n');
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'instrument' }), said);
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'retrosyn' }), said);
});

test('an effect, by name or by its place', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  logic.slots.knobsOf.Comp = { missing: 2, knobs: [{ name: 'Ratio', kind: 'Slider', value: 18, shows: '2.1:1' }] };
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'Comp', slot: 3 }), '"Comp" in slot 3 on track 1 "Lead", 1 knob. 2 more are in Logic\'s list, but can\'t be read or have no name.\n"Ratio": 2.1:1');
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Comp' }), /^There are several of that name: say which with `slot`/);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Comp', slot: 2 }), /^Slot 2 has "Chroma", not "Comp"\./);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Echo' }), /^It has no "Echo"\. Track 1 "Lead"\. Instrument/);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Chroma' }), /^Logic lists no knob that can be read for "Chroma" in slot 2/);
});
