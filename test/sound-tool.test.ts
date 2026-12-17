/** Instruments and their settings: the names, and logic_sound against the simulated Logic. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { instrumentCalled, INSTRUMENTS, parts, pathOf, saysSo, settingCalled, soundCalled } from '../src/instruments.js';
import type { There } from '../src/instruments.js';
import { readSettings, settingsAsSounds } from '../src/mac/settings.js';
import { pretendLogic } from '../src/sim/pretend.js';
import { together } from './together.js';

const PLUCKED = '08 Plucked Instruments';

/** A Logic Pro with nothing in it but settings, and a person who has saved one. */
function shelf() {
  const root = mkdtempSync(join(tmpdir(), 'logic-mcpl-settings-'));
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

test('settings come from the disk, and what the person saved is found but never named', () => {
  const { app, own } = shelf(), all = readSettings(instrumentCalled('Sculpture'), app, own);
  assert.equal(all.length, 5);
  const ask = (said: string) => settingCalled(said, all, 'Sculpture');
  for (const said of ['Nylon Fingered Guitar', 'nylon fingered guitar', 'Plucked Instruments > Nylon Fingered Guitar']) assert.deepEqual(ask(said), { name: 'Nylon Fingered Guitar', place: [PLUCKED] }, said);
  assert.equal(ask('Tiny Plucks'), `Sculpture has several settings called "Tiny Plucks": ${PLUCKED} > Tiny Plucks; 14 Surround Synth > Tiny Plucks. Say which, with its folder.`);
  assert.equal(ask('Bowed Instruments > Tiny Plucks'), `"Tiny Plucks" isn't in Bowed Instruments. It is in: ${PLUCKED} > Tiny Plucks; 14 Surround Synth > Tiny Plucks.`);
  assert.equal(ask('Slow Cello'), 'Sculpture has no setting called "Slow Cello". Nearest: 09 Bowed Instruments > Solo Cello.');
  assert.equal(ask('Kazoo'), `Sculpture has no setting called "Kazoo". Its folders: ${PLUCKED}, 09 Bowed Instruments, 14 Surround Synth.`);
  assert.deepEqual(ask('?'), { there: `Sculpture has 4 settings. Its folders: ${PLUCKED}, 09 Bowed Instruments, 14 Surround Synth.`, of: 'Sculpture' });
  for (const said of ['Bowed Instruments', '09 Bowed Instruments > ?']) assert.match((ask(said) as There).there, /is a folder of Sculpture\. In it are: Solo Cello\. Say which\.$/, said);
  assert.doesNotMatch(ask('Big Harp') as string, /Secret/);
  assert.deepEqual(ask('Secret Harp'), { name: 'Secret Harp', place: [], own: true });
  assert.deepEqual(readSettings({ name: '../Sculpture' }, app, own), []);
  const sounds = settingsAsSounds(app, own);
  assert.deepEqual(sounds.filter(({ here }) => !here).map(({ name }) => name), ['Upright'], 'its recordings may be missing');
  assert.deepEqual(sounds.find(({ name }) => name === 'Solo Cello')!.place, ['Sculpture', '09 Bowed Instruments']);
});

test('a sound is known by the line of logic_find, or by its name if there is only one', () => {
  const { app, own } = shelf();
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
  assert.deepEqual(ask('AU Instruments > Sauers > Patina Test > Warehouse'), { instrument: { name: 'Patina Test', menu: 'AU Instruments > Sauers' }, path: ['Warehouse'] }, 'only its menu knows');
  assert.equal(ask('Solo Cello'), 'Several sounds are called "Solo Cello": Retro Synth > 02 Synth Pads > Solo Cello; Sculpture > 09 Bowed Instruments > Solo Cello. Say which, with what stands before it.');
  assert.equal(ask('Synthesizer > Bass > Slow Cello'), 'No sound of an instrument here is called "Synthesizer > Bass > Slow Cello". Nearest: Retro Synth > 02 Synth Pads > Solo Cello; Sculpture > 09 Bowed Instruments > Solo Cello. A preset of an Audio Unit is "AU Instruments > its maker > its name > the preset".');
  assert.deepEqual(ask('Patina'), { instrument: { name: 'Patina' }, nearest: 'logic_find with among: "sounds" tells which there are.' }, 'perhaps an Audio Unit');
  assert.doesNotMatch(JSON.stringify(ask('Big Harp')), /Secret/);
  assert.deepEqual(ask('Studio Bass > Upright'), { instrument: instrumentCalled('Studio Bass'), path: ['Upright'] });
  assert.deepEqual(ask('Studio Bass > Fretless'), { instrument: instrumentCalled('Studio Bass'), path: ['Fretless'] }, 'with recordings, the menu may have more than we see');
  for (const said of ['Sculpture >', 'Sculpture>', '3. Sculpture > ']) assert.deepEqual(ask(said), ask('Sculpture > ?'), said);
  for (const said of ['AU Instruments', 'AU Instruments > ?', 'AU Instruments > Sauers >']) assert.match((ask(said) as There).there, /^Which Audio Units there are can't be listed from here/, said);
  for (const said of ['?', '', ' > ']) assert.match((ask(said) as There).there, /^Logic's instruments are: Alchemy, .*Sculpture, .*"Sculpture > \?" tells the settings of one/);
  for (const said of ['Drums', 'drums > ?']) assert.match((ask(said) as There).there, /is a kind of instrument\. In it are: Drum Synth, Drum Kit Designer, Ultrabeat\. Say which\.$/, said);
  assert.match((ask('Studio Bass > ?') as There).there, /^Studio Bass has 1 setting\. Its settings: Upright\.$/, 'and "?" is not looked for in its menu');

  put(join(own, 'Sculpture/logic-mcpl/Waltz Cello.pst'));
  assert.deepEqual(ask('Waltz Cello'), { instrument: instrumentCalled('Sculpture'), path: ['logic-mcpl', 'Waltz Cello'] });
  const lines = settingsAsSounds(app, own).map(({ place, name }) => [...place, name].join(' > '));
  assert.ok(lines.includes('Sculpture > logic-mcpl > Waltz Cello'), 'what we made ourselves may be listed');
  assert.doesNotMatch(lines.join(), /Secret/);
});

test("an Audio Unit's presets are read where macOS keeps them, and only what we made is found without being the person's", () => {
  const { app, own } = shelf(), units = join(own, 'Presets');
  for (const file of ['Sauers/Patina Test/logic-mcpl/Clocks/pad', 'Sauers/Patina Test/Secret Pad', 'Sauers/Patina/pad', 'Apple/AUSampler/pad']) put(join(units, `${file}.aupreset`));
  const read = (instrument: { name: string; menu?: string }) => readSettings(instrument, app, own, [units, join(own, 'nowhere')]);
  const test = { name: 'Patina Test', menu: 'AU Instruments > Sauers' };
  assert.deepEqual(read(test).sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'pad', place: ['logic-mcpl', 'Clocks'] }, { name: 'Secret Pad', place: [], own: true }]);
  assert.deepEqual(read({ ...test, menu: 'AU Instruments > Apple' }), []);
  for (const name of ['..', '../Sauers/Patina']) assert.deepEqual(read({ name }), [], name);

  const ask = (said: string) => soundCalled(said, read), path = ['logic-mcpl', 'Clocks', 'pad'];
  for (const said of ['AU Instruments > Sauers > Patina Test > pad', 'AU Instruments > Sauers > Patina Test > logic-mcpl > Clocks > pad']) assert.deepEqual(ask(said), { instrument: test, path }, said);
  assert.deepEqual(ask('Patina Test > pad'), { instrument: { name: 'Patina Test' }, path }, 'its maker may be left out if the disk knows it');
  assert.deepEqual(ask('Patina Test > Secret Pad'), { instrument: { name: 'Patina Test' }, path: ['Secret Pad'] });
  assert.deepEqual(ask('Patina Test > Warehouse'), { instrument: { name: 'Patina Test' }, path: ['Warehouse'] }, 'one that it brings itself');
  assert.match(ask('Patina Next > pad') as string, /^No sound .* A preset of an Audio Unit is "AU Instruments > /);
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

test('a name that we gave stays when a sound comes, even if Logic gives the track another', async () => {
  const { logic, ask, hangUp } = await studio(['Steel']);
  logic.slots.renames = true;
  await ask('logic_add_track', { name: 'Kick' });
  const [said, picture] = (await ask('logic_sound', { track: 2, name: 'Kick', sound: 'ES2' })).split('\n\n');
  assert.equal(said, 'Track 2 "Kick" has "ES2" now, in place of "E-Piano". Logic had called the track "Deluxe Classic", and it has its own name again. Nobody has listened.');
  assert.match(picture!, /^Track 2 "Kick"/);
  assert.equal(logic.tracks[1]!.name, 'Kick');
  // Once more, with a setting: it is still known that the name is ours, and the sound, too.
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Kick' }), /^Track 2 "Kick" has "Sculpture" now, in place of "ES2"\. Its setting is "Nylon Fingered Guitar" .* Logic had called the track "Nylon Fingered Guitar", and it has its own name again\./);
  assert.equal(logic.tracks[1]!.name, 'Kick');

  logic.deaf.add('rename');
  assert.match(await ask('logic_sound', { track: 2, name: 'Kick', sound: 'ES2' }), /^Track 2 "Kick" has "ES2" now, .* It was called "Kick" before\. Unknown: the track was given the name "Kick" once, and the track list says "Deluxe Classic"\. It may still come\./);
  // Of a name that isn't ours nobody knows whether somebody wanted it, or Logic gave it. So it is only told.
  assert.match(await ask('logic_sound', { track: 1, name: 'Steel', sound: 'ES2', replaces: 'E-Piano' }), /in place of "E-Piano"\. The track is called "Deluxe Classic" now\./);
  await hangUp();
});

test("what somebody else put into the slot goes only if it is named", async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_sound', DAWN), 'Track 2 "Nylon" has "E-Piano" in its instrument slot, and it didn\'t get that from you. Nothing was changed. If it may go, ask again with replaces: "E-Piano".');
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'Alchemy' }), /Nothing was changed/);
  assert.deepEqual(logic.slots.chosen, []);
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'Vintage Electric Piano' }), /in place of "E-Piano"/);
  assert.equal(logic.selected, logic.tracks[0], 'it selects the track itself, and the person has theirs back');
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
  assert.match(await ask('logic_sound', cello), /^Only in part: Track 1 "Harp" has "Sculpture" already\. Its setting is "Solo Cello" \(09 Bowed Instruments\)\. But now a dialog is open in Logic, and only the person can answer it: "Some sounds are missing\. Download\?"\. Leave that to the person\.$/);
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

