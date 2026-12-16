import assert from 'node:assert/strict';
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SimLogic } from '../src/sim/logic.js';
import { closeSong, openFile, saveByClosing, saveSong, songDisk } from '../src/songs.js';
import type { Front } from '../src/wires.js';

const NIGHT_BUS = '/Music/Logic/Night Bus.logicx';
const SONG = { tempo: 90, beats: 4, unit: 4, markers: [], tracks: 1 };

/** A simulated Logic with "Night Bus" open, or no song, and the steps. `lights`: what the SAVE light shows each time it is looked at, and then the last of them. */
async function studio(open = true, lights: readonly (boolean | undefined)[] = []) {
  const left = [...lights];
  const logic = new SimLogic();
  const { songs, clock } = logic;
  songs.put(NIGHT_BUS, { song: SONG });
  if (open) songs.show(SONG, NIGHT_BUS);
  else songs.show(undefined, null, '');
  await clock.pass(1000);
  const stage = { ui: logic.wires.ui!, clock, disk: songs, unsaved: () => (left.length > 1 ? left.shift() : left[0]) };
  const caller = new AbortController(), { signal } = caller;
  const step = <T>(work: (seen: Front) => Promise<T>) => clock.finish(stage.ui.front().then(work), 300_000);
  return {
    logic, songs,
    leave: () => caller.abort(),
    save: () => step((seen) => saveSong(stage, seen, signal)),
    /** With Logic behind another program. */
    saveBehind: () => { logic.behind = true; return step((seen) => saveByClosing(stage, seen, signal)); },
    close: () => step((seen) => closeSong(stage, seen, signal)),
    open: (path: string) => step((seen) => openFile(stage, path, seen, signal)),
  };
}

