/** Patina's own tools, with a small stand-in for Patina. It has the real one's bad habits: a word it doesn't know opens a window, and it writes over files. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { McplConnection } from '@animalabs/mcpl-core';
import { serve } from '../src/app.js';
import { findPatina, Patina } from '../src/patina.js';
import { Server } from '../src/server.js';
import { patinaTools } from '../src/tools/patina.js';

/** Plain JavaScript, as it is started as a program of its own. A song here is only "level 0.5", "seconds 2", "warn", "for ever", or "meanwhile PATH", where somebody then puts a file. */
const STAND_IN = String.raw`
const fs = require('node:fs');
const args = process.argv.slice(2);
const has = (word) => args.includes(word);
const after = (word) => args[args.indexOf(word) + 1];
const note = (what) => fs.appendFileSync(__dirname + '/calls', JSON.stringify(what) + '\n');
note({ args, cwd: process.cwd(), env: Object.keys(process.env) });
const old = fs.existsSync(__dirname + '/old');
const fail = (why) => { console.error('warning: something else\nError: Custom { kind: InvalidInput, error: ' + JSON.stringify(why) + ' }'); process.exit(1); };
const text = (path) => fs.readFileSync(path, 'utf8');
if (args[0] === 'listen' && !old) {
  text(args[1]);
  console.log('-14.2 LUFS\n\ntrack     level   heard\nkit     -3.0 LU    88 %\n\n1. \u001b[31mbass and kit are both strong at 62 Hz\u001b[0m: try duck=0.4 on bass‮');
} else if (has('--help')) {
  console.log((fs.existsSync(__dirname + '/stranger') ? 'patina, a tool for copper roofs' : 'Patina: analog synth simulator') + '\n\n    patina --play <song> --render <out.wav>' + (old ? '' : '\n    patina listen <song>\n    --range <A..B>\n    --solo <a,b>\n    --threads <N>'));
} else if (has('--params')) {
  console.log('name                    min        max  curve cc\ncutoff                   20      20000  log   74\nresonance                 0          1  lin   71\nflt_cutoff               20      20000  log   \nwaveform                  0          3  step  ');
} else if (has('--play') && has('--render')) {
  const song = text(after('--play'));
  if (song.includes('for ever')) { setInterval(() => {}, 1000); return; }
  if (has('--solo') && /nobody/.test(after('--solo'))) fail("no track named 'nobody' (tracks: kit bass)");
  const place = /meanwhile (.*)/.exec(song)?.[1];
  if (place) fs.writeFileSync(place, 'somebody else was faster');
  if (song.includes('warn')) console.error('warning: bass: cutoff 90000 is outside 20..20000\nand a line that is no warning');
  const number = (word, or) => Number(new RegExp(word + ' ([\\d.]+)').exec(song)?.[1] ?? or);
  const frames = 48000 * number('seconds', 1);
  const data = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) for (const side of [0, 4]) data.writeFloatLE(number('level', 0.5) * Math.sin(i / 10), i * 8 + side);
  const head = Buffer.alloc(44);
  head.write('RIFF'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(384000, 28);
  head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(after('--render'), Buffer.concat([head, data]));
} else {
  note({ window: true });
}
`;

