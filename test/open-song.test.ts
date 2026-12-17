import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SavedSong, SongFiles } from '../src/song-files.js';
import { together } from './together.js';

const OLD = { tempo: 90, beats: 3, unit: 4, markers: [], tracks: 2 };
const NIGHT_BUS = '/Music/Logic/Night Bus.logicx';
const LINE = '1 -12 ~ 3 -3 ~ 5 -9';
const NOT_OURS = '\nNo line in it is known here as one of yours. So logic_automate draws nothing where something moves already, also if you have drawn that before this server started.'
  + '\nNone of its tracks is known here as one of yours, so logic_remove_track takes none of them away.';

/** An agent, and a simulated Logic with somebody's song open. */
async function studio() {
  const all = await together('mcpl', {});
  const { songs, clock, front } = all.logic;
  songs.put(NIGHT_BUS, { song: OLD });
  songs.show(OLD, NIGHT_BUS);
  await clock.pass(1000);
  return { ...all, songs, open: (song: string, more: object = {}) => all.ask('logic_open_song', { song, ...more }), inFront: () => front.project };
}

/** The same with a song of the agent's own: a part on a track, and a line on its volume. */
async function solo() {
  const all = await studio(), { ask, logic } = all;
  assert.match(await ask('logic_new_song', { name: 'Solo', tempo: 126 }), /^Made "Solo"/);
  assert.match(await ask('logic_write_part', { part: '1-8 | C1 C1 C1 C1 |' }), /^32 notes are on track 2/);
  const track = () => logic.tracks[1]!, here = { track: 2, name: track().name, what: 'volume' };
  const points = () => logic.automation.line(track(), 'Volume').map(({ at, value }) => [at / 3840 + 1, Math.round(value)]);
  return { ...all, points, draw: (curve: string) => ask('logic_automate', { ...here, curve }), song: () => logic.tracks.map(({ name, notes }) => [name, notes.length]) };
}

test('a song of ours is closed and opened anew: all that was saved is there, and what was ours still is', async () => {
  const { open, ask, hangUp, songs, song, points, draw } = await solo();
  assert.match(await draw(LINE), / moves now, /);
  songs.edited = true;
  assert.equal(await open('Solo', { again: true }), '"Solo" has something unsaved, so it stays open. logic_save saves it, and then you can ask again. Nothing was done.');
  assert.match(await ask('logic_save'), /^Saved "Solo"/);
  const before = [song(), points()];

  assert.equal(await open('Solo'), '"Solo" is open already, and was left as it is. With again: true it is closed and opened anew.');
  assert.match(await open('Solo.logicx', { again: true }), /^"Solo" is open, as it was saved \d+ s ago: 126 bpm, 4\/4\. "Solo" was closed first\. It had nothing unsaved\.\nLogic shows 2 tracks in it\.$/);
  assert.deepEqual([song(), points()], before);
  assert.deepEqual(before[1], [[1, -12], [3, -3], [5, -9]]);

  assert.match(await draw('1 -10 ~ 3 -2 ~ 5 -8'), /Before, the line there was: /, 'so a line can still be corrected');
  assert.deepEqual(points(), [[1, -10], [3, -2], [5, -8]]);
  assert.match(await ask('logic_remove_track', { track: 2, name: song()[1]![0] }), /Nothing was done|undo|taken/i);
  await hangUp();
});

test('what wasn\'t saved is gone then, and the next line begins from what is there, not from what we remember', async () => {
  const { open, hangUp, songs, song, points, draw, ask } = await solo();
  assert.match(await ask('logic_save'), /^Saved "Solo"/);
  const saved = song();
  assert.match(await draw(LINE), / moves now, /);
  assert.equal(points().length, 3);
  songs.edited = false; // as if somebody had pressed Don't Save
  assert.match(await open('Solo', { again: true }), /^"Solo" is open, /);
  assert.deepEqual([song(), points()], [saved, []]);

  const said = await draw('1 -10 ~ 3 -2');
  assert.match(said, / moves now, /);
  assert.doesNotMatch(said, /Before, the line there was/);
  await hangUp();
});

