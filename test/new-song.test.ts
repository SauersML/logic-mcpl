import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameIn, frameOf, writeMidi, writeSong } from '../src/midifile.js';
import { readMidi } from '../src/midiread.js';
import { readSong } from '../src/sim/songs.js';
import { together } from './together.js';

const HARBOR = {
  name: 'Paper Harbor', tempo: 140, time: '4/4',
  markers: [{ bar: 1, name: 'Intro' }, { bar: 17, name: 'Drop' }, { bar: 71, name: 'End' }],
};
const PATH = '/Music/Logic/Paper Harbor.logicx';
const OLD = { tempo: 90, beats: 4, unit: 4, markers: [], tracks: 2 };

/** An agent, and a simulated Logic with this song open, or with none. */
async function studio(open: string | undefined) {
  const all = await together('mcpl', {});
  const { logic, logic: { songs } } = all;
  if (open === undefined) songs.show(undefined, null, '');
  else {
    songs.put(`/Music/Logic/${open}.logicx`, { song: OLD });
    songs.show(OLD, `/Music/Logic/${open}.logicx`);
  }
  await logic.clock.pass(1000);
  return { ...all, songs, song: (path: string) => songs.files.get(path)?.song };
}

test('from no song at all to a saved one: tempo, time signature and markers are read back from the disk', async () => {
  const { ask, hangUp, logic, songs, song } = await studio(undefined);
  // Logic's surface is dark, and there is no song that anything else could go into.
  assert.equal(await ask('logic_add_track'), 'Logic shows no window of a song, so there is nothing to do this in. logic_open_song opens a song, and logic_new_song makes one. Nothing was done.');

  assert.equal(await ask('logic_new_song', HARBOR), [
    `Made "Paper Harbor": an empty song at 140 bpm in 4/4, with 3 markers. It is open in Logic and saved as "${PATH}", and that file says the same.`,
    'Logic has put "GM Device 1" into it, with one note that nobody can hear. Track 1 is selected, so new tracks go below it. Once there is another track, logic_remove_track takes that one away.',
  ].join('\n'));
  assert.match(await ask('logic_look', { track: 1 }), /^Track 1 "GM Device 1"[^]*regions: "Notes" bar 1\n/, 'that note lies in a region, as in the real Logic');
  const { tempo, beats, unit, markers } = song(PATH)!;
  assert.deepEqual([tempo, beats, unit], [140, 4, 4]);
  assert.deepEqual(markers, [{ at: 0, name: 'Intro' }, { at: 16 * 3840, name: 'Drop' }, { at: 70 * 3840, name: 'End' }]);
  assert.deepEqual([song('/tmp/Paper Harbor.mid'), songs.files.has('/tmp/Paper Harbor.mid'), songs.pressed, logic.front.dialog], [undefined, false, ['Save'], null]);

  const session = await ask('logic_session');
  assert.match(session, /Paper Harbor/);
  assert.match(session, /140/);
  assert.match(await ask('logic_add_track'), /^Track 2 /);
  await hangUp();
});

test('a saved song makes room, and nothing in it is touched', async () => {
  const { ask, hangUp, song } = await studio('Night Bus');
  assert.match(await ask('logic_new_song', { name: 'Waltz', time: '3/4', markers: [{ bar: 9, name: 'Trio' }] }), /^Made "Waltz": an empty song at 120 bpm in 3\/4, with one marker\..*\n.*\n"Night Bus" is closed\. It had nothing unsaved\.$/);
  assert.equal(song('/Music/Logic/Waltz.logicx')!.markers[0]!.at, 8 * 3 * 960);
  assert.equal(song('/Music/Logic/Night Bus.logicx'), OLD);
  await hangUp();
});

test("the empty song that Logic makes at its start is in nobody's way, unless somebody has done something in it", async () => {
  const { ask, hangUp, logic, songs, song } = await studio('Untitled');
  songs.edited = true;
  assert.match(await ask('logic_new_song', HARBOR), /^"Untitled" is still open, because Logic asked: ".*" We answered Cancel, since only the person can decide that\. Ask them\. Nothing was done\.$/);
  assert.deepEqual([songs.pressed, logic.front.project], [['Cancel'], '/Music/Logic/Untitled.logicx/']);
  songs.edited = false;
  assert.match(await ask('logic_new_song', HARBOR), /^Made "Paper Harbor": an empty song at 140 bpm in 4\/4, with 3 markers\.[^]*\n"Untitled" is closed\. It had nothing unsaved\.$/);
  assert.deepEqual([song(PATH)!.tempo, songs.pressed], [140, ['Cancel', 'Save']], 'without a question');
  await hangUp();
});