for (const most of [20, 6]) {
  test(`Patina Test is not taken for Patina, with ${most} letters in the slot`, async () => {
    const { logic, ask, hangUp } = await studio([{ name: 'pad', instrument: null }, { name: 'sub', instrument: 'Patina' }]);
    logic.slots.most = most;
    const label = 'Patina Test'.slice(0, most), pad = { track: 1, name: 'pad', sound: 'AU Instruments > Sauers > Patina Test > pad' };
    assert.match(await ask('logic_sound', pad), /^Track 1 "pad" has "Patina Test"( \(its slot says "Patina"\))? now\. Its setting is "pad"\. Nobody has listened\./);
    assert.deepEqual(logic.slots.chosen, ['AU Instruments > Sauers > Patina Test', 'logic-mcpl > Clocks > pad']);
    assert.match(await ask('logic_sound', { ...pad, sound: 'AU Instruments > Sauers > Patina Test > Warehouse' }), /^Track 1 "pad" has "Patina Test".* already\. Its setting is "Warehouse"\./);
    assert.equal(logic.slots.chosen.length, 3, 'the plug-in itself was not put in again');
    assert.equal(logic.tracks[0]!.instrument, label);

    const sub = { track: 2, name: 'sub', sound: 'AU Instruments > Sauers > Patina Test' };
    assert.equal(await ask('logic_sound', sub), 'Track 2 "sub" has "Patina" in its instrument slot, and it didn\'t get that from you. Nothing was changed. If it may go, ask again with replaces: "Patina".');
    const replaced = await ask('logic_sound', { ...sub, replaces: 'Patina' });
    assert.match(replaced, most === 6 ? /^Unknown: "Patina Test" was chosen once for Track 2 "sub", but the slot of "sub" says "Patina"\./ : /^Track 2 "sub" has "Patina Test" now, in place of "Patina"\./);
    await hangUp();
  });
}

