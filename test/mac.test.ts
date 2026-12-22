import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import { readSettings } from '../src/mac/settings.js';
import { Call, inCall } from '../src/doing.js';
import { macWires, reachLogic, realClock } from '../src/mac/wires.js';
import { onlyWith } from './on-the-mac.js';
import { SimLogic } from '../src/sim/logic.js';
import { canLay } from '../src/tools/open-patina.js';
import type { Wires } from '../src/wires.js';

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const open: Wires[] = [];
/** The real helper, but its ports are of cardboard and say back whatever is sent. */
const cardboard = async (): Promise<Wires> => {
  const wires = await macWires([here('./cardboard.py')]);
  open.push(wires);
  return wires;
};
// Also if a test fails halfway. A helper that is left behind would keep this file from ever ending, and with it the whole run.
afterEach(async () => { await Promise.all(open.splice(0).map((wires) => wires.close())); });
const hex = (message: Uint8Array) => Buffer.from(message).toString('hex');

test('every ability is there, unless it is taken away', async () => {
  const there = async (untried: string) => {
    const giveBack = onlyWith(untried);
    const { ui, close } = await cardboard();
    giveBack();
    close();
    return [ui!.playhead && 'playhead', ui!.strip && 'sound', ui!.strip?.knobs && 'knobs', ui!.strip?.turn && 'turn', ui!.dialog?.midiFile && 'notes', canLay(ui) && 'a whole song', ui!.offer && 'patina', ui!.strip?.add && 'effects', ui!.strip?.remove && 'out', ui!.sends && 'sends', ui!.dialog?.file && 'import', ui!.more && 'do', ui!.events && 'read', ui!.tracksBehind && 'remove', ui!.drag && 'drag', ui!.rename && 'rename', ui!.locator && 'locators', ui!.section && 'section', ui!.lane && 'lane', ui!.toFocused && 'focus', ui!.toPlayhead && 'move'].filter(Boolean).join();
  };
  const all = await cardboard();
  for (const one of ['flip', 'modes', 'setTempo', 'rename', 'events', 'repick', 'toFocused', 'toPlayhead', 'markers', 'drag', 'locator', 'section', 'lane', 'offer', 'more', 'tracksBehind', 'output'] as const) assert.ok(all.ui![one], one);
  assert.ok(all.ui!.dialog!.file && all.ui!.dialog!.byPath && all.ui!.strip!.add && all.ui!.strip!.remove && all.ui!.sends);
  const tried = 'playhead,sound,knobs,turn,notes';
  assert.equal(await there(''), tried);
  for (const one of ['effects', 'effects,out', 'sends', 'import', 'do', 'read', 'remove', 'drag', 'rename', 'locators', 'section', 'lane', 'focus', 'move']) assert.equal(await there(one), `${tried},${one}`);
  assert.equal(await there('patina'), `${tried},a whole song,patina`);
});

test('a Drag mode that nobody can tell is undefined, as src/wires.ts has it', async () => {
  const giveBack = onlyWith('drag');
  const { ui, close } = await cardboard();
  giveBack();
  assert.equal(await ui!.drag!(await ui!.front()), undefined); // its window has no such menu
  await close();
});

test('a sound for one plug-in goes to where logic_sound finds it, and none for any other', async (t) => {
  const presets = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), 'Presets'), sound = here('./pad-and-sub/sounds/Pad and Sub pad.aupreset');
  const giveBack = onlyWith('patina');
  Object.assign(process.env, { CARDBOARD_PLACE: join(presets, 'Sauers', 'Patina Test') });
  const { ui, close } = await cardboard();
  delete process.env.CARDBOARD_PLACE;
  const nowhere = await cardboard();
  giveBack();
  t.after(() => Promise.all([close(), nowhere.close()]));
  const place = ['logic-mcpl', 'Night Bus'], name = 'Pad and Sub pad', plugIn = { name: 'Patina Test' };
  for (const _ of 'ab') assert.deepEqual(await ui!.offer!(sound, plugIn, 'Night Bus'), { place: [...place, name] });
  assert.deepEqual(readSettings({ name: 'Patina Test', menu: 'AU Instruments > Sauers > Patina Test' }, '', '', [presets]), [{ name, place }]);
  assert.deepEqual(await readFile(join(presets, 'Sauers', 'Patina Test', ...place, `${name}.aupreset`)), await readFile(sound));

  // A newer one of the same name, and the older one is still somewhere.
  const newer = join(presets, `${name}.aupreset`), bytes = await readFile(sound);
  await writeFile(newer, `${bytes.toString()}\n`);
  const { older } = await ui!.offer!(newer, plugIn, 'Night Bus');
  assert.match(older!, /\/older sounds\/Pad and Sub pad [0-9a-f]{8}\.aupreset$/);
  assert.deepEqual([await readFile(older!), await readFile(join(presets, 'Sauers', 'Patina Test', ...place, `${name}.aupreset`))], [bytes, await readFile(newer)]);

  await assert.rejects(ui!.offer!(sound, { name: 'Patina' }, 'Night Bus'), /^Error: Sounds may only be put there for Patina Test, not for Patina$/);
  await assert.rejects(ui!.offer!(sound, plugIn, '../Night Bus'), /can't be the name of a folder for sounds$/);
  await assert.rejects(ui!.offer!(here('./pad-and-sub/song.json'), plugIn, 'Night Bus'), /is no sound for Patina Test$/);
  await assert.rejects(nowhere.ui!.offer!(sound, plugIn, 'Night Bus'), /can't be read, so nobody knows which are ours$/);
  assert.deepEqual(await readdir(join(presets, 'Sauers')), ['Patina Test']);
});

