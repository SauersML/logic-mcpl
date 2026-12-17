import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Transport } from '../src/logic.js';
import { SimLogic } from '../src/sim/logic.js';
import { State } from '../src/state.js';
import type { Change } from '../src/state.js';
import { TrackList } from '../src/tracklist.js';

/** Logic's window, with the tracks a person works on, and what we know of them. */
function window(...tracks: string[]) {
  const logic = new SimLogic({ tracks });
  const state = new State(logic.clock);
  const desk: { transport: Transport } = { transport: { state: 'stopped' } };
  const list = new TrackList(logic.wires.ui, state, desk, logic.clock);
  const changes: Change[] = [];
  state.onChange((change) => changes.push(change));
  /** The levels come from the desk. Here each track is given its own. */
  const levels = (...db: number[]) => db.forEach((volumeDb, i) => state.heard('surface', { track: { number: i + 1, volumeDb } }));
  const known = () => state.session.tracks.map(({ number, name, volumeDb }) => `${number} ${name} ${volumeDb ?? '?'}`);
  return { logic, state, desk, list, changes, levels, known };
}

test('names, switches and the project come from the window, and learning them is no news', async () => {
  const { logic, state, list, changes } = window('Drums', 'Bass');
  logic.tracks[1]!.mute = true;
  assert.equal(await list.read(), undefined);
  assert.deepEqual(state.session, {
    project: 'Untitled',
    allTracksSeen: true,
    transport: {},
    tracks: [
      { number: 1, name: 'Drums', selected: true, armed: false, monitor: false, mute: false, solo: false },
      { number: 2, name: 'Bass', selected: false, armed: false, monitor: false, mute: true, solo: false },
    ],
  });
  assert.equal(changes.length, 0);
  logic.tracks[1]!.mute = false;
  await list.read();
  assert.deepEqual(changes.map(({ place, field, after }) => [place, field, after]), [[2, 'mute', false]]);
});

test('a saved project is called like its file, with or without a slash after it', async () => {
  for (const end of ['', '/']) {
    const { logic, state, list } = window('Drums');
    logic.front = { typing: false, project: `/Users/me/Music/Night Bus.logicx${end}`, title: 'Night Bus.logicx - Tracks', dialog: null };
    await list.read();
    assert.equal(state.session.project, 'Night Bus');
  }
});

test('without a file a song is called like its window, with or without an ending', async () => {
  for (const title of ['Untitled - Tracks', 'Untitled.logicx - Tracks']) {
    const { logic, state, list } = window('Drums');
    logic.front = { typing: false, project: null, title, dialog: null };
    await list.read();
    assert.equal(state.session.project, 'Untitled');
  }
});

test('a level stays with its track only if it is surely the same one', async () => {
  const { logic, list, levels, known } = window('Drums', 'Keys', 'Keys', 'Vocals');
  await list.read();
  levels(-1, -2, -3, -4);
  await list.read();
  assert.deepEqual(known(), ['1 Drums -1', '2 Keys -2', '3 Keys -3', '4 Vocals -4']);

  logic.tracks.splice(1, 1); // the first Keys goes, and the second takes its number
  await list.read();
  assert.deepEqual(known(), ['1 Drums -1', '2 Keys ?', '3 Vocals ?']);

  levels(-1, -2, -3);
  logic.tracks.reverse();
  await list.read();
  assert.deepEqual(known(), ['1 Vocals ?', '2 Keys -2', '3 Drums ?']);
});

test('one new name is a rename, unless a twin beside it may have moved up', async () => {
  const { logic, list, changes, levels, known } = window('Drums', 'Bass', 'Keys', 'Keys');
  await list.read();
  levels(-1, -2, -3, -4);
  changes.length = 0;
  logic.tracks[1]!.name = 'Low';
  await list.read();
  assert.deepEqual(known(), ['1 Drums -1', '2 Low -2', '3 Keys -3', '4 Keys -4']);
  assert.deepEqual([...changes], [{ place: 2, field: 'name', before: 'Bass', after: 'Low', ours: false }]);

  changes.length = 0;
  logic.tracks[3]!.name = 'Lead'; // or the first Keys went, and Lead came
  await list.read();
  assert.deepEqual(known(), ['1 Drums -1', '2 Low -2', '3 Keys ?', '4 Lead ?']);
  assert.deepEqual(changes.map(({ place, replaced }) => [place, replaced]), [[4, true]]);
});

test('closing and opening a stack moves nothing, but then not all tracks are seen', async () => {
  const { logic, state, list, changes, levels, known } = window('Keys', 'Strings', 'Violin', 'Cello', 'Keys');
  const ui = logic.wires.ui!;
  const read = ui.tracks.bind(ui);
  let closed = false;
  ui.tracks = async (seen) => {
    const { tracks, all } = await read(seen);
    return { tracks: tracks.filter(({ number }) => !closed || number < 3 || number > 4), all };
  };
  assert.equal(await list.read(), undefined);
  levels(-1, -2, -3, -4, -5);
  changes.length = 0;
  const everything = known();

  closed = true;
  assert.match((await list.read())!, /^Logic's window doesn't show these tracks: 3-4\. /);
  assert.equal(state.session.allTracksSeen, false);
  assert.deepEqual(known(), everything);
  closed = false;
  assert.equal(await list.read(), undefined);
  assert.equal(state.session.allTracksSeen, true);
  assert.deepEqual(known(), everything);
  assert.deepEqual(changes.filter(({ place }) => place !== 'song'), []);
});

