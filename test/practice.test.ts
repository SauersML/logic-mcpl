/** Where the practice Logic used to forgive what the real one doesn't. Whoever learns here must not learn it wrong. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const BAR = 960 * 4;
const MELODY = [0, 1, 2, 3].map((bar) => ({ at: bar * BAR, length: 960, pitch: 72 + bar, velocity: 80 }));

/** A song at 120 bpm. The piano has a melody in bars 1-4, one note in each. */
async function studio() {
  const all = await together('mcpl', { tracks: ['Strings', 'Piano'], tempo: 120 });
  const { logic } = all, [, piano] = logic.tracks;
  const laid = structuredClone(MELODY);
  piano!.notes.push(...laid);
  logic.scores.push({ name: 'Melody', bar: 1, bars: 4, on: piano!, laid });
  logic.show();
  await logic.clock.pass(5000);
  return {
    ...all,
    write: (part: string, args: object = {}) => all.ask('logic_write_part', { part: `time 4/4\n${part}`, track: 2, name: 'Piano', ...args }),
    lies: () => logic.scores.map(({ name, bar, bars, on }) => `${name} ${bar}-${bar + bars - 1} on ${on.name}`).sort(),
    has: () => logic.tracks.map(({ name, notes }) => `${name} ${notes.length}`).join(', '),
  };
}

/** The first line of the Edit menu, which is pressed if it isn't grey. */
async function undo(logic: SimLogic): Promise<string> {
  const ui = logic.wires.ui!, front = await ui.front();
  const { path, on } = (await ui.more!.menus(front, ['Edit'])).items[0]!;
  if (on) await ui.menu(path, front);
  await logic.clock.pass(500);
  return path[1]!;
}

test('a part that was brought in is four steps for Undo, and the last one goes first', async () => {
  const { logic, write, has, lies, hangUp } = await studio();
  assert.match(await write('5 | C3 E3 G3 . |'), /^3 notes are on track 2 "Piano", bar 5/);
  assert.equal(has(), 'Strings 0, Piano 7');
  const steps: [string, string][] = [];
  for (let i = 0; i < 5; i++) steps.push([await undo(logic), has()]);
  assert.deepEqual(steps, [
    ['Undo Paste', 'Strings 0, Piano 4'], ['Undo Delete Track', 'Strings 0, Piano 4, GM Device 1 0'], ['Undo Cut', 'Strings 0, Piano 4, GM Device 1 3'],
    ['Undo Import', 'Strings 0, Piano 4'], ['Can’t Undo', 'Strings 0, Piano 4'],
  ]);
  assert.deepEqual(lies(), ['Melody 1-4 on Piano']);
  await hangUp();
});

test('what somebody did before is still there to undo after our part is gone', async () => {
  const { logic, write, hangUp } = await studio();
  const ui = logic.wires.ui!;
  logic.select(logic.tracks[1]!);
  await ui.menu(['Edit', 'Transpose', '+1 Semitone'], await ui.front());
  await logic.clock.pass(500);
  assert.match(await write('5 | C3 . . . |'), /^1 note is on track 2/);
  for (const step of ['Paste', 'Delete Track', 'Cut', 'Import', 'Transpose']) assert.equal(await undo(logic), `Undo ${step}`);
  assert.deepEqual(logic.tracks[1]!.notes.map(({ pitch }) => pitch), [72, 73, 74, 75]);
  await hangUp();
});

test('a volume among the notes takes the fader away from whoever set it, once it is played', async () => {
  const { logic, ask, hangUp } = await studio();
  const [, piano] = logic.tracks;
  piano!.controls.push({ at: BAR, bytes: [0xb0, 10, 20] }, { at: BAR, bytes: [0xb0, 7, 100] });
  await ask('logic_set_track', { track: 2, name: 'Piano', volumeDb: -6 });
  const stands = () => [piano!.volumeDb, piano!.pan];
  assert.deepEqual(stands(), [-6, 0], 'nothing moves while Logic is stopped');
  logic.locate(0);
  logic.play();
  await logic.clock.pass(1900);
  assert.deepEqual(stands(), [-6, 0], 'bar 2 has not come yet');
  await logic.clock.pass(200);
  assert.deepEqual(stands(), [1.8, -44]);
  logic.stop();
  await logic.clock.pass(1000);
  assert.deepEqual(stands(), [1.8, -44], 'and there they stay');
  assert.deepEqual([logic.tracks[0]!.volumeDb, logic.stereoOut.volumeDb], [0, 0]);
  await hangUp();
});

test('a line of automation has the last word over a volume among the notes', async () => {
  const { logic, hangUp } = await studio();
  const [, piano] = logic.tracks;
  piano!.controls.push({ at: 0, bytes: [0xb0, 7, 127] });
  logic.automation.line(piano!, 'Volume').push({ at: 0, value: -12 });
  logic.play();
  await logic.clock.pass(500);
  assert.equal(piano!.volumeDb, -12);
  await hangUp();
});

test('with "No Overlap" a part on top cuts the end off the one below, and the answer doesn\'t call that done', async () => {
  const { logic, write, lies, has, hangUp } = await studio();
  logic.drag = 'No Overlap';
  assert.match(await write('3 | C3 E3 G3 . |\n4 | C3 . . . |', { onTop: true }), /^Logic has changed what was there before: "Melody", bars 1-4\. The notes are in the song: .*bars 3-4.*\. Edit > Undo in Logic takes them back\.$/);
  assert.deepEqual([lies(), has()], [['Melody 1-2 on Piano', 'Piano 3-4 on Piano'], 'Strings 0, Piano 6']);
  assert.equal(await undo(logic), 'Undo Paste');
  assert.deepEqual([lies(), has()], [['Melody 1-4 on Piano'], 'Strings 0, Piano 4'], 'one step brings the whole melody back');
  await hangUp();
});

test('with "Overlap" both stay whole', async () => {
  const { write, lies, has, hangUp } = await studio();
  assert.match(await write('3 | C3 E3 G3 . |\n4 | C3 . . . |', { onTop: true }), /^4 notes are on track 2 "Piano", bars 3-4: .*They lie on top of "Melody", bars 1-4, and both sound\./);
  assert.deepEqual([lies(), has()], [['Melody 1-4 on Piano', 'Piano 3-4 on Piano'], 'Strings 0, Piano 8']);
  await hangUp();
});