test('a song is saved when its file is newer, and not when Logic took the press', async () => {
  const { songs, save } = await studio();
  songs.edited = true;
  await save();
  assert.deepEqual([songs.edited, songs.files.get(NIGHT_BUS)!.written > 1000, songs.pressed], [false, true, []]);
  songs.savesMs = Infinity;
  await assert.rejects(save(), /^Error: Unknown: Save was pressed once for "Night Bus", but its file is from 3\d s ago, as before\. Either there was nothing to save, or Logic didn't do it\. Ask the person/);
});

test('a file that stays as it was: there was nothing to save only if the SAVE light was dark before the press and ever since', async () => {
  for (const lights of [[false], [true], [undefined], [true, false], [undefined, false], [false, true, false], [false, undefined, false]]) {
    const { songs, save } = await studio(true, lights);
    songs.rewrites = false;
    songs.put(NIGHT_BUS, { song: SONG }); // now, because one that was written at 0 is empty
    const { written } = songs.files.get(NIGHT_BUS)!;
    if (lights.length === 1 && lights[0] === false) {
      const saved = await save();
      assert.deepEqual([saved.before, saved.written], [written, undefined]);
    } else await assert.rejects(save(), /^Error: Unknown: Save was pressed once for "Night Bus", but its file is from 3\d s ago, as before\./, String(lights));
    assert.equal(songs.files.get(NIGHT_BUS)!.written, written);
  }
  const { songs, save } = await studio(true, [false]);
  assert.equal((await save()).written, songs.files.get(NIGHT_BUS)!.written, 'a file that is new counts, whatever the light says');
});

test('if Logic answers nothing after the press, nothing is called saved, and nothing is pressed again', async () => {
  const silent = async (): Promise<Front> => ({ silent: true });
  const { logic: { wires: { ui } }, songs, save } = await studio(true, [false]);
  let presses = 0;
  Object.assign(ui!, { menu: async () => { presses++; ui!.front = silent; return 'unknown'; } });
  await assert.rejects(save(), /^Error: Unknown: Save was pressed once for "Night Bus", and now Logic doesn't answer: it is busy, or it waits for a window of macOS\. The song's file is as before, so nothing is saved yet\. Press nothing again before Logic answers; logic_session shows when it does\.$/);
  assert.deepEqual([presses, songs.files.get(NIGHT_BUS)!.written], [1, 0]);

  const other = await studio();
  other.songs.edited = true;
  const there = other.logic.wires.ui!;
  there.dialog!.press = async () => { presses++; there.front = silent; return 'unknown'; };
  await assert.rejects(other.saveBehind(), /^Error: Unknown: .* "Save" was pressed once in Logic's question, and now Logic doesn't answer: .* nothing is saved yet\. .* The song may be closed then: logic_open_song opens it\.$/);
  assert.equal(presses, 2);
});

test('a song without a name of its own is not saved, though it has a file', async () => {
  const { logic, songs, save } = await studio();
  songs.put('/Music/Logic/Untitled.logicx', { song: SONG });
  songs.show(SONG, '/Music/Logic/Untitled.logicx');
  await assert.rejects(save(), /^Error: "Untitled" has never been saved under a name of its own, so the person has to do that first, .*Nothing was done\.$/);
  songs.show(SONG, null, 'Untitled - Tracks');
  await assert.rejects(save(), /^Error: "Untitled" has never been saved .*Nothing was done\.$/);
  songs.show(undefined, null, '');
  await assert.rejects(save(), /^Error: No song is open in Logic\. Nothing was done\.$/);
  assert.deepEqual([logic.front.dialog, songs.pressed], [null, []]);
});

test('a question while saving is left to the person', async () => {
  const { logic, songs, save } = await studio();
  songs.shows = 'The disk is full.';
  await assert.rejects(save(), /^Error: Unknown: "Night Bus" should be saved, and now Logic shows a window: "The disk is full\." We pressed nothing in it\. The person has to look\.$/);
  assert.deepEqual([logic.front.dialog, songs.pressed], ['The disk is full.', []]);
});

test('a saved song closes, and an unsaved one stays: its question gets Cancel and never another answer', async () => {
  const { logic, songs, close } = await studio();
  songs.edited = true;
  await assert.rejects(close(), /^Error: "Night Bus" is still open, because Logic asked: "Do you want to save the changes made to the document 'Night Bus\.logicx'\?" We answered Cancel, since only the person can decide that\. Ask them\. Nothing was done\.$/);
  assert.deepEqual([songs.pressed, songs.edited, logic.front.project], [['Cancel'], true, `${NIGHT_BUS}/`]);

  songs.stubborn = 'Cancel';
  await assert.rejects(close(), /^Error: Logic asks something because "Night Bus" should close: ".*" Only the person can decide that, and nothing else works in Logic until then\. Ask them\.$/);
  assert.deepEqual(songs.pressed, ['Cancel', 'Cancel']);

  const calm = await studio();
  assert.deepEqual(await calm.close(), { typing: false, project: null, title: '', dialog: null });
  assert.deepEqual(calm.songs.pressed, []);
});

test('behind another program a song is saved by closing it, and it is open again afterwards', async () => {
  const { logic, songs, leave, saveBehind } = await studio();
  songs.edited = true;
  logic.clock.after(600, leave); // whoever asked for it has gone, and it goes on to its end all the same
  const { before, written } = await saveBehind();
  assert.deepEqual([before, written, songs.pressed], [0, songs.files.get(NIGHT_BUS)!.written, ['Save']]);
  assert.ok(written! > 1000);
  assert.deepEqual([logic.front.project, songs.edited, logic.behind], [`${NIGHT_BUS}/`, false, true]);
  await assert.rejects(saveBehind(), /^Error: Cancelled\. Nothing was done\.$/);

  const calm = await studio(); // Logic asks nothing, so there was nothing to save
  assert.deepEqual((({ before, written }) => [before, written])(await calm.saveBehind()), [0, undefined]);
  assert.deepEqual([calm.songs.pressed, calm.logic.front.project], [[], `${NIGHT_BUS}/`]);
});

test('"Save" is pressed only in the one question about this song, and only where it can be opened again', async () => {
  const { logic, songs, saveBehind } = await studio();
  songs.edited = true;
  for (const question of ['Do you want to save the changes made to the document “Porch.logicx“?', 'Night Bus is on a disk that is full. Save?']) {
    songs.shows = question;
    await assert.rejects(saveBehind(), /^Error: "Night Bus" is still open, because Logic asked: ".*" We answered Cancel, .*Nothing was done\.$/, question);
  }
  songs.shows = undefined;
  assert.deepEqual([songs.pressed, songs.edited, songs.files.get(NIGHT_BUS)!.written], [['Cancel', 'Cancel'], true, 0]);
  Object.assign(logic.wires.ui!, { open: undefined });
  await assert.rejects(saveBehind(), /^Error: Logic is in the background, .* So "Night Bus" was not saved\. Nothing was done\.$/);

  songs.put('/Music/Logic/Untitled.logicx', { song: SONG });
  songs.show(SONG, '/Music/Logic/Untitled.logicx');
  songs.edited = true;
  await assert.rejects(saveBehind(), /^Error: "Untitled" has never been saved under a name of its own, .*Nothing was done\.$/);
  assert.deepEqual([songs.pressed.length, logic.front.dialog, logic.front.project], [2, null, '/Music/Logic/Untitled.logicx/']);
});

test('if saving by closing stops half way, it is said what is saved and what is open', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['the disk shows nothing', ({ songs }) => { songs.savesMs = Infinity; }, /^Error: Unknown: "Night Bus" was asked to close, and "Save" was pressed once in Logic's question, but its file is from \d+ s ago, as before\. So it wasn't opened again\./],
    ['the question stays', ({ songs }) => { songs.stubborn = 'Save'; }, /^Error: Unknown: "Night Bus" was asked to close, .* Now Logic shows a window: "Do you want to save .*" We pressed nothing in it\. The person has to look\.$/],
    ['it doesn\'t come back', ({ songs }) => { songs.opensMs = Infinity; }, /^Error: Unknown: Logic was asked once to open .* Before that: "Night Bus" is saved and closed\.$/],
    ['macOS doesn\'t open it', ({ logic }) => { logic.wires.ui!.open = async () => { throw new Error('macOS would not open it. Nothing was done.'); }; },
      /^Error: Only in part: "Night Bus" is saved and closed, but it isn't open again: macOS would not open it\. logic_open_song opens it\.$/],
  ];
  for (const [what, spoil, why] of cases) {
    const all = await studio();
    all.songs.put(NIGHT_BUS, { song: SONG }); // now, because one that was written at 0 is empty
    all.songs.edited = true;
    spoil(all);
    await assert.rejects(all.saveBehind(), why, what);
    assert.deepEqual(all.songs.pressed, ['Save'], what);
  }
});

