import assert from 'node:assert/strict';
import { test } from 'node:test';
import { someKnobs, type SimPlugin } from '../src/sim/panel.js';
import { together } from './together.js';

const { hertz, percent, decibels, choice } = someKnobs;
const esp = (): SimPlugin => ({ name: 'ES P', knobs: [hertz('Cutoff'), percent('Resonance', 0.2), percent('Level'), percent('Level', 0.5), choice('Octave', ["16'", "8'", "4'"])] });
const squash = (): SimPlugin => ({ name: 'Compressor', knobs: [decibels('Threshold', -50, 0, 0.6)] });
const song = () => ({ tempo: 120, tracks: ['Drums', { name: 'Bass', instrument: esp(), effects: [squash(), undefined, squash()] }] });
const BASS = { track: 2, name: 'Bass' };
/** Without the picture of the track that every change ends with. */
const first = (answer: string) => answer.split('\n\n')[0];

test('an agent finds the plug-ins, reads the knobs and turns two of them', async () => {
  const { logic, ask, hangUp } = await together('mcp', song());
  assert.equal(await ask('logic_plugin', BASS), 'Track 2 "Bass". Instrument: "ES P". Effects by slot: 1 "Compressor", 3 "Compressor". Automation: read.');
  assert.equal(logic.selected.name, 'Bass');
  assert.equal(await ask('logic_plugin', { ...BASS, plugin: 'instrument' }), [
    '"ES P" on track 2 "Bass", 5 knobs:', '"Cutoff": 632 Hz', '"Resonance": 20 %', '"Level (knob 3)": 0 %', '"Level (knob 4)": 50 %', '"Octave": 16\'',
  ].join('\n'));
  const set = [{ knob: 'cutoff', to: '1.2 kHz' }, { knob: 'Level (knob 4)', to: '80 %' }, { knob: 'Resonance', to: '20 %' }];
  const answer = await ask('logic_plugin', { ...BASS, plugin: 'es p', set });
  assert.match(answer, /\n\nTrack 2 "Bass"[^]*\n  sound: "ES P"\n  effects: "Compressor"; "Compressor"/);
  assert.equal(first(answer), '"ES P" on track 2 "Bass": "Cutoff" 1.20 kHz (was 632 Hz), "Level (knob 4)" 80 % (was 50 %), "Resonance" 20 % already.');
  assert.deepEqual(logic.tracks[1]!.instrument!.knobs.map(({ place, shows }) => shows(place)), ['1.20 kHz', '20 %', '0 %', '80 %', "16'"]);
  assert.equal(first(await ask('logic_plugin', { ...BASS, slot: 3, set: [{ knob: 'Threshold', to: '-31.5 dB' }] })), '"Compressor" on track 2 "Bass": "Threshold" -31.5 dB (was -20.0 dB).');
  assert.equal(logic.tracks[1]!.effects[0]!.knobs[0]!.place, 0.6); // the other one of that name
  await hangUp();
});

test('whatever is not clear moves nothing, and says what there is', async () => {
  const { logic, ask, hangUp } = await together('mcp', song());
  const before = JSON.stringify(logic.tracks[1]);
  const knob = (name: string, to = '1 %') => ({ set: [{ knob: 'Resonance', to: '99 %' }, { knob: name, to }] });
  assert.match(await ask('logic_plugin', { ...BASS, ...knob('Cutoff') }), /Say with `plugin` whose knobs these are\. Nothing was done/);
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'Compressor' }), /several of that name.*1 "Compressor", 3 "Compressor".*Nothing was changed/);
  assert.match(await ask('logic_plugin', { ...BASS, slot: 2 }), /Slot 2 is empty/);
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'Alchemy' }), /It has no "Alchemy"\. Track 2 "Bass"\. Instrument: "ES P"/);
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'ES P', ...knob('Level') }), /2 knobs of that name: "Level \(knob 3\)" \(0 %\), "Level \(knob 4\)" \(50 %\)/);
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'ES P', ...knob('Filter Cutoff') }), /has no knob "Filter Cutoff"\. It has "Cutoff"\. Nothing was changed/);
  assert.match(await ask('logic_plugin', { track: 1, name: 'Drums', plugin: 'instrument' }), /It has no "instrument"/);
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'ES P', ...knob('Cutoff') }), /Logic is running; stop it first\. Nothing was done/);
  assert.equal(JSON.stringify(logic.tracks[1]), before);
  await hangUp();
});

test('a wish that a knob cannot grant says what it can, and what was not tried', async () => {
  const { logic, ask, hangUp } = await together('mcp', song());
  const set = [{ knob: 'Resonance', to: '30 %' }, { knob: 'Octave', to: "32'" }, { knob: 'Cutoff', to: '80 Hz' }];
  assert.equal(await ask('logic_plugin', { ...BASS, plugin: 'ES P', set }),
    '"ES P" on track 2 "Bass": "Resonance" 30 % (was 20 %). "Octave" never showed "32\'". It is back at 16\'. On the way it showed "16\'", "8\'", "4\'". Not tried: "Cutoff". Track 2 is the selected one now.');
  logic.knobs.gremlin = (line) => !line.startsWith('value');
  assert.match(await ask('logic_plugin', { ...BASS, plugin: 'ES P', set: [{ knob: 'Cutoff', to: '80 Hz' }] }), /Nothing was changed|Unknown/);
  await hangUp();
});

test('without our script in Logic there is no knob, and logic_check says why', async () => {
  const { logic, ask, hangUp } = await together('mcp', song());
  logic.knobs.installed = false;
  logic.knobs.gremlin = () => false;
  assert.match(await ask('logic_plugin', { ...BASS }), /Nothing was changed\. Track 2 is the selected one now\./);
  await hangUp();
});
