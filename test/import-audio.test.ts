import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Sound } from '../src/sound.js';
import { together } from './together.js';

const FOLDER = '/Music/Stems';
const NAMES = ['1 Drums', '2 Sub', '3 Growl', '4 Reese and acid', '5 Chords', '6 Lead', '7 Bells', '8 FX'];
const paths = (names = NAMES) => names.map((name) => `${FOLDER}/${name}.wav`);
const SOUND: Sound = { seconds: 120, channels: 2, sampleRate: 48000, peakDb: -4.2, lufs: -16, picture: '▁▃▅▇' };
const BAR = 3840;

/** An agent, a simulated Logic with a song at 140, and eight stems. Its last track is selected, and Logic keeps all tracks in sight already; for the other case there is `low`. */
async function studio(change: { sounds?: Record<string, Partial<Sound>>; peakDb?: number | null; tracks?: string[]; moves?: false } = {}) {
  const listen = async (files: string[]) => {
    const each = files.map((file) => {
      const other = change.sounds?.[file.slice(FOLDER.length + 1, -4)];
      if (other?.seconds === 0) throw new Error('The sound in the file is not complete yet');
      return { ...SOUND, ...other };
    });
    return { each, ...(change.peakDb !== null && { peakDb: change.peakDb ?? -1.01 }) };
  };
  const all = await together('mcpl', { tracks: change.tracks ?? ['Keys', 'Bass'], tempo: 140 }, undefined, (one) => {
    if (change.moves === false) return;
    one.wires.ui!.toPlayhead = (seen) => one.toPlayhead(seen); // it has to be there when the tools are made
    one.wires.ui!.toFocused = (seen) => one.toFocused(seen);
  }, { listen });
  const { logic } = all;
  const { imports } = logic;
  Object.assign(imports, { folder: FOLDER, disk: { [FOLDER]: [...NAMES.map((name) => `${name}.wav`), 'my diary.wav'] } });
  logic.sight.fills = true;
  logic.select(logic.tracks.at(-1)!); logic.show(); await logic.clock.pass(5000);
  const names = () => logic.tracks.map(({ name }) => name);
  const audio = () => logic.audio.map(({ name, bar, on }) => `${name}, bar ${bar}, track ${logic.tracks.indexOf(on) + 1}`);
  return { ...all, imports, names, audio, add: (args: object = {}) => all.ask('logic_import_audio', { files: paths(), tempo: 140, ...args }) };
}

const ZOOMED = 'Vertical Auto Zoom was turned on, so that Logic keeps all tracks in sight. The button of that name above the tracks turns it off.';

/** So many tracks in a window as low as a real one was, scrolled to the last, and to each new one [guess]. `zooms`: how many tracks there were whenever that button was pressed. */
async function low(count: number) {
  const all = await studio({ tracks: Array.from({ length: count }, (_, i) => `Mine ${i + 1}`) }), { logic } = all, { sight } = logic;
  const zooms: number[] = [], ui = logic.wires.ui!, pane = ui.pane!, addTrack = logic.addTrack.bind(logic);
  const scroll = () => { if (!sight.fills) sight.from = Math.max(0, logic.tracks.length * sight.row + 42 - sight.height); };
  Object.assign(sight, { height: 916, fills: false });
  scroll();
  logic.addTrack = (kind) => { addTrack(kind); scroll(); };
  ui.pane = (seen, which, shown) => { if (which === 'Vertical Auto Zoom') zooms.push(logic.tracks.length); return pane(seen, which, shown); };
  return { ...all, zooms };
}

test('for more than eight tracks Logic is made to keep all in sight, once and before the first file, and the answer ends with that', async () => {
  const { add, hangUp, names, audio, zooms } = await low(6);
  assert.doesNotMatch(await add({ files: paths(['1 Drums']) }), /Vertical Auto Zoom/, 'seven have room');
  assert.deepEqual(zooms, []);
  const said = await add({ files: paths(['2 Sub', '3 Growl', '4 Reese and acid']) });
  assert.match(said, /^Added all 3 files: "2 Sub" on track 8, "3 Growl" on track 9, "4 Reese and acid" on track 10, from bar 1\./);
  assert.ok(said.endsWith(`\n${ZOOMED}`), said);
  assert.doesNotMatch(await add({ files: paths(['5 Chords']) }), /Vertical Auto Zoom/, 'it is on already');
  assert.deepEqual([names().length, audio().length, zooms], [11, 5, [7]]);
  await hangUp();
});

