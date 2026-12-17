import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const OLD = { tempo: 90, beats: 4, unit: 4, markers: [], tracks: 1 };
const NIGHT_BUS = '/Music/Logic/Night Bus.logicx';

/** An agent, and a simulated Logic with somebody's song open. */
async function studio() {
  const all = await together('mcpl', {});
  const { songs, clock } = all.logic;
  songs.put(NIGHT_BUS, { song: OLD });
  songs.show(OLD, NIGHT_BUS);
  await clock.pass(1000);
  return { ...all, songs, written: (path: string) => songs.files.get(path)!.written };
}

test('a song made here, a part, saved, and the next song: the first one is complete on the disk', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  const waltz = '/Music/Logic/Waltz.logicx';
  assert.match(await ask('logic_new_song', { name: 'Waltz', time: '3/4' }), /^Made "Waltz"/);
  assert.match(await ask('logic_write_part', { part: 'time 3/4\n1-2 | C3 E3 G3 |' }), /^6 notes are on track 2/);
  const before = written(waltz);
  assert.equal(await ask('logic_new_song', { name: 'Next' }), '"Waltz" has something unsaved, so it stays open. logic_save saves it, and then you can ask again. Nothing was done.');

  assert.match(await ask('logic_save'), /^Saved "Waltz" where it was, "\/Music\/Logic\/Waltz\.logicx"\. Its file was written \d s ago, and the time before that \d+ s ago\.$/);
  assert.ok(written(waltz) > before);
  assert.equal(songs.edited, false);
  assert.match(await ask('logic_new_song', { name: 'Next' }), /^Made "Next"[^]*\n"Waltz" is closed\. It had nothing unsaved\.$/);
  assert.equal(logic.front.project, '/Music/Logic/Next.logicx/');
  assert.deepEqual(songs.pressed, ['Save', 'Cancel', 'Save']); // for the first song, for the refusal, for the next
  await hangUp();
});

test('somebody else\'s song is saved only with its name', async () => {
  const { ask, hangUp, songs, written } = await studio();
  songs.edited = true;
  const before = written(NIGHT_BUS);
  assert.equal(await ask('logic_save'), 'The open song is "Night Bus", and it wasn\'t made from here. If the person wants it saved, call again with name: "Night Bus". Nothing was done.');
  assert.equal(await ask('logic_save', { name: 'Waltz' }), 'The open song is "Night Bus", not "Waltz". Nothing was done.');
  assert.match(await ask('logic_new_song', { name: 'Next' }), /^"Night Bus" is still open, because Logic asked: .* Ask them\. If they want it saved, logic_save does that with name: "Night Bus"\. Nothing was done\.$/);
  assert.deepEqual([written(NIGHT_BUS), songs.edited], [before, true]);
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Saved "Night Bus"/);
  assert.ok(written(NIGHT_BUS) > before);
  await hangUp();
});

test('nothing is saved while Logic is busy or somebody is, or if the song has no name of its own', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  const before = written(NIGHT_BUS);
  const refused = async (why: RegExp) => {
    assert.match(await ask('logic_save', { name: 'Night Bus' }), why);
    assert.deepEqual([written(NIGHT_BUS), songs.pressed], [before, []]);
  };
  logic.front.typing = true;
  await refused(/^Someone is typing in Logic\. Nothing was done\.$/);
  logic.front.typing = false;
  logic.front.dialog = 'Hello';
  await refused(/^A dialog is open in Logic, and only the person can answer it: "Hello"\. Nothing was done\.$/);
  logic.front.dialog = null;
  logic.behind = true;
  await ask('logic_transport', { action: 'play' });
  await refused(/^Logic is behind another program, and there it saves a song only when it closes\. You started playback; stop it with logic_transport first\. Nothing was done\.$/);
  logic.stop();
  logic.record();
  await logic.clock.pass(3000);
  await refused(/^Logic is behind another program, and there it saves a song only when it closes\. A take is running: somebody is recording, so wait until that has ended\. Nothing was done\. The person was recording\.$/);
  logic.stop();
  logic.behind = false;
  await logic.clock.pass(1000);

  songs.put('/Music/Logic/Untitled.logicx', { song: OLD });
  songs.show(OLD, '/Music/Logic/Untitled.logicx');
  await logic.clock.pass(1000);
  assert.match(await ask('logic_session'), /^"Untitled"/); // from here on, calls are for this one
  assert.match(await ask('logic_save'), /^"Untitled" has never been saved under a name of its own, so the person has to do that first, with File > Save As… in Logic\. Nothing was done\.$/);
  assert.deepEqual(songs.pressed, []);
  await hangUp();
});

test('a grey Save is never taken for a saved song', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  const before = written(NIGHT_BUS);
  songs.edited = true;
  logic.grey.add('File > Save');
  await logic.clock.pass(12 * 60_000);
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Save is greyed out in Logic, so "Night Bus" was not saved\. What is on the disk is from 12 min \d+ s ago\. This doesn't mean that everything is saved: .* Nothing was done\.$/);
  assert.deepEqual([written(NIGHT_BUS), songs.pressed], [before, []]);
  logic.grey.clear();
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Saved "Night Bus"/);
  await hangUp();
});

