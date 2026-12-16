import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALLS, PORCH_LIGHT } from '../songs/porch-light.js';
import { parsePart } from '../src/notes.js';
import { together } from './together.js';

/**
 * A person and an agent, and the agent makes a whole piece. The calls are the
 * very ones for real Logic, and the agent has nothing else.
 */
test('Porch Light, from the first call to the last', async () => {
  const { logic, ask, heard, hangUp } = await together('mcpl', { tracks: ['Humming', 'Guitar'], tempo: 120 });

  // Each part gets a track of its own, below the last one, and the person's guitar moves down.
  const answers: string[] = [];
  for (const { tool, args, fine } of CALLS) {
    const answer = await ask(tool, args);
    assert.match(answer, fine);
    answers.push(answer);
  }
  PORCH_LIGHT.forEach(({ name, part }, i) => {
    const { notes, from, bars } = parsePart(part);
    const answer = answers[i + 1]!;
    assert.ok(answer.startsWith(`Played ${notes.length} notes, `), name);
    assert.ok(answer.includes(` into bars ${from}-${from + bars - 1} of the new track ${i + 2} "Inst ${i + 3}", at 120 bpm.`), `${name}: ${answer}`);
    assert.doesNotMatch(answer, /unevenly|late/);
  });
  assert.deepEqual(heard(), []); // it knows what it did itself

  // "Have a listen."
  assert.match(await ask('logic_session'), /■ Stopped at 1 [^]*\n1 +"Humming"[^]*\n2 +"Inst 3"[^]*\n8 +"Inst 9"[^]*\n9 +"Guitar"/);
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  await logic.clock.pass(32 * 4 * 500);
  logic.stop(); // the person has heard it to the end
  await logic.clock.pass(1000);
  const [[tags, text] = [], ...more] = heard();
  assert.deepEqual([tags, more], [['logic:stopped'], []]);
  assert.match(String(text), /^Playback stopped: from bar 1 to 33\.1\. You had started it\./);
  await hangUp();

  // What is in the song now: every note where it was written, and nothing on the person's tracks.
  const [humming, ...ours] = logic.tracks;
  const guitar = ours.pop();
  assert.deepEqual([humming!.notes.length, guitar!.name, guitar!.notes.length], [0, 'Guitar', 0]);
  assert.equal(ours.length, PORCH_LIGHT.length);
  PORCH_LIGHT.forEach(({ name, part }, i) => {
    const { notes, from } = parsePart(part);
    const inOrder = <N extends { at: number; pitch: number }>(all: N[]) => all.sort((a, b) => a.pitch - b.pitch || a.at - b.at);
    const written = inOrder(notes.map(({ start, ...note }) => ({ ...note, at: (from - 1) * 4 * 960 + start })));
    const played = inOrder([...ours[i]!.notes]);
    assert.deepEqual(played.map(({ pitch, velocity }) => [pitch, velocity]), written.map(({ pitch, velocity }) => [pitch, velocity]), name);
    played.forEach(({ at, length }, n) => {
      const { at: want, length: long } = written[n]!;
      const off = want === 0 ? 14 : 4; // the very first beat is 5 ms late on purpose
      assert.ok(Math.abs(at - want) <= off && Math.abs(length - long) <= off, `${name}: ${at} for ${want}, ${length} long for ${long}`);
    });
  });
});
