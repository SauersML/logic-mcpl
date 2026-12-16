/** Instruments and their settings: the names, and logic_sound against the simulated Logic. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { instrumentCalled, INSTRUMENTS, parts, pathOf, saysSo, settingCalled, soundCalled } from '../src/instruments.js';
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
  assert.deepEqual([parts('Sculpture > 0002 LFO>pick pad'), parts(' > ')], [['Sculpture', '0002 LFO>pick pad'], []]);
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
  assert.deepEqual(readSettings({ name: '../Sculpture' }, app, own), []);
  const sounds = settingsAsSounds(app, own);
  assert.deepEqual(sounds.filter(({ here }) => !here).map(({ name }) => name), ['Upright'], 'its recordings may be missing');
  assert.deepEqual(sounds.find(({ name }) => name === 'Solo Cello')!.place, ['Sculpture', '09 Bowed Instruments']);
});

test('a sound is known by the line of logic_find, or by its name if there is only one', (t) => {
  const { app, own } = shelf(t);
  put(join(app, 'Contents/Resources/Plug-In Settings/Retro Synth/02 Synth Pads/Solo Cello.pst'));
  const ask = (said: string) => soundCalled(said, (instrument) => readSettings(instrument, app, own));
  const nylon = { instrument: instrumentCalled('Sculpture'), path: [PLUCKED, 'Nylon Fingered Guitar'] };
  const [, listed] = settingsAsSounds(app, own).map(({ place, name }) => [...place, name].join(' > ')).filter((line) => line.startsWith('Sculpture')).sort();
  for (const said of [`Sculpture > ${PLUCKED} > Nylon Fingered Guitar`, '1. Sculpture > Plucked Instruments > Nylon Fingered Guitar', 'Synthesizer > Sculpture > Nylon Fingered Guitar', 'plucked instruments > nylon fingered guitar', 'Nylon Fingered Guitar']) {
    assert.deepEqual(ask(said), nylon, said);
  }
  assert.equal(typeof ask(listed!), 'object', 'whatever is listed can be asked for');
  for (const said of ['Sculpture', 'Synthesizer > Sculpture']) assert.deepEqual(ask(said), { instrument: instrumentCalled('Sculpture') }, said);
  assert.deepEqual(ask('AU Instruments > Sauers > Alchemy'), { instrument: { name: 'Alchemy', menu: 'AU Instruments > Sauers' } });
  assert.equal(ask('Solo Cello'), 'Several sounds are called "Solo Cello": Retro Synth > 02 Synth Pads > Solo Cello; Sculpture > 09 Bowed Instruments > Solo Cello. Say which, with what stands before it.');
  assert.equal(ask('Synthesizer > Bass > Slow Cello'), 'No sound of an instrument here is called "Synthesizer > Bass > Slow Cello". Nearest: Retro Synth > 02 Synth Pads > Solo Cello; Sculpture > 09 Bowed Instruments > Solo Cello.');
  assert.deepEqual(ask('Patina'), { instrument: { name: 'Patina' }, nearest: 'logic_find with among: "sounds" tells which there are.' }, 'perhaps an Audio Unit');
  assert.doesNotMatch(JSON.stringify(ask('Big Harp')), /Secret/);
  assert.deepEqual(ask('Studio Bass > Upright'), { instrument: instrumentCalled('Studio Bass'), path: ['Upright'] });
  assert.deepEqual(ask('Studio Bass > Fretless'), { instrument: instrumentCalled('Studio Bass'), path: ['Fretless'] }, 'with recordings, the menu may have more than we see');
  assert.equal(ask(' > '), 'No sound was named.');

  put(join(own, 'Sculpture/logic-mcpl/Waltz Cello.pst'));
  assert.deepEqual(ask('Waltz Cello'), { instrument: instrumentCalled('Sculpture'), path: ['logic-mcpl', 'Waltz Cello'] });
  const lines = settingsAsSounds(app, own).map(({ place, name }) => [...place, name].join(' > '));
  assert.ok(lines.includes('Sculpture > logic-mcpl > Waltz Cello'), 'what we made ourselves may be listed');
  assert.doesNotMatch(lines.join(), /Secret/);
});

const DAWN = { track: 2, name: 'Nylon', sound: 'Nylon Fingered Guitar' };
const settings = ({ name }: { name: string }) => (name === 'Sculpture' ? [{ name: 'Nylon Fingered Guitar', place: [PLUCKED] }, { name: 'Solo Cello', place: ['09 Bowed Instruments'] }] : []);
const studio = (tracks: NonNullable<Parameters<typeof together>[1]>['tracks'] = ['Steel', 'Nylon']) => together('mcp', { tracks, tempo: 78 }, undefined, undefined, { settings });

test('a new track gets a guitar in one call, and nothing has to be said about what was in it', async () => {
  const { logic, ask, hangUp } = await studio(['Steel']);
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 2" is new/);
  const [said, picture] = (await ask('logic_sound', { ...DAWN, name: 'Inst 2' })).split('\n\n');
  assert.equal(said, 'Track 2 "Inst 2" has "Sculpture" now, in place of "E-Piano". Its setting is "Nylon Fingered Guitar" (08 Plucked Instruments). The track is called "Nylon Fingered Guitar" now. Nobody has listened.');
  assert.match(picture!, /^Track 2 "Nylon Fingered Guitar".*\n  sound: "Sculpture" with "Nylon Fingered Guitar"\n  effects: none\n/);
  assert.deepEqual([logic.tracks[1]!.instrument, logic.tracks[1]!.setting, logic.tracks[1]!.name], ['Sculpture', 'Nylon Fingered Guitar', 'Nylon Fingered Guitar']);
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Nylon Fingered Guitar', sound: 'Solo Cello' }), /has "Sculpture" already\. Its setting is "Solo Cello"/);
  assert.match(await ask('logic_sound', { track: 2, name: 'Solo Cello', sound: 'ES2' }), /^Track 2 "Solo Cello" has "ES2" now, in place of "Sculpture"\. Nobody has listened\.$/m);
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

test("a setting of somebody else's isn't replaced without a word, even if the instrument stays", async () => {
  const { logic, ask, hangUp } = await studio([{ name: 'Harp', instrument: 'Sculpture', setting: 'My own' }]);
  const cello = { track: 1, name: 'Harp', sound: 'Sculpture > Solo Cello' };
  assert.equal(await ask('logic_sound', cello), 'Track 1 "Harp" has "Sculpture" in its instrument slot, and it didn\'t get that from you. Whatever is set in it would be lost. Nothing was changed. If it may go, ask again with replaces: "Sculpture".');
  assert.equal(logic.tracks[0]!.setting, 'My own');
  assert.match(await ask('logic_sound', { ...cello, sound: 'Sculpture' }), /^Track 1 "Harp" has "Sculpture" already\. Nobody/, 'nothing to lose there');
  assert.match(await ask('logic_sound', { ...cello, replaces: 'Sculpture' }), /Its setting is "Solo Cello"/);
  assert.match(await ask('logic_sound', { ...cello, sound: 'Nylon Fingered Guitar' }), /Its setting is "Nylon Fingered Guitar"/, 'that one is ours');
  logic.slots.asksAfterSetting = 'Some sounds are missing. Download?';
  assert.match(await ask('logic_sound', cello), /^Only in part: Track 1 "Harp" has "Sculpture" already\. Its setting is "Solo Cello" \(09 Bowed Instruments\)\. But now a dialog is open in Logic: "Some sounds are missing\. Download\?"\. Leave that to the person\.$/);
  await hangUp();
});

test('an empty slot is filled, and an Audio Unit is found by its name in the menu', async () => {
  const { logic, ask, hangUp } = await studio([{ name: 'Lead', instrument: null }]);
  assert.match(await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Patina' }), /^Track 1 "Lead" has "Patina" now\. Nobody has listened\.\n\nTrack 1 "Lead".*\n  sound: "Patina"\n/);
  assert.deepEqual(logic.slots.chosen, ['AU Instruments > Sauers > Patina']);
  assert.match(await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Kazoo' }), /^The instrument slot's menu offers no 'Kazoo'\. Nothing was chosen\. Track 1 "Lead" is as it was\. logic_find with among: "sounds" tells which there are\.$/);
  assert.match(await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Retro Synth' }), /^Track 1 "Lead" has "Retro Synth" \(its slot says "RetroSyn"\) now, in place of "Patina"\./);
  assert.match(await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Studio Piano' }), /It plays recordings from a download of its own/);
  await hangUp();
});

test('nothing is touched if the call makes no sense', async () => {
  const { logic, ask, hangUp } = await studio(['Steel', 'Nylon', { name: 'Voice', kind: 'audio' }]);
  assert.match(await ask('logic_sound', { ...DAWN, sound: 'Sculpture > Nylon Guitar' }), /^Sculpture has no setting called "Nylon Guitar"\. Nearest: 08 Plucked Instruments > Nylon Fingered Guitar\. Nothing was done\.$/);
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Steel' }), /Nothing was done\.$/);
  assert.equal(logic.selected, logic.tracks[0]);
  assert.match(await ask('logic_sound', { track: 3, name: 'Voice', sound: 'Sculpture' }), /has no instrument slot/);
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
  assert.match(await ask('logic_sound', { track: 2, name: 'Nylon', sound: 'Alchemy' }), /^Unknown: "Alchemy" was chosen once .*, but a dialog is open in Logic: "Additional content is available\. Download\?"\. Leave that to the person/);
  await hangUp();
});

test('logic_find names settings that need no download, and how to put one on a track', async (t) => {
  const { app, own } = shelf(t);
  const { ask, hangUp } = await together('mcp', { tracks: ['Nylon'] }, undefined, undefined, { settings, sounds: () => settingsAsSounds(app, own), texts: () => ({ commands: [] }) });
  const answer = await ask('logic_find', { among: 'sounds', for: 'nylon guitar' });
  const [line] = /^1\. .*$/m.exec(answer)!;
  assert.equal(line, '1. Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar');
  assert.match(answer, /\nTo put one on a track, give its line to logic_sound as "sound"\.\n/);
  assert.match(await ask('logic_sound', { track: 1, name: 'Nylon', sound: line, replaces: 'E-Piano' }), /Its setting is "Nylon Fingered Guitar"/, 'the line works as it stands');
  assert.match(await ask('logic_find', { among: 'sounds', for: 'upright bass' }), /may start a download/);
  const patch = { name: 'Nylon Dream', place: ['Synthesizer', 'Pad'], words: [], plugIns: [], stack: false, here: true };
  const other = await together('mcp', { tracks: ['Nylon'] }, undefined, undefined, { settings, sounds: () => [patch], texts: () => ({ commands: [] }) });
  assert.match(await other.ask('logic_find', { among: 'sounds', for: 'nylon dream' }), /Nothing fits[^]*these are patches in the Library, and no tool here can choose one yet\. Only the person can: Synthesizer > Pad > Nylon Dream\./);
  await other.hangUp();
  await hangUp();
});
