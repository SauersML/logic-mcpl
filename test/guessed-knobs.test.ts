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

test('when one of two filters goes, the other keeps its knobs and its line', async () => {
  for (const [at, resonance, drawn, lane] of [[0, '70 %', [[0, 10]], undefined], [1, '20 %', [], 'AutoFilter > Cutoff']] as const) {
    const { logic, ask, hangUp } = await start(), pad = logic.tracks[1]!;
    const line = (name: string) => logic.automation.line(pad, name).map((point) => [point.at, Math.round(point.value * 100)]);
    await ask('logic_effect', { ...PAD, effect: 'AutoFilter' });
    await ask('logic_effect', { ...PAD, effect: 'AutoFilter', another: true });
    assert.match(await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter', slot: 2, set: [{ knob: 'Resonance', to: '70 %' }] }), /"Resonance" 70 % \(was 20 %\)/);
    logic.automation.line(pad, 'AutoFilter 2 > Cutoff').push({ at: 0, value: 0.1 });
    logic.automation.lanes.set(pad, 'AutoFilter 1 > Cutoff');

    // logic_effect puts its own below the others, so the upper one of two only goes by a person's hand.
    logic.select(pad);
    await logic.clock.pass(1000);
    await logic.slots.remove(await logic.wires.ui!.front(), { track: 'Pad', effects: [...pad.effects], at });
    await logic.clock.pass(1000);
    assert.deepEqual(pad.effects, ['AutoFilter']);
    assert.ok(pad.knobs!.length > 0 && pad.knobs!.every(({ effect, slot }) => effect === 0 && slot === undefined));
    assert.ok((await ask('logic_plugin', { ...PAD, plugin: 'AutoFilter' })).includes(`"Resonance": ${resonance}`));
    assert.deepEqual([line('AutoFilter > Cutoff'), line('AutoFilter 1 > Cutoff'), line('AutoFilter 2 > Cutoff')], [drawn, [], []]);
    assert.equal(logic.automation.lanes.get(pad), lane);
    await hangUp();
  }
});

test('what stands below an effect that goes moves up, with its knobs and its lines', async () => {
  const { logic, ask, hangUp } = await start(), pad = logic.tracks[1]!;
  const line = (slot: number) => logic.automation.line(pad, `ChromaVerb ${slot} > Decay Time`).map(({ value }) => Math.round(value * 100));
  for (const more of [{ effect: 'AutoFilter' }, { effect: 'ChromaVerb' }, { effect: 'ChromaVerb', another: true }]) await ask('logic_effect', { ...PAD, ...more });
  for (const [slot, value] of [[2, 0.2], [3, 0.3]] as const) logic.automation.line(pad, `ChromaVerb ${slot} > Decay Time`).push({ at: 0, value });
  logic.automation.lanes.set(pad, 'ChromaVerb 3 > Decay Time');
  assert.match(await ask('logic_effect', { ...PAD, effect: 'AutoFilter', remove: true }), /^Taken out of track 2 "Pad": "AutoFilter", number 1 of its 3 effects/);
  assert.deepEqual([1, 2, 3].map(line), [[20], [30], []]);
  assert.deepEqual([...new Set(pad.knobs!.map(({ plugin, effect, slot }) => `${plugin} ${effect} ${slot}`))], ['ChromaVerb 0 1', 'ChromaVerb 1 2']);
  assert.equal(logic.automation.lanes.get(pad), 'ChromaVerb 2 > Decay Time');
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
    assert.ok(said.split('\n').some((line) => line === knob || line.startsWith(`${knob} (`)), `${what}: ${said}`);
    await hangUp();
  }
});