test('the tempo may change at once or little by little, and each step is looked for in the saved song', async () => {
  const waltz = { name: 'Dawn', tempo: 70, time: '3/4', markers: [{ bar: 5, name: 'A1' }] };
  const tempoChanges = [{ bar: 4, tempo: 78, glide: true }, { bar: 5, tempo: 72 }, { bar: 3000, tempo: 60 }];
  const { ask, hangUp, song } = await studio(undefined);
  assert.match(await ask('logic_new_song', { ...waltz, tempoChanges }), /^Made "Dawn": an empty song at 70 bpm in 3\/4, with 3 tempo changes between 60 and 78 bpm, and one marker\. /);
  const tempos = song('/Music/Logic/Dawn.logicx')!.tempos!;
  assert.deepEqual([tempos.length, tempos[0], tempos[1]], [21, { at: 0, bpm: 70 }, { at: 480, bpm: 70.44 }]);
  assert.deepEqual(tempos.slice(-4).map(({ at, bpm }) => [at, Math.round(bpm * 100) / 100]), [[8160, 77.56], [8640, 78], [11520, 72], [2999 * 2880, 60]]);
  assert.match(await ask('logic_session'), /^"Dawn"  70 bpm at the playhead  /);
  await hangUp();

  for (const [left, why] of [[[{ at: 0, bpm: 70 }], /but only 1 of its 21 tempos are there\. The person/], [undefined, /but its tempo changes can't be read, so nobody knows whether they are there\. The person/]] as const) {
    const all = await studio(undefined);
    all.logic.clock.after(4500, () => Object.assign(all.song('/Music/Logic/Untitled.logicx')!, { tempos: left }));
    assert.match(await all.ask('logic_new_song', { ...waltz, tempoChanges }), why);
    await all.hangUp();
  }
});

test('an unsaved song stays open, and no new one is made', async () => {
  const { ask, hangUp, logic, songs } = await studio('Night Bus');
  songs.edited = true;
  assert.match(await ask('logic_new_song', HARBOR), /^"Night Bus" is still open, because Logic asked: ".*" We answered Cancel, .*Ask them\. If they want it saved, logic_save does that with name: "Night Bus"\. Nothing was done\.$/);
  songs.stubborn = 'Cancel';
  assert.match(await ask('logic_new_song', HARBOR), /^Logic asks something because "Night Bus" should close: ".*Ask them\. No new song was made\.$/);
  assert.deepEqual([songs.pressed, [...songs.files.keys()], logic.front.project], [['Cancel', 'Cancel'], ['/Music/Logic/Night Bus.logicx'], '/Music/Logic/Night Bus.logicx/']);
  await hangUp();
});

test('nothing is touched if the wish can\'t be granted, or Logic is busy', async () => {
  const { ask, hangUp, logic, songs } = await studio('Night Bus');
  songs.put(PATH, { song: OLD });
  const refused = async (wish: object, why: RegExp) => {
    assert.match(await ask('logic_new_song', { ...HARBOR, name: 'New', ...wish }), why);
    assert.deepEqual([songs.files.size, songs.pressed, logic.tracks.length, logic.front.dialog], [2, [], 2, null]);
  };
  await refused({ name: 'paper harbor' }, /^There is a "Paper Harbor\.logicx" already in "\/Music\/Logic"\. Take another name, like "paper harbor 2"\. Nothing was done\.$/);
  await refused({ name: 'New.logicx' }, /^Leave the ending of the name away, Logic adds it\. Nothing was done\.$/);
  await refused({ name: 'a/b' }, /^"a\/b" can't be the file's name: .*Nothing was done\.$/);
  await refused({ time: '4/5' }, /^"4\/5" is not a time signature\. Write it like 4\/4 or 6\/8\. Nothing was done\.$/);
  await refused({ tempo: 2 }, /tempo.*Nothing was done\.$/);
  await refused({ tempoChanges: [{ bar: 1, tempo: 90 }] }, /bar.*Nothing was done\.$/);
  await refused({ tempoChanges: [{ bar: 9, tempo: 90 }, { bar: 9, tempo: 100, glide: true }] }, /^The tempo changes twice in bar 9\. Nothing was done\.$/);
  await refused({ markers: [{ bar: 0, name: 'Intro' }] }, /bar.*Nothing was done\.$/);
  await refused({ markers: [{ bar: 5, name: 'A' }, { bar: 5, name: 'B' }] }, /^There are two markers in bar 5\. Put them into one\. Nothing was done\.$/);
  await refused({ markers: [{ bar: 5, name: ' ' }] }, /^The marker in bar 5 needs a name .*Nothing was done\.$/);
  logic.front.title = 'Control Surface Setup';
  logic.front.project = null;
  await refused({}, /^It can't be seen whether a song is open in Logic, because the window "Control Surface Setup" is in front\. .*Nothing was done\.$/);
  Object.assign(logic.front, { project: '/Music/Logic/Night Bus.logicx/', title: 'Night Bus.logicx - Tracks', dialog: 'Hello' });
  assert.match(await ask('logic_new_song', { name: 'New' }), /^A dialog is open in Logic, and only the person can answer it: "Hello"\. Nothing was done\.$/);
  logic.front.dialog = null;
  logic.play();
  await logic.clock.pass(1000);
  await refused({}, /^The person is playing, and this closes "Night Bus"\. If that is all right, call again with sure: true\. Nothing was done\. The person was playing\.$/);
  logic.stop(); logic.record(); await logic.clock.pass(1000);
  await refused({ sure: true }, /^A take is running, and this closes "Night Bus"\. The take isn't saved yet, .* and call again\. Nothing was done\. The person was recording\.$/);
  assert.equal(logic.state, 'recording');
  await hangUp();
});

test('whatever comes up instead of the new song is left alone, and the answer says what is known', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['a question', ({ logic, songs }) => { logic.clock.after(500, () => { songs.shows = 'Create new environment or copy current environment for MIDI file?'; }); },
      /^Unknown: ".*" should open, and now Logic shows a window: "Create new environment .*" We pressed nothing in it.* "Night Bus" is closed\. It had nothing unsaved\.$/],
    ['nothing', ({ songs }) => { songs.opensMs = Infinity; }, /^Unknown: Logic was asked once to open .* "Night Bus" is closed\. It had nothing unsaved\.$/],
    ['a song of the person\'s', ({ logic, songs }) => {
      songs.opensMs = Infinity;
      songs.put('/Music/Logic/Porch.logicx', { song: OLD });
      logic.clock.after(6000, () => songs.show(OLD, '/Music/Logic/Porch.logicx'));
    }, /^Unknown: "Porch" is open now, and that isn't what we opened\. .* "Night Bus" is closed\./],
  ];
  for (const [what, spoil, why] of cases) {
    const all = await studio('Night Bus');
    spoil(all);
    assert.match(await all.ask('logic_new_song', HARBOR), why, what);
    assert.deepEqual([all.songs.pressed, all.song(PATH)], [[], undefined], what);
    await all.hangUp();
  }
});

test('where Save As… is grey, Save asks for the name as well', async () => {
  const { ask, hangUp, logic, song, songs } = await studio('Night Bus');
  logic.grey.add('File > Save As…');
  assert.match(await ask('logic_new_song', HARBOR), /^Made "Paper Harbor": .* It is open in Logic and saved as "\/Music\/Logic\/Paper Harbor\.logicx", and that file says the same\.\n/);
  assert.deepEqual([song(PATH)!.tempo, song('/Music/Logic/Night Bus.logicx'), songs.pressed], [140, OLD, ['Save']]);
  await hangUp();

  const both = await studio(undefined);
  both.logic.grey.add('File > Save As…').add('File > Save');
  assert.match(await both.ask('logic_new_song', HARBOR), /^Only in part: the new song is open in Logic, at 140 bpm in 4\/4, but it isn't saved: The menu item File > Save As… is greyed out\. The person can save it with File > Save As…, /);
  assert.deepEqual([both.songs.pressed, both.song(PATH)], [[], undefined]);
  await both.hangUp();
});

test('in the background no new song is begun, because Logic could not save it there', async () => {
  const { ask, hangUp, logic, song, songs } = await studio(undefined);
  logic.behind = true;
  assert.equal(await ask('logic_new_song', HARBOR), "Logic is in the background. It can save a new song only while it is in front, and it isn't brought there. Nothing was done.");
  assert.deepEqual([song(PATH), songs.pressed, logic.behind], [undefined, [], true]);
  await hangUp();
});

test('if Logic comes to the front by itself and stays there, the answer says so', async () => {
  const { ask, hangUp, logic, song } = await studio(undefined);
  logic.stays = true;
  assert.match(await ask('logic_new_song', HARBOR), /^Made "Paper Harbor": [^]*\nLogic came to the front by itself and is still there: the program that was there before doesn't come back\.$/);
  assert.equal(song(PATH)!.tempo, 140);
  await hangUp();
});

test('a song that is there but not as it should be is never called made', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp, string[]][] = [
    ['the folder is not to be had', ({ songs }) => { songs.folders = ['Bounces']; }, /^Only in part: the new song is open in Logic, at 140 bpm in 4\/4, but it isn't saved: .*"Logic".*\. The person can save it with File > Save As…, as "Paper Harbor" in "\/Music\/Logic"\. Don't make it again\.$/, ['Cancel']],
    ['macOS doesn\'t show its save window', ({ logic }) => { logic.withoutPanels = true; }, /^Only in part: the new song is open in Logic, at 140 bpm in 4\/4, but it isn't saved: macOS doesn't show its save window, and Logic waits for it: Logic hasn't answered for 4\d s\. A window may still be open there, .*Don't make it again\.$/, []],
    ['the folder stays', ({ songs }) => { songs.stubborn = 'where popup'; }, /isn't saved: it would go to "Bounces", and not to "\/Music\/Logic"\. The person can/, ['Cancel']],
    ['the name stays', ({ songs }) => { songs.stubborn = 'saveAsNameTextField'; }, /isn't saved: the name should be "Paper Harbor", but it shows "Untitled\.logicx"\. The person can/, ['Cancel']],
    ['someone else took the name', ({ logic, songs }) => { logic.clock.after(4500, () => songs.put(PATH, { song: OLD })); }, /isn't saved: by now there is something called "Paper Harbor"\./, ['Cancel']],
    ['Save does nothing', ({ songs }) => { songs.stubborn = 'Save'; }, /^Unknown: the new song is open in Logic, and Save was pressed once, but there is no complete song at .*It may still come\. Look there, and don't make it again\.$/, ['Save']],
    ['Logic kept its own tempo and lost a marker', ({ logic, songs }) => { logic.clock.after(4500, () => Object.assign(songs.files.get('/Music/Logic/Untitled.logicx')!.song!, { tempo: 120, markers: [] })); }, /^Only in part: the new song is open and saved as ".*", but its tempo is 120, and not 140; it has no marker "Intro", "Drop", "End" that we could find\. The person can correct that in Logic\. Don't make it again\.$/, ['Save']],
  ];
  for (const [what, spoil, why, pressed] of cases) {
    const all = await studio(undefined);
    spoil(all);
    assert.match(await all.ask('logic_new_song', HARBOR), why, what);
    assert.deepEqual(all.songs.pressed, pressed, what);
    await all.hangUp();
  }
});

test('tempo line, time signature and markers can come out of a MIDI file, and its notes stay out', async () => {
  const sheet = {
    tempos: Array.from({ length: 135 }, (_, beat) => ({ at: beat * 960, bpm: 60 + (beat * 7) % 23 })), time: '3/4',
    markers: [{ at: 0, name: 'Tuning in' }, { at: 12 * 960, name: 'The tune' }, { at: 87 * 960 + 480, name: 'Breath' }],
  };
  const { ask, hangUp, songs, song } = await studio(undefined);
  songs.put('/Desk/Dawn sheet.mid', { midi: writeSong(sheet) });
  assert.equal((await ask('logic_new_song', { name: 'Dawn', from: '/Desk/Dawn sheet.mid' })).split('\n').slice(0, 2).join('\n'),
    'Made "Dawn": an empty song at 60 bpm in 3/4, with 134 tempo changes between 60 and 82 bpm, and 3 markers. It is open in Logic and saved as "/Music/Logic/Dawn.logicx", and that file says the same.\n'
    + 'All of that is from "/Desk/Dawn sheet.mid". Its one note stays out. With it the song goes to the end of bar 1.');
  const { beats, unit, markers, tempos } = song('/Music/Logic/Dawn.logicx')!;
  assert.deepEqual([`${beats}/${unit}`, markers], [sheet.time, sheet.markers]);
  assert.ok(sheet.tempos.every(({ at, bpm }, i) => tempos![i]!.at === at && Math.abs(tempos![i]!.bpm - bpm) < 0.001));
  assert.ok(songs.files.has('/Desk/Dawn sheet.mid'), 'the person\'s own file stays');

  assert.match(await ask('logic_new_song', { name: 'Two', from: '/Desk/Dawn sheet.mid', tempo: 90 }), /^With `from`, tempo, time signature and markers come from that file\. Leave the others out\. Nothing was done\.$/);
  assert.match(await ask('logic_new_song', { name: 'Two', from: '/Desk/none.mid' }), /^"\/Desk\/none\.mid" can't be used: there is no such file\. Nothing was done\.$/);
  songs.put('/Desk/a.mid', { midi: Uint8Array.of(1, 2, 3, 4) });
  assert.match(await ask('logic_new_song', { name: 'Two', from: '/Desk/a.mid' }), /^"\/Desk\/a\.mid" can't be used: This is not a MIDI file\. Nothing was done\.$/);
  assert.equal(song('/Music/Logic/Two.logicx'), undefined);
  await hangUp();
});

test('what a MIDI file doesn\'t say is as the standard has it, and what a song can\'t have is refused', () => {
  const none = { tracks: [], tempos: [], times: [], markers: [], exact: true };
  assert.deepEqual(frameIn(none), { tempos: [{ at: 0, bpm: 120 }], time: '4/4', markers: [] });
  assert.deepEqual(frameIn({ ...none, tempos: [{ at: 960, bpm: 90 }, { at: 960, bpm: 80 }, { at: 1920, bpm: 80 }], markers: [{ at: 9, name: 'b\nc ' }, { at: 9, name: ' ' }, { at: 0, name: 'a' }] }),
    { tempos: [{ at: 0, bpm: 120 }, { at: 960, bpm: 80 }], time: '4/4', markers: [{ at: 0, name: 'a' }, { at: 9, name: 'b c' }] });
  assert.deepEqual(frameIn({ ...none, tempos: [{ at: 0, bpm: 90 }] }).tempos, [{ at: 0, bpm: 90 }]);
  assert.throws(() => frameIn({ ...none, times: [{ at: 0, time: '4/4' }, { at: 3840, time: '3/4' }] }), /time signature changes/);
  assert.throws(() => frameIn({ ...none, tempos: [{ at: 0, bpm: 4 }] }), /from 5 to 990, and its 4 doesn't fit/);
  // Writing it down and reading it again changes nothing.
  const frame = frameOf({ ...HARBOR, changes: [{ bar: 5, tempo: 133.33, glide: true }] });
  const { rings, ...again } = frameIn(readMidi(writeSong(frame)));
  assert.equal(rings, 240, 'our own quiet note');
  assert.deepEqual({ ...again, tempos: again.tempos.map(({ at, bpm }) => ({ at, bpm: Math.round(bpm * 100) / 100 })) }, frame);
});

test('notes that ring on after everything else are told, and the song is as long as they are', async () => {
  const { ask, hangUp, songs } = await studio(undefined);
  songs.put('/Desk/strum.mid', { midi: writeMidi({ from: 1, bars: 6, time: '4/4', notes: [{ start: 0, length: 960, pitch: 60, velocity: 90 }, { start: 3 * 3840, length: 2 * 3840, pitch: 40, velocity: 90 }] }, { name: 'steel', pad: false }) });
  assert.match(await ask('logic_new_song', { name: 'Strum', from: '/Desk/strum.mid' }), /\nAll of that is from "\/Desk\/strum\.mid"\. Its 2 notes stay out\. With them the song goes to the end of bar 5\.\n/);
  await hangUp();
  // Both tracks of the file end after 5 bars, 19200 ticks, and the quiet note takes the first 240.
  const file = Buffer.from(writeSong({ ...frameOf({ tempo: 90, time: '4/4', markers: [] }), rings: 4 * 3840 + 1 })).toString('hex');
  assert.match(file, /819600ff2f00.*819410ff2f00$/);
});

test('in a new song the first track is selected, or the answer says why not, and the next tool does it', async () => {
  const { ask, hangUp, logic } = await studio(undefined);
  const { tracks } = logic.wires.ui!;
  // Somebody begins to type right after the song is saved.
  logic.wires.ui!.tracks = async (seen) => { const list = await tracks(seen); logic.front.typing = true; return list; };
  assert.match(await ask('logic_new_song', HARBOR), /that nobody can hear\. No track is selected: Someone is typing in Logic\. logic_add_track and logic_write_part will select one themselves\. The person can delete/);
  Object.assign(logic.wires.ui!, { tracks });
  logic.front.typing = false;
  await logic.clock.pass(5000);
  assert.match(await ask('logic_add_track'), /^Track 2 .* so track 1 "GM Device 1" was selected first/);
  await hangUp();
});

test('the file is like the one that the real Logic opened', () => {
  // Written by hand after the MIDI file standard; apart from the names, and a key that isn't in ours, Logic 13.0.1 got these bytes on 16 Dec 2026.
  const song = '00ff5103068a1b 00ff580404021808 00ff0605496e74726f 83e000ff060444726f70 8cd400ff0603456e64 9e00ff2f00'.replace(/ /g, '');
  const quiet = '00ff03054e6f746573 00900001 8170800000 90d010ff2f00'.replace(/ /g, '');
  const chunk = (hex: string) => `4d54726b${(hex.length / 2).toString(16).padStart(8, '0')}${hex}`;
  assert.equal(Buffer.from(writeSong(frameOf(HARBOR))).toString('hex'), `4d546864000000060001000203c0${chunk(song)}${chunk(quiet)}`);
});

test('every tempo and time signature comes out as it went in', () => {
  for (const tempo of [5, 59.94, 118, 140, 174.5, 990]) assert.ok(Math.abs(readSong(writeSong(frameOf({ tempo, time: '4/4', markers: [] }))).tempo - tempo) < 0.01, `${tempo}`);
  for (const time of ['4/4', '6/8', '7/16', '3/2', '1/1', '15/32']) {
    const { beats, unit, markers: [marker] } = readSong(writeSong(frameOf({ tempo: 120, time, markers: [{ bar: 3, name: 'Bä' }] })));
    assert.deepEqual([`${beats}/${unit}`, marker], [time, { at: 2 * beats * 3840 / unit, name: 'Bä' }]);
  }
});

test('logic_session has the tempo where the playhead stands, and no other one', async () => {
  const { logic, ask, hangUp } = await studio('Before');
  await ask('logic_new_song', { name: 'Quiet Waltz', tempo: 88, time: '3/4', tempoChanges: [{ bar: 9, tempo: 80 }, { bar: 17, tempo: 62 }] });
  const song = async () => (await ask('logic_session')).split('\n').slice(0, 2).join(' | ').replace(/ +cycle.*/, '');
  assert.equal(await song(), '"Quiet Waltz"  88 bpm at the playhead  3/4  key ? | ■ Stopped at 1 1 1 1');
  for (const [bar, bpm] of [[9, 80], [18, 62], [8, 88]]) {
    await logic.wires.ui!.playhead!(await logic.wires.ui!.front(), bar!);
    await logic.clock.pass(1000);
    assert.equal(await song(), `"Quiet Waltz"  ${bpm} bpm at the playhead  3/4  key ? | ■ Stopped at ${bar} 1 1 1`);
  }
  // Nobody looks at the window while someone types. They may be typing another tempo.
  logic.front.typing = true;
  assert.match(await song(), /^"Quiet Waltz"  tempo \?.*■ Stopped at 8 1 1 1/);
  logic.front.typing = false;
  assert.match(await song(), /^"Quiet Waltz"  88 bpm at the playhead/);
  await ask('logic_transport', { action: 'play' });
  assert.match(await song(), /^"Quiet Waltz"  tempo \?.*▶ Playing/);
  await hangUp();
});
