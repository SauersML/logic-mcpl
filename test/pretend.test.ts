import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';

/** Its helper only leaves a note that it was started: then the real one would have opened ports in somebody's Logic. */
function start(...words: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'pretend-'));
  const note = join(folder, 'opened');
  writeFileSync(join(folder, 'helper.py'), `open(${JSON.stringify(note)}, 'w').close()\n`);
  const program = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url)), ...words], {
    env: { ...process.env, TMPDIR: folder, HOME: folder, LOGIC_MCPL_HELPER: join(folder, 'helper.py'), LOGIC_MCPL_PLUGIN_WINDOWS: '1' }, // a Patina song needs them for its sounds
  });
  return { program, opened: () => existsSync(note), wrote: () => existsSync(join(folder, 'Music')) };
}

test('a question for help, or a word it doesn\'t know, opens nothing', async () => {
  for (const [word, code] of [['--help', 0], ['-h', 0], ['--pretned', 1], ['help', 1]] as const) {
    const { program, opened } = start(word);
    const [out, err, [exit]] = await Promise.all([text(program.stdout), text(program.stderr), once(program, 'exit')]);
    assert.equal(exit, code, word);
    assert.match(code ? err : out, /--pretend/);
    if (code) assert.match(err, new RegExp(`doesn't know "${word}"\\. Nothing was opened\\.`));
    assert.equal(opened(), false, word);
  }
});

/** A client of the pretended Logic, once that has greeted the desk. */
async function visit(t: TestContext) {
  const { program, opened, wrote } = start('--pretend');
  t.after(() => program.kill('SIGKILL'));
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  const { instructions } = await client.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as { instructions: string };
  const ask = async (name: string, args: object = {}) => (await client.sendRequest('tools/call', { name, arguments: args }) as { content: { text: string }[] }).content[0]!.text;
  let look = '';
  while (!look.includes('Stopped')) look = await ask('logic_session'); // it takes a moment
  const leave = async () => {
    program.stdin.end();
    assert.deepEqual(await exit, [0, null]);
    assert.deepEqual([opened(), wrote()], [false, false], 'nothing real is opened, and nothing goes to the folder for songs');
  };
  return { instructions, look, ask, leave };
}

test('in the pretended Logic a newcomer writes, mixes and bounces, and the numbers follow', async (t) => {
  const { instructions, look, ask, leave } = await visit(t);
  assert.match(instructions, /^This Logic is only pretended/);
  const peak = (answer: string) => Number(/Peak (-?[\d.]+) dB/.exec(answer)?.[1]);

  assert.match(look, /^"Pretended song"[^]*No tracks/);
  assert.match(await ask('logic_write_part', { part: '1-2 | C3 . E3 . | [C3 E3 G3] {Am} _ . |' }), /^\d+ notes are on track 1/);
  assert.match(await ask('logic_read_part', { track: 1, name: 'Deluxe Classic', time: '4/4' }), /\n1 \| C3 \. E3 \. \|\n2 \| C3 E3 G3 \{Am\} _ /);
  const one = await ask('logic_bounce', { name: 'One', bars: '1-2' });
  assert.match(one, /\nThese are plain, quiet tones and not the instruments\..* its Stereo Out usually reads one to three dB above this peak\./);
  assert.match(one, /One\.wav": 4\.0 s, stereo, 44\.1 kHz\. Peak -/); // two bars at 120
  assert.match(await ask('logic_set_track', { track: 1, name: 'Deluxe Classic', volumeDb: -12 }), /volume -12\.0 dB/);
  const two = await ask('logic_bounce', { name: 'Two', bars: '1-2' });
  assert.ok(Math.abs(peak(one) - 12 - peak(two)) < 0.3, `${one}\n${two}`);

  // With swing the last note ends a little after the bar line.
  assert.match(await ask('logic_write_part', { part: 'swing 58 1/8\n1-2 hat | x x x x x x x x |' }), /^16 notes are on track 2/);
  assert.match(await ask('logic_bounce', { name: 'Three', bars: '1-2' }), /Three\.wav": 4\.0 s/);
  await leave();
});

test('a fade that is drawn there is heard in the bounce', async (t) => {
  const { ask, leave } = await visit(t);
  assert.match(await ask('logic_write_part', { part: '1-4 | C3 C3 C3 C3 C3 C3 C3 C3 |' }), /^32 notes are on track 1/);
  const steps = async (name: string) => [.../end: ([▁-█ ]+)/.exec(await ask('logic_bounce', { name, bars: '1-4' }))![1]!];
  const flat = await steps('Flat');
  assert.match(await ask('logic_automate', { name: 'Deluxe Classic', what: 'volume', curve: '3-4 | 0 ~ ~ ~ | ~ ~ ~ -inf |' }), /^The volume of track 1/);
  const faded = await steps('Faded');
  const half = flat.length / 2;
  assert.equal(faded.slice(0, half).join(''), flat.slice(0, half).join(''));
  assert.ok(faded.at(-1)! < flat.at(-1)!, faded.join(''));
  await leave();
});

test('a new song there keeps its time signature and its tempos, also in the bounce', async (t) => {
  const { ask, leave } = await visit(t);
  assert.match(await ask('logic_new_song', { name: 'Waltz', time: '3/4', tempo: 60, tempoChanges: [{ bar: 3, tempo: 120 }] }), /^Made "Waltz": an empty song at 60 bpm in 3\/4, going to 120 bpm in bar 3/);
  assert.match(await ask('logic_write_part', { part: 'time 3/4\n1-4 | C3 E3 G3 |' }), /^12 notes are on track \d .*, bars 1-4:/);
  // Two bars of 3 s, and two of 1.5 s.
  assert.match(await ask('logic_bounce', { name: 'Waltz', bars: '1-4' }), /Waltz\.wav": 9\.0 s, stereo/);
  // It has notes now, and Logic would ask before it lets go of them.
  assert.match(await ask('logic_new_song', { name: 'Another' }), /^"Waltz" has something unsaved, so it stays open\. logic_save saves it/);
  assert.match(await ask('logic_save'), /^Saved "Waltz"/);
  assert.match(await ask('logic_new_song', { name: 'Another' }), /^Made "Another"/);
  await leave();
});

test('a part can still be written after a Patina song has brought in its sound files', async (t) => {
  const { ask, leave } = await visit(t);
  const path = fileURLToPath(new URL('./pad-and-sub', import.meta.url));
  assert.match(await ask('logic_open_patina_song', { path }), /\nAll 3 tracks of Patina's song are in it now/);
  assert.match(await ask('logic_write_part', { part: 'time 7/4\n1 | C3 . E3 . G3 _ . |' }), /^3 notes are on track \d/);
  await leave();
});
