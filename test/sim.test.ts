import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';
import { squeeze } from '../src/sim/squeeze.js';

/** The song the logic-pro-mcp project measured with: 19 tracks, nine of one name and eight of another. */
const SONG = ['Absolute Zero', { name: 'Audio 1', kind: 'audio' as const }, ...Array<string>(9).fill('Deluxe Classic'), ...Array<string>(8).fill('Studio Grand')];

const hex = (message: Uint8Array) => Array.from(message, (byte) => byte.toString(16).padStart(2, '0')).join(' ');

/** A surface that only looks: display, lights and faders as Logic last drew them. */
async function connect(options: SimOptions) {
  const logic = new SimLogic(options);
  const all: string[] = [];
  const log: { at: number; part: 'display' | 'lights' }[] = [];
  const text = Array<string>(112).fill(' ');
  const lights = new Map<number, number>();
  const faders: number[] = [];
  const digits = Array<number>(12).fill(0);
  logic.wires.surface.onMessage((message) => {
    all.push(hex(message));
    const [status = 0, a = 0, b = 0] = message;
    log.push({ at: logic.clock.now(), part: status === 0xf0 || (status === 0xb0 && a >= 0x40) ? 'display' : 'lights' });
    if (status === 0xf0 && message[5] === 0x12) message.slice(7, -1).forEach((byte, i) => (text[(message[6] ?? 0) + i] = String.fromCharCode(byte)));
    if (status === 0x90) lights.set(a, b);
    if (status >> 4 === 0xe) faders[status & 15] = a | (b << 7);
    if (status === 0xb0 && a >= 0x40) digits[a - 0x40] = b;
  });
  await logic.clock.pass(300);
  const send = (...bytes: number[]) => logic.wires.surface.send(Uint8Array.from(bytes));
  return {
    logic,
    all,
    log,
    faders,
    send,
    upper: () => text.slice(0, 56).join(''),
    lower: () => text.slice(56).join(''),
    lit: (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((id) => lights.get(id)),
    /** The time display as letters: a dialog's kind. */
    kind: () => digits.slice(0, 10).reverse().map((digit) => String.fromCharCode((digit & 0x3f) < 0x20 ? digit + 0x40 : digit)).join('').trim(),
    time: () => digits.slice(0, 10).reverse().map((digit) => String.fromCharCode(digit & 0x3f) + (digit & 0x40 ? '.' : '')).join(''),
    async press(button: number, wait = 100) {
      send(0x90, button, 0x7f);
      send(0x90, button, 0);
      await logic.clock.pass(wait);
    },
  };
}

test('it greets a surface exactly as Logic 12.3 was recorded doing', async () => {
  // The recording begins at the ninth track, with the selected one out of sight,
  // and goes on with a search for other models, which the simulator leaves out.
  const recorded = readFileSync(new URL('./recordings/logic-12.3-start.txt', import.meta.url), 'utf8').split('\n').filter((line) => line && !line.startsWith('#'));
  const { all } = await connect({ tracks: SONG, firstStrip: 8, showsPlace: false });
  assert.equal(all.length, 135);
  assert.deepEqual(all, recorded.slice(0, 135));
});

test('names shrink as they were seen to', () => {
  const seen = { 'Absolute Zero': 'AbsZer', 'Deluxe Classic': 'DelCls', 'Studio Grand': 'StdGrn', 'Audio 1': 'Audio1', 'My very long track name': 'TrckNm', 'My very long track name\\long': 'long', Flöte: 'Floete', Bass: 'Bass', '': '' };
  for (const [name, label] of Object.entries(seen)) assert.equal(squeeze(name), label);
});

test('the last bank is pushed back, and the way home goes in eights', async () => {
  const { all, press, upper } = await connect({ tracks: SONG });
  const [one, two, last] = ['AbsZer Audio1 DelCls DelCls DelCls DelCls DelCls DelCls ', 'DelCls DelCls DelCls StdGrn StdGrn StdGrn StdGrn StdGrn ', 'StdGrn StdGrn StdGrn StdGrn StdGrn StdGrn St Out Master '];
  assert.equal(upper(), one);
  for (const [button, row] of [[0x2f, two], [0x2f, last], [0x2e, two], [0x2e, one]] as const) {
    await press(button);
    assert.equal(upper(), row);
  }
  all.length = 0;
  await press(0x2e);
  assert.deepEqual(all, []); // at the end a press draws nothing
});

test('selecting in the window takes the surface along', async () => {
  const { logic, lit, upper } = await connect({ tracks: SONG });
  logic.select(logic.tracks[16]!);
  await logic.clock.pass(3000);
  assert.ok(upper().endsWith('St Out Master '));
  assert.deepEqual(lit(0x18, 0x1f), [0x1b]);
});

test('an armed track blinks, and its message stays while the bank moves', async () => {
  const { logic, press, lit, upper } = await connect({ tracks: SONG });
  await press(0x2f);
  await press(0x07);
  assert.equal(logic.tracks[15]?.armed, true);
  await press(0x2e);
  assert.equal(upper(), 'AbsZer Audio1 DelCls DelCls DelCls DelCls Record Enable ');
  await press(0x2f);
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    seen.add(lit(0, 7).join());
    await logic.clock.pass(100);
  }
  assert.deepEqual([...seen].sort(), ['', '7']); // dark for a moment, and still armed
  assert.equal(logic.tracks[15]?.armed, true);
});

