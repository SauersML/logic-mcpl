import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PORCH_LIGHT, mix, write } from '../songs/porch-light.js';
import { parsePart } from '../src/notes.js';
import type { Call, Voice } from '../songs/porch-light.js';
import { together } from './together.js';

/**
 * A person and an agent, and the agent makes a whole piece. The calls are the
 * very ones for real Logic, and the agent has nothing else.
 */
test('Porch Light, from the first call to the last', async () => {
  const { logic, ask, heard, hangUp } = await together('mcpl', { tracks: ['Deluxe Classic'], tempo: 120 });
  const add = logic.addTrack.bind(logic);
  logic.addTrack = () => { // Logic names a new track after its sound, so here they all have the same name
    add();
    logic.selected.name = 'Deluxe Classic';
  };

  const answers: string[] = [];
  const play = async <T>(calls: Generator<Call, T, string>): Promise<T> => {
    for (let step = calls.next(); ;) {
      if (step.done) return step.value;
      const { tool, args, fine } = step.value;
      const answer = await ask(tool, args);
      assert.match(answer, fine);
      if (tool === 'logic_write_part') answers.push(answer);
      step = calls.next(answer);
    }
  };
  // Each part gets a track of its own, below the last one. Then the sounds, and then the mix.
  const numbers = await play(write());
  assert.deepEqual(heard(), []); // it knows what it did itself
  const choose = async (all: Voice[]) => { // so far by hand; Logic names the track after it
    for (const voice of all) logic.tracks[numbers[PORCH_LIGHT.indexOf(voice)]! - 1]!.name = voice.sound;
    logic.show();
    await logic.clock.pass(1000);
  };
  const [drums, others] = [PORCH_LIGHT.slice(-1), PORCH_LIGHT.slice(0, -1)];
  assert.equal(drums[0]!.name, 'Drums');
  await choose(others);
  await play(mix(PORCH_LIGHT, numbers));
  await choose(drums);
  heard(); // the new names: those were not ours

  PORCH_LIGHT.forEach(({ name, part }, i) => {
    const { notes, from, bars } = parsePart(part);
    const answer = answers[i]!;
    assert.ok(answer.startsWith(`Played ${notes.length} notes, `), name);
    assert.ok(answer.includes(` into bars ${from}-${from + bars - 1} of the new track ${i + 2} "Deluxe Classic", at 120 bpm.`), `${name}: ${answer}`);
    assert.doesNotMatch(answer, /unevenly|late/);
  });

  // "Have a listen."
  assert.match(await ask('logic_session'), /■ Stopped at 1 [^]*\n1 +"Deluxe Classic"[^]*\n8 +"Drum Synth Kit"/);
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  await logic.clock.pass(32 * 4 * 500);
  logic.stop(); // the person has heard it to the end
  await logic.clock.pass(1000);
  const [[tags, text] = [], ...more] = heard();
  assert.deepEqual([tags, more], [['logic:stopped'], []]);
  assert.match(String(text), /^Playback stopped: from bar 1 to 33\.1\. You had started it\./);
  await hangUp();

  // What is in the song now: every note where it was written, every fader where it should be, and nothing on the track that was there.
  const [first, ...ours] = logic.tracks;
  assert.deepEqual([first!.notes.length, first!.volumeDb, first!.pan], [0, 0, 0]);
  assert.equal(ours.length, PORCH_LIGHT.length);
  PORCH_LIGHT.forEach(({ name, part, volumeDb, pan }, i) => {
    assert.ok(Math.abs(ours[i]!.volumeDb - volumeDb) < 0.15, `${name}: ${ours[i]!.volumeDb} dB`);
    assert.equal(ours[i]!.pan, pan, name);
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

test('it does not begin in a project that is not new, or with cycle on', async () => {
  const fits = async (tracks: string[], cycle = false) => {
    const { logic, ask } = await together('mcp', { tracks });
    logic.setCycle(cycle);
    await logic.clock.pass(1000);
    const { tool, args, fine } = write().next().value as Call;
    return fine.test(await ask(tool, args));
  };
  assert.deepEqual([await fits(['Deluxe Classic']), await fits(['Deluxe Classic', 'Audio 1']), await fits(['Deluxe Classic'], true), await fits([])], [true, false, false, false]);
});