test('without that button the ninth track is there and can\'t be told, so no file is chosen for it', async () => {
  const { add, hangUp, logic, names, audio, zooms } = await low(8);
  delete logic.sight.fills;
  assert.match(await add({ files: paths(['6 Lead']) }), /^Stopped at "6 Lead": a new audio track was asked for once, but no new track is in the list yet\. No other file is in\. Still to come: "6 Lead"\. Look with logic_look before you try again: it shows what is on the tracks\.$/);
  assert.deepEqual([names().length, audio(), zooms], [9, [], []]);
  await hangUp();
});

test('a file that is in the song already is found on a track that was out of sight, too, and what is refused anyway presses nothing', async () => {
  const { add, hangUp, logic, names, zooms } = await low(10);
  logic.audio.push({ name: '6 Lead', bar: 1, bars: 70, on: logic.tracks[0]! });
  const files = paths(['5 Chords', '6 Lead']);
  assert.match(await add({ files, check: true }), /Nothing was done\.$/);
  assert.match(await add({ files, tempo: 120 }), /^The song is at 140 bpm, and the files are at 120\..* Nothing was done\.$/);
  assert.deepEqual(zooms, []);
  assert.equal(await add({ files }), `The song has a region "6 Lead" already, so perhaps that file is in it. If so, leave it out. No file was brought in. ${ZOOMED}`);
  assert.deepEqual([names().length, logic.audio.length, zooms], [10, 1, [10]]);
  await hangUp();
});

test('if nobody can see whether the button is on, it is pressed once for all the files, and the answer says that', async () => {
  const { add, hangUp, logic, audio } = await low(8), ui = logic.wires.ui!, { pane } = ui;
  let presses = 0;
  logic.sight.height = Infinity; // there is room, only nobody knows
  ui.pane = async (seen, which, shown) => {
    if (which !== 'Vertical Auto Zoom') return pane!(seen, which, shown);
    presses++;
    return 'unknown';
  };
  const said = await add({ files: paths(['1 Drums', '2 Sub', '3 Growl']) });
  assert.match(said, /^Added all 3 files: "1 Drums" on track 9, "2 Sub" on track 10, "3 Growl" on track 11, from bar 1\./);
  assert.ok(said.endsWith("\nVertical Auto Zoom was pressed once, and it can't be seen whether it is on now. The button of that name above the tracks turns it on and off."), said);
  assert.deepEqual([audio().length, presses], [3, 1]);
  await hangUp();
});

test('if another song comes to the front while Logic brings all tracks in sight, no file goes into it', async () => {
  const { add, hangUp, logic, names, audio, zooms } = await low(9), ui = logic.wires.ui!, pane = ui.pane!;
  ui.pane = async (...how) => {
    const done = await pane(...how);
    logic.front.title = 'Symphony - Tracks';
    return done;
  };
  assert.equal(await add({ files: paths(['6 Lead']) }), `Another project is in front now. No file was brought in. ${ZOOMED}`);
  assert.deepEqual([names().length, audio(), zooms], [9, [], [9]]);
  await hangUp();
});

