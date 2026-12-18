import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import type { UiWire } from '../src/wires.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const BAR = 3840;
const PARTS = [{ bar: 9, name: 'Lift' }, { bar: 1, name: 'Dawn' }, { bar: 17, name: 'Wide open' }];

/** Somebody has left the playhead at bar 5. */
async function setUp(spoil: (logic: SimLogic, ui: UiWire) => void = () => {}) {
  const song = await together('mcpl');
  const { logic, ask } = song, ui = logic.wires.ui!, pressed: string[] = [];
  await ui.playhead!(await ui.front(), 5);
  await logic.clock.pass(1000);
  spoil(logic, ui);
  const { menu } = ui;
  ui.menu = (path, seen) => { pressed.push(path.join(' > ')); return menu(path, seen); };
  return {
    ...song, pressed,
    mark: (markers?: object[]) => ask('logic_markers', markers && { markers }),
    there: () => logic.markers.map(({ at, name }) => [at / BAR + 1, name]),
    /** Where the playhead is, and what the lists beside the tracks show. */
    window: () => [logic.position / BAR + 1, logic.panes['List Editors'], logic.regions.front],
  };
}

test('each section gets its marker, and the window and the playhead are as before', async () => {
  const { logic, mark, there, pressed, window, hangUp } = await setUp((logic) => { logic.regions.front = 'Tempo'; });
  assert.equal(await mark(), 'The song has no markers.');
  assert.equal(await mark(PARTS), 'Set 3 markers: bar 1 "Dawn", bar 9 "Lift", bar 17 "Wide open". Logic\'s Marker List shows them so.');
  assert.deepEqual(there(), [[1, 'Dawn'], [9, 'Lift'], [17, 'Wide open']]);
  assert.deepEqual(window(), [5, false, 'Tempo']);
  assert.equal(await mark(), '3 markers, by bar:\n  1  "Dawn"\n  9  "Lift"\n  17  "Wide open"');
  assert.equal(await mark(PARTS), 'No marker was set. There already: bar 1 "Dawn", bar 9 "Lift", bar 17 "Wide open".');
  assert.equal(pressed.length, 3);
  logic.pane('List Editors', true);
  logic.regions.front = 'Marker';
  assert.match(await mark([{ bar: 5, name: ' Hush ' }]), /^Set 1 marker: bar 5 "Hush"\. Logic's Marker List shows it so\.$/);
  assert.deepEqual(window(), [5, true, 'Marker']);
  await hangUp();
});

test("a bar that has a marker keeps it, and the others are set", async () => {
  const { mark, there, hangUp } = await setUp((logic) => { logic.markers = [{ at: 8 * BAR, name: 'Refrain' }, { at: 8 * BAR + 960, name: 'Clap' }]; });
  assert.equal(await mark([PARTS[0]!, PARTS[2]!]), 'Set 1 marker: bar 17 "Wide open". Logic\'s Marker List shows it so. '
    + 'Left alone, because another one is there: bar 9 has "Refrain", not "Lift". The person can rename it in Logic.');
  assert.deepEqual(there(), [[9, 'Refrain'], [9.25, 'Clap'], [17, 'Wide open']]);
  assert.equal(await mark(), '3 markers, by bar:\n  9  "Refrain"\n  9 2 1 1  "Clap"\n  17  "Wide open"');
  await hangUp();
});

test('what cannot be read back is unknown, and nothing is pressed twice', async () => {
  const cases: [what: string, spoil: (logic: SimLogic, ui: UiWire) => void, why: RegExp, there: unknown[], presses: number][] = [
    ['no marker comes', (logic) => { logic.deaf.add('Navigate > Create Marker'); },
      /^Unknown: Logic was asked once for a marker in bar 1, and its Marker List doesn't show a new one\. No other marker was set\.$/, [], 1],
    ['the name does not come', (logic) => { logic.deaf.add('name marker'); },
      /^Bar 1 has a new marker, and it can't be seen that it is called "Dawn"\. No other marker was set\.$/, [[1, 'Marker 1']], 1],
    ['the second name is refused', (logic, ui) => {
      const { nameMarker } = ui;
      ui.nameMarker = async (seen, from, to) => {
        if (logic.markers.length > 1) throw new Error("The field that Navigate > Rename Marker opened takes no text. The name wasn't changed.");
        return nameMarker!(seen, from, to);
      };
    }, /^Bar 9 has a new marker, but it is still called "Marker 2", not "Lift": .* takes no text\. The name wasn't changed\. Set before that: bar 1 "Dawn"\. The same call again goes on from there: /, [[1, 'Dawn'], [9, 'Marker 2']], 2],
    ['somebody chooses another list', (logic, ui) => {
      const { markers } = ui;
      ui.markers = async (seen) => { if (logic.markers.length) logic.regions.front = 'Event'; return markers!(seen); };
    }, /^Unknown: .* doesn't show a new one: Logic's Marker List isn't in front\. No other marker was set\.$/, [[1, 'Marker 1']], 1],
    ['the menu item is grey', (logic) => { logic.grey.add('Navigate > Create Marker'); }, /Navigate > Create Marker is greyed out\. Nothing in the song was changed\.$/, [], 1],
  ];
  for (const [what, spoil, why, left, presses] of cases) {
    const { mark, there, pressed, window, hangUp } = await setUp(spoil);
    assert.match(await mark(PARTS), why, what);
    assert.deepEqual([there(), pressed.length, window().slice(0, 2)], [left, presses, [5, false]], what);
    await hangUp();
  }
});

test('nothing happens while Logic plays, while a question is open, or if a marker makes no sense', async () => {
  const { logic, mark, there, pressed, window, hangUp } = await setUp();
  for (const [markers, why] of [
    [[{ bar: 5, name: 'A' }, { bar: 5, name: 'B' }], /^There are two markers in bar 5\. Put them into one\./],
    [[{ bar: 5, name: ' ' }], /^The marker in bar 5 needs a name of 1 to 100 letters/],
    [Array.from({ length: 41 }, (_, i) => ({ bar: i + 1, name: 'A' })), /^These are 41 markers, and 40 are the most in one call\./],
  ] as [object[], RegExp][]) {
    const said = await mark(markers);
    assert.match(said, why);
    assert.match(said, / Nothing in the song was changed\.$/);
  }
  logic.play();
  await logic.clock.pass(500);
  assert.match(await mark(PARTS), /^The person is playing; wait .* Nothing in the song was changed\. The person was playing\.$/);
  logic.stop();
  await logic.clock.pass(1000);
  logic.openDialog('Do you want to save the changes?', ['Save', 'Cancel']);
  assert.match(await mark(PARTS), /^A dialog is open in Logic, .* Nothing in the song was changed\.$/);
  assert.deepEqual([there(), pressed, window()[1]], [[], [], false]);
  await hangUp();
});

test("a save writes them into the song's file", async () => {
  const { logic, mark, hangUp } = await setUp();
  const path = '/Music/Logic/Dawn.logicx';
  logic.songs.put(path, { song: { tempo: 90, beats: 3, unit: 4, markers: [{ at: 0, name: 'Dawn' }], tracks: 1 } });
  logic.songs.take(path);
  await logic.clock.pass(5000);
  assert.match(await mark([{ bar: 3, name: 'Trio' }]), /^Set 1 marker: bar 3 "Trio"\./);
  logic.songs.save();
  await logic.clock.pass(2000);
  assert.deepEqual(logic.songs.files.get(path)!.song!.markers, [{ at: 0, name: 'Dawn' }, { at: 2 * 3 * 960, name: 'Trio' }]);
  await hangUp();
});

test('while the person works in another program, no marker is left there without its name, and they can still be read', async () => {
  const { logic, mark, there, pressed, window, hangUp } = await setUp((logic) => { logic.markers = [{ at: 0, name: 'Dawn' }]; });
  logic.behind = true;
  assert.equal(await mark(PARTS), "Logic is in the background, and a new marker gets its name only while it is in front. It isn't brought there. Nothing in the song was changed.");
  assert.deepEqual([there(), pressed, window().slice(0, 2)], [[[1, 'Dawn']], [], [5, false]]);
  assert.equal(await mark(), '1 marker, by bar:\n  1  "Dawn"');
  assert.equal(await mark([PARTS[1]!]), 'No marker was set. There already: bar 1 "Dawn".');
  await hangUp();
});

test('in the real Logic it waits until somebody has tried it there', async () => {
  for (const [untried, there] of [['', false], ['markers', false], ['markers,read,playhead', true]] as const) {
    const { offered, hangUp } = await together('mcpl', undefined, undefined, await onTheMac(untried));
    assert.equal((await offered()).includes('logic_markers'), there, untried);
    await hangUp();
  }
});