test('a song that may still be open is not called closed', async () => {
  const { logic, songs, close } = await studio();
  songs.stubborn = 'Close Project';
  await assert.rejects(close(), /^Error: Unknown: "Night Bus" was asked once to close, and it can't be seen that it has\./);
  logic.clock.after(1500, () => Object.assign(logic.front, { project: null, title: 'Control Surface Setup' })); // it could be behind that
  await assert.rejects(close(), /^Error: Unknown: "Night Bus" was asked once to close/);
});

test('a song or a MIDI file opens, and its file proves which one it is', async () => {
  const song = await studio(false);
  assert.equal((await song.open(NIGHT_BUS)).now.project, `${NIGHT_BUS}/`);

  const { songs, open } = await studio(false);
  // One note, and nothing else.
  songs.put('/tmp/New.mid', { midi: Buffer.from('4d546864000000060000000103c04d54726b0000000d00903c5a8f00803c0000ff2f00', 'hex') });
  songs.busy = 'Opening…'; // a window that shows how far Logic is; its Cancel would break it off
  assert.equal((await open('/tmp/New.mid')).now.title, 'Untitled.logicx - Tracks');
  assert.deepEqual(songs.pressed, []);
});

test('a song with large instruments may load for minutes, as long as Logic shows that it does', async () => {
  const { songs, open } = await studio(false);
  Object.assign(songs, { busy: 'Rusty Gate', opensMs: 95_000 });
  assert.equal((await open(NIGHT_BUS)).now.project, `${NIGHT_BUS}/`);
  assert.deepEqual(songs.pressed, []);

  const { logic, songs: never, open: wait } = await studio(false);
  Object.assign(never, { busy: 'Rusty Gate', opensMs: Infinity });
  const began = logic.clock.now();
  await assert.rejects(wait(NIGHT_BUS), /^Error: Unknown: ".*Night Bus\.logicx" should open, and Logic still shows a window that asks nothing: "Rusty Gate"\. Probably it is loading\. We pressed nothing in it, and the song may still come\./);
  const took = logic.clock.now() - began;
  assert.ok(took >= 180_000 && took <= 215_000, `${took} ms`);
  assert.deepEqual(never.pressed, []);
});

test('whatever else comes up is not taken for the song, and nothing is pressed in it', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['a question', ({ songs }) => { songs.shows = 'Create new environment or copy current environment for MIDI file?'; }, /^Error: Unknown: "\/tmp\/New\.mid" should open, and now Logic shows a window: "Create new environment .*" We pressed nothing in it/],
    ['nothing', ({ songs }) => { songs.opensMs = Infinity; }, /^Error: Unknown: Logic was asked once to open "\/tmp\/New\.mid", and nothing has come\. It still may\./],
    ['an older song', ({ logic, songs }) => { songs.opensMs = Infinity; logic.clock.after(4000, () => songs.show(SONG, NIGHT_BUS)); }, /^Error: Unknown: "Night Bus" is open now, and that isn't what we opened\. We left it alone\./],
  ];
  for (const [what, spoil, why] of cases) {
    const all = await studio(false);
    all.songs.put('/tmp/New.mid', { midi: new Uint8Array() });
    spoil(all);
    await assert.rejects(all.open('/tmp/New.mid'), why, what);
    assert.deepEqual(all.songs.pressed, [], what);
  }
  const { open } = await studio();
  await assert.rejects(open('/tmp/New.mid'), /^Error: A file is opened only while no song is open, and "Night Bus\.logicx - Tracks" is in front\. Nothing was done\.$/);
  await assert.rejects((await studio(false)).open('/tmp/None.mid'), /^Error: There is nothing to open at "\/tmp\/None\.mid"\. Nothing was done\.$/);
});

