/** Several changes to a copy in one call, while Logic has it open: it is closed, changed and opened again, or nothing happens. The files themselves are in song-files.test.ts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnyChange, SongFiles } from '../src/song-files.js';
import { together } from './together.js';

const SONG = { tempo: 90, beats: 4, unit: 4, markers: [], tracks: 2 };
const TRY = '/Music/Logic/Try.logicx';
const STEPS = [
  { tool: 'logic_set_track', arguments: { track: 1, name: 'Keys', newName: 'Piano' } },
  { tool: 'logic_set_track', arguments: { track: 1, name: 'Keys', volumeDb: -4 } },
];

/** An agent, a simulated Logic with the copy open and its playhead at bar 9, and files that only say what they were asked for. */
async function studio() {
  const did: string[] = [], made: AnyChange[][] = [];
  const now: { refuses?: 'rehearse' | 'change' | undefined } = {};
  const more: Parameters<typeof together>[4] = {};
  const all = await together('mcpl', {}, undefined, (logic) => {
    const { songs } = logic;
    const say = (what: string) => { did.push(`${what}, ${logic.front.project ? 'open' : 'closed'}`); };
    const files = {
      read: async () => ({ file: 'as it was', savedBy: 'an older Logic', tracks: [{ track: 1, name: 'Keys', faderDb: -1, pan: 0, muted: false }], others: [], unknown: [], absent: [], wrong: null }),
      rehearse: async () => { say('rehearse'); if (now.refuses === 'rehearse') throw new Error("Track 1 is called 'Organ', not 'Keys'"); },
      copy: async (_: string, name = 'Try copy') => { say('copy'); songs.put(`/Music/Logic/${name}.logicx`, { song: SONG }); return { copy: `/Music/Logic/${name}.logicx`, file: 'as it was', savedBy: 'an older Logic', tracks: 1, canChange: true, monitoring: [], autosave: false }; },
      change: async (_: string, changes: AnyChange[], file: string) => {
        say('change');
        assert.equal(file, 'as it was');
        if (now.refuses === 'change') throw new Error('The disk is full');
        made.push(changes);
        return { changed: changes.map((one) => ({ ...one, was: one.set === 'name' ? 'Keys' : -1, now: one.to })) };
      },
    } as unknown as SongFiles;
    more.songs = { folder: '/Music/Logic', shelf: songs, files };
  }, more);
  const { logic, ask } = all, { songs, clock } = logic;
  songs.put(TRY, { song: SONG });
  songs.show(SONG, TRY);
  await clock.pass(1000);
  assert.equal(await ask('logic_playhead', { at: '9' }), 'The playhead is at 9 1 1 1.');
  await clock.pass(200_000); // whoever has opened the song does something else by now
  return { ...all, songs, did, made, now, go: (args: object = {}) => ask('logic_together', { song: 'Try', steps: STEPS, ...args }), inFront: () => logic.front.project, bar: () => Math.round(logic.position / 3840) + 1 };
}

test('a copy that is open is closed, changed and opened again, with the playhead where it was', async () => {
  const { go, hangUp, did, made, inFront, bar } = await studio();
  assert.equal(await go(), 'In "Try", all 2 steps are done:\n'
    + '1. track 1 "Keys": called "Piano" (was "Keys").\n'
    + '2. track 1 "Keys": volume -4.0 dB (was -1.0 dB).\n'
    + 'Nothing else in its file is different.\n'
    + '"Try" was open in Logic and was closed for this. It is open again. The playhead is at 9 1 1 1, as before.');
  assert.deepEqual(did, ['rehearse, open', 'change, closed']);
  assert.deepEqual(made[0]!.map(({ set }) => set), ['fader', 'name'], 'the new name comes last, so that every step finds its track');
  assert.deepEqual([inFront(), bar()], [`${TRY}/`, 9]);
  await hangUp();
});

test('with a new name it goes on in a new copy, and the old one stays as it is', async () => {
  const { go, hangUp, did, inFront } = await studio();
  const said = await go({ as: 'Try 2', steps: STEPS.slice(1) });
  assert.match(said, /^"Try 2" is a new copy of "Try"\. In "Try 2", the step is done:\n1\. track 1 "Keys": volume -4\.0 dB/);
  assert.match(said, /\n"Try" is open in Logic and was left alone\. What isn't saved there isn't in the copy\. logic_open_song opens "Try 2"\.$/);
  assert.deepEqual(did, ['rehearse, open', 'copy, open', 'change, open']);
  assert.equal(inFront(), `${TRY}/`);
  await hangUp();
});

test('what can\'t be done is known before anything is closed', async () => {
  const { go, ask, hangUp, songs, did, made, now, inFront } = await studio();
  const refused = async (why: RegExp, args?: object) => {
    const said = await go(args);
    assert.match(said, why);
    assert.match(said, /Nothing was (?:changed|done)\.$/);
    assert.deepEqual([made.length, inFront()], [0, `${TRY}/`]);
    assert.ok(!did.some((one) => one.includes('closed')), did.join());
  };
  now.refuses = 'rehearse';
  await refused(/^Track 1 is called 'Organ', not 'Keys'\./);
  now.refuses = undefined;
  await refused(/^Step 2, logic_set_track: Give at least one of .*\. So none of the 2 steps was done\. /, { steps: [STEPS[0], { tool: 'logic_set_track', arguments: { track: 1, name: 'Keys' } }] });
  await refused(/^Step 2, logic_set_track: song is said once, for all steps\./, { steps: [STEPS[0], { tool: 'logic_set_track', arguments: { track: 1, name: 'Keys', mute: true, song: 'Try' } }] });
  await refused(/^Step 1, logic_set_track: .*volumeDb/, { steps: [{ tool: 'logic_set_track', arguments: { track: 1, name: 'Keys', volumeDb: 'loud' } }, STEPS[1]] });
  await refused(/tool/, { steps: [{ tool: 'logic_bounce', arguments: {} }] });
  songs.edited = true;
  await refused(/^"Try" is still open, because Logic asked: /);
  await hangUp();
});

