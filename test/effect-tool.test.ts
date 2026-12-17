/** Effects: their names, and logic_effect against the simulated Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EFFECTS } from '../src/effects.js';
import { isLogics } from '../src/instruments.js';
import type { Instrument, Setting, There } from '../src/instruments.js';
import { addedTo, effectCalled } from '../src/tools/effect.js';
import { together } from './together.js';

const SETTINGS: Record<string, Setting[]> = {
  ChromaVerb: [{ name: 'Small Ambience', place: ['Ambiences'] }, { name: 'Large Ambience', place: ['Ambiences'] }, { name: 'Dark Hall', place: ['Halls'] }, { name: 'Secret Cave', place: [], own: true }],
  'Tape Delay': [{ name: '1/8 Note Dotted', place: [] }, { name: 'Slap', place: [] }],
  EnVerb: [{ name: 'Large Ambience', place: [] }],
};
const settings = ({ name }: Instrument) => SETTINGS[name] ?? [];
const start = (tracks: Parameters<typeof together>[1] = { tracks: ['Drums', 'Waltz'] }) => together('mcp', tracks, undefined, undefined, { settings, texts: () => ({ commands: [] }) });
const WALTZ = { track: 2, name: 'Waltz' };

test('an effect is known by its name, by its place in the menu, and by a setting that only one has', () => {
  const ask = (said: string) => effectCalled(said, settings);
  const is = (said: string, menu: string, name: string, ...path: string[]) => assert.deepEqual(ask(said), { instrument: { name, menu }, ...path.length && { path } }, said);
  for (const said of ['ChromaVerb', 'chromaverb', 'Reverb > ChromaVerb']) is(said, 'Reverb', 'ChromaVerb');
  for (const said of ['ChromaVerb > Ambiences > Small Ambience', 'Reverb > ChromaVerb > small ambience', 'Small Ambience']) is(said, 'Reverb', 'ChromaVerb', 'Ambiences', 'Small Ambience');
  is('Distortion', 'Distortion', 'Distortion');
  is('Distortion > Distortion', 'Distortion', 'Distortion');
  is('Distortion > Grit', 'Amps and Pedals > Stompboxes > Distortion', 'Grit');
  is('EQ > Vintage EQ Collection > Vintage Tube EQ', 'EQ > Vintage EQ Collection', 'Vintage Tube EQ');
  is('Space Designer > Large Halls > Church', 'Reverb', 'Space Designer', 'Large Halls', 'Church'); // none on this disk, so the effect's own menu decides
  is('Audio Units > Apple > AUReverb2', 'Audio Units > Apple', 'AUReverb2');
  assert.equal(new Set(EFFECTS.map(({ menu, name }) => `${menu} > ${name}`)).size, EFFECTS.length);
  assert.ok(EFFECTS.every(isLogics));
});

test('whoever asks for what is no effect hears what there is', () => {
  const says = (said: string, answer: string) => assert.equal(effectCalled(said, settings), answer);
  const lists = (there: string, ...all: string[]) => all.forEach((said) => assert.equal((effectCalled(said, settings) as There).there, there, said));
  lists('"reverb" is a kind of effect. In it are: ChromaVerb, EnVerb, Quantec Room Simulator, SilverVerb, Space Designer. Say which.', 'reverb', 'reverb > ?');
  lists('ChromaVerb has 3 settings. Its folders: Ambiences, Halls.', 'ChromaVerb > ?', 'Reverb > ChromaVerb > ?');
  lists('"Ambiences" is a folder of ChromaVerb. In it are: Small Ambience, Large Ambience. Say which.', 'ChromaVerb > Ambiences', 'ChromaVerb > Ambiences > ?');
  lists('Tape Delay has 2 settings. Its settings: 1/8 Note Dotted, Slap.', 'Tape Delay > ?'); // in no folder: a newcomer took it for one that has none
  lists('As far as we can see on this Mac, Logic brings no settings for Gain. Its own menu in Logic may have some.', 'Gain > ?');
  says('Tape Delay > Kazoo', 'Tape Delay has no setting called "Kazoo". Its settings: 1/8 Note Dotted, Slap.');
  says('ChromaVerb > Small Ambience > ?', 'ChromaVerb has no folder called "Small Ambience". Its folders: Ambiences, Halls.');
  assert.match((effectCalled('?', settings) as There).there, /^The kinds of effects are: Amps and Pedals, Delay, /);
  says('ChromaVerb > Bright Hall', 'ChromaVerb has no setting called "Bright Hall". Nearest: Halls > Dark Hall.');
  says('Large Ambience', '"Large Ambience" is a setting of: ChromaVerb > Ambiences > Large Ambience; EnVerb > Large Ambience. Say which.');
  says('hall reverb', 'No effect here is called "hall reverb". Nearest: ChromaVerb, EnVerb, Quantec Room Simulator, SilverVerb, Space Designer.');
  says('Audio Units > AUReverb2', 'An Audio Unit needs its maker, too: "Audio Units > its maker > its name".');
  assert.match(effectCalled('Kazoo', settings) as string, /^No effect here is called "Kazoo"\. The kinds are: Amps and Pedals, Delay, /);
  assert.doesNotMatch(['cave', 'ChromaVerb > cave', 'ChromaVerb > ?'].map((said) => JSON.stringify(effectCalled(said, settings))).join(), /Secret/);
});

test('which one is new is only said if all others are as they were', () => {
  for (const [before, now, at] of [[[], ['A'], 0], [['A'], ['A', 'B'], 1], [['A'], ['A', 'A'], 1], [['A'], ['B', 'A'], 0], [['A', 'B'], ['A', 'C', 'B'], 1],
    [['A'], ['A'], undefined], [['A'], ['B'], undefined], [['A', 'B'], ['B', 'A', 'C'], undefined], [[], ['A', 'B'], undefined]] as const) {
    assert.equal(addedTo([...before], [...now]), at, `${before} to ${now}`);
  }
});

test('a waltz gets a room, and keeps what it had', async () => {
  const { logic, ask, offered, hangUp } = await start({ tracks: ['Drums', { name: 'Waltz', effects: ['Comp'] }] });
  assert.ok((await offered()).includes('logic_effect'));
  const [said, picture] = (await ask('logic_effect', { ...WALTZ, effect: 'ChromaVerb > Ambiences > Small Ambience' })).split('\n\n');
  assert.equal(said, 'Track 2 "Waltz" has "ChromaVerb" now, number 2 of its 2 effects. Its setting is "Small Ambience" (Ambiences). Nobody has listened.');
  assert.match(picture!, /effects: "Comp"; "ChromaVerb"/);
  assert.deepEqual([logic.tracks[1]!.effects, logic.tracks[1]!.instrument, logic.tracks[0]!.effects, logic.slots.chosen], [['Comp', 'ChromaVerb'], 'E-Piano', [], ['Reverb > ChromaVerb', 'Ambiences > Small Ambience']]);

  assert.equal(await ask('logic_effect', { ...WALTZ, effect: 'ChromaVerb' }), 'Track 2 "Waltz" has "ChromaVerb" already. Nothing was added. If it shall have a second one, ask again with another: true.');
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'ChromaVerb > Dark Hall', another: true }), /number 3 of its 3 effects\. Its setting is "Dark Hall" \(Halls\)/);
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'Tape Delay' }), /^Track 2 "Waltz" has "Tape Delay" \(its slot says "Tape Dly"\) now, number 4 of its 4 effects\. It is as Logic starts it\. Nobody has listened\./);
  await hangUp();
});

test('an audio track can have one, too', async () => {
  const { logic, ask, hangUp } = await start({ tracks: [{ name: 'Voice', kind: 'audio' }] });
  assert.match(await ask('logic_effect', { track: 1, name: 'Voice', effect: 'Compressor' }), /^Track 1 "Voice" has "Compressor" now, its only effect\. It is as Logic starts it\./);
  assert.deepEqual(logic.tracks[0]!.effects, ['Compressor']);
  await hangUp();
});

test('to ask what there is, is no mistake', async () => {
  const { logic, raw, hangUp } = await start();
  for (const [effect, failed] of [['reverb', undefined], ['Tape Delay > ?', undefined], ['?', undefined], ['Tape Delay > Kazoo', true]] as const) {
    const { content, isError } = await raw('logic_effect', { ...WALTZ, effect });
    assert.match(content[0]!.text!, /\. Nothing was added\.$/);
    assert.equal(isError || undefined, failed, effect);
  }
  const asked = async (effect: string) => (await raw('logic_effect', { ...WALTZ, effect })).content[0]!.text!;
  assert.equal(await asked('Tape Delay > ?'), 'Tape Delay has 2 settings. Its settings: 1/8 Note Dotted, Slap. Once it is on a track, logic_plugin lists the knobs of Tape Delay, what each says and where in its range it stands. Nothing was added.');
  for (const effect of ['reverb', 'ChromaVerb > Halls', '?']) assert.doesNotMatch(await asked(effect), /logic_plugin/, effect);
  assert.deepEqual([logic.slots.chosen, logic.tracks[1]!.effects], [[], []]);
  await hangUp();
});

test('if anything speaks against it, nothing is added', async () => {
  const { logic, ask, hangUp } = await start();
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'Test Oscillator' }), /plays a loud tone at once.*Nothing was added\.$/);
  assert.match(await ask('logic_effect', { ...WALTZ, name: 'Tango', effect: 'EnVerb' }), /Nothing was added\.$/);
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'Audio Units > Apple > AUKazoo' }), /The effect slot's menu offers no 'Audio Units > Apple > AUKazoo'\. Nothing was chosen\. Nothing was added\.$/);
  logic.front.typing = true;
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'EnVerb' }), /typing in Logic.*Nothing was added\.$/);
  logic.front.typing = false;
  await ask('logic_transport', { action: 'play' });
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'EnVerb' }), /^You started playback; stop it with logic_transport first\. A new effect could interrupt it\. Nothing was added\.$/);
  assert.deepEqual([logic.tracks.map(({ effects }) => effects), logic.slots.chosen], [[[], []], []]);
  await hangUp();
});

test('what nobody has seen is unknown, and half of it is told as half', async () => {
  const { logic, ask, hangUp } = await start();
  logic.slots.stubborn = 'insert';
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'EnVerb' }), /^Unknown: "EnVerb" was chosen once for Track 2 "Waltz", but the strip of "Waltz" shows no effects\. It may still come\. The same call again looks first\.$/);
  logic.slots.stubborn = 'load';
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'ChromaVerb > Small Ambience' }), /^Only in part: Track 2 "Waltz" has "ChromaVerb" now, its only effect\. Unknown: the setting "Small Ambience" was chosen once, but the effect's window says "Default Preset"\. The person can see it at the top of the effect's window, and choose it there\.$/);
  logic.slots.stubborn = undefined;
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'Space Designer > Church' }), /^Only in part: .*"Space Designer" now, number 2 of its 2 effects\. It is as Logic starts it: the setting was not loaded\. The settings menu offers no 'Church'\.$/);
  logic.slots.asksAfterSetting = 'Additional content is available. Download?';
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'Tape Delay > 1/8 Note Dotted' }), /Its setting is "1\/8 Note Dotted"\. But now a dialog is open in Logic, and only the person can answer it: "Additional content is available\. Download\?"\. Leave that to the person\. The person had track 1 "Drums" selected before this, and it couldn't be selected again while the dialog is open\. Tell them, or select it with logic_set_track\.$/);
  await hangUp();
});

test('a question that is not finished is a question, and puts nothing on the track', async () => {
  const ask = (said: string) => effectCalled(said, settings);
  for (const said of ['', ' ', '>']) assert.deepEqual(ask(said), ask('?'), said);
  for (const said of ['ChromaVerb >', 'ChromaVerb > ', 'ChromaVerb>', 'Reverb > ChromaVerb >']) assert.deepEqual(ask(said), ask('ChromaVerb > ?'), said);
  assert.deepEqual(ask('ChromaVerb > Ambiences >'), ask('ChromaVerb > Ambiences > ?'));
  for (const said of ['Audio Units >', 'Audio Units > ?', 'Audio Units > Apple > ?']) assert.match((ask(said) as There).there, /^Which Audio Units there are can't be listed from here/, said);
  const { logic, raw, hangUp } = await start();
  const { content, isError } = await raw('logic_effect', { ...WALTZ, effect: 'ChromaVerb >' });
  assert.ok(!isError, content[0]!.text);
  assert.match(content[0]!.text!, /^ChromaVerb has 3 settings\. Its folders: Ambiences, Halls\. .*Nothing was added\.$/);
  assert.deepEqual([logic.tracks[1]!.effects, logic.slots.chosen], [[], []]);
  await hangUp();
});

const DRUMS = { track: 1, name: 'Drums' };
const GONE = { ...WALTZ, effect: 'AutoFilter', remove: true };

test('an effect that does not fit goes again, and the others stay', async () => {
  const { logic, ask, hangUp } = await start({ tracks: ['Drums', { name: 'Waltz', effects: ['Comp'] }] });
  for (const effect of ['AutoFilter', 'ChromaVerb > Small Ambience', 'Tape Delay']) await ask('logic_effect', { ...WALTZ, effect });
  const [said, picture] = (await ask('logic_effect', GONE)).split('\n\n');
  assert.equal(said, 'Taken out of track 2 "Waltz": "AutoFilter", number 2 of its 4 effects, with all that was set in it. It has "Comp", "ChromaVerb", "Tape Dly" now. Nobody has listened.');
  assert.match(picture!, /effects: "Comp"; "ChromaVerb"; "Tape Dly"/);
  assert.equal(await ask('logic_effect', GONE), 'Track 2 "Waltz" has no "AutoFilter". It has "Comp", "ChromaVerb", "Tape Dly". Nothing was taken out.');
  assert.match(await ask('logic_effect', { ...GONE, effect: 'ChromaVerb > Small Ambience' }), /^Taken out of track 2 "Waltz": "ChromaVerb", number 2 of its 3 effects.* It has "Comp", "Tape Dly" now\./, 'the words that put it there take it out');
  assert.match(await ask('logic_effect', { ...WALTZ, effect: 'AutoFilter' }), /number 3 of its 3 effects/, 'and it can come back');
  assert.match(await ask('logic_effect', { ...GONE, effect: 'Tape Delay' }), /It has "Comp", "AutoFilter" now\./);
  assert.deepEqual([logic.tracks.map(({ effects }) => effects), logic.slots.chosen.filter((one) => one === 'No Plug-in').length], [[[], ['Comp', 'AutoFilter']], 3]);
  await hangUp();
});

test('what the person has put there stays, and so does everything once somebody else was at the slots', async () => {
  const { logic, ask, hangUp } = await start({ tracks: [{ name: 'Drums', effects: ['AutoFilter'] }, 'Waltz'] });
  const stays = /^"AutoFilter" stays on Track \d "\w+"\. This tool takes out only what it has put there itself, .* The person can take it out, with No Plug-in in the menu of its slot\. Nothing was taken out\.$/;
  assert.match(await ask('logic_effect', { ...GONE, ...DRUMS }), stays);
  await ask('logic_effect', { ...DRUMS, effect: 'AutoFilter', another: true });
  assert.match(await ask('logic_effect', { ...GONE, ...DRUMS }), /: "AutoFilter", number 2 of its 2 effects, .* It has "AutoFilter" now\./, 'the lower one is ours');
  assert.match(await ask('logic_effect', { ...GONE, ...DRUMS }), stays);

  await ask('logic_effect', { ...WALTZ, effect: 'AutoFilter' });
  logic.tracks[1]!.effects.unshift('AutoFilter'); // the person adds one of the same name, and now nobody can tell them apart
  assert.match(await ask('logic_effect', GONE), stays);
  assert.deepEqual(logic.tracks.map(({ effects }) => effects), [['AutoFilter'], ['AutoFilter', 'AutoFilter']]);
  await hangUp();
});

test('it is still ours when the track has got another name from its sound', async () => {
  const { logic, ask, hangUp } = await start({ tracks: ['Drums', { name: 'Waltz', unnamed: true }] });
  await ask('logic_effect', { ...WALTZ, effect: 'AutoFilter' });
  await ask('logic_sound', { ...WALTZ, sound: 'Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar', replaces: 'E-Piano' });
  assert.equal(logic.tracks[1]!.name, 'Nylon Fingered Guitar');
  assert.match(await ask('logic_effect', { ...GONE, name: 'Nylon Fingered Guitar' }), /^Taken out of track 2 "Nylon Fingered Guitar": "AutoFilter", its only effect, .* It has no effects now\./);
  await hangUp();
});

test('in a new song the empty first track goes, and what we have put on the others is still ours', async () => {
  const { logic, ask, hangUp } = await start({});
  logic.songs.show(undefined, null, '');
  await logic.clock.pass(1000);
  assert.match(await ask('logic_new_song', { name: 'Dawn', tempo: 88 }), /Logic has put "GM Device 1" into it/);
  assert.match(await ask('logic_add_track'), /^Track 2 /);
  const { name } = logic.tracks[1]!;
  assert.match(await ask('logic_effect', { track: 2, name, effect: 'AutoFilter' }), /its only effect/);
  assert.match(await ask('logic_remove_track', { track: 1, name: 'GM Device 1' }), /^Took back track 1 "GM Device 1"/);
  assert.match(await ask('logic_sound', { track: 1, name, sound: 'Sculpture' }), /has "Sculpture" now, in place of "E-Piano"/, 'the sound that came with it may go, too');
  assert.match(await ask('logic_effect', { ...GONE, track: 1, name }), /^Taken out of track 1 ".*": "AutoFilter", its only effect/);
  await hangUp();
});

test('on a track of the person\'s it stays ours, whatever we add or take out above it', async () => {
  const { logic, ask, hangUp } = await start();
  await ask('logic_effect', { ...WALTZ, effect: 'AutoFilter' });
  logic.select(logic.tracks[0]!);
  assert.match(await ask('logic_add_track'), /^Track 2 /);
  const { name } = logic.tracks[1]!;
  assert.match(await ask('logic_effect', { ...GONE, track: 3 }), /^Taken out of track 3 "Waltz": "AutoFilter"/);
  await ask('logic_effect', { ...WALTZ, track: 3, effect: 'AutoFilter' });
  assert.match(await ask('logic_remove_track', { track: 2, name }), /^Took back track 2 /);
  assert.match(await ask('logic_effect', GONE), /^Taken out of track 2 "Waltz": "AutoFilter"/);
  await hangUp();
});

test('if anything speaks against taking it out, it stays, and what nobody has seen is unknown', async () => {
  const { logic, ask, hangUp } = await start();
  await ask('logic_effect', { ...WALTZ, effect: 'AutoFilter' });
  assert.match(await ask('logic_effect', { ...GONE, another: true }), /say either another or remove\. Nothing was taken out\.$/);
  assert.match(await ask('logic_effect', { ...GONE, effect: 'reverb' }), /is a kind of effect.*Nothing was taken out\.$/);
  logic.front.typing = true;
  assert.match(await ask('logic_effect', GONE), /typing in Logic.*Nothing was taken out\.$/);
  logic.front.typing = false;
  await ask('logic_transport', { action: 'play' });
  assert.match(await ask('logic_effect', GONE), /^You started playback; stop it with logic_transport first\. Taking an effect out could interrupt it\. Nothing was taken out\.$/);
  await ask('logic_transport', { action: 'stop' });
  assert.ok(!logic.slots.chosen.includes('No Plug-in'));
  logic.slots.stubborn = 'insert';
  assert.match(await ask('logic_effect', GONE), /^Unknown: No Plug-in was chosen once for "AutoFilter" on Track 2 "Waltz", but the strip of "Waltz" shows "AutoFilter"\. It may still go\. The same call again looks first\.$/);
  await hangUp();
});

test('where Logic cannot be asked for it yet, nobody is told that it works', async () => {
  const { logic, raw, hangUp } = await together('mcp', { tracks: ['Drums', 'Waltz'] }, undefined, (sim) => { Object.assign(sim.slots, { remove: undefined }); }, { settings, texts: () => ({ commands: [] }) });
  await raw('logic_effect', { ...WALTZ, effect: 'AutoFilter' });
  const { content, isError } = await raw('logic_effect', GONE);
  assert.ok(isError, content[0]!.text);
  assert.deepEqual(logic.tracks[1]!.effects, ['AutoFilter']);
  await hangUp();
});