test('a solo lights the mute lights of the others, which are not muted', async () => {
  const { logic, press, lit } = await connect({ tracks: ['Drums', 'Bass', 'Keys'] });
  await press(0x09);
  assert.deepEqual(lit(0x08, 0x17), [0x09, 0x10, 0x12]);
  assert.deepEqual(lit(0x73, 0x73), [0x73]);
  assert.ok(logic.tracks.every((track) => !track.mute));
});

test('a fader answers when it is let go, and the display says the level', async () => {
  const { logic, send, faders, all, upper, lower } = await connect({ tracks: ['Drums', 'Bass'] });
  all.length = 0;
  send(0x90, 0x69, 0x7f);
  send(0xe1, 0x00, 0x40);
  await logic.clock.pass(100);
  assert.ok(!all.some((line) => line.startsWith('e1')));
  assert.equal(upper().slice(7, 14), 'Volume ');
  assert.equal(lower().slice(7, 14), '-9.0dB ');
  send(0x90, 0x69, 0);
  await logic.clock.pass(3000);
  assert.equal(logic.tracks[1]?.volumeDb, -9);
  assert.ok(Math.abs((faders[1] ?? 0) - 0x2000) < 100);
  assert.equal(upper().slice(7, 14), 'Bass   ');
});

test('knobs turn the pan and the row below says where it is', async () => {
  const { logic, send, all, lower } = await connect({ tracks: ['Drums'] });
  send(0xb0, 0x10, 0x4c);
  await logic.clock.pass(100);
  assert.equal(lower().slice(0, 7), '-12    ');
  assert.ok(all.includes('b0 30 15'));
});

test('play, and the person stops it: the lights tell, the time moves', async () => {
  const { logic, press, lit, time } = await connect({ tracks: ['Drums'], tempo: 120 });
  assert.equal(time(), '  1.01.01.001');
  await press(0x5e, 4030); // two bars and what the answer takes
  assert.deepEqual(lit(0x5d, 0x5f), [0x5e]);
  assert.match(time(), /^ {2}3\.01\.01\./);
  logic.stop();
  await logic.clock.pass(100);
  assert.deepEqual(lit(0x5d, 0x5f), [0x5d]);
  await press(0x5d);
  assert.equal(time(), '  1.01.01.001');
});

test('with cycle on, playing goes round, and stop goes to and fro', async () => {
  const { logic, press, lit, time } = await connect({ tracks: ['Drums'], tempo: 120 });
  logic.cycle.from = 4 * 960;
  await press(0x56);
  await press(0x59);
  assert.deepEqual(lit(0x54, 0x5a), [0x56, 0x59]);
  await press(0x5e, 8530); // past bar 5, round to bar 2
  assert.match(time(), /^ {2}2\.02\./);
  await press(0x5d);
  await press(0x5d);
  assert.equal(time(), '  2.01.01.001');
  await press(0x5d);
  assert.equal(time(), '  1.01.01.001');
});

