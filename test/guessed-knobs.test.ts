/** The knobs that people like to ride, in the pretended Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const BAR = 3840;
const start = () => together('mcp', { tracks: ['Drums', { name: 'Pad' }] }, undefined, undefined, { settings: () => [], texts: () => ({ commands: [] }) });
const PAD = { track: 2, name: 'Pad' };

test('a filter opens slowly, and a second one on the same track has knobs of its own', async () => {
  const { logic, ask, hangUp } = await start(), [, pad] = logic.tracks;
  const line = (lane: string) => logic.automation.line(pad!, lane).map(({ at, value }) => [at, Math.round(value * 100)]);
  await ask('logic_effect', { ...PAD, effect: 'AutoFilter' });
  assert.match(await ask('logic_automate', { name: 'Pad', what: 'Cutoff', curve: '1 10 % ~ 3 80 %' }), /^The knob "Cutoff" \("AutoFilter"\) of track 2 "Pad" moves now, .* Before, it was 50 % there\./);
  const drawn = [[0, 10], [2 * BAR, 80]];
  assert.deepEqual(line('AutoFilter > Cutoff'), drawn);

  await ask('logic_effect', { ...PAD, effect: 'AutoFilter', another: true });
  assert.deepEqual([line('AutoFilter 1 > Cutoff'), line('AutoFilter 2 > Cutoff')], [drawn, []]);
  assert.match(await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter', slot: 2, set: [{ knob: 'Resonance', to: '70 %' }] }), /"Resonance" 70 % \(was 20 %\)/);
  assert.match(await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter', slot: 1 }), /"Resonance": 20 %/);
  assert.match(await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter', slot: 2 }), /"Cutoff": 50 %\n"Resonance": 70 %/);

  // Another instrument leaves the effects as they are.
  assert.match(await ask('logic_sound', { ...PAD, sound: 'Synthesizer > Retro Synth', replaces: 'E-Piano' }), / now, in place of "E-Piano"\./);
  assert.match(await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter', slot: 2 }), /"Resonance": 70 %/);
  await hangUp();
});

test('each of them is listed by name, with a value in words', async () => {
  for (const [tool, what, says, knob] of [
    ['effect', 'AutoFilter', 'AutoFilter', '"LFO Rate": 1.00 Hz'], ['effect', 'Channel EQ', 'Channel EQ', '"Peak 2 Frequency": 500 Hz'], ['effect', 'Tape Delay', 'Tape Dly', '"Delay Time": 501 ms'],
    ['effect', 'ChromaVerb', 'ChromaVerb', '"Decay Time": 2.00 s'], ['effect', 'Compressor', 'Compressor', '"Compressor Threshold": -20.0 dB'],
    ['sound', 'Synthesizer > ES2', 'ES2', '"MMF Cutoff": 1.00'], ['sound', 'Synthesizer > Alchemy', 'Alchemy', '"Filter 1 Cutoff": 20.0 kHz'],
  ] as const) {
    const { ask, hangUp } = await start();
    await ask(`logic_${tool}`, { ...PAD, [tool]: what, ...tool === 'sound' && { replaces: 'E-Piano' } });
    const said = await ask('logic_plugin', { ...PAD, plugin: says });
    assert.ok(said.split('\n').includes(knob), `${what}: ${said}`);
    await hangUp();
  }
});