test('a closed stack at the end hides tracks too, though no number is missing', async () => {
  const { logic, state, list, levels, known } = window('Keys', 'Strings', 'Violin');
  const ui = logic.wires.ui!;
  const read = ui.tracks.bind(ui);
  await list.read();
  levels(-1, -2, -3);
  const everything = known();
  ui.tracks = async (seen) => ({ ...await read(seen), tracks: (await read(seen)).tracks.slice(0, 2), shut: [2] });
  assert.match((await list.read())!, /^Logic's window doesn't show these tracks: 3 and on\. /);
  assert.equal(state.session.allTracksSeen, false);
  assert.deepEqual(known(), everything);
  ui.tracks = async (seen) => ({ ...await read(seen), shut: [2] }); // a closed stack in the middle leaves a gap, if anything
  assert.equal(await list.read(), undefined);
  assert.equal(state.session.allTracksSeen, true);
});

test('a list that may go on below the window is never called complete', async () => {
  const { logic, state, list, levels, known } = window('Keys', 'Strings', 'Violin');
  const ui = logic.wires.ui!;
  const read = ui.tracks.bind(ui);
  await list.read();
  levels(-1, -2, -3);
  const everything = known();
  ui.tracks = async (seen) => ({ ...await read(seen), tracks: (await read(seen)).tracks.slice(0, 2), more: true });
  assert.equal(await list.read(), "There may be tracks below the last one that Logic's window shows. Someone can scroll down to see.");
  assert.equal(state.session.allTracksSeen, false);
  assert.deepEqual(known(), everything);
});

test('a list that a tool has read counts the same, closed stacks too', async () => {
  const { logic, state, list } = window('Keys', 'Strings');
  const ui = logic.wires.ui!;
  const front = await ui.front();
  const seen = await ui.tracks(front);
  list.saw(front, seen, true);
  assert.equal(state.session.allTracksSeen, true);
  list.saw(front, { ...seen, shut: [2] }, true);
  assert.equal(state.session.allTracksSeen, false);
});

test('while someone types, or a dialog is open, or a take runs, the old list stays and says how old it is', async () => {
  const { logic, desk, list, known } = window('Drums', 'Bass');
  logic.front.typing = true;
  assert.equal(await list.read(), "Someone is typing in Logic, so the list of tracks hasn't been read yet.");
  const ui = logic.wires.ui!;
  const { front } = ui;
  ui.front = async () => ({});
  assert.equal(await list.read(), "It can't be seen whether someone is typing in Logic, so the list of tracks hasn't been read yet.");
  ui.front = async () => ({ silent: true });
  assert.equal(await list.read(), "Logic doesn't answer: it is busy, or it waits for a window of macOS, so the list of tracks hasn't been read yet.");
  ui.front = front;
  logic.front.typing = false;
  await list.read();
  await logic.clock.pass(40_000);

  logic.tracks.pop();
  logic.openDialog('Save the changes?');
  assert.equal(await list.read(), 'Logic shows a dialog, "Save the changes?", so the list of tracks is from 40 s ago.');
  logic.closeDialog();
  assert.deepEqual(known(), ['1 Drums ?', '2 Bass ?']);
  desk.transport.state = 'recording';
  assert.equal(await list.read(), undefined, 'a take is no reason to look away');
  assert.deepEqual(known(), ['1 Drums ?']);

  const { state } = window();
  const blind = new TrackList(undefined, state, desk, logic.clock);
  assert.match((await blind.read())!, /Accessibility isn't allowed.*windows can't be read, .*hasn't been read yet/);
});

test('a row that cannot be read is named, and the others are there', async () => {
  const { logic, state, list } = window('Drums', 'Bass', 'Keys');
  const { tracks } = logic.wires.ui!;
  logic.wires.ui!.tracks = async (seen) => { const read = await tracks(seen); return { ...read, tracks: read.tracks.filter(({ number }) => number !== 2), all: false, odd: [2] }; };
  assert.match((await list.read())!, /^Row 2 of Logic's list of tracks, counted from the top, can't be read: Logic words that track's header in a way we don't know\. What is said here is about the others\.$/);
  assert.deepEqual(state.session.tracks.map(({ number }) => number), [1, 3]);
  assert.equal(state.session.allTracksSeen, false);
});

test('half a list is kept as half a list', async () => {
  const { logic, state, list, known } = window('Drums', 'Bass', 'Keys');
  await list.read();
  logic.typingAfter = 2;
  assert.match((await list.read())!, /not be read to its end/);
  assert.equal(state.session.allTracksSeen, false);
  assert.deepEqual(known(), ['1 Drums ?', '2 Bass ?', '3 Keys ?']);

  logic.front.typing = false;
  logic.tracks.shift(); // everything has moved, so the part we can't see has too
  logic.typingAfter = 1;
  await list.read();
  assert.deepEqual(known(), ['1 Bass ?']);
});

test('another project starts from nothing, but the transport is still known', async () => {
  const { logic, state, desk, list, changes, levels, known } = window('Drums', 'Bass');
  logic.front.project = '/Songs/Night Bus.logicx';
  await list.read();
  levels(-1, -2);
  logic.front.title = 'Night Bus - Mixer';
  await list.read();
  assert.deepEqual(known(), ['1 Drums -1', '2 Bass -2'], 'another window of the same project');

  logic.front.project = '/Songs/Day Tram.logicx';
  await list.read();
  assert.equal(state.session.project, 'Day Tram');
  assert.deepEqual(known(), ['1 Drums ?', '2 Bass ?']);
  assert.deepEqual(state.session.transport, desk.transport);
  assert.equal(changes.length, 0);
});
