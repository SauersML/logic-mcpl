/** The very first call can be faster than Logic, which says only a moment after the start what it does. Here with the simulated one. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const OLD = { tempo: 90, beats: 3, unit: 4, markers: [], tracks: 2 };

/** The agent is there, and Logic hasn't said a word yet. It does 2.3 s after the start. */
async function early() {
  const all = await together('mcp', { tracks: ['Drums', 'Bass'] }, undefined, ({ wires: { surface }, clock }) => {
    const { onMessage } = surface;
    surface.onMessage = (listener) => { clock.after(2000, () => onMessage(listener)); };
  });
  return { ...all, song: () => all.logic.songs.show(OLD, '/Music/Logic/Night Bus.logicx') };
}

test('a new song as the first call of all is made without a question, because Logic stands still', async () => {
  const { ask, song, hangUp } = await early();
  song();
  assert.match(await ask('logic_new_song', { name: 'Solo', tempo: 126 }), /^Made "Solo"/);
  await hangUp();
});

test('the first call already knows that the person plays', async () => {
  for (const [tool, args, says] of [
    ['logic_new_song', { name: 'Solo', tempo: 126 }, /^The person is playing, and this closes "Night Bus"/],
    ['logic_add_track', {}, /The person was playing/],
    ['logic_add_track', { when: 'next gap' }, /^No gap has come in 2\d s: the person is playing\./],
  ] as const) {
    const { logic, ask, song, hangUp } = await early();
    if (tool === 'logic_new_song') song();
    logic.play();
    assert.match(await ask(tool, args), says);
    assert.equal(logic.state, 'playing');
    await hangUp();
  }
});

test('a first look says what Logic does, and not that it has said nothing', async () => {
  const { ask, hangUp } = await early(), said = await ask('logic_session');
  assert.match(said, /Stopped/);
  assert.doesNotMatch(said, /has not said anything/);
  await hangUp();
});
