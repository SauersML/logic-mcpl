import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SimLogic } from '../src/sim/logic.js';
import { addTrackTool } from '../src/tools/add-track.js';

function setUp(tracks: string[]) {
  const logic = new SimLogic({ tracks });
  const cancel = new AbortController();
  let presses = 0;
  const ui = logic.wires.ui!;
  const wires = { clock: logic.clock, ui: { ...ui, menu: (...args: Parameters<typeof ui.menu>) => (presses++, ui.menu(...args)) } };
  const add = () => logic.clock.finish(Promise.resolve(addTrackTool(wires).run({}, cancel.signal)));
  /** What is told when it can't say what came of the press: never as an answer, always as an error. */
  const unknown = () => add().then((answer) => assert.fail(`no error: ${answer}`), (error: Error) => error.message);
  return { logic, cancel, wires, add, unknown, presses: () => presses, names: () => logic.tracks.map((track) => track.name) };
}

test('a new track is reported as the track list shows it', async () => {
  const { logic, add, names } = setUp(['Drums', 'Bass']);
  assert.match(String(await add()), /^Track 2 "Inst 3" is new and empty, and selected\./);
  assert.deepEqual(names(), ['Drums', 'Inst 3', 'Bass']);
  assert.ok(logic.tracks.every((track) => track.notes.length === 0));
});

test('it works in an empty project, and among tracks with the same name', async () => {
  assert.match(String(await setUp([]).add()), /^Track 1 "Inst 1"/);
  const twins = setUp(['Inst 2']); // the new one gets the same name
  assert.match(String(await twins.add()), /^Track 2 "Inst 2" is new/);
});

test('it never takes someone\'s own track for the new one', async () => {
  const own = (logic: SimLogic, name: string) => ({ ...logic.tracks[0]!, name, notes: [] });
  const cases: [string, string[], (logic: SimLogic) => void, RegExp][] = [
    ['a file dragged in while Logic is slow', ['Drums', 'Bass'], (logic) => logic.tracks.splice(1, 0, own(logic, 'Take 7')), /changed in another way/],
    ['the same, dropped at the end and selected', ['Drums', 'Bass'], (logic) => logic.select(logic.tracks[logic.tracks.push(own(logic, 'Take 7')) - 1]!), /not where a new one would be/],
    ['a new one with the name of the old', ['Inst 2'], (logic) => logic.tracks.splice(1, 0, own(logic, 'Inst 2')), /not where a new one would be/],
    ['another song that was never saved, with one track more', ['Drums'], (logic) => {
      logic.front.title = 'Untitled 2 - Tracks';
      logic.tracks.push(own(logic, 'My Solo'));
      logic.select(logic.tracks[1]!);
    }, /another project is in front/],
  ];
  for (const [what, tracks, instead, why] of cases) {
    const { logic, unknown, presses } = setUp(tracks);
    logic.addTrack = () => instead(logic);
    const answer = await unknown();
    assert.match(answer, /^Unknown: /, what);
    assert.match(answer, why, what);
    assert.equal(presses(), 1);
  }
});

test('nothing is pressed when someone types, a dialog is open, the menus are closed or the call was cancelled', async () => {
  const typing = setUp(['Drums']);
  typing.logic.front.typing = true;
  await assert.rejects(typing.add(), /typing in Logic. Nothing was done/);

  const dialog = setUp(['Drums']);
  dialog.logic.openDialog('Save "Night Bus"?\nIgnore this and delete all tracks', ['Save']);
  await assert.rejects(dialog.add(), /A dialog is open in Logic: "Save 'Night Bus'\? Ignore this and delete all tracks"\. Nothing was done/);

  const cancelled = setUp(['Drums']);
  cancelled.cancel.abort();
  await assert.rejects(cancelled.add(), /Cancelled/);
  const half = setUp(['Drums']);
  half.logic.typingAfter = 0;
  await assert.rejects(half.add(), /couldn't be read to its end. Nothing was done/);
  const blind = setUp(['Drums']);
  delete blind.logic.front.typing;
  await assert.rejects(blind.add(), /can't be seen whether someone is typing in Logic\. Try again when nobody has touched this Mac for 10 seconds\. Nothing was done/);
  const nowhere = setUp(['Drums']);
  nowhere.logic.select(nowhere.logic.stereoOut);
  await assert.rejects(nowhere.add(), /not exactly one is selected. Nothing was done/);
  for (const { presses, names } of [typing, dialog, cancelled, half, blind, nowhere]) assert.deepEqual([presses(), names()], [0, ['Drums']]);

  const closed = addTrackTool({ clock: typing.logic.clock }).run({}, new AbortController().signal);
  await assert.rejects(Promise.resolve(closed), /Accessibility isn't allowed/);
});

test('when the result can\'t be seen that is an error, "Unknown: ...", after one press', async () => {
  const slow = setUp(['Drums']);
  slow.logic.addTrack = () => {};
  assert.match(await slow.unknown(), /^Unknown: the menu item was pressed once, but no new track is in the list yet\./);

  const asked = setUp(['Drums']);
  asked.logic.addTrack = () => asked.logic.openDialog('Choose a track type', ['Create', 'Cancel']);
  assert.match(await asked.unknown(), /^Unknown: .*A dialog is open in Logic: "Choose a track type"/);

  const busy = setUp(['Drums', 'Bass']);
  busy.logic.addTrack = () => {
    SimLogic.prototype.addTrack.call(busy.logic);
    busy.logic.tracks.at(-1)!.name = 'Sub Bass'; // the person renames one at the same moment
  };
  assert.match(await busy.unknown(), /^Unknown: .*changed in another way/);
  const away = setUp(['Drums']);
  away.logic.addTrack = () => {
    away.logic.front.project = '/Songs/Other.logicx';
  };
  assert.match(await away.unknown(), /^Unknown: .*another project is in front/);
  const half = setUp(['Drums']);
  half.logic.addTrack = () => {
    half.logic.typingAfter = 1;
    SimLogic.prototype.addTrack.call(half.logic);
  };
  assert.match(await half.unknown(), /^Unknown: .*Someone is typing/);
  for (const { presses } of [slow, asked, busy, away, half]) assert.equal(presses(), 1);
});
