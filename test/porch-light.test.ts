import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BY_HAND, PORCH_LIGHT, porchLight, write } from '../songs/porch-light.js';
import { parsePart } from '../src/notes.js';
import type { Call } from '../songs/porch-light.js';
import { together } from './together.js';

/**
 * A person and an agent, and the agent makes a whole piece. The calls are the
 * very ones for real Logic, and the agent has nothing else.
 */
test('Porch Light, from the first call to the last', async () => {
  const { logic, ask, heard, hangUp } = await together('mcpl', { tracks: ['Deluxe Classic'], tempo: 120, files: false }); // played live, the way back
  const add = logic.addTrack.bind(logic);
  logic.addTrack = () => { // Logic names a new track after its sound, so here they all have the same name
    add();
    logic.selected.name = 'Deluxe Classic';
  };

  const answers: string[] = [];
  const steps: string[] = [];
  const calls = porchLight();
  for (let step = calls.next(); !step.done;) {
    const { tool, args, orElse, fine } = step.value;
    let answer: string;
    if (tool === BY_HAND) {
      const { track, name } = args as { track: number; name: string };
      assert.equal(logic.tracks[track - 1], logic.selected, `${name}: a sound goes to the selected track`);
      assert.ok(orElse && orElse.name !== name);
      logic.selected.name = name; // Logic names the track after it
      logic.show();
      await logic.clock.pass(1000);
      answer = `SEEN selected '${name}'\nYES  '${name}' is chosen by selecting it: track ${track} is now called '${name}'`;
      for (const other of [`?    '${name}' is chosen by selecting it: track ${track} is now called '${name}'`, answer.replace(`track ${track}`, `track ${track + 1}`), `Nothing chosen: '${name}' is selected in the Library already.`]) assert.doesNotMatch(other, fine);
      assert.match(answer.replaceAll(name, orElse.name), fine, 'the second choice will do');
      steps.push(`${track} ${name}`);
    } else {
      answer = await ask(tool, args);
      steps.push(tool.replace('logic_', ''));
    }
    assert.match(answer, fine);
    if (tool === 'logic_write_part') answers.push(answer);
    step = calls.next(answer);
  }
  // Each part gets a track of its own, below the last one, and its sound at once. After the kit nothing is asked of our tools.
  assert.deepEqual(steps, [
    'session', 'write_part', 'write_part', 'set_track', '3 Nylon Plucked Bass', 'write_part', 'set_track', '4 Realistic Vibraphones',
    'write_part', 'set_track', '5 Plucked Nylon Guitar', 'write_part', 'set_track', '6 Smooth and Gentle',
    'write_part', 'set_track', '7 Delicate Bells', 'write_part',
    'session', ...PORCH_LIGHT.map(() => 'set_track'), 'transport', 'set_track', '8 Drum Synth Kit',
  ]);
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
