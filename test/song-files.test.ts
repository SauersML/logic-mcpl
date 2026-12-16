/** Saved songs, read, copied and compared by an agent, with the real program behind it and no Logic. The songs are made up by paper_song.py. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import { shelf } from '../src/mac/shelf.js';
import { songFiles } from '../src/mac/song-files.js';
import { exactly } from '../src/timeline.js';

const BUILDER = fileURLToPath(new URL('./paper_song.py', import.meta.url));

/** An agent, no Logic, and a folder with a made-up song in it. */
async function desk(t: TestContext) {
  const box = await mkdtemp(join(tmpdir(), 'logic-mcpl-test-')), folder = join(box, 'Logic'), keep = join(box, 'keep');
  t.after(() => rm(box, { recursive: true }));
  const lay = (more: object) => {
    const { status, stderr } = spawnSync('python3', [BUILDER, folder, JSON.stringify(more)], { encoding: 'utf8' });
    assert.equal(status, 0, stderr);
  };
  const [up, down] = [new PassThrough(), new PassThrough()];
  const served = serve(McplConnection.fromStreams(up, down), { problem: 'There are no ports.' }, { songs: { folder, shelf, files: songFiles(keep) } });
  const host = McplConnection.fromStreams(down, up);
  const { instructions } = await host.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as { instructions: string };
  const ask = async (name: string, args: object) => ((await host.sendRequest('tools/call', { name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
  t.after(async () => { host.close(); await served; });
  return { ask, lay, folder, keep, instructions };
}

test('a saved song is read without Logic: all of it, one track, and its notes', async (t) => {
  const { ask, lay, instructions } = await desk(t);
  assert.match(instructions, /Saved songs can still be read, compared and copied\.$/);
  lay({ title: 'Night Bus' });
  const all = await ask('logic_read_song', { song: 'Night Bus' });
  assert.match(all, /^"Night Bus", as an older Logic saved it \d+ s ago\.\nTempo: 120 bpm\.\nTime signature: 4\/4\.\nMarkers: /);
  assert.match(all, /\n4 tracks:\n1 "Keys" \| instrument \| -0\.9 dB L10 \| plays "Synth" \| "Echo" \| to bus 2 at -6\.9 dB \| 2 regions from 1 to 4\n/);
  assert.match(all, /\n2 "Bass" \| instrument \| -4\.4 dB C, muted \| plays "Synth" \| moves: volume \| 1 region from 2 to 3\n3 "Voice" \| audio \| 0\.0 dB R12 \| "Echo" \| 1 region from 4\n4 "Main" \| output \| 0\.0 dB C\n/);

  const keys = await ask('logic_read_song', { song: 'Night Bus', track: 1 });
  assert.match(keys, /\nInstrument "Synth": 1, 0\.5\nEffect 1: "Echo": 0\.25\nSends: to bus 2 at -6\.9 dB\nRegions:\n- 1 to 2: "part 1", 2 notes\n- 3 to 4: "part 2", 1 note\nbars shows its notes\.$/);
  const notes = await ask('logic_read_song', { song: 'Night Bus', track: 1, bars: '1-3' });
  assert.match(notes, /\nIn 4\/4:\n[^]*1 \|[^]*C3[^]*E3[^]*G3/);
  assert.match(await ask('logic_read_song', { song: 'Night Bus', track: 3, bars: '4' }), /recording "a take", 96000 samples from 48000\n\nNo notes in bar 4\.$/);
  assert.match(await ask('logic_read_song', { song: 'Night Bus', track: 9 }), /has only 4 tracks\. Nothing was changed\.$/);
  assert.match(await ask('logic_read_song', { song: 'Night Bus', bars: '1' }), /bars needs a track/);
  assert.match(await ask('logic_read_song', { song: 'Day Bus' }), /There is no saved song at /);
});

test('a copy is made beside the song, and what differs is told', async (t) => {
  const { ask, lay, folder, keep } = await desk(t);
  lay({ title: 'Night Bus' });
  const file = (song: string) => readFile(join(folder, `${song}.logicx`, 'Alternatives/000/ProjectData'));
  assert.match(await ask('logic_copy', { song: 'Night Bus' }), /^"Night Bus \(copy\)" is a copy of "Night Bus", as it was saved \d+ s ago\. It lies at \/.*\/Night Bus \(copy\)\.logicx and has 3 tracks\.$/);
  assert.deepEqual(await file('Night Bus (copy)'), await file('Night Bus'));
  assert.match(await ask('logic_copy', { song: 'Night Bus', name: 'Night Bus (copy)' }), /^There is a song called .* beside it already\.$/);
  assert.deepEqual((await readdir(folder)).sort(), ['Night Bus (copy).logicx', 'Night Bus.logicx']);
  assert.deepEqual(await readdir(keep), ['copies.jsonl']);
  assert.match(await ask('logic_compare', { song: 'Night Bus', with: 'Night Bus (copy)' }), /^"Night Bus" and "Night Bus \(copy\)" have the same tracks, levels, /);

  lay({ title: 'Louder', faders: [85.456, 90, 0, 90] });
  assert.match(await ask('logic_compare', { song: 'Night Bus', with: 'Louder' }), /^2 things differ between .*:\n- Track 2 "Bass": fader -4\.4 dB → 0\.0 dB\n- Track 3 "Voice": fader 0\.0 dB → -∞ dB\nNot compared: /);

  lay({ title: 'New', version: 2514 });
  assert.match(await ask('logic_copy', { song: 'New' }), /It can't be changed without Logic, because Logic 13 has saved it, and nobody has seen that work yet\.$/);
});

test('bars are counted through every change of the time signature', async (t) => {
  // Two bars of 4/4, two of 3/4, and then 4/4 again.
  const place = exactly([{ at: 0, time: '4/4' }, { at: 7680, time: '3/4' }, { at: 13440, time: '4/4' }]);
  assert.deepEqual([0, 3840, 7680, 10560, 13440, 13440 + 960 * 2 + 240 + 7, -1, -961].map(place), ['1', '2', '3', '4', '5', '5 3 2 8', '0 4 4 240', '0 3 4 240']);
  const { ask, lay } = await desk(t);
  lay({ title: 'Waltz', times: [[0, 4, 4], [3840, 3, 4]] });
  const said = await ask('logic_read_song', { song: 'Waltz', track: 1, bars: '1-4' });
  assert.match(said, /\nIn 4\/4:\n[^]*\nIn 3\/4:\n/);
  assert.match(said, /- 1 to 2: "part 1", 2 notes\n- 3 2 to 4 3: "part 2"/); // bar 3 begins a quarter earlier than in 4/4
});
