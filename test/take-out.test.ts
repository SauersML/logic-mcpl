import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic, SimOptions } from '../src/sim/logic.js';
import { takeOut, type Taking } from '../src/take-out.js';
import { together } from './together.js';

const at = (pitch: number, ...ticks: number[]) => ticks.map((tick) => ({ at: tick, length: 480, pitch, velocity: 90 }));
const BARS = 3840;

/** Two tracks. "Keys" has bars 1-2, 3-4 and 5, "Bass" bars 1-2 with the same name as the first of them. */
async function setUp(options: SimOptions = {}) {
  const song = await together('mcpl', { tracks: [
    { name: 'Keys', notes: at(60, 0, BARS, 2 * BARS, 4 * BARS), regions: [{ name: 'Part', bar: 1, bars: 2 }, { name: 'Next', bar: 3, bars: 2 }, { name: 'End', bar: 5, bars: 1 }] },
    { name: 'Bass', notes: at(36, 0, BARS), regions: [{ name: 'Part', bar: 1, bars: 2 }] },
  ], tempo: 90, ...options });
  const { logic } = song;
  const ui = logic.wires.ui! as Taking, home = await ui.front(), stop = new AbortController();
  const lie = () => logic.tracks.map(({ name, notes, regions }) => `${name}: ${regions!.map((one) => one.name).join(' ')}, ${notes.map(({ at }) => at / BARS + 1).join(' ')}`);
  const take = (which: number, busy: () => string | undefined = () => undefined) => logic.clock.finish(takeOut(logic.regions.regions()[which]!, { ui, clock: logic.clock }, home, busy, stop.signal).then(() => 'gone', (error: Error) => error.message));
  return { ...song, ui, lie, take, stop };
}
const ALL = ['Keys: Part Next End, 1 2 3 5', 'Bass: Part, 1 2'];

test('one region goes with its notes, and all others stay', async () => {
  const { logic, ui, take, lie, hangUp } = await setUp();
  logic.regions.withTrack(logic.tracks[1]!); // the person has selected another one of that name
  const pressed: string[] = [];
  const { menu } = ui;
  ui.menu = async (path, seen) => { pressed.push(path.at(-1)!); return menu(path, seen); };
  assert.equal(await take(0), 'gone');
  assert.deepEqual(lie(), ['Keys: Next End, 3 5', 'Bass: Part, 1 2']);
  assert.deepEqual(pressed, ['Deselect All', 'Delete']);
  await ui.menu(['Edit', 'Undo Delete'], await ui.front());
  await logic.clock.pass(1000);
  assert.deepEqual(lie(), ALL);
  await hangUp();
});

test('a region that is selected out of sight stays', async () => {
  const { logic, ui, take, lie, hangUp } = await setUp();
  const { regions } = ui;
  logic.regions.withTrack(logic.tracks[1]!);
  ui.regions = async (seen, track) => (await regions(seen, track)).filter((one) => one.track === 1);
  assert.equal(await take(1), 'gone');
  assert.deepEqual(lie(), ['Keys: Part End, 1 2 5', 'Bass: Part, 1 2']);
  await hangUp();
});

