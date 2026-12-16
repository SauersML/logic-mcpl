import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const PART = `time 4/4
5 | C3 E3 G3:110 . |
6 | (C3 E3 G3):70 _ _ _ |
5-6 pedal | down up |`;

/** An agent, and a person's song with three instruments. The second track has a melody in bars 1-4. */
async function studio(tracks = ['Strings', 'Piano', 'Bass'], change: (logic: SimLogic) => void = () => {}) {
  const all = await together('mcpl', { tracks, tempo: 90 });
  const { logic } = all;
  logic.scores.push({ name: 'Melody', bar: 1, bars: 4, on: logic.tracks[1]! });
  logic.select(logic.tracks[0]!); logic.show(); await logic.clock.pass(5000);
  change(logic);
  const scores = () => logic.scores.map(({ name, bar, bars, on, held }) => `${name}: bars ${bar}-${bar + bars - 1} on ${on.name}, ${held?.notes.length ?? 'no'} notes`);
  return { ...all, scores, names: () => logic.tracks.map(({ name }) => name), write: (args: object = {}) => all.ask('logic_write_part', { part: PART, track: 2, name: 'Piano', ...args }) };
}

test('notes go onto a track that is there, at their bar, and nothing is played', async () => {
  const { write, hangUp, logic, names, scores } = await studio();
  const began = logic.clock.now();
  assert.equal(await write(), '6 notes, with pedal, are on track 2 "Piano", bars 5-6: one region, which opens in the Piano Roll. They were not played. '
    + 'Also on this track: "Melody", bars 1-4. Logic has shown us the region, not the notes in it.');
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes']);
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  const { held } = logic.scores[1]!;
  assert.deepEqual(held!.notes.slice(0, 3), [{ at: 0, length: 960, pitch: 60, velocity: 90 }, { at: 960, length: 960, pitch: 64, velocity: 90 }, { at: 1920, length: 960, pitch: 67, velocity: 110 }]);
  assert.deepEqual(held!.controls.filter(({ bytes }) => bytes[1] === 64).map(({ at, bytes }) => [at, bytes[2]]).slice(0, 2), [[0, 127], [1920, 0]]);
  assert.equal(held!.aboutTheSong, false);
  assert.ok(logic.clock.now() - began < 20_000);
  await hangUp();
});

test('a long part takes no longer than a short one', async () => {
  const { write, hangUp, logic } = await studio();
  const part = Array.from({ length: 46 }, (_, i) => `${i + 5} | C3 E3 G3 C4 |`).join('\n');
  const began = logic.clock.now();
  assert.match(await write({ part }), /^184 notes are on track 2 "Piano", bars 5-50: /);
  assert.ok(logic.clock.now() - began < 20_000);
  await hangUp();
});

test('bar moves the whole part, also to bar 1', async () => {
  const { write, hangUp, scores } = await studio();
  assert.match(await write({ track: 3, name: 'Bass', bar: 1 }), /^6 notes, with pedal, are on track 3 "Bass", bars 1-2: .* Nothing else is on this track\./);
  assert.match(await write({ track: 3, name: 'Bass', bar: 33 }), /, bars 33-34: .* Also on this track: "Bass", bars 1-2\./);
  assert.deepEqual(scores().slice(1), ['Bass: bars 1-2 on Bass, 6 notes', 'Bass: bars 33-34 on Bass, 6 notes']);
  await hangUp();
});

test('bars that are taken stay as they are, unless the agent says on top', async () => {
  const { write, hangUp, scores, logic } = await studio();
  assert.equal(await write({ bar: 4 }), 'Track 2 "Piano" has something in bars 4-5 already: "Melody", bars 1-4. Nothing was done. To add the notes on top of it, call again with onTop: true.');
  assert.equal(scores().length, 1);
  assert.equal(logic.imports.contents.size, 0);
  assert.match(await write({ bar: 4, onTop: true }), /bars 4-5: .* They lie on top of "Melody", bars 1-4, and both sound\. Logic has shown/);
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 4-5 on Piano, 6 notes']);
  await hangUp();
});

