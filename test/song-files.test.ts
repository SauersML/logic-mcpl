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
import { automateElsewhere } from '../src/tools/automate.js';
import { NEW_NAME, inCopy, trackPlan } from '../src/tools/in-copy.js';
import { along, linePlan } from '../src/tools/line-in-copy.js';
import { togetherTool } from '../src/tools/together.js';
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
  const tool = inCopy(base, { folder, files, ui: { front: async () => { if (front instanceof Error) throw front; return front as Front; } } }, trackPlan, { more: NEW_NAME });
  const set = async (args: object) => tool.run(args, new AbortController().signal);

  assert.equal(await set({ track: 1, name: 'Keys', volumeDb: -4 }), 'in Logic');
  assert.deepEqual([inLogic, tool.duringTake!({}), tool.duringTake!({ song: 'Try' })], [[{ track: 1, name: 'Keys', volumeDb: -4 }], false, true]);

  assert.equal(await set({ song: 'Try', track: 1, name: 'Keys', volumeDb: -4, pan: 0, mute: true, newName: 'Piano' }),
    'In "Try": track 1 "Keys": volume -4.0 dB (was -0.9 dB), pan C (was L10), muted (was not muted), called "Piano" (was "Keys"). Nothing else in its file is different.');
  assert.match(await set({ song: 'Try', track: 2, name: 'Bass', volumeDb: 0, mute: true }) as string, /volume 0\.0 dB \(was -4\.4 dB\), muted already\. Its volume is automated: when the song plays, that counts, /);
  assert.match(await ask('logic_compare', { song: 'Night Bus', with: 'Try' }), /^5 things differ /);

  const before = await ask('logic_read_song', { song: 'Try' });
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Keys', pan: 3 }), /^Error: Track 1 is called 'Piano', not 'Keys'\. Nothing was changed\.$/);
  await assert.rejects(set({ song: 'Night Bus', track: 1, name: 'Keys', pan: 3 }), /isn't a copy that was made here.* Nothing was changed\.$/);
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', solo: true }), /can be selected, soloed, armed or monitored/);
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano' }), /Give at least one of/);
  front = { project: `${join(folder, 'Try.logicx')}/` };
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }), /"Try" is open in Logic, .* Nothing was changed\.$/);
  front = new Error("Someone is typing in Logic");
  await assert.rejects(set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }), /Whether "Try" is open in Logic can't be seen: Someone is typing in Logic\. Nothing/);
  assert.equal((await ask('logic_read_song', { song: 'Try' })).replace(/ \d+ s ago/, ''), before.replace(/ \d+ s ago/, ''));
  front = new Error("Logic Pro isn't running");
  assert.match(await set({ song: 'Try', track: 1, name: 'Piano', pan: 3 }) as string, /pan R3 \(was C\)/);
});