test('behind another program the song is closed with "Save" and opened again, and what was ours in it still is', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  const waltz = '/Music/Logic/Waltz.logicx';
  assert.match(await ask('logic_new_song', { name: 'Waltz', time: '3/4' }), /^Made "Waltz"/);
  assert.match(await ask('logic_write_part', { part: 'time 3/4\n1-2 | C3 E3 G3 |' }), /^6 notes are on track 2/);
  const before = written(waltz);
  logic.behind = true;
  assert.match(await ask('logic_save'), /^Saved "Waltz" where it was, "\/Music\/Logic\/Waltz\.logicx"\. Its file was written \d+ s ago, and the time before that \d+ s ago\.\nLogic is behind another program, and there it saves a song only when it closes\. So the song was closed with "Save" and opened again\. Another track may be selected now, the playhead may stand somewhere else, and Undo may not reach back to before that\.$/);
  assert.ok(written(waltz) > before);
  assert.deepEqual([logic.front.project, logic.behind, songs.edited, songs.pressed], [`${waltz}/`, true, false, ['Save', 'Save']]);
  assert.match(await ask('logic_save'), /^There was nothing to save in "Waltz"\. Its file, .*, and the song closed without a question\.\nLogic is behind another program, .* So the song was closed and opened again\./);

  logic.behind = false;
  const { name } = logic.tracks[1]!;
  assert.match(await ask('logic_remove_track', { track: 2, name }), /^Took back track 2 /);
  await hangUp();
});

test('behind another program, too, somebody else\'s song is saved only with its name', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  Object.assign(songs, { edited: true });
  logic.behind = true;
  const before = written(NIGHT_BUS);
  assert.match(await ask('logic_save'), /^The open song is "Night Bus", and it wasn't made from here\. .*Nothing was done\.$/);
  assert.deepEqual([written(NIGHT_BUS), songs.pressed, songs.edited], [before, [], true]);
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Saved "Night Bus" [^]* closed with "Save" and opened again\./);
  await hangUp();
});

test('a save that the disk doesn\'t show is an unknown one', async () => {
  const { ask, hangUp, logic, songs } = await studio();
  songs.edited = true;
  await logic.clock.pass(1000);
  songs.savesMs = Infinity; // Logic takes the press, and its light goes out all the same
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Unknown: Save was pressed once for "Night Bus", but its file is from \d+ s ago, as before\. Either there was nothing to save, or Logic didn't do it\./);
  songs.savesMs = 800;
  songs.shows = 'The disk is full.';
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Unknown: "Night Bus" should be saved, and now Logic shows a window: "The disk is full\."/);
  await hangUp();
});

test('a second save with nothing new is no unknown one, if Logic doesn\'t write the song again', async () => {
  const { ask, hangUp, logic, songs, written } = await studio();
  songs.rewrites = false;
  const before = written(NIGHT_BUS);
  const save = () => ask('logic_save', { name: 'Night Bus' });
  const nothing = /^There was nothing to save in "Night Bus"\. Its file, "\/Music\/Logic\/Night Bus\.logicx", was written \d+ s ago, and Logic's SAVE light was dark before Save was pressed and ever since\.$/;
  assert.match(await save(), nothing);
  assert.equal(written(NIGHT_BUS), before);
  songs.edited = true;
  await logic.clock.pass(1000);
  assert.match(await save(), /^Saved "Night Bus"/);
  assert.ok(written(NIGHT_BUS) > before);
  assert.match(await save(), nothing);
  await hangUp();
});

test('with a picture: the one that Logic puts into the song, and the words alone if there is none', async () => {
  const asked: [string, number][] = [];
  let jpeg: Uint8Array | undefined = Uint8Array.of(255, 216, 255, 217);
  const { raw, hangUp, logic: { songs, clock } } = await together('mcpl', {}, undefined, (logic) => {
    logic.songs.picture = async (path, since) => { asked.push([path, since]); return jpeg; };
    logic.songs.put(NIGHT_BUS, { song: OLD });
    logic.songs.show(OLD, NIGHT_BUS);
  });
  const save = async (more: object) => { songs.edited = true; return (await raw('logic_save', { name: 'Night Bus', ...more })).content; };
  const before = clock.now();
  const [words, picture] = await save({ picture: true });
  assert.match(words!.text!, /^Saved "Night Bus" [^]*\n\nThe picture is the one that Logic itself has just put into the song/);
  assert.deepEqual(picture, { type: 'image', data: '/9j/2Q==', mimeType: 'image/jpeg' });
  assert.equal(asked[0]![0], NIGHT_BUS);
  assert.ok(asked[0]![1] >= before && asked[0]![1] < songs.files.get(NIGHT_BUS)!.written);

  asked.length = 0;
  assert.equal((await save({})).length, 1);
  assert.deepEqual(asked, [], 'it costs a lot, so only for those who ask');
  jpeg = undefined;
  const alone = await save({ picture: true });
  assert.equal(alone.length, 1);
  assert.match(alone[0]!.text!, /^Saved "Night Bus" [^]*\n\nNo picture: Logic has put no new one into the song\.$/);
  await hangUp();

  const without = await together('mcpl', {});
  assert.match(await without.ask('logic_save', { picture: true }), /picture/, 'where no picture can come, it is not offered');
  await without.hangUp();
});
