import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { McplConnection } from '@animalabs/mcpl-core';

/** Its helper only leaves a note that it was started: then the real one would have opened ports in somebody's Logic. */
function start(...words: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'pretend-'));
  const note = join(folder, 'opened');
  writeFileSync(join(folder, 'helper.py'), `open(${JSON.stringify(note)}, 'w').close()\n`);
  const program = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url)), ...words], {
    env: { ...process.env, TMPDIR: folder, LOGIC_MCPL_HELPER: join(folder, 'helper.py') },
  });
  return { program, opened: () => existsSync(note) };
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

test('in the pretended Logic a newcomer writes, mixes and bounces, and the numbers follow', async (t) => {
  const { program, opened } = start('--pretend');
  t.after(() => program.kill('SIGKILL'));
  const exit = once(program, 'exit');
  const client = McplConnection.fromStreams(program.stdout, program.stdin);
  const { instructions } = await client.sendRequest('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }) as { instructions: string };
  assert.match(instructions, /^This Logic is only pretended/);
  const ask = async (name: string, args: object = {}) => (await client.sendRequest('tools/call', { name, arguments: args }) as { content: { text: string }[] }).content[0]!.text;
  const peak = (answer: string) => Number(/Peak (-?[\d.]+) dB/.exec(answer)?.[1]);

  let look = '';
  while (!look.includes('Stopped')) look = await ask('logic_session'); // it takes a moment until Logic has greeted us
  assert.match(look, /^"Pretended song"[^]*No tracks/);
  assert.match(await ask('logic_write_part', { part: '1-2 | C3 . E3 . | [C3 E3 G3] {Am} _ . |' }), /^Played/);
  const one = await ask('logic_bounce', { name: 'One', lastBar: 2 });
  assert.match(one, /One\.wav": 4\.0 s, stereo, 44\.1 kHz\. Peak -/); // two bars at 120
  assert.match(await ask('logic_set_track', { number: 1, name: 'Inst 1', volumeDb: -12 }), /volume -12\.0 dB/);
  const two = await ask('logic_bounce', { name: 'Two', lastBar: 2 });
  assert.ok(Math.abs(peak(one) - 12 - peak(two)) < 0.3, `${one}\n${two}`);

  // With swing the last note ends a little after the bar line.
  assert.match(await ask('logic_write_part', { part: 'swing 58 1/8\n1-2 hat | x x x x x x x x |' }), /^Played/);
  assert.match(await ask('logic_bounce', { name: 'Three', lastBar: 2 }), /Three\.wav": 4\.0 s/);

  program.stdin.end();
  assert.deepEqual(await exit, [0, null]);
  assert.equal(opened(), false);
});
