/** Unless the person has allowed it, no tool opens a plug-in's window. Each says so before its first press, and does what goes without one. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Setting } from '../src/instruments.js';
import { readPatina } from '../src/patina-folder.js';
import type { SimLogic } from '../src/sim/logic.js';
import { midiAt } from '../src/songs.js';
import type { Sound } from '../src/sounds.js';
import { together } from './together.js';

const SETTINGS: Record<string, Setting[]> = {
  Sculpture: [{ name: 'Nylon Fingered Guitar', place: ['08 Plucked Instruments'] }],
  ChromaVerb: [{ name: 'Small Ambience', place: ['Ambiences'] }],
};
const SOUNDS: Sound[] = [{ name: 'Nylon Fingered Guitar', place: ['Sculpture', '08 Plucked Instruments'], words: ['plucked', 'soft'], plugIns: [], stack: false, here: true, instrument: 'Sculpture' }];
const NYLON = { track: 2, name: 'Nylon' };
const WINDOW = "the plug-in's own window, and that would come up in front of whatever the person is doing. So it stays shut, unless they allow it by starting this server with LOGIC_MCPL_PLUGIN_WINDOWS=1.";
const path = fileURLToPath(new URL('./pad-and-sub', import.meta.url));
/** Read once, because the time in the simulator doesn't wait for a disk. */
const [patina, bytes] = await Promise.all([readPatina(path), midiAt(join(path, 'song.mid'))]);

/** A song at a server as it starts by itself. `opened`: what has reached for a plug-in's window. */
async function start(pluginWindows = false) {
  const opened: string[] = [];
  const visitor = await together('mcp', { tracks: ['Steel', { name: 'Nylon', kind: 'instrument', instrument: 'RetroSyn', effects: ['Comp'] }] }, undefined, (logic) => {
    logic.wires.check = async () => ({ running: 1, greeted: true, locked: false, allowed: true, lowered: [] });
    Object.assign(logic.songs, { midi: async () => bytes, patina: async () => patina });
    const slots = logic.slots as unknown as Record<string, (...what: unknown[]) => unknown>;
    for (const name of ['load', 'knobs', 'turn', 'still', 'shut']) {
      const real = slots[name]!.bind(slots);
      slots[name] = (...what) => { opened.push(name); return real(...what); };
    }
  }, { settings: ({ name }) => SETTINGS[name] ?? [], sounds: () => SOUNDS, texts: () => ({ commands: [] }), pluginWindows });
  return { ...visitor, opened };
}
/** What an agent could have changed. */
const state = ({ selected, slots, tracks, sends, songs }: SimLogic) => [selected.name, songs.files.size, slots.chosen.length, slots.window, sends.auxes.length, tracks.map(({ name, instrument, effects }) => [name, instrument, [...effects]])];

test('what needs a window is refused in plain words, before anything is selected or pressed', async () => {
  const { logic, ask, opened, hangUp } = await start(), before = state(logic);
  const room = 'ChromaVerb > Ambiences > Small Ambience', guitar = 'Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar';
  for (const [tool, args, said] of [
    ['logic_plugin', { ...NYLON, plugin: 'instrument' }, `Reading its knobs needs ${WINDOW} Nothing was read. With only \`track\` and \`name\`, this tool tells what is in each slot.`],
    ['logic_plugin', { ...NYLON, slot: 1 }, `Reading its knobs needs ${WINDOW} Nothing was read. With only \`track\` and \`name\`, this tool tells what is in each slot.`],
    ['logic_plugin', { ...NYLON, plugin: 'instrument', set: [{ knob: 'Cutoff', to: '0.5' }] }, `Turning a knob needs ${WINDOW} Nothing was changed. With only \`track\` and \`name\`, this tool tells what is in each slot.`],
    ['logic_sound', { ...NYLON, sound: guitar, replaces: 'RetroSyn' }, `Choosing the setting "Nylon Fingered Guitar" needs ${WINDOW} "Sculpture" alone goes without it, and begins with its own first sound. Nothing was done.`],
    ['logic_effect', { ...NYLON, effect: room }, `Choosing the setting "Small Ambience" needs ${WINDOW} "ChromaVerb" alone goes without it, as Logic starts it. Nothing was added.`],
    ['logic_send', { to: room, tracks: [{ ...NYLON, db: -12 }] }, `Choosing the setting "Small Ambience" needs ${WINDOW} "ChromaVerb" alone goes without it, as Logic starts it. Nothing was sent.`],
    ['logic_automate', { ...NYLON, what: 'Cutoff', curve: '1 0.2 ~ 3 0.5' }, `Only volume and pan can move here, not "Cutoff". A plug-in's knob needs ${WINDOW} Nothing was done.`],
    ['logic_open_patina_song', { path }, `Choosing the sound of 2 of its tracks needs ${WINDOW} What works without a window: a track with the plug-in's own first sound, with logic_sound, and its notes, with logic_write_part. Nothing was done.`],
  ] as const) assert.equal(await ask(tool, args), said, tool);
  assert.deepEqual([state(logic), opened], [before, []]);
  await hangUp();
});

