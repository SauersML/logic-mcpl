/** Choosing a sound, against the simulated Logic. What the real Browser does nobody has seen yet. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { MackieSurface } from '../src/mackie.js';
import { SimLogic } from '../src/sim/logic.js';
import type { SimOptions, SimSound } from '../src/sim/logic.js';
import type { Sound } from '../src/sounds.js';
import { soundTool } from '../src/tools/sound.js';
import type { SoundWires } from '../src/tools/sound.js';

const PAD = { name: 'Classic Pad', place: ['Synthesizer', 'Pad'] };
const KIT = { name: 'Drum Synth Kit', place: ['Drums', 'Electronic'] };
const sound = (from: { name: string; place: string[] }, more: Partial<Sound> = {}): Sound => ({ words: [], plugIns: [], stack: false, here: true, ...from, ...more });
const SOUNDS = [sound(PAD), sound(KIT, { stack: true }), sound({ name: 'Twin', place: ['Bass'] }), sound({ name: 'Twin', place: ['Piano'] }), sound({ name: 'Far Away', place: ['Strings'] }, { here: false })];

async function studio(tracks: SimOptions['tracks'] = ['Kick', 'Inst 2', 'Voice'], sounds: SimSound[] = [PAD, KIT], { selected = 2, tools = [] as string[], shut = (_: SimLogic): number[] => [] } = {}) {
  const logic = new SimLogic({ tracks }), { clock } = logic;
  logic.browser.sounds = sounds;
  const surface = new MackieSurface(logic.wires.surface, () => clock.now()), desk = new Desk(surface, clock), cancel = new AbortController();
  surface.hello();
  await clock.pass(1000);
  logic.select(logic.tracks[selected - 1]!);
  await clock.pass(1000);
  const { ui } = logic.wires, list = ui!.tracks;
  ui!.tracks = async (seen) => ({ ...await list(seen), shut: shut(logic) });
  let chosen = 0;
  const more = { ...ui!.more!, chooseSound: async (...what: Parameters<NonNullable<NonNullable<NonNullable<typeof ui>['more']>['chooseSound']>>) => { const took = await ui!.more!.chooseSound!(...what); if (took === 'chosen') chosen++; return took; } };
  const tool = soundTool({ clock, ui: { ...ui!, more } } as SoundWires, () => SOUNDS, surface, () => ({ transport: desk.transport, tracks: [] }), { has: (name) => tools.includes(name) });
  const choose = (args: object = {}) => clock.finish(Promise.resolve().then(() => tool.run({ sound: 'Classic Pad', number: 2, name: 'Inst 2', ...args }, cancel.signal))) as Promise<string>;
  return { logic, clock, cancel, choose, chosen: () => chosen, says: (args?: object) => choose(args).then((answer) => assert.fail(`no error: ${answer}`), (error: Error) => error.message) };
}

test('the track takes the sound, and nothing else changes', async () => {
  const { logic, choose, chosen } = await studio();
  assert.equal(await choose({ folder: 'synthesizer > pad' }), 'Track 2 has the sound "Classic Pad" (Synthesizer > Pad) now, and is called "Classic Pad". It was called "Inst 2". No fader has moved. Nobody has listened.');
  assert.deepEqual(logic.tracks.map(({ name }) => name), ['Kick', 'Classic Pad', 'Voice']);
  assert.equal(chosen(), 1);
});

test('a fader that moves with it is told', async () => {
  assert.match(await (await studio(undefined, [{ ...PAD, volumeDb: -12 }])).choose(), /The fader of track 2 has moved with it/);
});

test('a kit is refused until its tracks are wanted, and then they are named', async () => {
  const kit = { ...KIT, brings: ['Kick 1', 'Snare'] };
  const { says, choose, chosen } = await studio(undefined, [kit]);
  assert.match(await says({ sound: 'Drum Synth Kit' }), /brings tracks of its own.*Nothing was done.*addsTracks: true/);
  assert.equal(chosen(), 0);
  assert.match(await choose({ sound: 'Drum Synth Kit', addsTracks: true }), /It brought 2 tracks of its own \(3 "Kick 1", 4 "Snare"\)\. The tracks below have moved down by 2\. No fader has moved\./);

  const folded = await studio(undefined, [{ ...kit, folded: true }]);
  assert.match(await folded.choose({ sound: 'Drum Synth Kit', addsTracks: true }), /It brought 2 tracks of its own\. The tracks below have moved down by 2\./);
});

test('nothing is chosen unless everything is certain', async () => {
  const cases: [string, object, RegExp, ((logic: SimLogic) => void)?][] = [
    ['no such sound', { sound: 'Kazoo' }, /no sound called "Kazoo"/],
    ['two of this name', { sound: 'Twin' }, /Several sounds have this name.*It is in: Bass; Piano\./],
    ['not in this folder', { folder: 'Synthesizer > Bass' }, /isn't in "Synthesizer > Bass".*It is in: Synthesizer > Pad\./],
    ['it needs a download', { sound: 'Far Away' }, /aren't on this Mac/],
    ['another track is selected', {}, /track 1 is selected, not only track 2/, (logic) => logic.select(logic.tracks[0]!)],
    ['the track has another name', { name: 'Voice' }, /Track 2 is called "Inst 2", not "Voice"/],
    ['no such track', { number: 9 }, /no track 9/],
    ['it has the name already', {}, /called "Classic Pad" already\. Perhaps it has this sound/, (logic) => { logic.tracks[1]!.name = 'Classic Pad'; }],
    ['someone types', {}, /Someone is typing/, (logic) => { logic.front.typing = true; }],
    ['a dialog is open', {}, /A dialog is open/, (logic) => logic.openDialog('Save?', ['Save'])],
  ];
  for (const [what, args, why, first] of cases) {
    const { logic, says, chosen } = await studio();
    first?.(logic);
    const said = await says({ ...args, ...what === 'it has the name already' && { name: 'Classic Pad' } });
    assert.match(said, why, what);
    assert.match(said, /Nothing was done/, what);
    assert.equal(chosen(), 0, what);
  }
  const playing = await studio();
  playing.logic.wires.surface.send(Uint8Array.of(0x90, 0x5e, 127));
  await playing.clock.pass(1000);
  assert.match(await playing.says(), /Stop first\. Nothing was done/);
  const cancelled = await studio();
  cancelled.cancel.abort();
  assert.match(await cancelled.says(), /Cancelled\. Nothing was done/);
});

test('what the Browser refuses is passed on, and the track keeps its sound', async () => {
  const cases: [SimSound[], boolean, RegExp][] = [
    [[PAD, KIT], true, /^The patch merging area is open.*only a part.*No sound was chosen/],
    [[], false, /^Logic's Browser shows no sounds on this Mac.*The track is as it was\. The person can/],
    [[KIT], false, /^The Browser shows no Classic Pad in Synthesizer > Pad\. No sound was chosen/],
  ];
  for (const [sounds, merging, why] of cases) {
    const { logic, says, chosen } = await studio(undefined, sounds);
    logic.browser.merging = merging;
    assert.match(await says(), why);
    assert.equal(chosen(), 0);
    assert.deepEqual(logic.tracks.map(({ name }) => name), ['Kick', 'Inst 2', 'Voice']);
  }
});

test('it never says "has" when it might not be so', async () => {
  const other = (logic: SimLogic, name: string) => ({ ...logic.tracks[0]!, name, notes: [] });
  let cutOff = () => {};
  const cases: [string, (logic: SimLogic, load: () => void) => void, RegExp][] = [
    ['it is only marked, not loaded', () => {}, /still called "Inst 2"|is called "Inst 2"/],
    ['the neighbour with a longer name is taken', (logic) => { logic.tracks[1]!.name = 'Big Classic Pad'; }, /is called "Big Classic Pad"/],
    ['the track keeps its own name', (logic, load) => { logic.named.add(logic.tracks[1]!); load(); }, /is called "Inst 2"/],
    ['another track gets it', (logic) => { logic.tracks[0]!.name = 'Classic Pad'; }, /other tracks have changed/],
    ['someone selects another track', (logic, load) => { load(); logic.select(logic.tracks[0]!); }, /another track is selected/],
    ['a file is dropped in below', (logic, load) => { load(); logic.tracks.splice(2, 0, other(logic, 'Take 7')); }, /tracks have come that this sound doesn't bring/],
    ['the call is cut off', (_, load) => { load(); cutOff(); }, /cut off before anyone looked/],
    ['a track below goes', (logic, load) => { load(); logic.tracks.pop(); }, /other tracks have changed/],
    ['another song comes to the front', (logic, load) => { load(); logic.front.title = 'Untitled 2 - Tracks'; }, /another project is in front/],
    ['Logic asks for a download', (logic) => logic.openDialog('Download missing sounds?', ['Download', 'Cancel']), /A dialog is open in Logic: "Download missing sounds\?"\. Leave the answer to the person/],
  ];
  for (const [what, instead, why] of cases) {
    const { logic, says, chosen, cancel } = await studio();
    cutOff = () => cancel.abort();
    const load = logic.load.bind(logic);
    logic.load = (...how) => instead(logic, () => load(...how));
    const said = await says();
    assert.match(said, /^Unknown: "Classic Pad" \(Synthesizer > Pad\) was chosen once, but .*Look at the track before you try again\.$/, what);
    assert.match(said, why, what);
    assert.equal(chosen(), 1, what);
    assert.equal(logic.front.dialog === null, what !== 'Logic asks for a download', 'no dialog is answered');
  }
});

test('how to select a track is said by what this server offers', async () => {
  const said = async (tools: string[]) => (await studio(undefined, undefined, { selected: 1, tools })).says();
  assert.match(await said([]), /No tool here can select a track: ask the person to click on it\.$/);
  assert.match(await said(['logic_set_track']), /logic_set_track selects it, with select: true\.$/);
});

const PORCH = ['Deluxe Classic', 'Nylon Plucked Bass', 'Realistic Vibraphones', 'Plucked Nylon Guitar', 'Smooth and Gentle', 'Delicate Bells', 'Deluxe Classic', 'Inst 8'];
const PIECES = ['Kick', 'Snare', 'Clap', 'Hi-Hat', 'Tom', 'Crash', 'Ride', 'Cowbell'];
test('a folded kit at the end: its own fader is still told', async () => {
  const kit = { ...KIT, brings: PIECES, folded: true }, asked = { sound: 'Drum Synth Kit', number: 8, name: 'Inst 8', addsTracks: true };
  for (const volumeDb of [undefined, -16]) {
    const { choose } = await studio(PORCH, [{ ...kit, volumeDb }], { selected: 8, shut: (logic) => (logic.tracks.length > 8 ? [8] : []) });
    assert.match(await choose(asked), volumeDb ? /tracks of its own, folded into this one, .* The fader of track 8 has moved with it: set it again/ : /folded into this one, .* No fader has moved\. Nobody/);
  }
});

test('a fader of a track that the list does not have is never told as that of its double', async () => {
  const hidden = ['Piano', 'Organ', 'Flute'].map((name) => ({ name, noHeader: true }));
  const { logic, choose } = await studio(['Kick', 'Inst 2', 'Choir', ...hidden, 'Vocals', 'Snare', 'Piano', 'Organ', 'Flute'], [PAD], { shut: () => [3] });
  const load = logic.load.bind(logic);
  logic.load = (...how) => { load(...how); logic.tracks[4]!.volumeDb = -6; }; // the Organ in the closed stack, which is on the desk
  assert.match(await choose(), /Its fader has not moved\. 5 other faders can't be seen from here\./);
});

test('of a long song only a part is in view, and that is said', async () => {
  const { choose } = await studio([...PORCH, ...PIECES], [PAD], { selected: 8 });
  assert.match(await choose({ number: 8, name: 'Inst 8' }), /Its fader has not moved\. 8 other faders can't be seen from here\./);
});
