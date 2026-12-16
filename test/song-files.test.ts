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
import { NEW_NAME, alsoInCopy, trackChanges } from '../src/tools/in-copy.js';
import type { Front } from '../src/wires.js';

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
  const files = songFiles(keep);
  const served = serve(McplConnection.fromStreams(up, down), { problem: 'There are no ports.' }, { songs: { folder, shelf, files } });
  const host = McplConnection.fromStreams(down, up);
  const { instructions } = await host.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as { instructions: string };
  const ask = async (name: string, args: object) => ((await host.sendRequest('tools/call', { name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
  t.after(async () => { host.close(); await served; });
  return { ask, lay, folder, keep, files, instructions };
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

test('what is wrong with a saved song, and what this Mac lacks for it, is told before Logic opens it', async (t) => {
  const { ask, lay } = await desk(t);
  lay({ title: 'Far', unit: ['aufx', 'Far1', 'Some'] });
  const far = await ask('logic_read_song', { song: 'Far' });
  assert.match(far, /\| "Echo", "Far Away" by "Some" \|/);
  assert.match(far, /\n\nNot found among this Mac's plug-ins: "Far Away" by "Some"\. The song may sound different without it\.\n/);
  assert.doesNotMatch(far, /doesn't fit together/);
  lay({ title: 'Cut', lets: 3 });
  assert.match(await ask('logic_read_song', { song: 'Cut' }), /\n\nThe song's file doesn't fit together: list 23\/4 has 4 rows, but says that it has 3\. Logic would lose tracks, or put regions on others\.\n/);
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

test('logic_set_track changes a closed copy, and only what was asked for', async (t) => {
  const { ask, lay, folder, files } = await desk(t);
  lay({ title: 'Night Bus' });
  await ask('logic_copy', { song: 'Night Bus', name: 'Try' });
  let front: { project?: string } | Error = { project: join(folder, 'Night Bus.logicx') };
  const inLogic: unknown[] = [];
  const base = { name: 'logic_set_track', description: 'Set it.', effect: 'edits' as const, args: { track: { type: 'integer' as const } }, run: (args: unknown) => { inLogic.push(args); return 'in Logic'; } };
  const tool = alsoInCopy(base, { folder, files, ui: { front: async () => { if (front instanceof Error) throw front; return front as Front; } } }, trackChanges, NEW_NAME);
  const set = async (args: object) => tool.run(args, new AbortController().signal);

  assert.equal(await set({ track: 1, name: 'Keys', volumeDb: -4 }), 'in Logic');
  assert.deepEqual([inLogic, tool.duringTake!({}), tool.duringTake!({ song: 'Try' })], [[{ track: 1, name: 'Keys', volumeDb: -4 }], false, true]);

  assert.equal(await set({ song: 'Try', track: 1, name: 'Keys', volumeDb: -4, pan: 0, mute: true, newName: 'Piano' }),
    'In "Try": track 1 "Keys": volume -4.0 dB (was -0.9 dB), pan C (was L10), muted (was not muted), called "Piano" (was "Keys"). Nothing else in its file is different.');
  assert.match(await set({ song: 'Try', track: 2, name: 'Bass', volumeDb: 0, mute: true }), /volume 0\.0 dB \(was -4\.4 dB\), muted already\. Its volume is automated: when the song plays, that counts, /);
  assert.match(await ask('logic_compare', { song: 'Night Bus', with: 'Try' }), /^5 things differ /);

  const before = await ask('logic_read_song', { song: 'Try' });
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Keys', pan: 3 }), /^Error: Track 1 is called 'Piano', not 'Keys'\. Nothing was changed\.$/);
  await assert.rejects(set({ song: 'Night Bus', track: 1, name: 'Keys', pan: 3 }), /isn't a copy that was made here.* Nothing was changed\.$/);
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', solo: true }), /can be selected or soloed/);
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano' }), /Give at least one of/);
  front = { project: `${join(folder, 'Try.logicx')}/` };
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }), /"Try" is open in Logic, .* Nothing was changed\.$/);
  front = new Error("Someone is typing in Logic");
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }), /Whether "Try" is open in Logic can't be seen: Someone is typing in Logic\. Nothing/);
  assert.equal((await ask('logic_read_song', { song: 'Try' })).replace(/ \d+ s ago/, ''), before.replace(/ \d+ s ago/, ''));
  front = new Error("Logic Pro isn't running");
  assert.match(await set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }) as string, /pan R3 \(was C\)/);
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