/** A folder with the stand-in, and one with songs and patches. `call` is one tool call; an error comes back as its text. */
function studio(t: TestContext, { is, patience, recording }: { is?: 'old' | 'stranger'; patience?: number; recording?: () => boolean } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'patina-test-')));
  const program = join(folder, 'patina');
  writeFileSync(program, `#!${process.execPath}\n${STAND_IN}`);
  chmodSync(program, 0o755);
  if (is) writeFileSync(join(folder, is), '');
  const home = join(folder, 'music');
  mkdirSync(join(home, 'songs'), { recursive: true });
  mkdirSync(join(home, 'patches'));
  writeFileSync(join(home, 'patches', 'ember.patch'), '# Ember — a warm brass pad: two sawtooth cards,\n# the filter opening slowly.\ncutoff 1300\nresonance 0.35\n');
  writeFileSync(join(home, 'patches', 'acidline.patch'), '# Milk Teeth: the skitter\ncutoff 300\n');
  const song = (text: string, name = 'clocks') => {
    const path = join(home, 'songs', `${name}.song`);
    writeFileSync(path, text);
    return path;
  };
  const server = new Server({ version: '0', whyNoEdits: () => undefined }).add(...patinaTools(new Patina(program, patience), recording));
  const [up, down] = [new PassThrough(), new PassThrough()];
  const served = server.serve(McplConnection.fromStreams(up, down));
  const host = McplConnection.fromStreams(down, up);
  t.after(async () => { up.end(); await served; });
  const hello = host.sendRequest('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '0' }, capabilities: {} });
  const call = async (name: string, args: object = {}) => {
    await hello;
    return (await host.sendRequest('tools/call', { name, arguments: args }) as { content: { text: string }[] }).content[0]!.text;
  };
  const calls = () => (existsSync(join(folder, 'calls')) ? readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []) as { args: string[]; cwd: string; env: string[]; window?: true }[];
  t.after(() => assert.ok(!calls().some(({ window }) => window), 'its window was never opened'));
  return { folder, home, song, call, calls };
}

test('a render says where it is and what it is like, at the song\'s own level', async (t) => {
  const { home, song, call, calls } = studio(t);
  process.env.PATINA_TEST_SECRET = 'nobody else\'s business';
  t.after(() => { delete process.env.PATINA_TEST_SECRET; });
  const said = await call('patina_render', { song: song('level 0.5\nseconds 2\nwarn') });
  const [, file] = /^Rendered "clocks\.song" to "([^"]+clocks\.wav)": 2\.0 s, stereo, 48 kHz\. Peak -6\.0 dB, loudness -\d+\.\d LUFS\.\nThe level from beginning to end: ▇+\nPatina warns once:\n\| warning: bass: cutoff 90000 is outside 20\.\.20000$/.exec(said) ?? assert.fail(said);
  assert.ok(existsSync(file!));

  const [help, render] = calls();
  assert.deepEqual(help!.args, ['--help']);
  assert.deepEqual(render!.args.slice(0, 5), ['--play', join(home, 'songs', 'clocks.song'), '--render', file, '--no-normalize']);
  assert.match(render!.args.slice(5).join(' '), /^--threads \d+$/);
  assert.equal(render!.cwd, home, 'from there it finds its patches');
  assert.ok(!render!.env.includes('PATINA_TEST_SECRET'));

  assert.match(await call('patina_render', { song: song('level 1.5') }), /Peak 3\.5 dB.*\nIts peak is above full scale: turned down by less than 3\.6 dB, it will distort/);
  assert.match(await call('patina_render', { song: song('level 0') }), /48 kHz\. But it is silent from beginning to end\.$/);
  assert.equal(calls().filter(({ args }) => args[0] === '--help').length, 1, 'once is enough');
});

test('some bars, a section, or some tracks', async (t) => {
  const { song, call, calls } = studio(t);
  const path = song('seconds 1');
  const range = () => calls().at(-1)!.args.slice(5, -2);
  assert.match(await call('patina_render', { song: path, bars: '5-8', tracks: ['kit', 'bass'] }), /^Rendered "clocks\.song", bars 5-8, only kit and bass, to "[^"]+\/clocks, bars 5-8, only kit and bass\.wav"/);
  assert.deepEqual(range(), ['--range', 'm5..m9', '--solo', 'kit,bass']);
  const fours = /\nThe song has no "meter" line, so Patina takes 4 beats for a bar\./;
  assert.match(await call('patina_render', { song: path, bars: '3' }), fours);
  assert.deepEqual(range(), ['--range', 'm3..m4']);
  assert.doesNotMatch(await call('patina_render', { song: song('meter 7/4\nseconds 1', 'seven'), bars: '3' }), fours);
  await call('patina_render', { song: path, section: 'KNOT..DOWN' });
  assert.deepEqual(range(), ['--range', 'KNOT..DOWN']);
  assert.doesNotMatch(await call('patina_render', { song: path, section: '56..84' }), fours);
  assert.deepEqual(range(), ['--range', '56..84']);

  const before = calls().length;
  for (const wrong of [{ bars: '8-5' }, { bars: '0' }, { bars: '1', section: 'KNOT' }, { tracks: ['--help'] }, { tracks: ['a,b'] }, { section: '--render' }, { tracks: [] }]) {
    assert.match(await call('patina_render', { song: path, ...wrong }), /Nothing was done\.$/, JSON.stringify(wrong));
  }
  assert.equal(calls().length, before, 'and Patina wasn\'t even started');
  assert.equal(await call('patina_render', { song: path, tracks: ['nobody'] }), "Patina says: no track named 'nobody' (tracks: kit bass). No file was made.");
});