test('a new track, eight bars played into it, and nothing on the others', async () => {
  const { logic, press } = await connect({ tracks: ['Drums', 'Bass'], tempo: 120 });
  const { ui, keys, clock } = logic.wires;
  const seen = await ui!.front();
  assert.equal(await ui!.menu(['Track', 'New Software Instrument Track'], seen), 'pressed');
  assert.equal(logic.tracks.length, 2); // pressed is not yet done
  await logic.clock.pass(500);
  const { tracks, all } = await ui!.tracks(await ui!.front());
  assert.deepEqual([all, tracks.map(({ number, name, selected }) => [number, name, selected])], [true, [[1, 'Drums', false], [2, 'Inst 3', true], [3, 'Bass', false]]]);
  assert.deepEqual(logic.tracks.map((track) => track.name), ['Drums', 'Inst 3', 'Bass']);
  assert.equal(logic.selected, logic.tracks[1]);

  await press(0x5f, 0);
  const wait = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));
  const play = async () => {
    await wait(2000); // the bar of count-in
    for (let bar = 0; bar < 8; bar++) {
      keys.send(Uint8Array.of(0x90, 36, 100));
      await wait(1000);
      keys.send(Uint8Array.of(0x80, 36, 0));
      await wait(1000);
    }
  };
  await logic.clock.finish(play());
  await press(0x5d);
  assert.deepEqual(logic.tracks.map((track) => track.notes.length), [0, 8, 0]);
  assert.deepEqual(logic.tracks[1]?.notes.at(-1), { at: 7 * 4 * 960, length: 1920, pitch: 36, velocity: 100 });
});

test('the track list stops where someone starts typing', async () => {
  const { logic } = await connect({ tracks: SONG });
  const ui = logic.wires.ui!;
  const seen = await ui.front();
  logic.tracks[1]!.mute = true;
  logic.typingAfter = 2;
  assert.deepEqual(await ui.tracks(seen), {
    all: false,
    tracks: [
      { number: 1, name: 'Absolute Zero', selected: true, armed: false, monitor: false, mute: false, solo: false },
      { number: 2, name: 'Audio 1', selected: false, armed: false, monitor: false, mute: true, solo: false },
    ],
  });
  await assert.rejects(ui.tracks(seen), /typing/);
});

test('the menu bar says what can be chosen, and a press agrees', async () => {
  const { logic } = await connect({ tracks: ['Drums'] });
  const ui = logic.wires.ui!;
  const seen = await ui.front();
  const { items, all } = await ui.more!.menus(seen);
  assert.deepEqual([all, items.map(({ path, on }) => [path.join(' > '), on])], [true, [['Logic Pro > Quit Logic Pro', true], ['File > Close Project', true], ['File > Save', true], ['File > Save As…', true],
    ['File > Import > Audio File…', false], ['File > Import > MIDI File…', true], ['File > Bounce > Project or Section…', true], ['File > Share > Mail…', true], ['Edit > Can’t Undo', false], ['Edit > Cut', true], ['Edit > Paste', true], ['Edit > Undo …', true], ['Edit > Delete', true], ['Edit > Select > All', true], ['Edit > Select > Deselect All', true], ['Edit > Transpose > +1 Semitone', true],
    ['Track > New Software Instrument Track', true], ['Track > New Audio Track', true], ['Track > Delete Track', true], ['Track > Create Track Stack…', true], ['Track > Global Tracks > Show Tempo Track', true], ['Navigate > Go To > Position…', true], ['Navigate > Go To > Next Marker', false], ['Navigate > Create Marker', true],
    ['Mix > Create Track Automation > Create 1 Automation Point for Visible Parameter', true]]]);
  assert.deepEqual((await ui.more!.menus(seen, ['Edit'])).items.map(({ path }) => path[0]), new Array(8).fill('Edit'));
  for (const { path, on } of items.filter((item) => !/Quit|Mail/.test(item.path.join()))) {
    if (on) assert.equal(await ui.menu(path, seen), 'pressed');
    else await assert.rejects(ui.menu(path, seen), /greyed out\. Nothing was pressed/);
  }
  logic.openDialog('Do you want to save the changes?', ['Save', 'Cancel']);
  await assert.rejects(ui.more!.menus(seen), /not what was seen before \(dialog\)/);
  await assert.rejects(ui.more!.menus(await ui.front()), /dialog is open/);
});