test('whoever asks which settings there are hears it, and that none can be chosen from here', async () => {
  const { ask, hangUp } = await start();
  assert.equal(await ask('logic_sound', { ...NYLON, sound: 'Sculpture > ?' }), `Sculpture has 1 setting. Its folders: 08 Plucked Instruments. Choosing one of them needs ${WINDOW} Nothing was done.`);
  assert.equal(await ask('logic_effect', { ...NYLON, effect: 'ChromaVerb > ?' }), `ChromaVerb has 1 setting. Its folders: Ambiences. Choosing one of them needs ${WINDOW} Nothing was added.`);
  assert.doesNotMatch(await ask('logic_effect', { ...NYLON, effect: 'reverb' }), /window/, 'which effects there are has nothing to do with it');
  assert.match(await ask('logic_find', { for: 'plucked guitar', among: 'sounds' }), /1\. Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar\n[^]*\nlogic_sound puts only the instrument of such a line on a track, with its own first sound\./);
  await hangUp();
});

test('instruments, effects and sends go in without a window, and what is in the slots can be read', async () => {
  const { logic, ask, opened, hangUp } = await start();
  assert.equal(await ask('logic_plugin', NYLON), 'Track 2 "Nylon". Instrument: "RetroSyn". Effects from the top: 1 "Comp".');
  assert.match(await ask('logic_sound', { ...NYLON, sound: 'Sculpture', replaces: 'RetroSyn' }), /^Track 2 "Nylon" has "Sculpture" now, in place of "RetroSyn"\. Nobody has listened\./);
  assert.match(await ask('logic_effect', { ...NYLON, effect: 'ChromaVerb' }), /^Track 2 "Nylon" has "ChromaVerb" now, number 2 of its 2 effects\. It is as Logic starts it\. Nobody has listened\./);
  assert.match(await ask('logic_effect', { ...NYLON, effect: 'ChromaVerb', remove: true }), /^Taken out of track 2 "Nylon": "ChromaVerb"/);
  assert.match(await ask('logic_send', { to: 'ChromaVerb', tracks: [{ ...NYLON, db: -12 }] }),
    /has "ChromaVerb" now, its only effect\. It is as Logic starts it\. Whether the dry sound comes out of it, too, isn't known \(that is in the effect's window, which stays shut\)\. If so, the tracks get louder, and the person can turn Dry down in its window\. Track 2 "Nylon" sends -12\.0 dB to Bus 1\./);
  assert.match(await ask('logic_automate', { ...NYLON, what: 'volume', curve: '1 -24 ~ 5 -8' }), /^The volume of track 2 "Nylon" moves now/);
  assert.deepEqual([opened, logic.slots.window, logic.tracks[1]!.instrument, logic.tracks[1]!.effects], [[], undefined, 'Sculpture', ['Comp']]);
  await hangUp();
});

test('an agent reads about it before it asks, and only where it is so', async () => {
  for (const allowed of [false, true]) {
    const { told, about, ask, hangUp } = await start(allowed);
    const reads = async (text: string | undefined, says: RegExp) => assert.equal(says.test(text!), !allowed, `${says} with windows ${allowed ? 'allowed' : 'shut'}: ${text}`);
    await reads(told, /Not possible here yet: choosing a setting of an instrument or effect, or turning its knobs \(plug-in windows stay shut\), /);
    for (const tool of ['logic_plugin', 'logic_sound', 'logic_effect', 'logic_send', 'logic_open_patina_song']) await reads(await about(tool), /LOGIC_MCPL_PLUGIN_WINDOWS=1/);
    await reads(await ask('logic_check'), /\nPlug-in windows: shut, because [^\n]*LOGIC_MCPL_PLUGIN_WINDOWS=1\. Whether a setting can be chosen without that window isn't known yet\./);
    await hangUp();
  }
});

test('where the person has allowed it, the window opens for a setting', async () => {
  const { logic, ask, opened, hangUp } = await start(true);
  assert.match(await ask('logic_sound', { ...NYLON, sound: 'Nylon Fingered Guitar', replaces: 'RetroSyn' }), /Its setting is "Nylon Fingered Guitar" \(08 Plucked Instruments\)\./);
  assert.deepEqual([opened, logic.tracks[1]!.setting], [['load'], 'Nylon Fingered Guitar']);
  await hangUp();
});