test('eight stems become eight tracks below the selected one, in their order', async () => {
  const { add, hangUp, names, audio, logic } = await studio();
  assert.equal(await add(), [
    'Added all 8 files: "1 Drums" on track 3, "2 Sub" on track 4, "3 Growl" on track 5, "4 Reese and acid" on track 6, "5 Chords" on track 7, "6 Lead" on track 8, "7 Bells" on track 9, "8 FX" on track 10, from bar 1. '
      + "Tracks below have moved down. Logic copies the files into the song, which isn't saved yet. Each took at most 2 s.",
    '8 files, each 2 min 0 s, stereo, 48 kHz: 70 bars of 4/4 at 140 bpm. Together they reach -1.0 dB with every fader at 0 dB.',
    'If they are the stems of a finished mix, leave all their faders at 0 dB.',
  ].join('\n'));
  assert.deepEqual(audio(), NAMES.map((name, i) => `${name}, bar 1, track ${i + 3}`));
  assert.deepEqual(names(), ['Keys', 'Bass', ...NAMES.map((_, i) => `Audio ${i + 1}`)]);
  assert.equal(logic.selected.name, 'Bass', 'the person has theirs back');
  assert.equal(logic.front.dialog, null);
  assert.match(await add(), /^The song has a region "1 Drums" already, so perhaps that file is in it\. If so, leave it out\. Nothing was done\.$/);
  assert.equal(logic.tracks.length, 10);
  await hangUp();
});

test('automation steps aside for the files, too', async () => {
  const { add, hangUp, logic, audio } = await studio();
  logic.automation.shown = true;
  assert.match(await add({ files: paths(['6 Lead', '7 Bells']) }), /^Added all 2 files: /);
  assert.deepEqual([logic.automation.shown, audio().length], [true, 2]);
  assert.match(await add({ files: paths(['6 Lead']) }), /^The song has a region "6 Lead" already/);
  assert.equal(logic.automation.shown, true);
  await hangUp();
});

test('the files go to the playhead: it is brought to their bar, and then back to where the person had it', async () => {
  const { add, hangUp, logic, audio } = await studio();
  logic.locate(5 * BAR); await logic.clock.pass(1000);
  assert.match(await add({ files: paths(['1 Drums']) }), /^Added the file: "1 Drums" on track 3, from bar 1\./);
  assert.equal(logic.position, 5 * BAR);
  assert.match(await add({ files: paths(['2 Sub', '3 Growl']), bar: 4 }), /^Added all 2 files: /);
  assert.deepEqual([audio(), logic.position], [['1 Drums, bar 1, track 3', '2 Sub, bar 4, track 4', '3 Growl, bar 4, track 5'], 5 * BAR]);
  await hangUp();
});

