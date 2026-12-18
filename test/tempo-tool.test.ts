/** The whole open song at another tempo. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

test('the song goes slower, and the session knows it', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', { name: 'Voice', kind: 'audio' }], tempo: 120 });
  assert.equal(await ask('logic_set_tempo', { tempo: 92.5 }), 'The song is at 92.5 bpm now. It was at 120, and the same call with that takes it back. '
    + 'If anything recorded is in it, that has kept its own speed unless Flex Time is on for it, and is out of step now. '
    + "Whether it has other tempos further on can't be seen, because it has no file yet that says so.");
  assert.equal(logic.tempo, 92.5);
  assert.match(await ask('logic_session'), /92\.5 bpm/);
  assert.equal(await ask('logic_set_tempo', { tempo: 92.5 }), 'The song is at 92.5 bpm already. Nothing was changed.');
  await hangUp();
});

test('a song with several tempos is left alone, and one that plays goes on afterwards', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums'], tempo: 120 });
  await ask('logic_new_song', { name: 'Ritual', tempo: 88, tempoChanges: [{ bar: 9, tempo: 70 }] });
  assert.match(await ask('logic_set_tempo', { tempo: 100 }), /^The song's file has 2 tempos on the way, and nobody knows which of them this would change\. .* Nothing was done\.$/);
  assert.equal(logic.tempo, 88);
  await ask('logic_new_song', { name: 'Plain', tempo: 88 });
  assert.equal(await ask('logic_set_tempo', { tempo: 100 }), 'The song is at 100 bpm now. It was at 88, and the same call with that takes it back. If anything recorded is in it, that has kept its own speed unless Flex Time is on for it, and is out of step now.');
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_set_tempo', { tempo: 90 }), /^The song is at 90 bpm now\. .*\nThe person was playing: playback stood still for /);
  await hangUp();
});

test('what Logic shows afterwards counts, and not what was asked for', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums'], tempo: 120 });
  logic.turnsTo = 93;
  assert.match(await ask('logic_set_tempo', { tempo: 92.5 }), /^The song is at 93 bpm now, and not at 92\.5\. It was at 120\./);
  delete logic.turnsTo;
  const { setTempo } = logic.wires.ui!;
  logic.wires.ui!.setTempo = async (seen, bpm) => { await setTempo!(seen, bpm); logic.openDialog('The tempo is out of range.'); return 'pressed'; };
  assert.match(await ask('logic_set_tempo', { tempo: 60 }), /^Unknown: the tempo was turned from 93 to 60 once, and what it is now can't be seen: /);
  await hangUp();
});
