import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../src/logic.js';
import { fileOf } from '../src/midifile.js';
import { parsePart } from '../src/notes.js';
import { rubs, toldRubs } from '../src/rubs.js';
import type { Voice } from '../src/rubs.js';
import type { SimLogic } from '../src/sim/logic.js';
import { together } from './together.js';

const BAR = 3840;
/** What a part written like this sounds like in the song. */
const voice = (name: string, text: string): Voice => {
  const { from, notes } = parsePart(text);
  return { name, notes: notes.map((note) => ({ ...note, start: note.start + (from - 1) * BAR })) };
};
const said = (...voices: Voice[]) => toldRubs(rubs(voices), BAR);
const HEAD = 'Half steps between two tracks, octaves aside, for more than a beat: ';

const PAD = `1-8 | (G2 B2 D3) _ _ _ |`;

test('a tune that leans on the wrong side of a chord is told, with its bars', () => {
  assert.equal(said(voice('Pad', PAD), voice('Lead', `2 | C3 _ D3 _ |
5 | C4 _ _ _ |
6 | . . C3 _ |`)), `${HEAD}"Lead" C3 and "Pad" B2 in bars 2 and 6; "Lead" C4 and "Pad" B2 in bar 5. Fine if you mean it.`);
});

test('nothing is told of what no ear would mind', () => {
  assert.equal(said(voice('Pad', PAD), voice('Lead', `1-2 | B3 _ D4 _ |
3 | C3 B2 C3 B2 |`)), '', 'chord tones, and passing notes of one beat');
  assert.equal(said(voice('Pad', '1 | (B2 C3 E3 G3) _ _ _ |')), '', 'a cluster in one hand is meant');
  assert.equal(said(voice('Pad', PAD), voice('Lead', '1 | . . . C3 |\n2 | C3 . . . |')), '', 'a beat and no more');
  assert.equal(said(), '');
});

test('drums have no pitch that could rub', () => {
  const low: Voice = { name: 'Bass', notes: [{ start: 0, length: BAR, pitch: 37, velocity: 90 }] };
  const hits = (name: string, ...pitches: number[]): Voice => ({ name, notes: pitches.map((pitch): Note => ({ start: 0, length: BAR, pitch, velocity: 90 })) });
  assert.equal(said(low, hits('Beat', 36, 38)), '', 'a kick and a snare');
  assert.equal(said(low, hits('kit', 36)), '', 'by its name');
  assert.match(said(low, hits('Kitten', 36)), /"Bass" C#1 and "Kitten" C1 in bar 1\./);
});

test('a long list is cut, and says how much is missing', () => {
  const pad = voice('Pad', '1-9 | (C3 E3 G3 B3) _ _ _ |'), lead = voice('Lead', '1-8 | C4 _ _ _ |\n9 | (Db3 F3 G#3 C4) _ _ _ |');
  assert.equal(said(pad, lead), `${HEAD}"Lead" C4 and "Pad" B3 in bars 1, 2, 3, 4, 5, 6 and 3 more; "Lead" C#3 and "Pad" C3 in bar 9; "Lead" F3 and "Pad" E3 in bar 9; and 1 more. Fine if you mean it.`);
  assert.match(toldRubs(rubs([pad, lead]), BAR, true), /"Lead" Db3 and "Pad" C3/);
});

/** An agent, and a person's song with these tracks. */
async function studio(tracks: string[]) {
  const all = await together('mcpl', { tracks, tempo: 90 });
  all.logic.show(); await all.logic.clock.pass(5000);
  const write = (track: number, name: string, part: string, more: object = {}) => all.ask('logic_write_part', { part, track, name, ...more });
  return { ...all, write };
}
const sentence = (answer: string) => /Half steps.*?mean it\./.exec(answer)?.[0];

test('each new part is compared with those that were written before it and are still there', async () => {
  const { write, hangUp, logic } = await studio(['Keys', 'Tune', 'Bass']);
  assert.equal(sentence(await write(1, 'Keys', PAD)), undefined);
  assert.equal(sentence(await write(2, 'Tune', '3 | C3 _ _ _ |')), `${HEAD}"Tune" C3 and "Keys" B2 in bar 3. Fine if you mean it.`);
  assert.equal(sentence(await write(3, 'Bass', '1-8 | G1 _ _ _ |')), undefined, 'what the others have to do with each other was told before');

  // The tune is taken away and written anew. Only what is in the song counts.
  const gone = logic.scores.findIndex(({ on }) => on.name === 'Tune');
  assert.ok(gone >= 0);
  drop(logic, gone);
  assert.equal(sentence(await write(2, 'Tune', '3 | D3 _ _ _ |')), undefined);
  assert.equal(sentence(await write(3, 'Bass', '3 | C#2 _ _ _ |', { onTop: true })), `${HEAD}"Keys" D3 and "Bass" C#2 in bar 3; "Tune" D3 and "Bass" C#2 in bar 3. Fine if you mean it.`);
  await hangUp();
});

/** The person deletes a region, with what is in it. */
function drop(logic: SimLogic, which: number): void {
  const [{ on, laid = [] }] = logic.scores.splice(which, 1) as [SimLogic['scores'][number]];
  on.notes = on.notes.filter((note) => !laid.includes(note));
  on.controls = on.controls.filter((control) => !laid.includes(control));
}

test('a new song from a MIDI file says it of all its tracks at once', async () => {
  const { ask, hangUp, logic } = await together('mcpl', {});
  logic.songs.show(undefined, null, ''); // no song is open
  await logic.clock.pass(1000);
  const parts = [voice('Keys', PAD), voice('Tune', '3 | C3 _ _ _ |')].map(({ name, notes }) => fileOf({
    name, end: 8 * BAR, events: notes.flatMap(({ start, length, pitch, velocity }) => [{ at: start, bytes: [0x90, pitch, velocity] }, { at: start + length, bytes: [0x80, pitch, 0] }]).sort((a, b) => a.at - b.at || a.bytes[0]! - b.bytes[0]!),
  }));
  logic.songs.put('/Desk/rub.mid', { midi: joined(parts) });
  assert.match(await ask('logic_new_song', { name: 'Rub', from: '/Desk/rub.mid' }), new RegExp(`\\. Its 25 notes stay out\\. With them the song goes to the end of bar 8\\. ${HEAD}"Tune" C3 and "Keys" B2 in bar 3\\. Fine if you mean it\\.\\n`));
  await hangUp();
});

/** Files with one track each, as one with all of them. */
function joined(files: Uint8Array[]): Uint8Array {
  const [first] = files as [Uint8Array];
  const head = [...first.subarray(0, 14)];
  [head[9], head[11]] = [1, files.length];
  return Uint8Array.from([...head, ...files.flatMap((file) => [...file.subarray(14)])]);
}
