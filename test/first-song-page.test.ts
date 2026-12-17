/** docs/first-song.md: its calls make the song that it promises, one after the other, just as they stand there. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { diskOf, together } from './together.js';

// Still locked on the Mac, and the page needs them: the tracks' names, and the line. Each word goes once that has worked in the real Logic.
const LOCKED = 'rename,playhead,lane';

test('the calls in docs/first-song.md make four tracks with Patina, with notes, a line and a file', async () => {
  const page = await readFile(new URL('../docs/first-song.md', import.meta.url), 'utf8');
  const calls = [...page.matchAll(/^(logic_\w+) (\{.*\})$/gm)].map(([, tool, args]) => [tool!, JSON.parse(args!) as object] as const);
  assert.equal(calls.length, 15);
  let song: SimLogic | undefined;
  const disk = diskOf(() => song, { seconds: 16, channels: 2, sampleRate: 44100, peakDb: -6, lufs: -19, picture: '▁▃▅▇▅▃▁' });
  const { logic, raw, hangUp } = await together('mcp', { newInstrument: 'Deluxe Classic' }, { folder: '/Music/Logic/Bounces', disk }, await onTheMac(LOCKED), { pluginWindows: false }); // as the server starts by itself
  song = logic;
  logic.songs.show(undefined, null, ''); // no song is open
  logic.click = true; // so it was in the first real song [measured]
  await logic.clock.pass(1000);
  for (const [tool, args] of calls) {
    const { content, isError } = await raw(tool, args);
    assert.ok(!isError, `${tool} ${JSON.stringify(args)}: ${content[0]!.text}`);
  }
  const [, ...tracks] = logic.tracks;
  assert.deepEqual(tracks.map(({ name, instrument, notes }) => [name, instrument, notes.length]), [['Drums', 'Patina', 48], ['Hats', 'Patina', 32], ['Bass', 'Patina', 48], ['Chords', 'Patina', 32]]);
  const [far, near, here, end] = [1, 3, 5, 8].map((bar) => Math.round(logic.automation.at(tracks[3]!, (bar - 1) * 3840).volumeDb));
  assert.deepEqual([far, here, end], [-24, -8, -8]);
  assert.ok(near! > -24 && near! < -8, `${near} dB at bar 3`);
  assert.deepEqual(logic.bounce.made.map(({ name }) => name), ['Four Doors Down']);
  assert.equal(logic.click, true, 'on again after the listen and the bounce');
  await hangUp();
});
