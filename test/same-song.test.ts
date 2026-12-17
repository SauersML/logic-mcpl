/** Two projects are open, with the same tracks in them, and the person goes from one to the other. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SameSong } from '../src/same-song.js';
import type { Front } from '../src/wires.js';
import { together } from './together.js';

const at = (project: string | null, title: string): Front => ({ typing: false, dialog: null, project, title });
const [A, B] = [at('/Songs/A.logicx', 'A - Tracks'), at('/Songs/B.logicx', 'B - Tracks')];

test('a call for one song does nothing in another, and says how it goes on', async () => {
  const { logic, ask } = await together('mcpl');
  Object.assign(logic.front, A);
  assert.match(await ask('logic_session'), /^"A"/);
  Object.assign(logic.front, B);
  const why = /^Another project is in front now, "B", and this call was for "A", which you saw last\. .*logic_session shows what is in front, and from then on calls go there\. Nothing was done\.$/;
  assert.match(await ask('logic_set_track', { track: 1, name: 'Drums', mute: true }), why);
  assert.match(await ask('logic_transport', { action: 'play' }), why);
  assert.deepEqual([logic.state, logic.tracks.length, logic.tracks.some(({ mute }) => mute)], ['stopped', 2, false]);

  assert.match(await ask('logic_session'), /^"B"/);
  assert.match(await ask('logic_set_track', { track: 1, name: 'Drums', mute: true }), /[Mm]uted/);
  assert.equal(logic.tracks[0]!.mute, true);
});

test('it also holds in the middle of a call, for the next step and for giving the selection back', async () => {
  const same = new SameSong({ front: async () => A });
  assert.equal(await same.begins(undefined), undefined);
  assert.equal(same.elsewhere(at('/Songs/A.logicx', 'A - Mixer')), undefined);
  assert.equal(same.elsewhere(B), 'Another project is in front now, "B"');
  await same.ends(undefined, true);
  assert.equal(same.elsewhere(B), undefined, 'a look is for whatever is in front');
});

test('the same song in another window is the same, and one that was opened from here is known at once', async () => {
  let front: Front = at(null, 'Untitled - Tracks');
  const same = new SameSong({ front: async () => front });
  same.knows(front);
  front = at(null, 'Untitled - Mixer');
  assert.equal(await same.begins(undefined), undefined);
  front = at(null, 'Untitled 2 - Tracks');
  assert.match(String(await same.begins(undefined)), /"Untitled 2", and this call was for "Untitled"/);

  assert.equal(await same.begins('opens'), undefined);
  front = B;
  await same.ends('opens', false);
  assert.match(String(await same.begins(undefined)), /"B", and this call was for "Untitled"/, 'it went wrong, so nobody has said that B is open');
  await same.ends('opens', true);
  assert.equal(await same.begins(undefined), undefined);

  front = at('/Elsewhere/B.logicx', 'B - Tracks');
  assert.match(String(await same.begins(undefined)), /"\/Elsewhere\/B\.logicx", and this call was for "\/Songs\/B\.logicx"/, 'the same name in another folder');
});

test('if nothing can be read, the tool finds out itself', async () => {
  let front: Front | Error = A;
  const same = new SameSong({ front: async () => { if (front instanceof Error) throw front; return front; } });
  same.knows(front);
  for (const now of [new Error('The screen is locked'), { typing: true }, { ...at(null, ''), dialog: 'Hello' }, at(null, 'Control Surface Setup')]) {
    front = now;
    assert.equal(await same.begins(undefined), undefined);
    assert.equal(same.elsewhere(B), 'Another project is in front now, "B"');
  }
  assert.equal(await new SameSong().begins(undefined), undefined);
});

test('with no song open an edit does nothing and says what brings one, except where none is needed', async () => {
  const none = { front: async () => at(null, '') };
  assert.equal(await new SameSong(none).begins(undefined), 'Logic shows no window of a song, so there is nothing to do this in');
  assert.match(String(await new SameSong(none, () => true).begins(undefined)), /in\. logic_open_song opens a song, and logic_new_song makes one$/);
  assert.equal(await new SameSong(none).begins(undefined, true), undefined);
  for (const song of ['opens', 'file'] as const) assert.equal(await new SameSong(none).begins(song), undefined);
});