test('logic_automate draws in a closed copy, and says what was there', async (t) => {
  const { ask, lay, folder, files } = await desk(t);
  lay({ title: 'Night Bus' });
  await ask('logic_copy', { song: 'Night Bus', name: 'Try' });
  const tool = inCopy(automateElsewhere(), { folder, files }, linePlan((path) => shelf.timeLine!(path)));
  const draw = async (args: object) => tool.run({ song: 'Try', what: 'volume', ...args }, new AbortController().signal);
  const points = async (track: number) => ((await files.read(join(folder, 'Try.logicx'))).tracks[track - 1]!.lines ?? []).flatMap((line) => line.points.map(([at, value]) => [at, Math.round(value * 100) / 100]));

  // Nothing was there: the fader is at -0.9 dB, and there it goes back.
  assert.equal(await draw({ name: 'Keys', curve: '3 0 ~ 5 -inf, 6 as before' }),
    'In "Try": the volume of track 1 "Keys" moves now: 3.1 0.0 dB ~ 5.1 -∞ dB, 6.1 as before (-0.9 dB). That took 5 points. Before, it was -0.9 dB there. '
    + 'In Logic, Mix > Show Automation shows it on the track, from 3.1 on. Nothing else in its file is different.');
  assert.deepEqual(await points(1), [[7679, 85.46], [7680, 90], [15360, 0], [19199, 0], [19200, 85.46]]);

  assert.match(await ask('logic_read_song', { song: 'Try', track: 1 }), /\nAutomation: volume, 5 points: 2\.4\.4\.240 -0\.9 dB ~ 3 0\.0 dB ~ 5 -∞ dB, 6 -0\.9 dB\n/);

  // An old line in those bars gives way, and what it says about it draws it again.
  const second = await draw({ name: 'Bass', track: 2, curve: '1-2 | -6 |' }) as string;
  const [, was] = /Before, the line there was: (.*?)\. To have it back, draw that again\./.exec(second)!;
  assert.equal(was, '1.1 0.0 dB ~ 2.1 -11.9 dB, 3.1 as before (-11.9 dB)');
  assert.deepEqual(await points(2), [[0, 63.72], [7679, 63.72], [7680, 45.25]]);
  await assert.rejects(draw({ name: 'Bass', curve: '1 | -6 |', keep: true }), /moves there already, and keep leaves it: 1\.1 -6\.0 dB, .* Nothing was changed\.$/);
  await draw({ name: 'Bass', curve: was! });
  assert.deepEqual((await points(2)).slice(0, 2).map(([at]) => at), [0, 3840]);

  assert.match(await draw({ name: 'Bass', curve: 'none' }) as string, /: the line that moved the volume of track 2 "Bass" is out, with its \d points\. Now it stays where its fader is, at -4\.4 dB\. Before, the line there was: 1\.1 0\.0 dB ~ 2\.1 -11\.9 dB/);
  assert.deepEqual(await points(2), []);
  await assert.rejects(draw({ name: 'Bass', curve: 'none' }), /has no line\. Its fader stands at -4\.4 dB\. Nothing was changed\.$/);
  await assert.rejects(draw({ name: 'Bass', what: 'pan', curve: '1 C' }), /only the volume can be drawn so far/);
  await assert.rejects(draw({ name: 'Bas', curve: '1 0' }), /There is no track "Bas"\. There are 1 "Keys", 2 "Bass", 3 "Voice", 4 "Main"\. Nothing/);
  await assert.rejects(draw({ name: 'Bass', track: 1, curve: '1 0' }), /Track 1 is called "Keys", not "Bass"/);
  await assert.rejects(draw({ name: 'Bass', curve: 'time 3/4\n1 0' }), /The song is in 4\/4/);
  await assert.rejects(draw({ name: 'Bass', curve: '1 loud' }), /is not a volume.* Nothing was changed\.$/s);
  await assert.rejects(async () => tool.run({ name: 'Bass', what: 'volume', curve: '1 0' }, new AbortController().signal), /Make a copy with logic_copy/);
  await assert.rejects(draw({ song: 'Night Bus', name: 'Bass', curve: '1 0' }), /isn't a copy that was made here/);

  lay({ title: 'Waltz', times: [[0, 4, 4], [3840, 3, 4]] });
  await assert.rejects(draw({ song: 'Waltz', name: 'Bass', curve: '1 0' }), /time signature changes, from 4\/4 to 3\/4/);
});

test('several changes go into a copy in one go, or none of them does', async (t) => {
  const { ask, lay, folder, files } = await desk(t);
  lay({ title: 'Night Bus' });
  const tool = togetherTool({ folder, files }, { logic_set_track: trackPlan, logic_automate: linePlan((path) => shelf.timeLine!(path)) }, () => undefined);
  const go = async (args: object) => tool.run(args, new AbortController().signal) as Promise<string>;
  const set = (args: object) => ({ tool: 'logic_set_track', arguments: args }), draw = (args: object) => ({ tool: 'logic_automate', arguments: { what: 'volume', ...args } });

  await assert.rejects(go({ song: 'Night Bus', steps: [set({ track: 1, name: 'Keys', pan: 3 })] }), /isn't a copy that was made here.*With as, this tool does that in the same call\. Nothing was changed\.$/);
  const said = await go({ song: 'Night Bus', as: 'Try', steps: [set({ track: 1, name: 'Keys', newName: 'Piano', pan: 0 }), draw({ name: 'Keys', curve: '3 0 ~ 5 -inf' }), set({ track: 3, name: 'Voice', mute: true })] });
  assert.match(said, /^"Try" is a new copy of "Night Bus"\. In "Try", all 3 steps are done:\n1\. track 1 "Keys": pan C \(was L10\), called "Piano" \(was "Keys"\)\.\n2\. the volume of track 1 "Keys" moves now: 3\.1 0\.0 dB ~ 5\.1 -∞ dB.*\n3\. track 3 "Voice": muted \(was not muted\)\.\nNothing else in its file is different\.$/);
  const now = await ask('logic_read_song', { song: 'Try' });
  assert.match(now, /\n1 "Piano" \|.* C \|.*moves: volume/);
  assert.match(await ask('logic_read_song', { song: 'Night Bus' }), /\n1 "Keys" \|/);

  // One step that can't be done, whether it is known at once or only by the program that writes the file, and none is.
  const age = (text: string) => text.replace(/ \d+ s ago/, '');
  const both = [set({ track: 2, name: 'Bass', pan: 9 }), draw({ name: 'Keys', curve: '3 0' })];
  await assert.rejects(go({ song: 'Try', steps: both }), /^Error: Step 2, logic_automate: There is no track "Keys"\. There are 1 "Piano", .*\. So none of the 2 steps was done\. Nothing was changed\.$/);
  await assert.rejects(go({ song: 'Try', steps: [both[0], set({ track: 1, name: 'Keys', newName: 'Organ' }), set({ track: 3, name: 'Voice', pan: 1 })] }), /^Error: Step 2, logic_set_track: Track 1 is called 'Piano', not 'Keys'\. So none of the 3 steps was done\. Nothing/);
  assert.equal(age(await ask('logic_read_song', { song: 'Try' })), age(now));
  await assert.rejects(go({ song: 'Try', as: 'Try 2', steps: both }), /Step 2/);
  assert.deepEqual((await readdir(folder)).sort(), ['Night Bus.logicx', 'Try.logicx'], 'nor was anything copied');
});

test('between two points a line is straight in the fader\'s own values', () => {
  const at = along([[100, 0], [200, 50], [200, 80], [300, 90]], 70);
  assert.deepEqual([0, 100, 150, 200, 250, 300, 999].map(at), [0, 0, 25, 80, 85, 90, 90]);
  assert.equal(along([], 70)(5), 70);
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