test('on a real disk, a song is as old as its folder and as new as its newest alternative', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'logic-mcpl-'));
  const song = join(folder, 'A.logicx');
  assert.equal(await songDisk.times(song), undefined);
  await mkdir(song);
  assert.equal((await songDisk.times(song))!.written, 0);
  for (const [name, second] of [['000', 100], ['001', 200], ['002', 150]] as const) {
    await mkdir(join(song, 'Alternatives', name), { recursive: true });
    await writeFile(join(song, 'Alternatives', name, 'ProjectData'), '');
    await utimes(join(song, 'Alternatives', name, 'ProjectData'), second, second);
  }
  await writeFile(join(song, 'Alternatives', '.DS_Store'), '');
  assert.equal((await songDisk.times(song))!.written, 200_000);
  await writeFile(join(folder, 'a.mid'), 'x');
  assert.ok((await songDisk.times(join(folder, 'a.mid')))!.written > 200_000);
});

test('the picture in a song: the newest one, if it is whole and came after we asked', async () => {
  const song = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), 'A.logicx');
  const put = async (name: string, second: number, jpeg: Uint8Array) => {
    const file = join(song, 'Alternatives', name, 'WindowImage.jpg');
    await mkdir(join(song, 'Alternatives', name), { recursive: true });
    await writeFile(file, jpeg);
    await utimes(file, second, second);
  };
  const jpeg = (mark: number) => Uint8Array.of(0xff, 0xd8, mark, 0xff, 0xd9);
  const since = async (ms: number) => { const found = await songDisk.picture!(song, ms); return found && [...found]; };
  await put('000', 100, jpeg(1));
  await put('001', 200, jpeg(2));
  await mkdir(join(song, 'Alternatives', '002'));
  await writeFile(join(song, 'Alternatives', '.DS_Store'), '');
  assert.deepEqual(await since(50_000), [...jpeg(2)]);
  assert.equal(await since(200_000), undefined, 'both are from before');
  await put('000', 300, jpeg(3).slice(0, 4));
  assert.equal(await since(200_000), undefined, 'Logic is still writing it');
  await put('000', 300, new Uint8Array(3_500_001));
  await assert.rejects(since(200_000), /too large/);
});