test('a file that is kept goes only where nothing is', async (t) => {
  const { home, song, call, calls } = studio(t);
  const path = song('seconds 1');
  const to = join(home, 'keep me.wav');
  assert.match(await call('patina_render', { song: path, to }), new RegExp(`^Rendered "clocks\\.song" to "${to}": 1\\.0 s`));
  const kept = readFileSync(to);
  const before = calls().length;
  assert.match(await call('patina_render', { song: song('level 0.1'), to }), /there is something with that name already\. Take another one\. Nothing was done\.$/);
  for (const wrong of ['keep.wav', join(home, 'keep.mp3'), join(home, 'nowhere', 'keep.wav'), join(home, 'songs', 'clocks.song')]) {
    assert.match(await call('patina_render', { song: path, to: wrong }), /^Nothing can be put at .*Nothing was done\.$/);
  }
  assert.equal(calls().length, before);
  assert.deepEqual(readFileSync(to), kept);

  const late = join(home, 'late.wav');
  assert.match(await call('patina_render', { song: song(`meanwhile ${late}`), to: late }), /^It was rendered, but it can't be put at "[^"]+late\.wav": there is a file with that name now\. Nothing was written over\.$/);
  assert.equal(readFileSync(late, 'utf8'), 'somebody else was faster');
});

test('only a song that is there', async (t) => {
  const { home, call, calls } = studio(t);
  for (const [path, why] of [['clocks.song', /has to begin with "\/"/], [join(home, 'patches', 'ember.patch'), /has to end with "\.song"/], [join(home, 'none.song'), /there is no such file/], ['--help.song', /has to begin/]] as const) {
    for (const tool of ['patina_render', 'patina_listen']) assert.match(await call(tool, { song: path }), why);
  }
  assert.deepEqual(calls(), []);
});

test('listening comes as Patina\'s words, and nothing hidden is in them', async (t) => {
  const { home, song, call, calls } = studio(t);
  const path = song('seconds 1');
  assert.equal(await call('patina_listen', { song: path }),
    'Patina about "clocks.song":\n| -14.2 LUFS\n|\n| track     level   heard\n| kit     -3.0 LU    88 %\n|\n| 1. bass and kit are both strong at 62 Hz: try duck=0.4 on bass');
  assert.deepEqual([calls().at(-1)!.args, calls().at(-1)!.cwd], [['listen', path], home]);
});

test('an older Patina is never given a word it doesn\'t know, and another program with that name isn\'t used', async (t) => {
  const old = studio(t, { is: 'old' });
  const path = old.song('seconds 1');
  assert.match(await old.call('patina_listen', { song: path }), /^This Patina can't listen yet\. A newer one can: .* Nothing was changed\.$/);
  assert.match(await old.call('patina_render', { song: path, bars: '1-2' }), /can't render only a part of a song yet/);
  assert.match(await old.call('patina_render', { song: path }), /^Rendered /);
  assert.ok(!old.calls().some(({ args }) => ['listen', '--range', '--threads'].some((word) => args.includes(word))));

  const stranger = studio(t, { is: 'stranger' });
  for (const [tool, args] of [['patina_render', { song: stranger.song('') }], ['patina_listen', { song: stranger.song('') }], ['patina_sounds', {}]] as const) {
    assert.match(await stranger.call(tool, args), /doesn't say that it is the Patina we know, so it isn't used/);
  }
  assert.ok(stranger.calls().every(({ args }) => args.join() === '--help'));
});

test('a render that takes too long is stopped, and during a take they ask first', async (t) => {
  const { song, call } = studio(t, { patience: 1500 });
  assert.match(await call('patina_render', { song: song('for ever') }), /^Patina wasn't done after 2 s, and was stopped\. Try a few bars, or fewer tracks\. No file was made\.$/);
  assert.match(await call('patina_render', { song: song('seconds 1') }), /^Rendered /, 'and the next one has its turn');

  const busy = studio(t, { recording: () => true });
  for (const tool of ['patina_render', 'patina_listen']) assert.match(await busy.call(tool, { song: busy.song('') }), /^A take is running in Logic, .* call again with sure: true\. Nothing was done\.$/);
  assert.deepEqual(busy.calls(), []);
  assert.match(await busy.call('patina_render', { song: busy.song('seconds 1'), sure: true }), /^Rendered /);
});

test('patches and knobs are found by what they are', async (t) => {
  const { home, folder, song, call } = studio(t);
  const path = song('');
  const sounds = (args: object) => call('patina_sounds', { song: path, ...args });
  assert.equal(await sounds({}), `2 patches in "${join(home, 'patches')}": acidline, ember.\nAnd 4 knobs. Search for either with find, like "warm pad" or "cutoff"; the exact name of a patch shows what it sets.`);
  assert.equal(await sounds({ find: 'slow brass' }), 'Patches, 1 of 2:\nember  Ember — a warm brass pad: two sawtooth cards, the filter opening slowly.');
  assert.equal(await sounds({ find: 'cutoff' }), 'Knobs, 2 of 4:\ncutoff  20 to 20000, log\nflt_cutoff  20 to 20000, log');
  assert.match(await sounds({ find: 'Ember' }), /^The patch ember, "[^"]+ember\.patch"\. What isn't in it stands as in a new sound:\n\| # Ember — .*\n\| # the filter .*\n\| cutoff 1300\n\| resonance 0\.35$/);
  writeFileSync(join(home, 'patches', 'warm-organ.patch'), '# an organ\n');
  assert.match(await sounds({ find: 'warm' }), /^Patches, 2 of 3:\nwarm-organ  an organ\nember  /, 'a name says more than a description');
  assert.match(await sounds({ find: 'bagpipe' }), /^Nothing fits "bagpipe"\. Try one word of it/);

  for (let i = 0; i < 30; i++) writeFileSync(join(home, 'patches', `bell-${i + 10}.patch`), '# a bell\n');
  assert.match(await sounds({ find: 'bell' }), /^Patches, 30 of 33:\nbell-10  a bell\n[^]*bell-21  a bell\n18 more: from 13$/);
  assert.match(await sounds({ find: 'bell', from: 25 }), /^Patches, 30 of 33:\nbell-34  a bell\n[^]*bell-39  a bell$/);

  // Near the program there are none, and a song's own folder is named.
  assert.ok(!readdirSync(folder).includes('patches'));
  assert.match(await call('patina_sounds'), /^No folder "patches" was found\. Give the path of a song that has one beside it or above it\.\nAnd 4 knobs\./);
});

test('without Logic, too, and only where there is a Patina', async (t) => {
  const { folder } = studio(t);
  const program = join(folder, 'patina');
  assert.equal(findPatina({ PATH: `relative:/nowhere:${folder}` }), program);
  assert.equal(findPatina({ PATH: '/nowhere' }), undefined);
  assert.equal(findPatina({ PATH: folder, LOGIC_MCPL_PATINA: join(folder, 'music') }), undefined, 'what the person says counts, and a folder is no program');
  assert.equal(findPatina({ LOGIC_MCPL_PATINA: program }), program);

  for (const patina of [undefined, new Patina(program)]) {
    const [up, down] = [new PassThrough(), new PassThrough()];
    const served = serve(McplConnection.fromStreams(up, down), { problem: 'There are no ports.' }, { patina });
    const host = McplConnection.fromStreams(down, up);
    await host.sendRequest('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '0' }, capabilities: {} });
    const { tools } = await host.sendRequest('tools/list', {}) as { tools: { name: string }[] };
    assert.deepEqual(tools.map(({ name }) => name).filter((name) => name.startsWith('patina_')), patina ? ['patina_sounds', 'patina_render', 'patina_listen'] : []);
    up.end();
    await served;
  }
});
