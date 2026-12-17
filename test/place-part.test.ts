import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { takeTrack } from '../src/midi-in.js';
import { readMidi } from '../src/midiread.js';
import type { SimLogic } from '../src/sim/logic.js';
import { keepIn } from '../src/tools/place-part.js';
import { together } from './together.js';

const PART = `time 4/4
5 | C3 E3 G3:110 . |
6 | (C3 E3 G3):70 _ _ _ |
5-6 pedal | down up |`;

const CUT = 'Cut, not pasted: the notes are only on Logic\'s clipboard and in the file "/Music/Logic/logic-mcpl parts/Piano bars 5-6.mid". '
  + 'Edit > Undo in Logic brings them back, step by step, onto the track where they came in.';
const MAYBE_CUT = 'It isn\'t clear where the notes are. Cut was chosen once: if they aren\'t on track 4 "GM Device 1" any more, where they came in, '
  + 'they are only on Logic\'s clipboard and in the file "/Music/Logic/logic-mcpl parts/Piano bars 5-6.mid", and Edit > Undo in Logic brings them back.';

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
  assert.equal(await write(), '6 notes, with pedal, are on track 2 "Piano", bars 5-6: one region, which opens in the Piano Roll. They were not played.'
    + '\n\nTrack 2 "Piano"\n  regions: "Melody" bars 1-4; "Piano" bars 5-6\n  not looked at: sound, effects, notes, lines');
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes']);
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  const { held } = logic.scores[1]!;
  assert.deepEqual(held!.notes.slice(0, 3), [{ at: 0, length: 960, pitch: 60, velocity: 90 }, { at: 960, length: 960, pitch: 64, velocity: 90 }, { at: 1920, length: 960, pitch: 67, velocity: 110 }]);
  assert.deepEqual(held!.controls.filter(({ bytes }) => bytes[1] === 64).map(({ at, bytes }) => [at, bytes[2]]).slice(0, 2), [[0, 127], [1920, 0]]);
  assert.equal(held!.aboutTheSong, false);
  assert.deepEqual(logic.imports.tempo, ['No'], 'Logic asks even about a file without a tempo');
  assert.ok(logic.clock.now() - began < 20_000);
  await hangUp();
});

test('of seven tracks with the same name, the one with the number gets the notes, and no track is left over', async () => {
  // The song of 16 Dec 2026, in which they stayed on a new track 9: that one shares its strip with track 1, so the desk had a strip too few.
  const song = ['GM Device 1', ...Array<string>(7).fill('Deluxe Classic')];
  const { write, hangUp, logic, names } = await studio(song);
  for (const [track, bar] of [[2, 5], [8, 1], [5, 9], [2, 9]] as const) {
    assert.match(await write({ track, name: 'Deluxe Classic', bar }), new RegExp(`^6 notes, with pedal, are on track ${track} "Deluxe Classic", bars ${bar}-${bar + 1}: `));
  }
  const on = (track: SimLogic['tracks'][number]) => logic.scores.filter((one) => one.on === track && one.held).map(({ bar }) => bar);
  assert.deepEqual([names(), logic.tracks.map(on)], [song, [[], [5, 9], [], [], [9], [], [], [1]]]);
  await hangUp();
});

test('an empty track that Logic has made for an earlier file isn\'t taken for the new one', async () => {
  const { write, hangUp, names, scores } = await studio(['Strings', 'Piano', 'GM Device 1']);
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6/);
  assert.deepEqual([names(), scores()], [['Strings', 'Piano', 'GM Device 1'], ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes']]);
  await hangUp();
});

test('nor is one with the same region on it, left from a try that stopped', async () => {
  const { write, hangUp, logic, names } = await studio(['Strings', 'Piano', 'GM Device 1'], (one) => {
    one.scores.push({ name: 'Piano', bar: 5, bars: 2, on: one.tracks[2]!, held: { name: 'Piano', notes: [{ at: 0, length: 960, pitch: 36, velocity: 1 }], controls: [], last: 960, aboutTheSong: false } });
  });
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6/);
  const on = (name: string) => logic.scores.filter((one) => one.on.name === name).map(({ held }) => held?.notes.length);
  assert.deepEqual([names(), on('Piano'), on('GM Device 1')], [['Strings', 'Piano', 'GM Device 1'], [undefined, 6], [1]]);
  await hangUp();
});

test('with a plug-in\'s window in front nothing is begun, because the Edit menu is another one then', async () => {
  const { write, ask, hangUp, logic, names } = await studio();
  logic.front.plugIn = true;
  for (const answer of [await write(), await ask('logic_write_part', { part: PART })]) {
    assert.equal(answer, "A plug-in's window is in front of the song, and then Logic's Edit menu has nothing for notes. Close it, or click on the song's window. Nothing was done.");
  }
  assert.deepEqual([names(), logic.scores.length, logic.imports.contents.size], [['Strings', 'Piano', 'Bass'], 1, 0]);
  delete logic.front.plugIn;
  assert.match(await write(), /^6 notes/);
  await hangUp();
});