test('a song that is there already: its tempo and time come from its file, and nothing in it counts as ours', async () => {
  const { open, ask, hangUp, songs, inFront } = await studio();
  const far = '/Volumes/Songs/Far Away.logicx';
  songs.put(far, { song: { ...OLD, tempos: [{ at: 0, bpm: 90 }, { at: 11520, bpm: 60 }] } });
  await ask('logic_new_song', { name: 'Solo' });
  await ask('logic_save');

  const said = await open('Night Bus');
  assert.match(said, /^"Night Bus" is open, as it was saved \d+ s ago: 90 bpm, 3\/4\. "Solo" is closed\. It had nothing unsaved\.\nLogic shows 2 tracks in it\.\n/);
  assert.ok(said.endsWith(NOT_OURS), said);
  assert.equal(inFront(), `${NIGHT_BUS}/`);
  assert.match(await ask('logic_session'), /90(?:\.0+)? bpm[^]*3\/4|3\/4[^]*90(?:\.0+)? bpm/);

  assert.match(await open(far), /^"Far Away" is open, as it was saved \d+ s ago: its tempo changes on the way, 3\/4\. "Night Bus" is closed\./);
  assert.equal(inFront(), `${far}/`);
  assert.ok((await open('Solo')).endsWith(NOT_OURS), 'another song was in front since then, so nobody followed its tracks');
  await hangUp();
});