test('nothing is touched if the call makes no sense', async () => {
  const { logic, ask, hangUp } = await studio(['Steel', 'Nylon', { name: 'Voice', kind: 'audio' }]);
  assert.match(await ask('logic_sound', { ...DAWN, sound: 'Sculpture > Nylon Guitar' }), /^Sculpture has no setting called "Nylon Guitar"\. Nearest: 08 Plucked Instruments > Nylon Fingered Guitar\. Nothing was done\.$/);
  assert.match(await ask('logic_sound', { ...DAWN, name: 'Steel' }), /Nothing was done\.$/);
  await ask('logic_transport', { action: 'play' });
  assert.equal(await ask('logic_sound', DAWN), 'You started playback; stop it with logic_transport first. A new instrument could interrupt it. Nothing was done.');
  await ask('logic_transport', { action: 'stop' });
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
  assert.match(await ask('logic_sound', { ...DAWN, replaces: 'E-Piano' }), /has "Sculpture" now, in place of "E-Piano"\. Unknown: the setting "Nylon Fingered Guitar" was chosen once, but the instrument's window says "Default Preset"/);
  logic.slots.stubborn = undefined;
  logic.slots.asks = 'Additional content is available. Download?';
  assert.match(await ask('logic_sound', { track: 2, name: 'Nylon', sound: 'Alchemy' }), /^Unknown: "Alchemy" was chosen once .*, but a dialog is open in Logic, and only the person can answer it: "Additional content is available\. Download\?"\. Leave that to the person/);
  await hangUp();
});

test('the pretended Logic has every instrument, and every setting that logic_find names', async () => {
  const { app, own } = shelf(), read = (instrument: Parameters<typeof readSettings>[0]) => readSettings(instrument, app, own, []);
  put(join(app, 'Contents/Resources/Plug-In Settings/Drum Synth/Kicks/Hard Kick.pst'));
  const pretended = pretendLogic(mkdtempSync(join(tmpdir(), 'logic-mcpl-pretend-')), read);
  assert.deepEqual(pretended.logic.slots.settings(instrumentCalled('Drum Synth')), [{ name: 'Hard Kick', place: ['Kicks'] }]);
  await pretended.wires.close();

  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Inst 1'] }, undefined, (logic) => { logic.slots.settings = read; }, { settings: read, sounds: () => settingsAsSounds(app, own), texts: () => ({ commands: [] }) });
  const [line] = /^1\. .*$/m.exec(await ask('logic_find', { among: 'sounds', for: 'hard kick' }))!, track = { track: 1, name: 'Inst 1' };
  assert.equal(line, '1. Drum Synth > Kicks > Hard Kick');
  assert.match(await ask('logic_sound', { ...track, sound: line, replaces: 'E-Piano' }), /^Track 1 "Inst 1" has "Drum Synth" now, in place of "E-Piano"\. Its setting is "Hard Kick" \(Kicks\)\./);
  for (const { name } of INSTRUMENTS.filter(({ name }) => name !== 'Drum Synth')) assert.ok((await ask('logic_sound', { ...track, sound: name })).startsWith(`Track 1 "Inst 1" has "${name}"`), name);

  logic.slots.settings = () => []; // the disk has it, and the menu doesn't
  assert.match(await ask('logic_sound', { ...track, sound: line }), /^Only in part: Track 1 "Inst 1" has "Drum Synth" now, in place of "Test Oscillator"\. The setting was not loaded: The settings menu offers no 'Kicks > Hard Kick'\.$/);
  assert.match(await ask('logic_sound', { ...track, sound: line }), /^Track 1 "Inst 1" has "Drum Synth" already\. The setting was not loaded:/, 'this time nothing has changed');
  await hangUp();
});

test('logic_find names settings that need no download, and how to put one on a track', async () => {
  const { app, own } = shelf();
  const { ask, hangUp } = await together('mcp', { tracks: ['Nylon'] }, undefined, undefined, { settings, sounds: () => settingsAsSounds(app, own), texts: () => ({ commands: [] }) });
  const answer = await ask('logic_find', { among: 'sounds', for: 'nylon guitar' });
  const [line] = /^1\. .*$/m.exec(answer)!;
  assert.equal(line, '1. Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar');
  assert.match(answer, /\nTo put one on a track, give its line to logic_sound as "sound"\.\n/);
  assert.match(await ask('logic_sound', { track: 1, name: 'Nylon', sound: line, replaces: 'E-Piano' }), /Its setting is "Nylon Fingered Guitar"/, 'the line works as it stands');
  assert.match(await ask('logic_find', { among: 'sounds', for: 'upright bass' }), /they need a download first/);
  put(join(own, 'Sculpture/logic-mcpl/Waltz Cello.pst'));
  const made = await together('mcp', { tracks: ['Nylon'] }, undefined, undefined, { settings, sounds: () => settingsAsSounds(app, own), texts: () => ({ commands: [] }) });
  const cellos = await made.ask('logic_find', { among: 'sounds', for: 'solo cello' });
  assert.match(cellos, /\n1\. Sculpture > 09 Bowed Instruments > Solo Cello\n2\. Sculpture > logic-mcpl > Waltz Cello\n   Not from Apple: an agent has made it on this Mac, and you can use it\. Not known as "solo"\.\n/);
  assert.match(cellos, /The words are Logic's own, except for what an agent has made\./);
  assert.doesNotMatch(cellos, /Secret/);
  await made.hangUp();
  const patch = { name: 'Nylon Dream', place: ['Synthesizer', 'Pad'], words: [], plugIns: [], stack: false, here: true };
  const other = await together('mcp', { tracks: ['Nylon'] }, undefined, undefined, { settings, sounds: () => [patch], texts: () => ({ commands: [] }) });
  assert.match(await other.ask('logic_find', { among: 'sounds', for: 'nylon dream' }), /\nWhat fits "nylon dream" best can't be chosen from here:\n- They are patches from Logic's Library, and no tool here can choose one yet: Synthesizer > Pad > Nylon Dream\.\nNothing that is ready fits\. Try/);
  await other.hangUp();
  await hangUp();
});

test('a sound that we have chosen stays ours, whatever is written onto the track afterwards', async () => {
  const { ask, hangUp } = await studio(['Nylon']);
  const steel = { track: 1, name: 'Nylon' }, more = async () => assert.match(await ask('logic_write_part', { part: '1-2 | C3 E3 G3 E3 |', ...steel, onTop: true }), /^8 notes/);
  await more(); // which makes a sound of theirs no sound of ours
  assert.match(await ask('logic_sound', { ...steel, sound: 'Sculpture' }), /it didn't get that from you\. Nothing was changed\./);
  assert.match(await ask('logic_sound', { ...steel, sound: 'Sculpture', replaces: 'E-Piano' }), /has "Sculpture" now/);
  await more();
  assert.match(await ask('logic_sound', { ...steel, sound: 'Retro Synth' }), /^Track 1 "Nylon" has "Retro Synth" .*now, in place of "Sculpture"/);
  // A track of ours has the sound that Logic gave it.
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 2"/);
  assert.match(await ask('logic_sound', { track: 2, name: 'Inst 2', sound: 'Sculpture' }), /has "Sculpture" now, in place of "E-Piano"/);
  await hangUp();
});