test('without a track the notes get a new one', async () => {
  const { ask, hangUp, names, scores } = await studio();
  assert.match(await ask('logic_write_part', { part: PART }), /^6 notes, with pedal, are on track 2 "Inst 4", bars 5-6: .* Nothing else is on this track\./);
  assert.deepEqual(names(), ['Strings', 'Inst 4', 'Piano', 'Bass']);
  assert.equal(scores()[1], 'Inst 4: bars 5-6 on Inst 4, 6 notes');
  await hangUp();
});

test('nothing is pressed while Logic plays, without the right name, or without a name', async () => {
  const { write, ask, hangUp, scores, logic } = await studio();
  assert.match(await write({ name: 'Violin' }), /^Track 2 is "Piano", not "Violin"\. Nothing was done\.$/);
  assert.equal(await write({ name: undefined }), 'A track needs its number and its name, as a check. Nothing was done.');
  await ask('logic_transport', { action: 'play' });
  assert.match(await write(), /^Logic is running; stop it first\. Nothing was done\.$/);
  assert.match(await ask('logic_write_part', { part: PART }), /^Logic is running; stop it first\. Nothing was done\.$/);
  assert.equal(scores().length, 1);
  assert.equal(logic.imports.contents.size, 0);
  await hangUp();
});

test('a song in another metre is told apart by where the region ends', async () => {
  const { write, hangUp } = await studio();
  assert.match(await write({ part: 'time 3/4\n9-12 | C3 E3 G3 |' }), /^They should end where bar 13 begins\. The part is in 3\/4; perhaps the song isn't\. The notes are in the song: on track 2, bars 9-11\. Edit > Undo in Logic takes them back\.$/);
  await hangUp();
});

test('if another region is selected too, ours is picked out before anything is cut', async () => {
  const { write, hangUp, scores, logic } = await studio();
  logic.alsoPicked = [logic.scores[0]!];
  assert.match(await write(), /^6 notes, with pedal, are on track 2/);
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes']);
  await hangUp();
});

test('if Logic puts the file onto the selected track at once, that is all there is to do', async () => {
  const { write, hangUp, scores } = await studio(undefined, (logic) => { logic.midiGoes = 'the selected track'; });
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6: /);
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes']);
  await hangUp();
});

test('if the playhead can\'t be moved, nothing comes into the song', async () => {
  const { write, hangUp, logic, names, scores } = await studio(undefined, (one) => { delete one.wires.ui!.playhead; });
  assert.match(await write(), /^The notes would go to the playhead, and that is at .*, not at the beginning of bar 5\. Nothing has changed in the song\.$/);
  assert.deepEqual([names().length, scores().length, logic.front.dialog], [3, 1, null]);
  await hangUp();
});

test('when the notes are cut and can\'t be pasted, the answer says where they are', async () => {
  const { write, hangUp, logic, names } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === 'Paste') throw new Error('The menu item Edit > Paste is greyed out. Nothing was pressed.');
    return menu(path, seen);
  };
  assert.equal(await write(), 'The menu item Edit > Paste is greyed out. The song is as it was, without the notes.');
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  await hangUp();
});

test('someone who moves a region meanwhile stops us, and is told where the notes are', async () => {
  const { write, hangUp, logic } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === 'Cut') logic.scores[0]!.bar = 9;
    return menu(path, seen);
  };
  assert.match(await write(), /^the notes are still where they came in, or something else has changed\. It isn't clear where the notes are\. They are also in the file "\/Music\/Logic\/logic-mcpl parts\/Piano bars 5-6\.mid"\.$/);
  await hangUp();
});

test('a window that stands elsewhere is closed again, and the song is as it was', async () => {
  const { write, hangUp, logic, names, scores } = await studio(undefined, (logic) => { logic.imports.folder = '/Users/someone/Desktop'; });
  assert.equal(await write(), 'The file can\'t be chosen in Logic\'s import window: The window doesn\'t show the folder "logic-mcpl parts". The window is closed again. Nothing has changed in the song.');
  assert.equal(logic.front.dialog, null);
  assert.deepEqual([names().length, scores().length], [3, 1]);
  await hangUp();
});
