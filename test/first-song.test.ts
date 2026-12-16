import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePart } from '../src/notes.js';
import { together } from './together.js';

const BASS = `
  1-4 | A1 . A1 A1 . G1 . E1 |
  5-8 | F1 . F1 F1 . G1 . G1 |`;
const DRUMS = `
  1-8 kick | x . . . x x . . |
  1-8 snare | . . x . . . x . |
  1-8 hat | x:70 x:50 x:70 x:50 x:70 x:50 x:70 x:50 |`;

/**
 * A person and an agent make eight bars together. The agent has only the
 * tools, as any client has them. What it can't do yet stands where it belongs.
 */
test('the first song', async () => {
  const { logic, ask, heard, hangUp } = await together('mcpl', { tracks: ['Humming', 'Guitar'], tempo: 100 });

  // It looks around first.
  assert.match(await ask('logic_session'), /100 bpm at the playhead[^]*■ Stopped[^]*\n1 +"Humming"[^]*\n2 +"Guitar"/);

  // A bass, then drums. Each gets a track of its own, below the last one, and the guitar moves down.
  assert.match(await ask('logic_write_part', { part: BASS }), /^Played 40 notes, E1 to A1, into bars 1-8 of the new track 2 "Inst 3", at 100 bpm\./);
  assert.match(await ask('logic_write_part', { part: DRUMS }), /^Played 104 notes, C1 to F#1, into bars 1-8 of the new track 3 "Inst 4", at 100 bpm\./);
  assert.deepEqual(heard(), []); // it knows what it did itself

  // Not yet: choosing the instruments. The answers say so, and the person picks them.
  // Not yet: levels and pans.

  // "Have a listen."
  assert.match(await ask('logic_session'), /100 bpm at the playhead[^]*■ Stopped at 9 [^]*\n1 +"Humming"[^]*\n2 +"Inst 3"[^]*\n3 +"Inst 4"[^]*\n4 +"Guitar"/);
  assert.equal(await ask('logic_transport', { action: 'to start' }), 'At bar 1.');
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  await logic.clock.pass(8 * 4 * 600);
  logic.stop(); // the person has heard enough
  await logic.clock.pass(1000);
  const [[tags, text] = [], ...more] = heard();
  assert.deepEqual([tags, more], [['logic:stopped'], []]);
  assert.match(String(text), /^Playback stopped: from bar 1 to 9\.1\. You had started it\./);

  // Not yet: the bounce.
  await hangUp();

  // What is in the song now: every note where it was written, and nothing on the person's tracks.
  const [humming, bass, drums, guitar] = logic.tracks;
  assert.deepEqual([humming!.notes.length, guitar!.notes.length], [0, 0]);
  for (const [track, part] of [[bass, BASS], [drums, DRUMS]] as const) {
    const inOrder = (notes: { at: number; pitch: number }[]) => notes.sort((a, b) => a.pitch - b.pitch || a.at - b.at);
    const written = inOrder(parsePart(part).notes.map(({ start, pitch }) => ({ at: start, pitch })));
    const played = inOrder(track!.notes.map(({ at, pitch }) => ({ at, pitch })));
    assert.deepEqual(played.map(({ pitch }) => pitch), written.map(({ pitch }) => pitch));
    assert.ok(played.every(({ at }, i) => Math.abs(at - written[i]!.at) <= (written[i]!.at ? 3 : 10))); // the very first beat is 5 ms late on purpose
  }
});
