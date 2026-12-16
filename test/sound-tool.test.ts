/** Instruments and their settings: the names, and logic_sound against the simulated Logic. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { instrumentCalled, INSTRUMENTS, pathOf, saysSo, settingCalled } from '../src/instruments.js';
import { readSettings, settingsAsSounds } from '../src/mac/settings.js';
import { together } from './together.js';

const PLUCKED = '08 Plucked Instruments';

/** A Logic Pro with nothing in it but settings, and a person who has saved one. */
function shelf(t: { after(run: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'logic-mcpl-settings-'));
  t.after(() => rmSync(root, { recursive: true }));
  const app = join(root, 'Logic Pro.app'), own = join(root, 'own');
  for (const file of ['#default', `${PLUCKED}/Nylon Fingered Guitar`, `${PLUCKED}/Tiny Plucks`, '09 Bowed Instruments/Solo Cello', '14 Surround Synth/Tiny Plucks']) put(join(app, 'Contents/Resources/Plug-In Settings/Sculpture', `${file}.pst`));
  put(join(app, 'Contents/Resources/Plug-In Settings/Studio Bass/Upright.pst'));
  put(join(own, 'Sculpture/Secret Harp.pst'));
  return { app, own };
}
function put(path: string) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ''); }

test('an instrument is known by its name, by what the slot says, and by its place in the menu', () => {
  for (const said of ['Sculpture', 'sculpture', 'Synthesizer > Sculpture']) assert.deepEqual(pathOf(instrumentCalled(said)), ['Synthesizer', 'Sculpture'], said);
  assert.equal(instrumentCalled('E-Piano').name, 'Vintage Electric Piano');
  assert.deepEqual(pathOf(instrumentCalled('Patina')), ['Patina']);
  assert.deepEqual(pathOf(instrumentCalled('AU Instruments > Sauers > Alchemy')), ['AU Instruments', 'Sauers', 'Alchemy'], "not Apple's");
  for (const [label, name] of [['Sculpt', 'Sculpture'], ['RetroSyn', 'Retro Synth'], ['E-Piano', 'Vintage Electric Piano'], ['Clav', 'Vintage Clav'], ['Vintage B3', 'Vintage B3 Organ'], ['EVOC PS', 'EVOC 20 PS'], ['ES E', 'ES E']]) {
    assert.deepEqual(INSTRUMENTS.filter((one) => saysSo(label, one)).map((one) => one.name), [name], label);
  }
  assert.equal(saysSo(null, instrumentCalled('Sculpture')), false);
});

test('settings come from the disk, and what the person saved is found but never named', (t) => {
  const { app, own } = shelf(t), all = readSettings(instrumentCalled('Sculpture'), app, own);
  assert.equal(all.length, 5);
  const ask = (said: string) => settingCalled(said, all, 'Sculpture');
  for (const said of ['Nylon Fingered Guitar', 'nylon fingered guitar', 'Plucked Instruments > Nylon Fingered Guitar']) assert.deepEqual(ask(said), { name: 'Nylon Fingered Guitar', place: [PLUCKED] }, said);
  assert.equal(ask('Tiny Plucks'), `Sculpture has several settings called "Tiny Plucks": ${PLUCKED} > Tiny Plucks; 14 Surround Synth > Tiny Plucks. Say which, with its folder.`);
  assert.equal(ask('Bowed Instruments > Tiny Plucks'), `"Tiny Plucks" isn't in Bowed Instruments. It is in: ${PLUCKED} > Tiny Plucks; 14 Surround Synth > Tiny Plucks.`);
  assert.equal(ask('Slow Cello'), 'Sculpture has no setting called "Slow Cello". Nearest: 09 Bowed Instruments > Solo Cello.');
  assert.equal(ask('Kazoo'), `Sculpture has no setting called "Kazoo". Its folders: ${PLUCKED}, 09 Bowed Instruments, 14 Surround Synth.`);
  assert.doesNotMatch(ask('Big Harp') as string, /Secret/);
  assert.deepEqual(ask('Secret Harp'), { name: 'Secret Harp', place: [], own: true });
  assert.deepEqual(readSettings(instrumentCalled('../Sculpture'), app, own), []);
  const sounds = settingsAsSounds(app);
  assert.deepEqual(sounds.filter(({ here }) => !here).map(({ name }) => name), ['Upright'], 'its recordings may be missing');
  assert.deepEqual(sounds.find(({ name }) => name === 'Solo Cello')!.place, ['Sculpture', '09 Bowed Instruments']);
});

const DAWN = { number: 2, name: 'Nylon', instrument: 'Sculpture', setting: 'Nylon Fingered Guitar' };
const settings = () => [{ name: 'Nylon Fingered Guitar', place: [PLUCKED] }, { name: 'Solo Cello', place: ['09 Bowed Instruments'] }];
const studio = (tracks: NonNullable<Parameters<typeof together>[1]>['tracks'] = ['Steel', 'Nylon']) => together('mcp', { tracks, tempo: 78 }, undefined, { settings });