test('a song that a person is in is never closed: the changes go into a new copy', async () => {
  type Logic = Awaited<ReturnType<typeof studio>>['logic'];
  const there: [string, (logic: Logic) => void, RegExp, string?][] = [
    ['at the Mac, with Logic in front', (logic) => { logic.person = true; }, /somebody is at work in Logic/, '\nThe person was at work in Logic.'],
    ['selected another track a while ago', (logic) => logic.select(logic.tracks[1]!), /somebody did something in it \d+ s ago/],
    ['listens', (logic) => logic.play(), /Logic is playing/, '\nThe person was playing.'],
  ];
  for (const [what, does, why, beside = ''] of there) {
    const { go, hangUp, logic, did, made, inFront } = await studio();
    does(logic);
    await logic.clock.pass(20_000);
    const before = [logic.state, logic.selected];
    const said = await go();
    assert.match(said, /^"Try copy" is a new copy of "Try"\. In "Try copy", all 2 steps are done:\n1\. /, what);
    assert.match(said, /\n"Try" is open in Logic and was left alone: .*\. What isn't saved there isn't in the copy\. logic_open_song opens "Try copy" once they have finished\.(?:\nThe person was .*)?$/, what);
    assert.ok(said.endsWith(`finished.${beside}`), `${what}: ${said}`);
    assert.match(said, why, what);
    assert.deepEqual(did, ['rehearse, open', 'copy, open', 'change, open'], what);
    assert.deepEqual([logic.state, logic.selected], before, what);
    assert.deepEqual([made.length, inFront()], [1, `${TRY}/`], what);
    assert.match(await go({ as: 'Try 2' }), /^"Try 2" is a new copy of "Try"\..*\n"Try" is open in Logic and was left alone\./s, what);
    assert.equal(inFront(), `${TRY}/`, what);
    await hangUp();
  }
});

test('volume, pan and mute are changed live beside the person, and they keep everything else', async () => {
  const { go, hangUp, logic, did, made, inFront, bar } = await studio();
  logic.person = true;
  const [first, second] = logic.tracks as [typeof logic.tracks[0], typeof logic.tracks[0]];
  const live = [
    { tool: 'logic_set_track', arguments: { track: 2, name: second!.name, mute: true } },
    { tool: 'logic_set_track', arguments: { track: 1, name: first!.name, volumeDb: -4 } },
  ];
  const said = await go({ steps: live });
  assert.match(said, /^The person is in "Try" \(somebody is at work in Logic\), so it stayed open, and all 2 steps were done live in it\. They see and hear it\. It isn't saved yet:\n1\. Track 2 .*muted.*\n2\. Track 1 .*-4\.\d dB/);
  assert.deepEqual([second!.mute, first!.mute, logic.selected, bar(), inFront()], [true, false, first, 9, `${TRY}/`]);
  assert.deepEqual([made.length, did.some((one) => /copy|closed/.test(one))], [0, false], 'no file was touched');

  assert.match(await go({ steps: [live[1]!, { tool: 'logic_set_track', arguments: { track: 2, name: 'Organ', mute: false } }, live[0]!] }),
    /^Only in part: Step 2: .*"Organ".* The step after it was not tried\. Done before that, live in "Try":\n1\. Track 1 /);
  assert.match(await go({ steps: [{ tool: 'logic_set_track', arguments: { track: 2, name: 'Organ', mute: false } }, live[1]!] }), /^Step 1: .*"Organ".* Nothing was done\. Nor was any other step\. The person is in "Try", so it was to be changed live\. With as, all of it goes into a new copy instead\. The person was at work in Logic\.$/);
  assert.equal(second!.mute, true);
  await hangUp();
});

test('what can not be done beside the person is named, and goes into a new copy', async () => {
  const { go, hangUp, logic, did } = await studio();
  logic.person = true;
  assert.match(await go(), /"Try" is open in Logic and was left alone: somebody is at work in Logic, and step 1, logic_set_track, can't be done beside them in the open song\. /);
  assert.ok(did.includes('copy, open'));
  await hangUp();
});

test('if the change fails after all, the song is opened again as it was', async () => {
  const { go, hangUp, did, now, inFront } = await studio();
  now.refuses = 'change';
  assert.equal(await go(), 'The disk is full. Nothing was changed. "Try" was closed for this and is open again, as it was.');
  assert.deepEqual([did, inFront()], [['rehearse, open', 'change, closed'], `${TRY}/`]);
  assert.match(await go({ as: 'Try 2' }), /^The disk is full\. "Try 2" was made before that, a copy with nothing changed in it\. Nothing was changed\.$/);
  assert.equal(inFront(), `${TRY}/`);
  await hangUp();
});

test('if Logic doesn\'t open it again, the answer says what is in the file, and how to open it', async () => {
  const { go, hangUp, songs, inFront } = await studio();
  songs.opensMs = Infinity;
  const said = await go();
  assert.match(said, /^Unknown: ".*Try\.logicx" should open|^Unknown: Logic was asked once to open ".*Try\.logicx"/);
  assert.match(said, /\nBefore that, "Try" was closed\. In "Try", all 2 steps are done:\n1\. /);
  assert.notEqual(inFront(), `${TRY}/`);
  await hangUp();
});
