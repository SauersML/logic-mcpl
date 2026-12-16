/** The names of the knobs, from Logic's own files. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { knobsIn } from '../src/knobs.js';
import { plugInsWithKnobs, readKnobs } from '../src/mac/knobs.js';

/** Made up, in the form of Logic's files. */
const KAZOO = [
  { idealWidth: 400 },
  { sectionName: 'Reed', groups: [
    [{ name: 'Buzz', parameterID: 7, preferredControlType: 'knob' }],
    { groupName: 'Lip', parameters: [[{ name: ' Push ', parameterID: 3, preferredControlType: 'vSlider' }], [{ name: 'Push', parameterID: 4 }]] },
    { groupName: '', parameters: [[{ name: 'Buzz', parameterID: 7, preferredControlType: 'knob' }, { parameterID: 9 }, { name: 'Secret', parameterID: 10, preferredControlType: 'knob-hide' }]] },
  ] },
  { groups: [[{ name: 'Hum', parameterID: 1, preferredControlType: 'menu' }]], sectionName: 'Air' },
];

test('knobs come in the order of the window, with their section, and each once', () => {
  assert.deepEqual(knobsIn(KAZOO), [
    { section: 'Reed', name: 'Buzz', id: 7, kind: 'knob' },
    { section: 'Reed', group: 'Lip', name: 'Push', id: 3, kind: 'vSlider' },
    { section: 'Reed', group: 'Lip', name: 'Push', id: 4 },
    { section: 'Air', name: 'Hum', id: 1, kind: 'menu' },
  ]);
  for (const nothing of [null, 'Kazoo', 7, [], {}, [[null]]]) assert.deepEqual(knobsIn(nothing), []);
});

const HERE = '/Applications/Logic Pro.app';
test('the real files have what a synth needs', { skip: !existsSync(HERE) && 'no Logic Pro on this computer' }, () => {
  assert.ok(plugInsWithKnobs().length > 100);
  const knobs = readKnobs('ES P')!;
  assert.equal(new Set(knobs.map(({ id }) => id)).size, knobs.length);
  assert.ok(knobs.some(({ section, name }) => section === 'Filter' && name === 'Cutoff'));
  assert.ok(readKnobs('Compressor')!.length > 10);
});

test('what Logic says nothing about has no knobs, and nobody gets out of the folder', () => {
  for (const name of ['Patina', 'version', '../ES P', '']) assert.equal(readKnobs(name), undefined, name);
  assert.equal(readKnobs('ES P', '/nowhere/Logic Pro.app'), undefined);
});