test('while an editor is open nothing is cut, because that could be notes that a person has selected in it', async () => {
  const { write, ask, hangUp, logic, names, scores } = await studio();
  logic.pane('Editors', true);
  const why = 'An editor is open below the tracks, such as the Piano Roll. Edit > Cut could take what is selected in it. Close it first; logic_show can do that, with shown: false.';
  for (const answer of [await write(), await ask('logic_write_part', { part: PART })]) assert.equal(answer, `${why} Nothing was done.`);
  assert.deepEqual([names(), logic.scores.length, logic.imports.contents.size], [['Strings', 'Piano', 'Bass'], 1, 0]);
  logic.pane('Editors', false);
  const ui = logic.wires.ui!;
  const pressed: string[] = [];
  const menu = ui.menu.bind(ui);
  ui.menu = (path, seen) => { pressed.push(path.at(-1)!); if (path.includes('Import')) logic.pane('Editors', true); return menu(path, seen); };
  assert.equal(await write(), `${why} The notes are in the song, but on a new track, 4 "GM Device 1", where they are silent.`);
  assert.deepEqual([pressed, scores()], [['MIDI File…'], ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on GM Device 1, 6 notes']]);
  await hangUp();
});

/** Shows automation over the tracks, and notes every press on its switch. */
function lines(logic: SimLogic): boolean[] {
  const ui = logic.wires.ui!, pane = ui.pane!, pressed: boolean[] = [];
  logic.automation.shown = true;
  ui.pane = (seen, which, shown) => { if (which === 'Automation') pressed.push(shown); return pane(seen, which, shown); };
  return pressed;
}

test('automation steps aside while a part is written, and is there again afterwards', async () => {
  const { write, hangUp, logic, scores } = await studio();
  const pressed = lines(logic);
  assert.match(await write(), /^6 notes, .*They were not played\.\n\nTrack 2 "Piano".*\n  regions: "Melody" bars 1-4; "Piano" bars 5-6\n/s);
  assert.deepEqual([pressed, logic.automation.shown, scores().length], [[false, true], true, 2]);
  assert.match(await write(), /^Track 2 "Piano" has something in bars 5-6 already: .* Nothing was done\. .*onTop: true\. To put them in place of what is there, say which bars with replace\.$/);
  assert.deepEqual([pressed, logic.automation.shown], [[false, true, false, true], true]); // also when it is refused
  assert.match(await write({ name: undefined }), /needs its name too/);
  assert.equal(pressed.length, 4, 'nor for a call that is wrong in itself');
  await hangUp();
});

test('automation that cannot step aside, or cannot come back', async () => {
  const { write, hangUp, logic, scores } = await studio();
  const pressed = lines(logic), ui = logic.wires.ui!, { views, pane } = ui;
  ui.views = async () => ({}); // two switches look alike, or none is there
  assert.equal(await write(), "Automation is shown over the tracks, and then Logic doesn't tell what lies there. Nothing was done.");
  assert.deepEqual(pressed, []);
  ui.views = views;
  ui.pane = async () => 'pressed'; // and nothing comes of it
  assert.equal(await write(), "Automation is shown over the tracks, and then Logic doesn't tell what lies there. It was asked once to hide it, and it can't be seen that it did. No notes were written.");
  assert.equal(scores().length, 1);
  ui.pane = async (seen, which, shown) => (shown ? 'pressed' : pane!(seen, which, shown));
  assert.match(await write(), /^6 notes, .*\n\nAutomation was hidden for this, and may still be: Logic was asked once to show it, and it can't be seen that it did\. logic_show can show it again\.$/s);
  assert.deepEqual([logic.automation.shown, scores().length], [false, 2]);
  await hangUp();
});

test('while there may be tracks below the window nothing is begun, and if the new one lands there, the answer says so', async () => {
  const { write, ask, hangUp, logic, names } = await studio();
  delete logic.sight.fills; // nobody can tell which button keeps all tracks in sight
  const ui = logic.wires.ui!;
  const tracks = ui.tracks.bind(ui);
  let shows = 2;
  ui.tracks = async (seen) => {
    const list = await tracks(seen);
    return list.tracks.length > shows ? { ...list, tracks: list.tracks.slice(0, shows), more: true } : list;
  };
  for (const answer of [await write(), await ask('logic_write_part', { part: PART })]) {
    assert.match(answer, /^There may be tracks below the last one that Logic's window shows\. .* Someone has to scroll the tracks down to their end first\. Nothing was done\.$/);
  }
  assert.deepEqual([names(), logic.imports.contents.size], [['Strings', 'Piano', 'Bass'], 0]);
  shows = 3; // enough for the song, but not for the track that comes with the notes
  const regions = ui.regions!.bind(ui);
  ui.regions = async (seen, number) => (await regions(seen, number)).filter(({ track }) => track! <= shows);
  assert.match(await write(), /^There may be tracks below the last one that Logic's window shows now, and the notes are probably on one of them\. It isn't clear whether anything has changed in the song\.$/);
  await hangUp();
});

const ZOOMED = 'Vertical Auto Zoom was turned on, so that Logic keeps all tracks in sight. The button of that name above the tracks turns it off.';

/** So many tracks in a window as low as a real one was: eight have room, and of a ninth a little is in sight. Notes every press on the button. */
async function low(count: number, change: (logic: SimLogic) => void = () => {}) {
  const pressed: boolean[] = [], start = ['Strings', 'Piano', 'Bass', ...Array.from({ length: count - 3 }, (_, i) => `More ${i + 1}`)];
  const all = await studio(start, (logic) => {
    logic.sight.height = 916;
    const ui = logic.wires.ui!, pane = ui.pane!;
    ui.pane = (seen, which, shown) => { if (which === 'Vertical Auto Zoom') pressed.push(shown); return pane(seen, which, shown); };
    change(logic);
  });
  return { ...all, start, pressed };
}

test('the eighth part goes in, because Logic is made to keep all tracks in sight, and the answer says so once', async () => {
  const { write, ask, hangUp, names, pressed } = await low(7);
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6/);
  assert.deepEqual(pressed, [], 'eight have room, with the one that Logic makes for the notes');
  const said = await ask('logic_write_part', { part: PART, name: 'Eighth' });
  assert.match(said, /^6 notes, with pedal, are on track 2 "Eighth", bars 5-6/);
  assert.ok(said.endsWith(`\n\n${ZOOMED}`), said);
  assert.deepEqual([names().length, pressed], [8, [true]]);
  assert.doesNotMatch(await ask('logic_write_part', { part: PART, name: 'Ninth' }), /Vertical Auto Zoom/, 'it is on already');
  assert.deepEqual([names().length, pressed], [9, [true]]);
  await hangUp();
});

test('a press that can\'t be seen is told at the end, the notes are written all the same, and in that song it isn\'t pressed again', async () => {
  const dead: boolean[] = [];
  const { write, ask, hangUp, logic, names, pressed } = await low(8, (one) => {
    one.sight.height = Infinity; // there is room, only nobody knows
    const ui = one.wires.ui!, { pane } = ui;
    ui.pane = async (seen, which, shown) => {
      if (which !== 'Vertical Auto Zoom') return pane!(seen, which, shown);
      dead.push(shown);
      return 'unknown';
    };
  });
  const said = await write();
  assert.match(said, /^6 notes, with pedal, are on track 2 "Piano", bars 5-6/);
  assert.ok(said.endsWith("\n\nVertical Auto Zoom was pressed once, and it can't be seen whether it is on now. The button of that name above the tracks turns it on and off."), said);
  assert.deepEqual([names().length, dead, pressed, logic.sight.fills], [8, [true], [], false]);
  const next = await ask('logic_write_part', { part: PART, name: 'Ninth' });
  assert.match(next, /^6 notes, with pedal, are on track 2 "Ninth", bars 5-6/);
  assert.doesNotMatch(next, /Vertical Auto Zoom/);
  logic.front.title = 'Symphony - Tracks';
  await ask('logic_session');
  await ask('logic_write_part', { part: PART, name: 'Tenth' });
  assert.deepEqual([names().length, dead], [10, [true, true]], 'another song has a press of its own');
  await hangUp();
});

test('for a call that is taken back while the tracks are read, nothing is pressed', async () => {
  const { giveUp, hangUp, logic, names, scores, pressed } = await low(9), ui = logic.wires.ui!, { tracks } = ui;
  let begun!: () => void;
  const reading = new Promise<void>((resolve) => { begun = resolve; });
  ui.tracks = async (seen) => {
    begun();
    await new Promise<void>((resolve) => logic.clock.after(1000, resolve));
    return tracks(seen);
  };
  await giveUp('logic_write_part', { part: PART, track: 2, name: 'Piano' }, reading);
  assert.deepEqual([names().length, scores(), pressed], [9, ['Melody: bars 1-4 on Piano, no notes'], []]);
  await hangUp();
});

test('tracks that are out of sight already come into it first, below and above', async () => {
  const below = await low(9), above = await low(3, ({ sight }) => { Object.assign(sight, { height: 2 * sight.row + 1, from: sight.row }); });
  for (const { write, hangUp, names, start, pressed } of [below, above]) {
    const said = await write();
    assert.match(said, /^6 notes, with pedal, are on track 2 "Piano", bars 5-6/);
    assert.ok(said.endsWith(`\n\n${ZOOMED}`), said);
    assert.deepEqual([names(), pressed], [start, [true]]);
    await hangUp();
  }
});

test('where that button is not there, or a stack is closed, or an editor is open, nothing is pressed for it and nothing is written', async () => {
  const scroll = /^There may be tracks below the last one that Logic's window shows\. .* Someone has to scroll the tracks down to their end first\. Nothing was done\.$/;
  const cases: [(logic: SimLogic) => void, RegExp][] = [
    [(logic) => { delete logic.sight.fills; }, scroll],
    [(logic) => { const ui = logic.wires.ui!, { tracks } = ui; ui.tracks = async (seen) => ({ ...await tracks(seen), shut: [4] }); }, scroll],
    [(logic) => { logic.pane('Editors', true); }, /Nothing was done\.$/],
  ];
  for (const [change, why] of cases) {
    const { write, ask, hangUp, logic, names, start, pressed } = await low(9, change);
    for (const answer of [await write(), await ask('logic_write_part', { part: PART })]) assert.match(answer, why);
    assert.deepEqual([names(), logic.imports.contents.size, pressed], [start, 0, []]);
    await hangUp();
  }
});

test('if the tracks do not fit even then, nothing is written, and the answer says what is on now', async () => {
  const { write, hangUp, logic, names, start, pressed } = await low(9, ({ sight }) => { sight.least = sight.row; });
  const said = await write();
  assert.match(said, /^There may be tracks below the last one .* Someone has to scroll the tracks down to their end first\. Nothing was written\. Vertical Auto Zoom was turned on, /);
  assert.ok(said.endsWith(ZOOMED) && !said.includes('Nothing was done'), said);
  assert.deepEqual([names(), logic.imports.contents.size, pressed], [start, 0, [true]]);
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
  assert.match(await write({ track: 3, name: 'Bass', bar: 1 }), /^6 notes, with pedal, are on track 3 "Bass", bars 1-2: .*\n\nTrack 3 "Bass".*\n  regions: "Bass" bars 1-2\n/);
  assert.match(await write({ track: 3, name: 'Bass', bar: 33 }), /, bars 33-34: .*\n\n.*\n  regions: "Bass" bars 1-2; "Bass" bars 33-34\n/);
  assert.deepEqual(scores().slice(1), ['Bass: bars 1-2 on Bass, 6 notes', 'Bass: bars 33-34 on Bass, 6 notes']);
  await hangUp();
});

test('bars that are taken stay as they are, unless the agent says on top', async () => {
  const { write, hangUp, scores, logic } = await studio();
  assert.equal(await write({ bar: 4 }), 'Track 2 "Piano" has something in bars 4-5 already: "Melody", bars 1-4. Nothing was done. To add the notes on top of it, call again with onTop: true. To put them in place of what is there, say which bars with replace.');
  assert.equal(scores().length, 1);
  assert.equal(logic.imports.contents.size, 0);
  assert.match(await write({ bar: 4, onTop: true }), /bars 4-5: .* They lie on top of "Melody", bars 1-4, and both sound\.\n\n/);
  assert.deepEqual(scores(), ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 4-5 on Piano, 6 notes']);
  await hangUp();
});

test('on top only with the Drag mode Overlap, and beside other regions with any but Shuffle', async () => {
  const { write, hangUp, scores, logic } = await studio();
  const ui = logic.wires.ui!, { drag } = ui, before = scores();
  const no = (mode: string) => `The Drag mode above the tracks is "${mode}", and then Logic may change other regions by itself. Choose Overlap in the Drag menu above the tracks first. Nothing was done.`;
  for (const mode of ['No Overlap', 'X-Fade', 'Shuffle L', 'Shuffle R']) {
    logic.drag = mode;
    assert.equal(await write({ bar: 4, onTop: true }), no(mode));
    if (mode.startsWith('Shuffle')) assert.equal(await write(), no(mode));
  }
  ui.drag = async () => undefined;
  assert.match(await write({ bar: 4, onTop: true }), /^It can't be seen which Drag mode is set above the tracks, .* Nothing was done\.$/);
  assert.deepEqual([scores(), logic.imports.contents.size], [before, 0]);

  assert.match(await write(), /^6 notes, .* bars 5-6: /);
  ui.drag = drag;
  assert.match(await write({ track: 3, name: 'Bass' }), /^6 notes, .* on track 3 "Bass", bars 5-6: /, 'with Shuffle, where nothing lies on the track');
  for (const [mode, bar] of [['No Overlap', 9], ['X-Fade', 13]] as const) {
    logic.drag = mode;
    assert.match(await write({ bar }), new RegExp(`^6 notes, .* bars ${bar}-${bar + 1}: `));
  }
  delete ui.drag; // as on the Mac for now
  logic.drag = 'Overlap';
  assert.match(await write({ bar: 4, onTop: true }), /^6 notes, .* They lie on top of /);
  await hangUp();
});

test('without a track the notes get a new one', async () => {
  const { ask, hangUp, names, scores } = await studio();
  assert.match(await ask('logic_write_part', { part: PART }), /^6 notes, with pedal, are on track 2 "Inst 4", bars 5-6: .*\n\nTrack 2 "Inst 4".*\n  regions: "Inst 4" bars 5-6\n/);
  assert.deepEqual(names(), ['Strings', 'Inst 4', 'Piano', 'Bass']);
  assert.equal(scores()[1], 'Inst 4: bars 5-6 on Inst 4, 6 notes');
  await hangUp();
});

test('nothing is pressed without the right name, or without a name; what plays stands still for notes, and plays on', async () => {
  const { write, ask, hangUp, scores, logic } = await studio();
  assert.match(await write({ name: 'Violin' }), /^Track 2 is "Piano", not "Violin"\. Nothing was done\.$/);
  assert.equal(await write({ name: undefined }), 'Track 2 needs its name too, as a check. Nothing was done.');
  assert.equal(scores().length, 1);
  assert.equal(logic.imports.contents.size, 0);
  await ask('logic_transport', { action: 'play' });
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6[^]*\nFor this, playback stood still for \d+\.\d s\.$/);
  assert.deepEqual([logic.state, scores().length], ['playing', 2]);
  await hangUp();
});

test('with a list that breaks off, only who has done nothing yet hears "try again"', async () => {
  const { write, hangUp, scores, logic } = await studio();
  const ui = logic.wires.ui!, { tracks, menu } = ui;
  let cut = true;
  ui.tracks = async (seen) => ({ ...await tracks(seen), ...cut && { all: false } });
  assert.equal(await write(), "The track list couldn't be read to its end; try again in a moment. Nothing was done.");
  assert.deepEqual([scores().length, logic.imports.contents.size], [1, 0]);
  cut = false;
  ui.menu = (path, seen) => { if (path.at(-1) === 'MIDI File…') cut = true; return menu(path, seen); };
  assert.equal(await write(), "The track list couldn't be read to its end. It isn't clear whether anything has changed in the song. "
    + 'The person had track 1 "Strings" selected before this, and it couldn\'t be selected again: The track list couldn\'t be read to its end. Tell them, or select it with logic_set_track.');
  assert.equal(scores().length, 2, 'the notes are in the song by then');
  await hangUp();
});

test('a part is counted in the song\'s own time, unless it names another', async () => {
  const { ask, hangUp, logic } = await studio();
  assert.match(await ask('logic_new_song', { name: 'Sevens', time: '7/4' }), /7\/4/);
  assert.match(await ask('logic_write_part', { part: '1-2 | C3 . . . . . . D3 . . . . . . |' }), /^4 notes are on track \d+ .*, bars 1-2:/);
  const { bar, bars, held } = logic.scores.at(-1)!;
  assert.deepEqual([bar, bars, held!.notes.map(({ at }) => at)], [1, 2, [0, 3360, 6720, 10080]]);
  assert.match(await ask('logic_write_part', { part: '1 | C3 D3 E3 F3 |' }), /^line 1, bar 1: has 4 cells, which don't fit 7 beats\. .*\nThe part doesn't name its time, so it was counted in 7\/4\. .*\. Nothing was done\.$/);
  await hangUp();
});

test('a song in another metre is told apart by where the region ends', async () => {
  const { write, hangUp } = await studio();
  assert.match(await write({ part: 'time 3/4\n9-12 | C3 E3 G3 |' }), /^They should end where bar 13 begins\. Perhaps the song is in another time signature than the notes\. The notes are in the song: on track 2, bars 9-11\. Edit > Undo in Logic takes them back\.$/);
  await hangUp();
});

test('what Logic has left of another region is never called ours', async () => {
  const cut = (logic: SimLogic) => {
    const ui = logic.wires.ui!, { menu } = ui;
    ui.menu = (path, seen) => { if (path.at(-1) === 'Paste') logic.drag = 'No Overlap'; return menu(path, seen); };
  };
  const CHANGED = 'Logic has changed what was there before: "Melody", bars 1-4. ';
  for (const name of ['Piano', 'Melody']) { // the second: both are called the same
    const { write, hangUp, scores } = await studio(['Strings', name, 'Bass'], cut);
    assert.equal(await write({ name, bar: 3, onTop: true }), `${CHANGED}The notes are in the song: on track 2, bars 3-4. Edit > Undo in Logic takes them back. New or different, too, but not your notes: "Melody" on track 2, bars 1-2.`);
    assert.deepEqual(scores(), [`Melody: bars 1-2 on ${name}, no notes`, `${name}: bars 3-4 on ${name}, 6 notes`]);
    await hangUp();
  }
  const { write, hangUp, logic } = await studio(undefined, cut);
  const ui = logic.wires.ui!, { regions } = ui;
  ui.regions = async (...asked) => (await regions!(...asked)).map((one) => (one.track === 2 && one.name === 'Piano' ? { ...one, name: 'Take' } : one)); // not the name that we gave it
  assert.equal(await write({ bar: 3, onTop: true }), `${CHANGED}New or different now: "Melody" on track 2, bars 1-2; "Take" on track 2, bars 3-4. It can't be told which of them has your notes, so look before you delete any. Edit > Undo in Logic takes the notes back.`);
  await hangUp();
});

test('bars of rest at the end belong to the part', async () => {
  const { write, hangUp, scores } = await studio();
  assert.match(await write({ part: '9 | . C3 |\n10-12 | . |' }), /^1 note is on track 2 "Piano", bars 9-12: /);
  assert.equal(scores()[1], 'Piano: bars 9-12 on Piano, 1 notes');
  await hangUp();
});

test('a question we don\'t know stays open, and the answer has its words', async () => {
  const { write, hangUp, logic, scores } = await studio();
  logic.imports.asksAbout = ['logic-mcpl part.mid'];
  assert.match(await write(), /^A dialog is open in Logic, and only the person can answer it: "Change Project Sample Rate\?"\. It isn't clear whether anything has changed in the song\. The person had track 1 "Strings" selected before this, and it couldn't be selected again while the dialog is open\. Tell them, or select it with logic_set_track\. The playhead was at 1 1 1 1 before this, and it couldn't be put back: A dialog is open in Logic, and only the person can answer it: "Change Project Sample Rate\?"\.$/);
  assert.deepEqual([logic.imports.tempo, scores().length], [[], 1]);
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

test('if the playhead doesn\'t go where it should, nothing comes into the song', async () => {
  const { write, hangUp, logic, names, scores } = await studio(undefined, (one) => { one.wires.ui!.playhead = async () => 'unknown'; });
  assert.match(await write(), /^The notes would go to the playhead, and that is at .*, not at the beginning of bar 5\. Nothing has changed in the song\.$/);
  assert.deepEqual([names().length, scores().length, logic.front.dialog], [3, 1, null]);
  await hangUp();
});

const still = (one: SimLogic) => { delete one.wires.ui!.playhead; };

test('where nothing can move the playhead, a part for a later bar begins at bar 1 with silence, and sounds where it should', async () => {
  /** What the bass has afterwards, in ticks of the song, and the region that has it. */
  const played = async (change: ((logic: SimLogic) => void) | undefined, args: object) => {
    const { write, hangUp, logic, files } = await studio(undefined, change);
    files.set('/one.mid', midiFile(960, [[[0, 0xff, 0x03, 3, ...chars('One')], [960, 0x90, 48, 70], [0, 0xb0, 1, 40], [0, 0xe0, 110, 64], [480, 0x80, 48, 0]]]));
    const said = await write({ track: 3, name: 'Bass', ...args });
    const [{ notes, controls }, { name, bar, bars }] = [logic.tracks[2]!, logic.scores.at(-1)!];
    await hangUp();
    return { said, sounds: { notes, controls }, lies: `${name} ${bar}-${bar + bars - 1}` };
  };
  const SILENCE = " The region begins at bar 1, with silence before the notes, because nothing here can move Logic's playhead yet.";
  for (const [args, where, there, here] of [
    [{}, 'bars 5-6', 'Bass 5-6', 'Bass 1-6'],
    [{ bar: 9 }, 'bars 9-10', 'Bass 9-10', 'Bass 1-10'],
    [{ from: '/one.mid', part: 'One', bar: 3 }, 'bar 3', 'One 3-3', 'One 1-3'],
  ] as const) {
    const [free, held] = [await played(undefined, args), await played(still, args)];
    assert.ok(free.sounds.notes.length && free.sounds.controls.length, free.said);
    if ('from' in args) assert.ok(free.sounds.controls.some(({ bytes }) => bytes[0] === 0xe0), 'a bend with 110 in it is no silent mark of ours');
    assert.deepEqual(held.sounds, free.sounds, where);
    assert.deepEqual([free.lies, held.lies], [there, here]);
    assert.ok(held.said.includes(` track 3 "Bass", ${where}: one region, `) && held.said.split('\n')[0]!.includes(SILENCE), held.said);
    assert.ok(!free.said.includes(SILENCE));
  }
  assert.ok(!(await played(still, { bar: 1 })).said.includes(SILENCE));
});

test('but it never covers what lies before those bars, not even on top', async () => {
  const { write, hangUp, logic, scores } = await studio(undefined, still);
  for (const args of [{}, { onTop: true }]) {
    assert.equal(await write(args), 'Track 2 "Piano" has something before bars 5-6: "Melody", bars 1-4. Nothing here can move Logic\'s playhead yet, so the new region would begin at bar 1 and cover that. Nothing was done. '
      + 'Put the notes onto another track, or write everything for this track as one part onto a new one.');
  }
  assert.deepEqual([scores().length, logic.imports.contents.size], [1, 0]);
  await hangUp();
});

/** Edit > Move > To Focused Track is there, and all that is chosen in the menu bar is written down. */
async function focused(change?: (logic: SimLogic) => void) {
  const all = await studio(undefined, change), { logic } = all, ui = logic.wires.ui!, { menu } = ui, chosen: string[] = [];
  ui.menu = (path, seen) => { chosen.push(path.at(-1)!); return menu(path, seen); };
  ui.toFocused = (seen) => { chosen.push('To Focused Track'); return logic.toFocused(seen); };
  return { ...all, ui, chosen, whole: async () => (await all.raw('logic_write_part', { part: PART, track: 2, name: 'Piano' })).content[0]!.text! };
}
const THERE = ['Melody: bars 1-4 on Piano, no notes', 'Piano: bars 5-6 on Piano, 6 notes'];

test('where Logic can move the region to the selected track, nothing is cut or pasted, and the clipboard stays as it was', async () => {
  const { whole, hangUp, logic, names, scores, chosen } = await focused();
  const said = await whole();
  assert.match(said, /^6 notes, with pedal, are on track 2 "Piano", bars 5-6: one region, /);
  assert.doesNotMatch(said, /copied something/);
  assert.deepEqual([names(), scores(), logic.selected.name], [['Strings', 'Piano', 'Bass'], THERE, 'Strings']);
  assert.deepEqual(chosen.filter((one) => /Cut|Paste|Focused/.test(one)), ['To Focused Track']);
  await hangUp();
});

test('if that can\'t be done, nothing is cut instead: the notes stay where they came in, and the answer says why', async () => {
  const ways: [string, (ui: NonNullable<SimLogic['wires']['ui']>, logic: SimLogic) => void][] = [
    ['The menu item Edit > Move > To Focused Track is greyed out', (ui) => { ui.toFocused = async () => { throw new Error('The menu item Edit > Move > To Focused Track is greyed out. Nothing was pressed.'); }; }],
    ['other regions than ours are selected, or another track', (ui, logic) => { // the track goes along with the region
      const { repick } = ui;
      ui.repick = async (seen, regions) => { const said = await repick!(seen, regions); logic.select(logic.tracks[regions[0]!.track! - 1]!); return said; };
    }],
  ];
  for (const [why, spoil] of ways) {
    const { whole, hangUp, logic, names, scores, chosen, ui } = await focused();
    spoil(ui, logic);
    const said = await whole();
    assert.ok(said.startsWith(`${why}. The notes are in the song, but on a new track, 4 "GM Device 1", where they are silent.`), said);
    assert.doesNotMatch(said, /copied something/, why);
    assert.deepEqual([names().length, scores()[1]], [4, 'Piano: bars 5-6 on GM Device 1, 6 notes'], why);
    assert.deepEqual(chosen.filter((one) => /^(?:Cut|Paste)$/.test(one)), [], why);
    await hangUp();
  }
});

test('without a way to select one region it is Cut and Paste, as before', async () => {
  const { whole, hangUp, names, scores, chosen, ui } = await focused();
  delete ui.repick;
  assert.match(await whole(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6: one region, [^]* they have to copy it again\.$/);
  assert.deepEqual([names(), scores()], [['Strings', 'Piano', 'Bass'], THERE]);
  assert.deepEqual(chosen.filter((one) => /Cut|Paste|Focused/.test(one)), ['Cut', 'Paste']);
  await hangUp();
});

test('chosen once and nothing seen: no second try, no Cut, and the answer says where the notes may be', async () => {
  const { write, hangUp, names, scores, chosen, ui } = await focused();
  let times = 0;
  ui.toFocused = async () => { times++; return 'unknown'; };
  assert.equal(await write(), 'the notes can\'t be seen on their track. It isn\'t clear where the notes are. Edit > Move > To Focused Track was chosen once: they are on track 2 "Piano", '
    + 'or still on track 4 "GM Device 1", where they came in. Edit > Undo in Logic takes them back.');
  assert.deepEqual([times, chosen.includes('Cut'), names().length, scores()[1]], [1, false, 4, 'Piano: bars 5-6 on GM Device 1, 6 notes']);
  await hangUp();
});

test('when the notes are cut and can\'t be pasted, the answer says where they are', async () => {
  const { write, hangUp, logic, names } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === 'Paste') throw new Error('The menu item Edit > Paste is greyed out. Nothing was pressed.');
    return menu(path, seen);
  };
  assert.equal(await write(), 'The menu item Edit > Paste is greyed out. ' + CUT);
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  await hangUp();
});

test('after Cut nothing is pasted unless the right track is selected', async () => {
  const { write, hangUp, logic, names, scores } = await studio();
  const { menu, tracks } = logic.wires.ui!;
  let pasted = false;
  let gone = false;
  logic.wires.ui!.menu = async (path, seen) => {
    pasted ||= path.at(-1) === 'Paste';
    gone ||= path.at(-1) === 'Delete Track';
    return menu(path, seen);
  };
  // Someone clicks on the bass whenever we have selected the piano.
  logic.wires.ui!.tracks = async (seen) => {
    if (gone && logic.tracks.length === 3) logic.select(logic.tracks[2]!);
    return tracks(seen);
  };
  assert.match(await write(), new RegExp(`^.*\\. Selected now: track 3 "Bass"\\. ${CUT.replace(/[/()+.>]/g, '\\$&')} The person has selected track 3 "Bass" meanwhile, and that stays\\.$`));
  assert.equal(pasted, false);
  assert.deepEqual([names().length, scores().length], [3, 1]);
  await hangUp();
});

/** Somebody does this at the very moment we choose that menu item, right before Logic acts on it. */
function atThatMoment(logic: SimLogic, item: string, does: () => void): string[] {
  const { menu } = logic.wires.ui!, chosen: string[] = [];
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === item) does();
    chosen.push(path.at(-1)!);
    return menu(path, seen);
  };
  return chosen;
}

test('somebody who plays the song meanwhile hears it to their end: the notes wait, and land where they belong', async () => {
  // As on 16 Dec 2026: they pressed play between our Cut and our Paste, and the notes stayed on the clipboard.
  for (const bar of [1, 5]) {
    for (let wait = 100; wait <= 4500; wait += 400) {
      const { write, hangUp, logic, names, scores } = await studio(), { clock } = logic;
      let [stops, pasted] = [0, 0];
      atThatMoment(logic, 'Cut', () => {
        clock.after(wait, () => logic.play());
        clock.after(wait + 15_000, () => { logic.stop(); stops = clock.now(); });
      });
      atThatMoment(logic, 'Paste', () => { pasted = clock.now(); });
      assert.match(await write({ bar, track: 1, name: 'Strings' }), new RegExp(`^6 notes, with pedal, are on track 1 "Strings", bars ${bar}-${bar + 1}: `), `${wait} ms`);
      assert.deepEqual([names(), scores()[1]], [['Strings', 'Piano', 'Bass'], `Strings: bars ${bar}-${bar + 1} on Strings, 6 notes`]);
      assert.ok(pasted > stops || pasted < stops - 14_000, `pasted while it played, ${wait} ms`); // Logic shows it a moment after they have pressed
      await hangUp();
    }
  }
});

test('nor are the notes left behind if somebody plays only for a moment, while the playhead is on its way', async () => {
  const { write, hangUp, logic, scores } = await studio(), { clock } = logic, { playhead } = logic.wires.ui!;
  let cut = false, theirs = NaN;
  const times: number[] = [];
  atThatMoment(logic, 'Cut', () => {
    cut = true;
    clock.after(100, () => logic.play()); // so that the playhead has to be put back
    clock.after(3000, () => logic.stop());
  });
  logic.wires.ui!.playhead = async (...place) => {
    const said = await playhead!(...place);
    if (cut && times.push(clock.now()) === 1) {
      clock.after(50, () => logic.play());
      clock.after(380, () => { logic.stop(); theirs = logic.position; });
    }
    return said;
  };
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6: /);
  assert.deepEqual([times.length, scores()[1]], [3, 'Piano: bars 5-6 on Piano, 6 notes'], 'twice for the notes, and once back');
  assert.ok(Math.abs(logic.position - theirs) < 2, `it is at ${logic.position}, and they had stopped it at ${theirs}`);
  await hangUp();
});

test('while somebody plays the song nothing is cut', async () => {
  const { write, hangUp, logic, names, scores } = await studio(), { clock } = logic, { regions } = logic.wires.ui!;
  let [stops, cut] = [0, 0];
  logic.wires.ui!.regions = async (seen, track) => {
    if (logic.tracks.length === 4 && !stops) {
      stops = clock.now() + 15_000;
      logic.play();
      clock.after(15_000, () => logic.stop());
      throw new Error('Logic is busy');
    }
    return regions!(seen, track);
  };
  atThatMoment(logic, 'Cut', () => { cut = clock.now(); });
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano", bars 5-6: /);
  assert.ok(cut > stops);
  assert.deepEqual([names().length, scores().length], [3, 2]);
  await hangUp();
});

test('a song that is played on and on isn\'t stopped, and after five minutes the answer says where the notes are', async () => {
  // Before anybody has seen that the notes are cut, and after that.
  for (const [item, where] of [['Cut', MAYBE_CUT], ['Delete Track', CUT.slice(0, -1)]] as const) {
    const { write, hangUp, logic, names } = await studio();
    const chosen = atThatMoment(logic, item, () => logic.clock.after(100, () => logic.play()));
    const said = await write();
    assert.match(said, /^Somebody has been playing the song for 5 minutes, and the notes can't go on to their track before it stops\. /, item);
    assert.ok(said.includes(where), said);
    assert.deepEqual([names().length >= 3, chosen.includes('Paste'), logic.state], [true, false, 'playing'], item);
    await hangUp();
  }
});

test('if anything about the tracks is different once the notes are cut, no track is deleted, and it says where the empty one is', async () => {
  const LIST = "the track list isn't as it was when the notes came in";
  const cases: [string, (logic: SimLogic) => void, string, string, string[]][] = [
    ['someone moves a track', ({ tracks }) => { tracks.splice(2, 2, tracks[3]!, tracks[2]!); }, LIST, 'is track 3', ['Strings', 'Piano', 'GM Device 1', 'Bass']],
    ['someone selects another empty one', (logic) => logic.select(logic.tracks[2]!), "it isn't the one selected track", 'is track 4', ['Strings', 'Piano', 'Bass', 'GM Device 1']],
    ['another empty one stands at its number, and is selected', (logic) => { logic.select(logic.tracks[2]!); logic.addTrack(); logic.selected.name = 'Mine'; }, LIST, 'is track 5', ['Strings', 'Piano', 'Bass', 'Mine', 'GM Device 1']],
    ['the one at its number has another name', ({ tracks }) => { tracks[3]!.name = 'Mine'; }, LIST, 'came in as track 4', ['Strings', 'Piano', 'Bass', 'Mine']],
  ];
  for (const [what, does, why, where, there] of cases) {
    const theirs = { 'someone selects another empty one': '3 "Bass"', 'another empty one stands at its number, and is selected': '4 "Mine"' }[what];
    const stays = theirs ? ` The person has selected track ${theirs} meanwhile, and that stays.` : '';
    for (const at of [1, 2]) { // when we look whether they are cut, and right before the press
      const { write, hangUp, logic, names, scores } = await studio();
      const chosen = atThatMoment(logic, 'Cut', () => {}), { tracks } = logic.wires.ui!;
      let looks = 0;
      logic.wires.ui!.tracks = async (seen) => {
        if (chosen.includes('Cut') && !logic.tracks.some(({ notes }) => notes.length) && ++looks === at) does(logic);
        return tracks(seen);
      };
      assert.equal(await write(), `The empty track was left alone, because ${why}. ${CUT.slice(0, -1)}. Nothing was deleted: the empty track ${where} "GM Device 1".${stays}`, `${what}, ${at}`);
      assert.deepEqual([names(), scores().length, chosen.filter((item) => /Delete Track|Undo|Paste/.test(item))], [there, 1, []], `${what}, ${at}`);
      await hangUp();
    }
  }
});

test('if the list breaks off right before the press, no track is deleted, and it says only how the empty one came in', async () => {
  const { write, hangUp, logic, names, scores } = await studio();
  const chosen = atThatMoment(logic, 'Cut', () => {}), { tracks } = logic.wires.ui!;
  let looks = 0;
  logic.wires.ui!.tracks = async (seen) => {
    const list = await tracks(seen);
    return chosen.includes('Cut') && !logic.tracks.some(({ notes }) => notes.length) && ++looks === 2 ? { ...list, all: false } : list;
  };
  assert.equal(await write(), `The empty track was left alone, because the track list can't be read to its end. ${CUT.slice(0, -1)}. Nothing was deleted: the empty track came in as track 4 "GM Device 1".`);
  assert.deepEqual([names(), scores().length, chosen.includes('Delete Track')], [['Strings', 'Piano', 'Bass', 'GM Device 1'], 1, false]);
  await hangUp();
});

const MEANT = 'Track 4 "GM Device 1" was meant to go, the empty one that Logic had made for the notes, but track 3 "Bass" went: somebody must have selected it at that very moment. ';

test('if another track goes in its place, that one is brought back at once, and stays the person\'s', async () => {
  const { write, hangUp, logic, names, scores, ask } = await studio();
  const chosen = atThatMoment(logic, 'Delete Track', () => logic.select(logic.tracks[2]!));
  assert.equal(await write(), `${MEANT}Edit > Undo Delete Track has brought it back, and all tracks and regions are as they were. ${CUT} The empty track, "GM Device 1", is still in the list. The person has selected track 3 "Bass" meanwhile, and that stays.`);
  assert.deepEqual([names(), scores()], [['Strings', 'Piano', 'Bass', 'GM Device 1'], ['Melody: bars 1-4 on Piano, no notes']]);
  assert.deepEqual(chosen.filter((item) => /Delete|Undo|Paste/.test(item)), ['Delete Track', 'Undo Delete Track']);
  assert.match(await ask('logic_remove_track', { track: 3, name: 'Bass' }), / stays\. /);
  assert.equal(names().length, 4);
  await hangUp();
});

test('if Logic\'s last step is another one by then, nothing is undone, and the person has to hear of it', async () => {
  const { write, hangUp, logic, names } = await studio();
  const chosen = atThatMoment(logic, 'Delete Track', () => { logic.select(logic.tracks[2]!); logic.vague = true; });
  assert.equal(await write(), `${MEANT}It isn't back: Logic has no menu item Edit > Undo Delete Track. Tell the person right away: Edit > Undo in Logic brings it back. ${CUT} The empty track, "GM Device 1", is still in the list.`);
  assert.deepEqual([names(), chosen.includes('Paste')], [['Strings', 'Piano', 'GM Device 1'], false]);
  await hangUp();
});

test('for a track with something on it Logic asks first, and nobody here says yes', async () => {
  const { write, hangUp, logic, names, scores } = await studio();
  atThatMoment(logic, 'Delete Track', () => logic.select(logic.tracks[1]!));
  assert.match(await write(), /^A dialog is open in Logic, and only the person can answer it: "Delete Track and Regions\?.*If Logic asks whether a track and its regions should go, that is another track, and Cancel keeps it\. The person had track 1 "Strings" selected before this, and it couldn't be selected again while the dialog is open\. Tell them, or select it with logic_set_track\. The playhead was at 1 1 1 1 before this, and it couldn't be put back: Logic doesn't say now what it does\. A window of its own may be open\.$/s);
  assert.deepEqual([names(), scores().length, logic.front.dialog === null], [['Strings', 'Piano', 'Bass', 'GM Device 1'], 1, false]);
  await hangUp();
});

test('someone who moves a region meanwhile stops us, and is told where the notes are', async () => {
  const { write, hangUp, logic } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === 'Cut') logic.scores[0]!.bar = 9;
    return menu(path, seen);
  };
  assert.equal(await write(), `the notes are still where they came in, or something else has changed. ${MAYBE_CUT}`);
  await hangUp();
});

test('a window that stands beside our folder, or far below it, gets there by the folder above both', async () => {
  for (const [folder, ...offers] of [
    ['/Music/Logic/other stems'],
    ['/Music/Logic/songs/of/mine'],
    ['/Music/Logic/logic-mcpl parts/deep'],
    ['/Music/Logic/other stems', '/Users/someone/Logic'], // two are called Logic, so the way goes one higher
  ] as const) {
    const { write, hangUp, logic, scores } = await studio(undefined, (logic) => { Object.assign(logic.imports, { folder, offers }); });
    assert.match(await write(), /^6 notes/, folder);
    assert.deepEqual([logic.imports.folder, scores().length], ['/Music/Logic/logic-mcpl parts', 2], folder);
    await hangUp();
  }
});

test('if macOS doesn\'t show its window for files, that is said, and nothing has changed', async () => {
  const { write, hangUp, logic, names, scores } = await studio();
  logic.withoutPanels = true;
  assert.match(await write(), /^macOS doesn't show its window for choosing a file, and Logic waits for it: Logic hasn't answered for 4\d s\. Nothing has changed in the song\. The window may still come, /);
  assert.deepEqual([names().length, scores().length], [3, 1]);
  await hangUp();
});

test('a window that stands elsewhere is closed again, and the song is as it was', async () => {
  const { write, hangUp, logic, names, scores } = await studio(undefined, (logic) => { logic.imports.folder = '/Users/someone/Desktop'; });
  assert.equal(await write(), 'The file can\'t be chosen in Logic\'s import window: The window doesn\'t show the folder "logic-mcpl parts". The window is closed again. Nothing has changed in the song.');
  assert.equal(logic.front.dialog, null);
  assert.deepEqual([names().length, scores().length], [3, 1]);
  await hangUp();
});

test('a second part goes in too, though the window never shows a file that came after its first look', async () => {
  const { write, hangUp, logic, scores } = await studio();
  assert.match(await write(), /^6 notes, with pedal, are on track 2 "Piano"/);
  assert.match(await write({ part: 'time 4/4\n7 | C3:90 . . . |', track: 3, name: 'Bass' }), /^1 note is on track 3 "Bass"/);
  assert.deepEqual(scores().slice(1), ['Piano: bars 5-6 on Piano, 6 notes', 'Bass: bars 7-7 on Bass, 1 notes']);
  assert.deepEqual(logic.imports.look(), ['Piano bars 5-6.mid', 'logic-mcpl part.mid'], 'the second file was never in sight');
  assert.ok(logic.imports.contents.has('/Music/Logic/logic-mcpl parts/Bass bar 7.mid'), 'but it is kept');
  await hangUp();
});

test('where even the first comes too late, only the whole path leads there', async () => {
  const late = (takesPaths: boolean) => studio(undefined, ({ imports }) => {
    Object.assign(imports, { takesPaths, stale: ['audio', 'midi'], folder: '/Music/Logic/logic-mcpl parts', disk: { '/Music/Logic/logic-mcpl parts': ['old.mid'] } });
    imports.look();
  });
  const without = await late(false);
  assert.equal(await without.write(), 'The file can\'t be chosen in Logic\'s import window: The window shows no "logic-mcpl part.mid". It never shows a file that is newer than its first look at a folder, until Logic is started again. The window is closed again. Nothing has changed in the song.');
  await without.hangUp();
  const by = await late(true);
  assert.match(await by.write(), /^6 notes, with pedal, are on track 2 "Piano"/);
  await by.hangUp();
});

test('each part has a file of its own that stays, and one that is written over for Logic', async () => {
  const folder = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-parts-')), 'ours'), keep = keepIn(folder);
  const read = async (path: string) => (await readFile(path)).toString();
  const [one, two] = [await keep('Kick bars 1-8', Buffer.from('a long one')), await keep('Kick bars 1-8', Buffer.from('short'))];
  assert.deepEqual([one.file, two.file].map((path) => basename(path)), ['Kick bars 1-8.mid', 'Kick bars 1-8 (2).mid']);
  assert.deepEqual([one.hand, two.hand], [join(folder, 'logic-mcpl part.mid'), join(folder, 'logic-mcpl part.mid')]);
  assert.deepEqual([await read(one.file), await read(two.file), await read(two.hand)], ['a long one', 'short', 'short']);
  // A link of that name leads to a file that isn't ours.
  const linked = join(folder, 'linked'), theirs = join(folder, 'theirs.mid');
  await mkdir(linked);
  await writeFile(theirs, 'a waltz');
  await symlink(theirs, join(linked, 'logic-mcpl part.mid'));
  await assert.rejects(keepIn(linked)('Kick', Buffer.from('short')), { code: 'ELOOP' });
  assert.equal(await read(theirs), 'a waltz');
});

test('notes from a file come as they are, and its tempo and markers stay behind', async () => {
  const { write, ask, hangUp, logic, files, scores } = await studio();
  files.set('/Users/someone/waltz.mid', midiFile(480, [
    [[0, 0xff, 0x03, 4, ...chars('Song')], [0, 0xff, 0x58, 4, 4, 2, 24, 8], [0, 0xff, 0x51, 3, 13, 14, 246], [0, 0xff, 0x06, 2, ...chars('In')]],
    [[0, 0xff, 0x03, 5, ...chars('Cello')], [0, 0xc4, 42], [0, 0xb4, 11, 22], [1920 * 8 + 100, 0x94, 40, 70], [60, 0xe4, 5, 70], [0, 0xb4, 11, 50], [1800, 0x94, 40, 0], [0, 0xb4, 64, 127]],
    [[0, 0xff, 0x03, 5, ...chars('Flute')], [0, 0x95, 80, 70], [480, 80, 0]], // the second one without its kind again
  ]));
  assert.equal(await write({ from: '/Users/someone/waltz.mid', part: 'cello', track: 3, name: 'Bass' }), '1 note, with expression, bend and pedal, is on track 3 "Bass", bars 9-10: one region, "cello", which opens in the Piano Roll. '
    + 'They were not played. The pedal was still down at the end, so it is lifted there. 1 event that would choose a sound or talk to a device stayed behind.\n\nTrack 3 "Bass"\n  regions: "cello" bars 9-10\n  not looked at: sound, effects, notes, lines');
  const { held } = logic.scores.at(-1)!;
  assert.deepEqual(held!.notes, [{ at: 200, length: 3720, pitch: 40, velocity: 70 }]); // twice the ticks, because Logic has 960
  assert.deepEqual(held!.controls, [
    { at: 0, bytes: [0xb0, 11, 22] }, // set long before, and still true
    { at: 320, bytes: [0xe0, 5, 70] }, { at: 320, bytes: [0xb0, 11, 50] }, { at: 3920, bytes: [0xb0, 64, 127] }, { at: 7679, bytes: [0xb0, 64, 0] }, // still in bar 10
  ]);
  assert.equal(held!.aboutTheSong, false);
  assert.match(await ask('logic_write_part', { from: '/Users/someone/waltz.mid', part: 'Flute', bar: 20 }), /^1 note is on track 2 "Flute", bar 20: one region, which opens /);
  assert.equal(scores().at(-1), 'Flute: bars 20-20 on Flute, 1 notes');
  files.set('/loud.mid', midiFile(960, [[[0, 0xff, 0x03, 4, ...chars('Loud')], [0, 0xb0, 7, 100], [0, 0xb0, 10, 20], [0, 0x90, 60, 70], [960, 0x80, 60, 0]]]));
  assert.match(await write({ from: '/loud.mid', part: 'Loud', track: 3, bar: 30 }), /with volume and pan, .* It brings its own volume and pan: while Logic plays it, that moves the track's fader and pan knob\./);
  await hangUp();
});

/** As Patina writes a song: 7/4, one track for the tempo and one for each part, all on channel 1. */
const IN_SEVEN = 960 * 7;
const inSeven = () => midiFile(960, [
  [[0, 0xff, 0x58, 4, 7, 2, 24, 8], [0, 0xff, 0x51, 3, 5, 222, 212], [IN_SEVEN * 2, 0xff, 0x06, 2, ...chars('In')]],
  [[0, 0xff, 0x03, 3, ...chars('sub')], [0, 0x90, 33, 90], [IN_SEVEN * 2 - 1, 0x80, 33, 0]],
  // The wheel's range, then no setting at all, long before the first note. That comes 9 ticks early, and the next one 11 late.
  [[0, 0xff, 0x03, 4, ...chars('lead')], [0, 0xb0, 101, 0], [0, 0xb0, 100, 0], [0, 0xb0, 6, 12], [0, 0xb0, 38, 0], [0, 0xb0, 101, 127], [0, 0xb0, 100, 127], [0, 0xe0, 0, 64],
    [IN_SEVEN * 2 - 9, 0x90, 69, 101], [480, 0x80, 69, 0], [500, 0x90, 71, 80], [100, 0xe0, 0, 80], [380, 0x80, 71, 0], [10, 0xe0, 0, 64]],
]);
const WHEEL = [[101, 0], [100, 0], [6, 12], [38, 0], [101, 127], [100, 127]].map(([number, value]) => ({ at: 0, bytes: [0xb0, number, value] }));

test('of a song in 7/4 only the named track comes in, to the tick, and its pitch wheel keeps its range', async () => {
  const { ask, hangUp, logic, files } = await together('mcpl', { tracks: ['pad', 'lead'], tempo: 156, beatsPerBar: 7 });
  logic.show(); await logic.clock.pass(5000);
  files.set('/clocks/song.mid', inSeven());
  assert.match(await ask('logic_write_part', { from: '/clocks/song.mid', part: 'lead', track: 2, name: 'lead' }), new RegExp('^2 notes, with bend, are on track 2 "lead", bars 2-3: one region, which opens in the Piano Roll\\. They were not played\\. '
    + 'It asks for a pitch wheel that goes 12 semitones each way\\. Not every instrument follows that, so listen to a bend\\.\n'));
  const { held, on } = logic.scores.at(-1)!;
  assert.deepEqual([logic.scores.length, on.name, logic.tracks.length], [1, 'lead', 2]);
  assert.deepEqual(held!.notes, [{ at: IN_SEVEN - 9, length: 480, pitch: 69, velocity: 101 }, { at: IN_SEVEN + 971, length: 480, pitch: 71, velocity: 80 }]);
  assert.deepEqual(held!.controls, [...WHEEL, { at: 0, bytes: [0xe0, 0, 64] }, { at: IN_SEVEN + 1071, bytes: [0xe0, 0, 80] }, { at: IN_SEVEN + 1461, bytes: [0xe0, 0, 64] }, { at: IN_SEVEN * 2 - 1, bytes: [0xb0, 110, 0] }]);
  await hangUp();
});

test('where nothing can move the playhead, a part from a file begins at bar 1, and its notes are where they were', async () => {
  const { ask, files, hangUp, logic } = await together('mcpl', { tracks: ['pad', 'lead'], tempo: 156, beatsPerBar: 7 });
  logic.show(); await logic.clock.pass(5000);
  files.set('/songs/seven.mid', inSeven());
  delete logic.wires.ui!.playhead;
  const { from } = takeTrack(inSeven(), 'lead');
  assert.ok(from > 1, 'the lead comes in late');
  const said = await ask('logic_write_part', { part: 'lead', from: '/songs/seven.mid', track: 2, name: 'lead' });
  assert.match(said, /^2 notes, with bend, are on track 2 "lead", bars 1-3: one region/);
  const { bar, held } = logic.scores.at(-1)!;
  const lead = readMidi(inSeven()).tracks.find(({ name }) => name === 'lead')!;
  assert.deepEqual([bar, held!.notes.map(({ at }) => at)], [1, lead.notes.map(({ start }) => start)]);
  await hangUp();
});

test('or it covers the song from bar 1 on, with the silence before its first note', () => {
  const { file, ...lead } = takeTrack(inSeven(), 'lead', { fromBar1: true });
  assert.deepEqual([lead.from, lead.bars, lead.notes, lead.moves], [1, 3, 2, ['bend']]);
  const [track] = readMidi(file('lead')).tracks;
  assert.deepEqual(track!.notes.map(({ start }) => start), [IN_SEVEN * 2 - 9, IN_SEVEN * 2 + 971]);
  assert.deepEqual(track!.messages.slice(0, 7), [...WHEEL, { at: 0, bytes: [0xe0, 0, 64] }]);
  assert.equal(takeTrack(inSeven(), 'sub', { fromBar1: true }).bars, 2);
});

test('a file that is wrong changes nothing, and the answer says what it has', async () => {
  const { write, hangUp, files, logic } = await studio();
  const name = (text: string) => [0, 0xff, 0x03, text.length, ...chars(text)];
  files.set('/long.mid', midiFile(96, [[name('Long'), [0, 0x90, 60, 9]]]));
  files.set('/a.mid', midiFile(96, [[name('One'), [0, 0x90, 60, 9], [96, 0x80, 60, 0]], [name('Two'), [0, 0x90, 60, 9], [0, 0x91, 60, 9], [9, 0x80, 60, 0], [0, 0x81, 60, 0]]]));
  files.set('/b.mid', Uint8Array.from(chars('RIFF and so on, no MIDI at all')));
  files.set('/c.mid', files.get('/a.mid')!.slice(0, 40));
  for (const [args, says] of [
    [{ from: 'a.mid', part: 'One' }, /^"a\.mid" needs its whole path/], [{ from: '/no.mid', part: 'One' }, /^"\/no\.mid" can't be read: there is no such file/],
    [{ from: '/a.mid', part: 'Three' }, /^The file has no track with notes called "Three"\. With notes it has: "One", "Two"/],
    [{ from: '/a.mid', part: 'Two' }, /^"Two" is on more than one MIDI channel/], [{ from: '/long.mid', part: 'Long' }, /^This MIDI file is damaged: a note never ends/],
    [{ from: '/b.mid', part: 'One' }, /^This is not a MIDI file/], [{ from: '/c.mid', part: 'One' }, /^This MIDI file is cut short/],
  ] as const) assert.match(await write(args), new RegExp(says.source + '.*\\. Nothing was done\\.$'));
  assert.equal(logic.imports.contents.size, 0);
  await hangUp();
});

test('a new part is called as the agent says, and so is its track', async () => {
  const { ask, hangUp, scores, names } = await studio();
  assert.match(await ask('logic_write_part', { part: PART, name: 'Felt Piano' }), /^6 notes, with pedal, are on track 2 "Felt Piano", bars 5-6: one region, which opens in the Piano Roll\. They were not played\.\n\nTrack 2 "Felt Piano"/);
  assert.deepEqual([scores().at(-1), names()], ['Felt Piano: bars 5-6 on Felt Piano, 6 notes', ['Strings', 'Felt Piano', 'Piano', 'Bass']]);
  // It is still ours: it can go again.
  assert.match(await ask('logic_remove_track', { track: 2, name: 'Felt Piano' }), /^Took back track 2 "Felt Piano"/);
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  for (const name of ['  ', 'two\nlines']) assert.equal(await ask('logic_write_part', { part: PART, name }), 'name has to be one line with something in it, 100 characters at most. Nothing was done.');
  assert.deepEqual(names(), ['Strings', 'Piano', 'Bass']);
  await hangUp();
});

test('if its track can\'t get that name, the notes are there all the same, and the answer says what it is called', async () => {
  const deaf = await studio(undefined, (logic) => { logic.deaf.add('rename'); });
  assert.match(await deaf.ask('logic_write_part', { part: PART, name: 'Felt Piano' }), /^6 notes, with pedal, are on track 2 "Inst 4", bars 5-6: one region, "Felt Piano", .* Unknown: the track was given the name "Felt Piano" once, and the track list says "Inst 4"\. It may still come\.\n/);
  assert.equal(deaf.scores().at(-1), 'Felt Piano: bars 5-6 on Inst 4, 6 notes');
  await deaf.hangUp();

  // As on the Mac today.
  const { logic, ask, hangUp } = await together('mcpl', undefined, undefined, ({ wires }) => { delete wires.ui!.rename; });
  logic.show(); await logic.clock.pass(5000);
  assert.match(await ask('logic_write_part', { part: PART, name: 'Felt Piano' }), /: one region, "Felt Piano", .* The track itself is still called "Inst \d": nothing here can rename it yet\.\n/);
  assert.equal(logic.scores.at(-1)!.name, 'Felt Piano');
  await hangUp();
});

const chars = (text: string) => [...text].map((one) => one.charCodeAt(0));
/** `tracks`: for each event the ticks before it, below 128 * 128, and its bytes. */
function midiFile(unit: number, tracks: number[][][]): Uint8Array {
  const four = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (events: number[][]) => {
    const bytes = [...events, [0, 0xff, 0x2f, 0]].flatMap(([wait = 0, ...rest]) => [...(wait > 127 ? [(wait >> 7) | 128] : []), wait & 127, ...rest]);
    return [...chars('MTrk'), ...four(bytes.length), ...bytes];
  };
  return Uint8Array.from([...chars('MThd'), ...four(6), 0, 1, 0, tracks.length, unit >> 8, unit & 255, ...tracks.flatMap(chunk)]);
}