test('a song that would lose tracks isn\'t opened unless that is wanted, and plug-ins that aren\'t here are told', async () => {
  let said: Pick<SavedSong, 'wrong' | 'absent'> & Partial<SavedSong> | Error = { wrong: 'The song has 4 tracks, but says that it has 3. Logic would lose some of them', absent: [] };
  const files = { read: async () => { if (said instanceof Error) throw said; return { savedBy: 'Logic 13', tracks: [], others: [], unknown: [], ...said }; } } as unknown as SongFiles;
  const more: Parameters<typeof together>[4] = {};
  const { ask, hangUp, logic: { songs, clock, front } } = await together('mcpl', {}, undefined, (logic) => { more.songs = { folder: '/Music/Logic', shelf: logic.songs, files }; }, more);
  songs.put(NIGHT_BUS, { song: OLD });
  songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  songs.show(OLD, NIGHT_BUS);
  await clock.pass(1000);

  const before = front.project;
  assert.equal(await ask('logic_open_song', { song: 'Waltz' }), '"Waltz" wasn\'t opened. The song has 4 tracks, but says that it has 3. Logic would lose some of them. '
    + 'If the song were saved then, what is lost would stay lost. With anyway: true it is opened all the same. Nothing was done.');
  assert.equal(front.project, before);
  assert.match(await ask('logic_open_song', { song: 'Waltz', anyway: true }), /^"Waltz" is open, /);

  said = { wrong: null, absent: [{ name: 'Far Away', maker: 'Some' }] };
  assert.match(await ask('logic_open_song', { song: 'Night Bus' }), /^"Night Bus" is open, [^]*\nNot found among this Mac's plug-ins: "Far Away" by "Some"\. The song may sound different without it\./);
  said = { wrong: null, absent: [], tracks: [{ track: 1 }, { track: 2, monitoring: true }, { track: 5, monitoring: true }] };
  assert.match(await ask('logic_open_song', { song: 'Waltz' }), /^"Waltz" is open, [^]*\nTracks 2, 5 have Input Monitoring on: while the song is open in Logic, a microphone that is connected may be heard\./);
  songs.put('/Music/Logic/Third.logicx', { song: OLD });
  said = new Error('This song was saved by a version of Logic whose files nobody here has read yet');
  assert.match(await ask('logic_open_song', { song: 'Third' }), /^"Third" is open, /);
  await hangUp();
});

test('with no song open it only opens one', async () => {
  const { open, hangUp, songs } = await studio();
  songs.show(undefined, null, '');
  assert.match(await open('Night Bus'), /^"Night Bus" is open, as it was saved \d+ s ago: 90 bpm, 3\/4\.\nLogic shows 2 tracks/);
  assert.deepEqual(songs.pressed, []);
  await hangUp();
});

test('nothing is closed for a song that isn\'t there, or while somebody or Logic is busy', async () => {
  const { open, ask, hangUp, logic, songs, inFront } = await studio();
  songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  const refused = async (why: RegExp, song = 'Waltz') => {
    const said = await open(song);
    assert.match(said, why);
    assert.match(said, /Nothing was done\.(?: The person was playing\.)?$/);
    assert.equal(inFront(), `${NIGHT_BUS}/`);
  };
  await refused(/^There is no song at "\/Music\/Logic\/Walz\.logicx"\. The person knows/, 'Walz');
  await refused(/^"\/Music\/Logic\/Waltz\.mid" is no song of Logic's/, '/Music/Logic/Waltz.mid');
  await refused(/^Give the name of a song alone, or its whole path\./, '../Waltz');
  logic.front.typing = true;
  await refused(/^Someone is typing in Logic\./);
  logic.front.typing = false;
  logic.front.dialog = 'Hello';
  await refused(/^A dialog is open in Logic/);
  logic.front.dialog = null;
  songs.edited = true;
  await refused(/^"Night Bus" is still open, because Logic asked: .* If they want it saved, logic_save does that with name: "Night Bus"\./);
  songs.edited = false;
  logic.play();
  await logic.clock.pass(1000);
  await refused(/^The person is playing, and this closes "Night Bus"\. .*call again with sure: true\. Nothing was done\./);
  await hangUp();
});

const LACKS = (name: string) => `The plug-in named “${name}” isn’t available on your system. Choose another plug-in, or quit Logic Pro and install the plug-in.`;

test('a song that needs plug-ins which aren\'t there opens all the same, and the answer names them', async () => {
  const { open, ask, hangUp, logic, songs, inFront } = await studio();
  songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  songs.missing = [LACKS('Rusty Gate'), LACKS('Tin Roof'), LACKS('Rusty Gate')].join(' ');
  assert.match(await open('Waltz'), /^"Waltz" is open[^]*\nLogic says that these plug-ins aren't on this Mac: "Rusty Gate", "Tin Roof"\. The song may sound different without them\.\n/);
  assert.deepEqual([inFront(), songs.pressed], ['/Music/Logic/Waltz.logicx/', ['Continue']]);

  songs.missing = `${LACKS('Rusty Gate')} “Keys” sends to a MIDI port named “Old Box” that isn’t there.`;
  assert.match(await open('Night Bus'), /\nAs it opened, Logic said: ".*Rusty Gate.*Old Box.*"\n/);

  // The list may come only after a long time of loading.
  Object.assign(songs, { busy: 'Tin Roof', opensMs: 80_000 });
  songs.pressed.length = 0;
  assert.match(await open('Waltz'), /^"Waltz" is open[^]*Old Box/);
  assert.deepEqual([inFront(), songs.pressed], ['/Music/Logic/Waltz.logicx/', ['Continue']]);
  Object.assign(songs, { busy: undefined, opensMs: 3000 });
  assert.match(await open('Night Bus'), /^"Night Bus" is open/);

  // Saving from behind closes and opens it, and the list comes again.
  songs.edited = true;
  logic.behind = true;
  songs.pressed.length = 0;
  assert.match(await ask('logic_save', { name: 'Night Bus' }), /^Saved "Night Bus" [^]* closed with "Save" and opened again\./);
  assert.deepEqual([inFront(), songs.pressed], [`${NIGHT_BUS}/`, ['Save', 'Continue']]);
  await hangUp();
});

test('"Continue" is pressed only in that list, and only once', async () => {
  const { open, hangUp, songs } = await studio();
  songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  songs.missing = 'This song was made by a newer Logic.';
  assert.match(await open('Waltz'), /^Unknown: .* should open, and now Logic shows a window: "This song was made by a newer Logic\." We pressed nothing in it, and nothing else works/);
  assert.deepEqual(songs.pressed, []);
  await hangUp();

  const stuck = await studio();
  stuck.songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  Object.assign(stuck.songs, { missing: LACKS('Tin Roof'), stubborn: 'Continue' });
  assert.match(await stuck.open('Waltz'), /^Unknown: .* "Continue", its only button, was to be pressed once, and it is still there\. Nothing else works until it is gone\./);
  assert.deepEqual(stuck.songs.pressed, ['Continue']);
  await stuck.hangUp();
});

test('if the other song doesn\'t come, it says that the first one is closed', async () => {
  const { open, hangUp, songs, inFront } = await studio();
  songs.put('/Music/Logic/Waltz.logicx', { song: OLD });
  songs.opensMs = Infinity;
  assert.match(await open('Waltz'), /^Unknown: Logic was asked once to open "\/Music\/Logic\/Waltz\.logicx", and nothing has come\. .* "Night Bus" is closed\. It had nothing unsaved\.$/);
  assert.equal(inFront(), null);
  songs.shows = 'Some plug-ins are missing.';
  assert.match(await open('Waltz'), /^Unknown: .* should open, and now Logic shows a window: "Some plug-ins are missing\."/);
  await hangUp();
});