test('menus refuse when someone types or something else is in front', async () => {
  const { logic } = await connect({ tracks: ['Drums'] });
  const ui = logic.wires.ui!;
  const seen = await ui.front();
  logic.openDialog('Do you want to save the changes?', ['Save', 'Cancel']);
  await assert.rejects(ui.menu(['Track', 'New Software Instrument Track'], seen), /Nothing was pressed/);
  await assert.rejects(ui.menu(['Track', 'New Software Instrument Track'], await ui.front()), /greyed out/);
  logic.front.typing = true;
  assert.deepEqual(await ui.front(), { typing: true });
  assert.equal(logic.tracks.length, 1);
});

test('a button it does not know is an error, not a silence', async () => {
  const { press } = await connect({ tracks: ['Drums'] });
  await assert.rejects(press(0x50), /0x50/);
});

for (const first of ['display', 'lights'] as const) {
  test(`a dialog puts the lights out and takes the display, ${first} first`, async () => {
    const { logic, press, lit, upper, lower, kind, log } = await connect({ tracks: ['Drums', 'Bass'], tempo: 120 });
    logic.drawsFirst = first;
    await press(0x5e, 1000);
    const before = { upper: upper(), lower: lower(), lit: lit(0, 0x73) };
    assert.ok(before.lit.includes(0x5e));

    log.length = 0;
    logic.openDialog('Do you want to save the changes?', ["Don't Save", 'Cancel', 'Save'], 'Caution');
    assert.equal(log.length, 0); // never at once
    await logic.clock.pass(100);
    assert.deepEqual(lit(0, 0x73), []); // also STOP: this is not "playing", and not "stopped"
    assert.equal(kind(), 'CAUTION');
    assert.equal(upper().trim(), 'Do you want to save the changes?');
    assert.equal(lower().slice(49), 'Save   ');
    const [display, lights] = (['display', 'lights'] as const).map((part) => log.find((entry) => entry.part === part)?.at ?? NaN) as [number, number];
    assert.ok(first === 'display' ? display < lights : lights < display);

    await press(0x5d); // does nothing behind a dialog
    assert.equal(logic.state, 'playing');
    logic.closeDialog();
    await logic.clock.pass(100);
    assert.deepEqual({ upper: upper(), lower: lower(), lit: lit(0, 0x73) }, before);
  });
}

test('a dialog that comes up right after a press hides what the press did', async () => {
  const { logic, send, press, lit } = await connect({ tracks: ['Drums'] });
  send(0x90, 0x5e, 0x7f);
  logic.openDialog('There is a file select dialog on the screen', []);
  await logic.clock.pass(1000);
  assert.deepEqual(lit(0x5d, 0x5f), []); // playing, and nothing says so
  assert.equal(logic.state, 'playing');
  await assert.rejects(press(0x53), /would have answered the open dialog/);
  logic.closeDialog();
  await logic.clock.pass(100);
  assert.deepEqual(lit(0x5d, 0x5f), [0x5e]);
});

test('only the tracks that are in sight are listed, as in a real window with ten of them', async () => {
  const logic = new SimLogic({ tracks: Array.from({ length: 10 }, (_, i) => `Inst ${i + 1}`) });
  const ui = logic.wires.ui!, ten = logic.tracks.map((_, i) => i + 1);
  const listed = async () => { const { tracks, more = false } = await ui.tracks(await ui.front()); return [tracks.map(({ number }) => number), more]; };
  assert.deepEqual(await listed(), [ten, false]);
  logic.sight.height = 916;
  assert.deepEqual(await listed(), [ten.slice(0, 9), true], 'a little of the ninth is in sight');
  logic.sight.from = 256; // where the real one stood: it began 30 points into the third
  assert.deepEqual(await listed(), [ten.slice(2), false]);
  await assert.rejects(async () => ui.regions!(await ui.front(), 2), /no row for track 2/);
  logic.sight.from = 0;
  await ui.pane!(await ui.front(), 'Vertical Auto Zoom', true);
  await logic.clock.pass(300);
  assert.deepEqual([await listed(), (await ui.views!(await ui.front()))['Vertical Auto Zoom']], [[ten, false], true], 'all share the room');
  logic.sight.least = 113;
  assert.deepEqual(await listed(), [ten.slice(0, 9), true], 'unless they would be too low');
});