test('the helper works out times, packets and pieces of SysEx', () => {
  const { status, stderr } = spawnSync('python3', [here('./helper_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('whatever Logic does, the program that a person works in stays in front', () => {
  const { status, stderr } = spawnSync('python3', [here('./front_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('with LOGIC_MCPL_QUIET nothing is pressed before this Mac has been left alone for so long', () => {
  const { status, stderr } = spawnSync('python3', [here('./quiet_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the desk hears whether it had to wait, and why it may not press. A wrong number keeps us away from Logic', async (t) => {
  t.after(() => { delete process.env.LOGIC_MCPL_QUIET; });
  assert.equal((await cardboard()).quiet, undefined);
  process.env.LOGIC_MCPL_QUIET = '60';
  const { quiet, ui } = await cardboard(); // its Logic is in front
  await assert.rejects(quiet!(), /^Error: Logic is in front now, and somebody may be at work in it$/);
  await assert.rejects(ui!.menu(['File', 'New'], await ui!.front()), /^Error: Logic is in front now, and somebody may be at work in it\. Nothing was pressed\.$/);
  process.env.LOGIC_MCPL_HELPER = here('./cardboard.py');
  t.after(() => { delete process.env.LOGIC_MCPL_HELPER; });
  for (const wrong of ['1', '-60', 'yes', '60 s']) {
    process.env.LOGIC_MCPL_QUIET = wrong;
    assert.deepEqual(await reachLogic(), { problem: `LOGIC_MCPL_QUIET has to be a whole number of seconds, 3 or more, and not "${wrong}". Until that is put right, nothing in Logic is touched.` });
  }
});

test('a cancelled call stops waiting for a quiet minute at once, and presses nothing', async (t) => {
  Object.assign(process.env, { LOGIC_MCPL_QUIET: '60', CARDBOARD: 'typing' });
  t.after(() => { delete process.env.LOGIC_MCPL_QUIET; delete process.env.CARDBOARD; });
  const { ui } = await cardboard(), front = await ui!.front(), cancel = new AbortController();
  const press = inCall(new Call('test', () => 0, cancel.signal), () => ui!.menu(['File', 'New'], front));
  setTimeout(() => cancel.abort(), 300);
  await assert.rejects(press, /^Error: The call was cancelled\. Nothing was pressed\.$/);
  await assert.rejects(inCall(new Call('test', () => 0, cancel.signal), () => ui!.menu(['File', 'New'], front)), /^Error: The call was cancelled\./); // one that comes after it
});

test('a plug-in window that Logic opens by itself is closed, and no other', () => {
  const { status, stderr } = spawnSync('python3', [here('./uninvited_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the helper reads a channel strip and chooses in its menus', () => {
  const { status, stderr } = spawnSync('python3', [here('./slots_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the helper reads sends, chooses a bus, and finds the strip that it leads to', () => {
  const { status, stderr } = spawnSync('python3', [here('./sends_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the helper reads what the automation of each track is on', () => {
  const { status, stderr } = spawnSync('python3', [here('./modes_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the helper chooses what an automation lane shows', () => {
  const { status, stderr } = spawnSync('python3', [here('./lanes_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('sounds for Patina Test are put into one folder, and can all be taken back', () => {
  const { status, stderr } = spawnSync('python3', [here('./presets_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the helper reads the knobs of a plug-in', () => {
  const { status, stderr } = spawnSync('python3', [here('./plug_in_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('a real hand ends whatever the stand-in for a person does, at any moment', () => {
  const { status, stderr } = spawnSync('python3', [here('./stand_in_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('the playhead goes to its place by the numbers in the control bar', () => {
  const { status, stderr } = spawnSync('python3', [here('./playhead_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('a copy of a saved song is changed in what was asked for, and in nothing else', () => {
  const { status, stderr } = spawnSync('python3', [here('./song_copy_test.py')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('where the playhead should go reaches the helper', async () => {
  const giveBack = onlyWith('playhead,locators,section');
  const { ui, close } = await cardboard();
  giveBack();
  const front = await ui!.front();
  // Its Logic shows no place in the control bar, and has only a File menu.
  await assert.rejects(() => ui!.playhead!(front, 5), /control bar doesn't show the playhead in bars and beats\. .*Nothing was pressed\.$/);
  await assert.rejects(() => ui!.locator!(front, 'left'), /no menu item Navigate\. Nothing was pressed\.$/);
  await assert.rejects(() => ui!.section!(front, 'cut'), /no menu item Edit\. Nothing was pressed\.$/);
  await close();
});

test('messages go through in order, each on its own port and with its time', async () => {
  const wires = await cardboard();
  const heard: unknown[] = [];
  wires.surface.onMessage((message, at) => heard.push(['surface', hex(message), at]));
  const all = new Promise<void>((resolve) => wires.keys.onMessage((message, at) => {
    heard.push(['keys', hex(message), at]);
    if (heard.length === 4) resolve();
  }));
  wires.surface.send(Uint8Array.of(0x90, 0x5e, 0x7f));
  wires.surface.send(Uint8Array.of(0x90, 0x5e, 0));
  wires.keys.send(Uint8Array.of(0x90, 60, 100), 12.5);
  wires.keys.send(Uint8Array.of(0x80, 60, 0), 13.5);
  await all;
  assert.deepEqual(heard, [['surface', '905e7f', null], ['surface', '905e00', null], ['keys', '903c64', 12.5], ['keys', '803c00', 13.5]]);
  await wires.close();
});

test('what Logic says before anybody listens is kept', async () => {
  const wires = await cardboard();
  const other = new Promise<void>((resolve) => wires.keys.onMessage(() => resolve()));
  wires.surface.send(Uint8Array.of(0x90, 1, 127));
  wires.keys.send(Uint8Array.of(0x90, 60, 0));
  await other; // so the one for the surface is here too
  const [message] = await new Promise<Uint8Array[]>((resolve) => wires.surface.onMessage((heard) => resolve([heard])));
  assert.equal(hex(message!), '90017f');
  await wires.close();
});

test('closing lets go of what is still held, and then nothing can be sent', async () => {
  const wires = await cardboard();
  const heard: string[] = [];
  wires.surface.onMessage((message) => heard.push(hex(message)));
  wires.keys.onMessage((message) => heard.push(hex(message)));
  wires.surface.send(Uint8Array.of(0x90, 0x68, 127)); // a finger on the first fader
  wires.keys.send(Uint8Array.of(0x90, 60, 100));
  wires.keys.send(Uint8Array.of(0x90, 64, 100));
  wires.keys.send(Uint8Array.of(0x80, 60, 0));
  await wires.close();
  assert.deepEqual(heard.slice(4), ['906800', '904000']);
  assert.throws(() => wires.keys.send(Uint8Array.of(0x90, 60, 100)), /closed/);
});

test('a Ctrl-C reaches the helper too, and it still lets go', async () => {
  const wires = await cardboard();
  const heard: string[] = [];
  wires.keys.onMessage((message) => heard.push(hex(message)));
  wires.keys.send(Uint8Array.of(0x90, 60, 100));
  wires.keys.send(Uint8Array.of(0xf0, 0x7c, 0xf7));
  await wires.close();
  assert.equal(heard.at(-1), '903c00');
});

test('when the helper dies, everybody hears why, and sending says it too', async () => {
  const wires = await cardboard();
  const why = new Promise<string>((resolve) => wires.onGone!(resolve));
  wires.surface.send(Uint8Array.of(0xf0, 0x7d, 0xf7));
  assert.match(await why, /^Logic can't be reached any more\. The helper program ended \(code 3\)\./);
  assert.throws(() => wires.keys.send(Uint8Array.of(0x90, 60, 100)), /can't be reached any more/);
  await wires.close();
});

test('front, menu, tracks, tempo and regions go through, and a refusal says that nothing was pressed', async () => {
  const wires = await cardboard();
  const front = await wires.ui!.front();
  assert.deepEqual(front, { typing: false, project: null, title: 'Untitled - Tracks', dialog: null });
  assert.equal(await wires.ui!.menu(['File', 'New'], front), 'pressed');
  const off = { mute: false, solo: false, monitor: false };
  assert.deepEqual(await wires.ui!.tracks(front), { all: true, shut: [], tracks: [
    { number: 1, name: 'Drums', selected: true, armed: false, ...off }, { number: 2, name: 'Bass', selected: false, armed: true, ...off },
  ] });
  assert.equal(await wires.ui!.tempo!(front), 140);
  assert.deepEqual(await wires.ui!.regions!(front), [{ name: '1 Drums', start: '1 bar', end: '71 bars', track: 1 }]);
  assert.deepEqual(await wires.ui!.regions!(front, 2), []);
  await assert.rejects(wires.ui!.regions!(front, 3), /no row for track 3$/);
  await assert.rejects(wires.ui!.regions!({ ...front, project: '/Mine.logicx/' }), /not what was seen before \(project\)$/);
  await assert.rejects(wires.ui!.tracks({ ...front, title: 'Mine - Tracks' }), /not what was seen before \(title\)$/);
  assert.deepEqual(await wires.ui!.more!.menus(front), { all: true, empty: [], items: [
    { path: ['File', 'New'], on: true }, { path: ['File', 'Save'], on: false }, { path: ['File', 'Hang'], on: true },
  ] });
  await assert.rejects(wires.ui!.more!.menus({ ...front, title: 'Mine - Tracks' }), /not what was seen before \(title\)$/);
  await assert.rejects(wires.ui!.menu(['File', 'Save'], front), /File > Save is greyed out\. Nothing was pressed\.$/);
  await assert.rejects(wires.ui!.menu(['File', 'New'], { ...front, title: undefined }), /\(title\)\. Nothing was pressed\.$/);
  await wires.close();
});

test('the condition of this Mac goes through, and asks nothing of Logic', async () => {
  const wires = await cardboard();
  const now = { running: 1, greeted: false, locked: false, allowed: true, lowered: ['Logic Pro'], screen: { windows: 1, front: true } };
  const { crowd, ...rest } = await wires.check!();
  assert.deepEqual(rest, now);
  assert.ok(crowd! >= 0, `${crowd}`);
  wires.surface.send(Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, 0, 0xf7)); // cardboard says it back, and so Logic greets us
  assert.equal((await wires.check!()).greeted, true);
  await wires.close();
});

test('if the helper dies over a press, nobody knows whether it happened', async () => {
  const wires = await cardboard();
  const front = await wires.ui!.front();
  assert.equal(await wires.ui!.menu(['File', 'Hang'], front), 'unknown');
  await assert.rejects(wires.ui!.front(), /can't be reached any more/);
  await wires.close();
});

test('without Accessibility there are ports, but no windows', async () => {
  process.env.CARDBOARD = 'blind';
  const wires = await cardboard().finally(() => delete process.env.CARDBOARD);
  assert.equal(wires.ui, undefined);
  await wires.close();
});

test('a helper that ends before it is ready is an error with its reason', async () => {
  await assert.rejects(macWires([here('./no-such-helper.py')]), /The helper program ended \(code 2\)/);
});

test('real time: never early, can be cancelled, and nothing runs after the end', async () => {
  const { clock, stop } = realClock();
  const ran: string[] = [];
  const began = clock.now();
  clock.after(5, () => ran.push('cancelled'))();
  clock.after(40, () => ran.push('too late'));
  await new Promise<void>((resolve) => clock.after(20, resolve));
  assert.ok(clock.now() - began >= 20);
  stop();
  clock.after(0, () => ran.push('after the end'));
  await wait(60);
  assert.deepEqual(ran, []);
});

test('once Logic is gone, the look knows nothing any more, and playing is refused with the reason', async () => {
  const logic = new SimLogic({ tracks: ['Drums'] });
  let lose = (_why: string) => {};
  const [up, down] = [new PassThrough(), new PassThrough()];
  const served = serve(McplConnection.fromStreams(up, down), { ...logic.wires, onGone: (listener) => { lose = listener; } });
  const client = McplConnection.fromStreams(down, up);
  const ask = async (name: string, args: object = {}) => {
    const { content, isError } = await logic.clock.finish(client.sendRequest('tools/call', { name, arguments: args })) as any;
    return { text: content[0].text as string, isError };
  };
  await client.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  await logic.clock.pass(1000);
  assert.match((await ask('logic_session')).text, /Drums/);

  lose("Logic can't be reached any more. The cable was eaten.");
  const { text } = await ask('logic_session');
  assert.match(text, /The cable was eaten\./);
  assert.doesNotMatch(text, /Drums/);
  const refused = await ask('logic_transport', { action: 'play' });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /The cable was eaten/);
  assert.equal(logic.state, 'stopped');
  up.end();
  await served;
});