test('where nothing can move the playhead but to bar 1, it has to stand at any other bar', async () => {
  const { add, hangUp, logic, audio } = await studio();
  delete logic.wires.ui!.playhead;
  logic.stop(); logic.locate(5 * BAR); await logic.clock.pass(1000);
  assert.match(await add({ files: paths(['6 Lead']), bar: 4 }), /^The files go to the playhead, and that is at .*6.*, not at the beginning of bar 4\. The person can put it there\. Nothing was done\.$/);
  assert.match(await add({ files: paths(['6 Lead']) }), /^Added the file: "6 Lead" on track 3, from bar 1\..*\n1 file, 2 min 0 s, stereo, 48 kHz: 70 bars of 4\/4 at 140 bpm\. It reaches -1\.0 dB with its fader at 0 dB\.\nThe playhead was at 6 1 1 1 before this, and it couldn't be put back: nothing here can move it there yet\.$/);
  logic.locate(3 * BAR); await logic.clock.pass(1000);
  assert.match(await add({ files: paths(['7 Bells']), bar: 4 }), /^Added the file: "7 Bells" on track 4, from bar 4\./);
  assert.deepEqual(audio(), ['6 Lead, bar 1, track 3', '7 Bells, bar 4, track 4']);
  await hangUp();
});

test('when it takes long it stops between two files, and goes on when asked for the rest', async () => {
  const { add, hangUp, imports, audio } = await studio();
  imports.takesMs = 8000;
  const said = await add();
  assert.match(said, /^Not finished, only because it takes long, up to \d+ s a file\. 4 of 8 files are in: "1 Drums" on track 3, .*from bar 1\. Still to come: "5 Chords", "6 Lead", "7 Bells", "8 FX"\. Nothing is wrong: call this again with just those\.$/);
  assert.match(await add({ files: paths(NAMES.slice(4)) }), /^Added all 4 files: "5 Chords" on track 7, /);
  assert.deepEqual(audio(), NAMES.map((name, i) => `${name}, bar 1, track ${i + 3}`));
  await hangUp();
});

test('check only looks at the files, even while Logic plays', async () => {
  const odd = await studio({ sounds: { '3 Growl': { seconds: 118 }, '7 Bells': { peakDb: -Infinity } }, peakDb: 2.3 });
  assert.equal(await odd.ask('logic_transport', { action: 'play' }), 'Playing.');
  assert.equal(await odd.add({ check: true }), [
    '8 files, up to 2 min 0 s, stereo, 48 kHz: 70 bars of 4/4 at 140 bpm.',
    '- "3 Growl.wav" is 2.00 s shorter than the longest. It begins with the others all the same.',
    '- "7 Bells.wav" is silent from beginning to end.',
    '- Together they go 2.3 dB over the top. Turn all of them down by the same amount, 3 dB.',
    'Nothing was done.',
  ].join('\n'));
  assert.match(await odd.add({ check: true, tempo: 141 }), /70\.50 bars of 4\/4 at 141 bpm[^]*That's no whole number of 4\/4 bars\. That's fine if the song is in another time, if its tempo changes, or if there is a tail at the end\. Otherwise the tempo may be another\./);
  assert.equal(odd.logic.state, 'playing');
  await odd.hangUp();
  const mixed = await studio({ sounds: { '2 Sub': { channels: 1 } }, peakDb: null });
  assert.match(await mixed.add({ check: true }), /^8 files, each 2 min 0 s, stereo, 48 kHz or mono, 48 kHz: 70 bars of 4\/4 at 140 bpm\.\n- They aren't all of one kind/);
  await mixed.hangUp();
});

test('bars are counted in the time of the song, where that is known', async () => {
  const { add, ask, hangUp, imports } = await studio();
  const lead = { files: paths(['6 Lead']) };
  assert.match(await add({ ...lead, check: true }), /: 70 bars of 4\/4 at 140 bpm\./);
  assert.match(await ask('logic_new_song', { name: 'Clocks', tempo: 140, time: '7/4' }), /7\/4/);
  assert.match(await add({ ...lead, check: true }), /: 40 bars of 7\/4 at 140 bpm\.[^\n]*\nNothing was done\.$/);
  assert.match(await add({ ...lead, check: true, tempo: 141 }), /: 40\.29 bars of 7\/4 at 141 bpm\.[^]*That's no whole number of bars\. That's fine if the song's tempo changes, or if there is a tail at the end\./);
  imports.bars = 40;
  const said = await add(lead);
  assert.match(said, /^Added the file: "6 Lead" on track \d, from bar 1\./);
  assert.doesNotMatch(said, /stretched/);
  await hangUp();
});

test('after a file that has not come, it sends the agent to where one can see it', async () => {
  const { add, hangUp, imports } = await studio();
  imports.takesMs = 40_000;
  assert.match(await add({ files: paths(['6 Lead']) }), /^Stopped at "6 Lead": it was chosen once for track 3, and after 15 s: Logic still shows "Importing…"\. It still may come\. .* Look with logic_look before you try again: it shows what is on the tracks\. The person had track 2 "Bass" selected before this, and it couldn't be selected again.* logic_set_track\.$/);
  await hangUp();
});

test('a big file gets more time, but nobody waits on once a person is needed or there', async () => {
  const big = { sounds: { '6 Lead': { bytes: 70e6 } } }, files = paths(['6 Lead']);
  const slow = await studio(big);
  slow.imports.takesMs = 40_000;
  assert.match(await slow.add({ files }), /^Added the file: "6 Lead" on track 3, from bar 1\. .* It took 4\d s\.\n/);
  await slow.hangUp();

  const comes: [string, (logic: Awaited<ReturnType<typeof studio>>['logic']) => void, RegExp][] = [
    ['someone types', (logic) => { logic.front.typing = true; }, /Someone is typing in Logic/],
    ['someone records', (logic) => logic.record(), /A take is running/],
    ['Logic asks', (logic) => { logic.imports.open = 'question'; logic.front.dialog = 'Change Project Sample Rate?'; }, /A dialog is open in Logic, .*"Change Project Sample Rate\?"/],
  ];
  for (const [what, change, why] of comes) {
    const { add, hangUp, logic, imports } = await studio(big);
    imports.takesMs = 40_000;
    let changed = 0;
    const wait = () => logic.clock.after(1000, () => {
      if (imports.open !== 'working') return void wait();
      changed = logic.clock.now();
      change(logic);
    });
    wait();
    const said = await add({ files });
    assert.match(said, /^Stopped at "6 Lead": it was chosen once for track 3, and after \d s: /, what);
    assert.match(said, why, what);
    // A big file would get 50 s. Of this, 3 s are for giving the person their selection back, which is tried four times.
    assert.ok(changed && logic.clock.now() - changed < 8000, `${what}: it waited ${logic.clock.now() - changed} ms`);
    logic.front.typing = false;
    await hangUp();
  }
});

test('nothing is pressed if the files, the tempo or the moment is wrong', async () => {
  const { add, hangUp, logic, imports, names } = await studio({ sounds: { '6 Lead': { seconds: 0 } } });
  const good = paths(['1 Drums', '2 Sub']);
  const refused = async (args: object, why: RegExp) => {
    const said = await add({ files: good, ...args });
    assert.match(said, why);
    assert.match(said, /Nothing was done\.$/);
    assert.equal(imports.open, undefined);
  };
  await refused({ files: ['Stems/1 Drums.wav'] }, /needs its whole path/);
  await refused({ files: ['/Music/Stems/1 Drums.aif'] }, /^"1 Drums\.aif" isn't a WAVE file/);
  await refused({ files: [...good, '/Music/2 Sub.wav'] }, /^Two of the files have the same name/);
  await refused({ files: paths() }, /^"6 Lead\.wav" can't be read: The sound in the file is not complete yet\./);
  await refused({ tempo: 120 }, /^The song is at 140 bpm, and the files are at 120\./);
  logic.stop(); logic.locate(5 * BAR); await logic.clock.pass(1000);
  logic.front.dialog = 'Save the changes?';
  await refused({}, /^A dialog is open in Logic, and only the person can answer it: "Save the changes\?"/);
  assert.equal(logic.position, 5 * BAR, 'the playhead stays, too');
  logic.front.dialog = null;
  assert.deepEqual(names(), ['Keys', 'Bass']);
  logic.play(); await logic.clock.pass(1000);
  assert.match(await add({ files: good }), /The person was playing: .*playback stood still for \d+\.\d s\.$/, 'but not for that');
  assert.deepEqual([logic.state, names().length], ['playing', 4]);
  await hangUp();
});

test('the window goes to the folder of the files if it offers it, and is closed again if it does not', async () => {
  const near = await studio();
  Object.assign(near.imports, { folder: '/Users/someone/Desktop', offers: ['/Users/someone', FOLDER] });
  assert.match(await near.add(), /^Added all 8 files/);
  await near.hangUp();

  // It isn't offered, but a folder above both is, as after stems that came from somewhere else.
  const beside = await studio();
  beside.imports.folder = '/Music/Logic/other stems';
  assert.match(await beside.add(), /^Added all 8 files/);
  assert.equal(beside.imports.folder, FOLDER);
  await beside.hangUp();

  const far = await studio();
  far.imports.folder = '/Users/someone/Desktop';
  const said = await far.add();
  assert.match(said, /^Stopped at "1 Drums": the file can't be chosen in Logic's import window: The window doesn't show the folder "Stems"\. The window is closed again\. Track 3 is new and empty\. .*"\/Music\/Stems\/1 Drums\.wav".*No other file is in\. Still to come: "1 Drums", /);
  assert.doesNotMatch(said, /Desktop|diary/, 'where the person has been is nobody\'s business');
  assert.equal(far.imports.open, undefined);
  await far.hangUp();

  const gone = await studio();
  gone.imports.disk[FOLDER]!.splice(2, 1);
  assert.match(await gone.add(), /^Stopped at "3 Growl": .*The window shows no "3 Growl\.wav"\. It never shows .*, until Logic is started again\. The window is closed again\. Track 5 is new and empty\. Someone can drag this file from the Finder to bar 1 of that track instead: "\/Music\/Stems\/3 Growl\.wav"\. 2 of 8 files are in: /);
  assert.deepEqual([gone.imports.open, gone.audio().length], [undefined, 2]);
  await gone.hangUp();
});

test('a question of Logic\'s is left to the person, and a region of the wrong length is told', async () => {
  const rate = await studio();
  rate.imports.asksAbout = ['3 Growl.wav'];
  assert.match(await rate.add(), /^Stopped at "3 Growl": it was chosen once for track 5, and after \d s: A dialog is open in Logic, and only the person can answer it: "Change Project Sample Rate\?"\. It still may come\. 2 of 8 files are in: "1 Drums" on track 3, "2 Sub" on track 4, from bar 1\. Still to come: "3 Growl", /);
  assert.equal(rate.imports.open, 'question', 'nobody answered it');
  await rate.hangUp();

  const other = await studio();
  other.imports.start = () => { other.imports.open = 'question'; other.logic.front.dialog = 'Change Project Sample Rate?'; };
  assert.match(await other.add(), /^Stopped at "1 Drums": the import window was asked for once, and it can't be seen\. Track 3 is new and empty\. /);
  assert.equal(other.imports.open, 'question', 'a window that we don\'t know is not touched');
  await other.hangUp();

  const stuck = await studio();
  stuck.logic.withoutPanels = true;
  assert.match(await stuck.add(), /^Stopped at "1 Drums": macOS doesn't show its window for choosing a file, and Logic waits for it: Logic hasn't answered for 4\d s\. The window may still come, .* Track 3 is new and empty\. /);
  await stuck.hangUp();

  const waltz = await studio();
  waltz.imports.bars = 93;
  assert.match(await waltz.add({ files: paths(['2 Sub']) }), /^Added the file: .*\n- "2 Sub" ends at "94 bars" instead of 71\. If the song isn't in 4\/4, or its tempo changes, that may be right; otherwise Logic has stretched it\./);
  await waltz.hangUp();
  const tail = await studio({ sounds: { '2 Sub': { seconds: 121 } } });
  assert.match(await tail.add({ files: paths(['2 Sub']) }), /\n- Whether Logic has stretched "2 Sub" can't be told: it ends at "71 bars"\./);
  await tail.hangUp();
});

test('a file that lands on another track is told where it cannot be moved, and nothing more is brought in', async () => {
  const { add, hangUp, logic, imports, audio } = await studio({ moves: false });
  const file = imports.file.bind(imports);
  imports.file = async (...order) => {
    const said = await file(...order);
    if (audio().length === 1) logic.select(logic.tracks[2]!); // someone clicks on "1 Drums" while "2 Sub" is on its way
    return said;
  };
  assert.match(await add(), /^Stopped at "2 Sub": it is in the song, but on track 3 instead of 4\. Edit > Undo in Logic takes it back\. 1 of 8 files is in: "1 Drums" on track 3, from bar 1\. Still to come: "2 Sub", /);
  assert.deepEqual(audio(), ['1 Drums, bar 1, track 3', '2 Sub, bar 1, track 3']);
  await hangUp();
});

test('it stops at once when someone opens another song, or the tempo moves', async () => {
  const cases: [string, (logic: Awaited<ReturnType<typeof studio>>['logic']) => void, RegExp][] = [
    ['another song', (logic) => { logic.front.title = 'Symphony - Tracks'; }, /^Stopped (before|at) .*[Aa]nother project is in front/],
    ['the tempo', (logic) => { logic.tempo = 139.8; }, /^Stopped at .*the song's tempo went from 140 to 139\.8\. Edit > Undo|^Stopped before .*The song is at 139\.8 bpm/],
  ];
  for (const [what, change, why] of cases) {
    for (const after of [3000, 5000, 7000]) {
      const { add, hangUp, logic, audio } = await studio();
      logic.clock.after(after, () => { change(logic); logic.show(); });
      const said = await add();
      assert.match(said, why, `${what}, after ${after} ms`);
      assert.ok(audio().length < 4, `${what}: it went on`);
      await hangUp();
    }
  }
});

test('the person starts to play, whenever they like: all files come to their place, and playback goes on', async () => {
  for (const after of [500, 2000, 3000, 4000, 5000, 6000, 7000, 9000, 12000]) {
    const { add, hangUp, logic, audio } = await studio();
    logic.clock.after(after, () => { logic.locate(4 * BAR); logic.play(); logic.show(); });
    assert.match(await add({ files: paths(NAMES.slice(0, 4)), bar: 3 }), /^Added all 4 files: /, `after ${after} ms`);
    assert.deepEqual(audio(), NAMES.slice(0, 4).map((name, i) => `${name}, bar 3, track ${i + 3}`), `after ${after} ms`);
    assert.equal(logic.state, 'playing', `after ${after} ms`);
    await hangUp();
  }
});

test('a file that landed elsewhere, because the person played or clicked while it came, is moved to its place', async () => {
  const cases: [string, (logic: Awaited<ReturnType<typeof studio>>['logic']) => void][] = [
    ['another place', (logic) => logic.locate(4 * BAR)],
    ['they play from there', (logic) => { logic.locate(4 * BAR); logic.play(); }],
    ['another track', (logic) => logic.select(logic.tracks[2]!)],
    ['both', (logic) => { logic.select(logic.tracks[2]!); logic.locate(4 * BAR); }],
  ];
  for (const [what, change] of cases) {
    const { add, hangUp, logic, imports, audio } = await studio();
    imports.takesMs = 3000;
    const file = imports.file.bind(imports);
    imports.file = async (...order) => {
      const said = await file(...order);
      if (audio().length === 1) logic.clock.after(1000, () => { change(logic); logic.show(); });
      return said;
    };
    assert.match(await add({ files: paths(NAMES.slice(0, 3)) }), /^Added all 3 files: /, what);
    assert.deepEqual(audio(), ['1 Drums, bar 1, track 3', '2 Sub, bar 1, track 4', '3 Growl, bar 1, track 5'], what);
    await hangUp();
  }
});

test('what changes while a file is on its way is noticed when it arrives', async () => {
  const during = async (change: (logic: Awaited<ReturnType<typeof studio>>['logic']) => void, why: RegExp) => {
    const { add, hangUp, logic, imports } = await studio({ moves: false });
    imports.takesMs = 5000;
    logic.clock.after(4000, () => { assert.equal(imports.open, 'working'); change(logic); });
    assert.match(await add(), why);
    assert.equal(logic.audio.length, 1, 'it goes no further');
    await hangUp();
  };
  await during((logic) => logic.locate(4 * BAR), /^Stopped at "1 Drums": it is in the song, but it begins at "5 bars"\. Edit > Undo in Logic takes it back\. No other file is in\./);
  await during((logic) => { logic.tempo = 139.8; }, /^Stopped at "1 Drums": it is on track 3, but the song's tempo went from 140 to 139\.8\. Edit > Undo/);
  await during((logic) => { logic.audio.push({ name: '1 Drums', bar: 9, bars: 1, on: logic.tracks[0]! }); logic.audio.push = () => 0; }, /^Stopped at "1 Drums": it is in the song, but it begins at "9 bars"/);

  // Another song at the same tempo comes to the front right after the first file.
  const { add, hangUp, logic } = await studio();
  const { ui } = logic.wires;
  const { tempo } = ui!;
  ui!.tempo = async (seen) => {
    const now = await tempo!(seen);
    if (logic.audio.length) logic.front.title = 'Symphony - Tracks';
    return now;
  };
  assert.match(await add(), /^Stopped before "2 Sub": Another project is in front now\. 1 of 8 files is in: "1 Drums" on track 3, from bar 1\. Still to come: "2 Sub", /);
  assert.equal(logic.tracks.length, 3);
  await hangUp();
});