test('if anything isn\'t clear, nothing is deleted, and it says what is still there', async () => {
  const later = (ui: Taking, after: string, then: () => void) => { const { menu } = ui; ui.menu = async (path, seen) => { const said = await menu(path, seen); if (path.at(-1) === after) then(); return said; }; };
  const cases: [string, (song: { logic: SimLogic; ui: Taking; stop: AbortController }) => void, RegExp][] = [
    ['two alike', ({ logic }) => { logic.tracks[0]!.regions!.push({ name: 'Part', bar: 1, bars: 2 }); }, /^2 regions there have the same name and the same bars, and nobody can tell which is which\. The region "Part" on track 1 is still there\.$/],
    ['the Piano Roll', ({ logic }) => logic.pane('Editors', true), /^An editor is open below the tracks, such as the Piano Roll\. Edit > Delete could take what is selected in it\. Close it first\. The region "Part" on track 1 is still there\.$/],
    ['the lists', ({ logic }) => logic.pane('List Editors', true), /^The List Editors are open beside the tracks\. Edit > Delete could take what is selected in them\. Close them first\. /],
    ['another Drag mode', ({ logic }) => { logic.drag = 'Shuffle L'; }, /^The Drag mode above the tracks is "Shuffle L", and then Logic may change other regions by itself\. Choose Overlap in the Drag menu above the tracks first\. The region "Part" on track 1 is still there\.$/],
    ['no word on the Drag mode', ({ ui }) => { ui.drag = async () => undefined; }, /^It can't be seen which Drag mode is set above the tracks, .* The region "Part" on track 1 is still there\.$/],
    ['nobody knows', ({ ui }) => { ui.panes = async () => ({}); }, /^It can't be seen whether an editor is open below the tracks\. /],
    ['stays unselected', ({ logic }) => { logic.regions.stiff = true; }, /^Logic was asked to select the region "Part" on track 1 and no other, and it can't be seen that it did\. The region .* is still there\.$/],
    ['another one gets selected, too', ({ logic, ui }) => { const { choose } = ui; ui.choose = async (seen, region) => { const said = await choose(seen, region); logic.regions.choose(logic.regions.regions(2)[0]!); return said; }; }, /^Logic was asked to select the region "Part" on track 1 and no other, and it can't be seen that it did\. The region .* is still there\.$/],
    ['no word on what is selected', ({ ui }) => { const { regions } = ui; ui.regions = async (...asked) => (await regions(...asked)).map(({ selected: _, ...one }) => one); }, /^Logic was asked to select nothing, and it can't be seen that it did\. /],
    ['somebody types', ({ logic, ui }) => later(ui, 'Deselect All', () => { logic.front.typing = true; }), /^Someone is typing in Logic\. The region "Part" on track 1 is still there\.$/],
    ['cancelled', ({ ui, stop }) => later(ui, 'Deselect All', () => stop.abort()), /^Cancelled\. The region "Part" on track 1 is still there\.$/],
    ['a plug-in in front', ({ logic }) => { logic.front.plugIn = true; }, /^A plug-in's window is in front of the song, .* is still there\.$/],
  ];
  for (const [what, change, says] of cases) {
    const song = await setUp();
    change(song);
    const before = song.lie();
    assert.match(await song.take(0), says, what);
    assert.deepEqual(song.lie(), before, what);
    await song.hangUp();
  }
});

test('why the Drag mode matters: with Shuffle, the pretended Logic moves the others up, and Undo brings all back', async () => {
  const { logic, ui, lie, hangUp } = await setUp();
  logic.drag = 'Shuffle L';
  logic.regions.choose(logic.regions.regions(1)[0]!);
  await logic.clock.pass(1000);
  await ui.menu(['Edit', 'Delete'], await ui.front());
  await logic.clock.pass(1000);
  assert.deepEqual([lie(), logic.regions.regions(1).map(({ start }) => start)], [['Keys: Next End, 1 3', 'Bass: Part, 1 2'], ['1 bar', '3 bars']]);
  await ui.menu(['Edit', 'Undo Delete'], await ui.front());
  await logic.clock.pass(1000);
  assert.deepEqual([lie(), logic.regions.regions(1).map(({ start }) => start)], [ALL, ['1 bar', '3 bars', '5 bars']]);
  await hangUp();
});

test('after the press it never says more than it can see, and doesn\'t press again', async () => {
  for (const [what, change] of [
    ['nothing happens', ({ logic }) => { logic.deaf.add('Edit > Delete'); }],
    ['Logic asks', ({ logic, ui }) => { const { menu } = ui; ui.menu = async (path, seen) => { if (path.at(-1) !== 'Delete') return menu(path, seen); logic.openDialog('Delete it?', ['Cancel', 'Delete']); return 'pressed'; }; }],
    ['another one goes, too', ({ logic, ui }) => { const { menu } = ui; ui.menu = async (path, seen) => { if (path.at(-1) === 'Delete') logic.tracks[1]!.regions = []; return menu(path, seen); }; }],
    ['the others move up', ({ logic, ui }) => { const { menu } = ui; ui.menu = async (path, seen) => { if (path.at(-1) === 'Delete') logic.drag = 'Shuffle L'; return menu(path, seen); }; }],
  ] as [string, (song: { logic: SimLogic; ui: Taking }) => void][]) {
    const song = await setUp();
    change(song);
    let presses = 0;
    const { menu } = song.ui;
    song.ui.menu = async (path, seen) => { if (path.at(-1) === 'Delete') presses++; return menu(path, seen); };
    assert.match(await song.take(0), /\. Unknown: Edit > Delete was pressed once for the region "Part" on track 1, and it can't be seen what came of it\. Look before you try again\. /, what);
    assert.equal(presses, 1, what);
    if (song.logic.front.dialog) song.logic.closeDialog();
    await song.hangUp();
  }
});