test('a new track gets a guitar in one call, and nothing has to be said about what was in it', async () => {
  const { logic, ask, hangUp } = await studio(['Steel']);
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 2" is new/);
  assert.equal(await ask('logic_sound', { ...DAWN, name: 'Inst 2' }),
    'Track 2 "Inst 2" has "Sculpture" (its slot says "Sculpt") now, in place of "E-Piano". Its setting is "Nylon Fingered Guitar" (08 Plucked Instruments). Nobody has listened.');
  assert.deepEqual([logic.tracks[1]!.instrument, logic.tracks[1]!.setting], ['Sculpt', 'Nylon Fingered Guitar']);
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Inst 2', setting: 'Solo Cello' }), /has "Sculpture" \(its slot says "Sculpt"\) already\. Its setting is "Solo Cello"/);
  assert.match(await ask('logic_sound', { number: 2, name: 'Inst 2', instrument: 'ES2' }), /^Track 2 "Inst 2" has "ES2" now, in place of "Sculpt"\. Nobody has listened\.$/);
  await hangUp();
});

test("what somebody else put into the slot goes only if it is named", async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_sound', DAWN), 'Track 2 "Nylon" has "E-Piano" in its instrument slot, and it didn\'t get that from you. Nothing was changed. If it may go, ask again with replaces: "E-Piano".');
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'Alchemy' }), /Nothing was changed/);
  assert.deepEqual(logic.slots.chosen, []);
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'Vintage Electric Piano' }), /in place of "E-Piano"/);
  assert.equal(logic.selected, logic.tracks[1], 'it selects the track itself');
  assert.equal(logic.tracks[0]!.instrument, 'E-Piano');
  await hangUp();
});

test('an empty slot is filled, and an Audio Unit is found by its name in the menu', async () => {
  const { logic, ask, hangUp } = await studio([{ name: 'Lead', instrument: null }]);
  assert.equal(await ask('logic_sound', { number: 1, name: 'Lead', instrument: 'Patina' }), 'Track 1 "Lead" has "Patina" now. Nobody has listened.');
  assert.deepEqual(logic.slots.chosen, ['AU Instruments > Sauers > Patina']);
  assert.match(await ask('logic_sound', { number: 1, name: 'Lead', instrument: 'Kazoo' }), /^The menu has no 'Kazoo'\. Track 1 "Lead" is as it was\.$/);
  assert.match(await ask('logic_sound', { number: 1, name: 'Lead', instrument: 'Studio Piano' }), /It plays recordings from a download of its own/);
  await hangUp();
});

test('nothing is touched if the call makes no sense', async () => {
  const { logic, ask, hangUp } = await studio(['Steel', 'Nylon', { name: 'Voice', kind: 'audio' }]);
  assert.match(await ask('logic_sound', { ...DAWN, setting: 'Nylon Guitar' }), /^Sculpture has no setting called "Nylon Guitar"\. Nearest: 08 Plucked Instruments > Nylon Fingered Guitar\. Nothing was done\.$/);
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Steel' }), /Nothing was done\.$/);
  assert.equal(logic.selected, logic.tracks[0]);
  assert.match(await ask('logic_sound', { number: 3, name: 'Voice', instrument: 'Sculpture' }), /has no instrument slot/);
  logic.openDialog('Save the song?');
  assert.match(await ask('logic_sound', DAWN), /dialog/i);
  logic.closeDialog();
  assert.deepEqual(logic.slots.chosen, []);
  await hangUp();
});

test('it says so if nobody can tell what came of it', async () => {
  const { logic, ask, hangUp } = await studio();
  logic.slots.stubborn = 'insert';
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'E-Piano' }), /^Unknown: "Sculpture" was chosen once for Track 2 "Nylon", but the slot of "Nylon" says "E-Piano"\. It may still come/);
  logic.slots.stubborn = 'load';
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'E-Piano' }), /has "Sculpture" .* now, in place of "E-Piano"\. Unknown: the setting "Nylon Fingered Guitar" was chosen once, but the instrument's window says "Default Preset"/);
  logic.slots.stubborn = undefined;
  logic.slots.asks = 'Additional content is available. Download?';
  assert.match(await ask('logic_sound', { number: 2, name: 'Nylon', instrument: 'Alchemy' }), /^Unknown: "Alchemy" was chosen once .*, but a dialog is open in Logic: "Additional content is available\. Download\?"\. Leave that to the person/);
  await hangUp();
});

test('logic_find names settings that need no download, and how to put one on a track', async (t) => {
  const { app } = shelf(t);
  const { ask, hangUp } = await together('mcp', { tracks: ['Nylon'] }, undefined, { settings, sounds: () => settingsAsSounds(app), texts: () => ({ commands: [] }) });
  const answer = await ask('logic_find', { among: 'sounds', for: 'nylon guitar' });
  assert.match(answer, /\n1\. Nylon Fingered Guitar - a setting of Sculpture > 08 Plucked Instruments\. /);
  assert.match(answer, /\nlogic_sound puts a setting on a track: instrument "Sculpture", setting "08 Plucked Instruments > Nylon Fingered Guitar"\.\n/);
  assert.match(await ask('logic_find', { among: 'sounds', for: 'upright bass' }), /may start a download/);
  await hangUp();
});
