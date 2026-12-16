import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { described, disk, finished, target } from '../src/bounce.js';
import type { Disk } from '../src/bounce.js';
import { HandClock } from '../src/sim/clock.js';
import { UnfinishedError } from '../src/sound.js';
import type { Sound } from '../src/sound.js';

const SOUND: Sound = { seconds: 68.2, channels: 2, sampleRate: 44100, peakDb: -6.24, lufs: -19.4, picture: '▁▃▅▇▅▃▁' };
const UP = '/Bounces';

/** A folder whose files a test can write, on a clock that it moves by hand. */
function folder(files: string[] = []) {
  const clock = new HandClock();
  const there = new Map(files.map((name) => [name, { size: 100, changed: 0, whole: true }]));
  const measured: number[] = [];
  const fake: Disk = {
    list: async () => [...there.keys()],
    look: async (path) => {
      const file = there.get(path.slice(UP.length + 1));
      return file && { size: file.size, changed: file.changed };
    },
    measure: async (path) => {
      measured.push(clock.now());
      if (!there.get(path.slice(UP.length + 1))!.whole) throw new UnfinishedError('The sound in the file is not complete yet');
      return SOUND;
    },
  };
  const write = (name: string, at: number, size: number, whole = true) => clock.after(at, () => there.set(name, { size, changed: clock.now(), whole }));
  const cancel = new AbortController();
  const wait = (name = 'Porch Light') => clock.finish(finished({ folder: UP, name }, clock, cancel.signal, fake).catch((error: Error) => error.message), 1_000_000);
  return { clock, there, fake, write, wait, cancel, measured };
}

test('a name that is taken is refused, whatever its ending and its capitals', async () => {
  const { fake } = folder(['Porch Light.aif', 'Café.wav'.normalize('NFD'), 'Porch Light 2.wav', 'Split.L.wav']);
  for (const [name, file, free] of [['porch light', 'Porch Light.aif', 'porch light 3'], ['Porch Light 2', 'Porch Light 2.wav', 'Porch Light 3'], ['Café', 'Café.wav', 'Café 2'], ['Split', 'Split.L.wav', 'Split 2']] as const) {
    await assert.rejects(target(UP, name, fake), { message: `There is a "${file}" already in "/Bounces". Take another name, like "${free}". Nothing was done.` });
  }
  assert.deepEqual(await target(UP, 'Porch', fake), { folder: UP, name: 'Porch' });
  assert.deepEqual(await target(UP, 'Porch Light 3', fake), { folder: UP, name: 'Porch Light 3' });
});

test('a name that is no file name is refused, and so is a folder that nobody can look into', async () => {
  const { fake } = folder();
  for (const name of ['', ' x', 'a/b', '../x', 'a:b', '.x', 'a\nb', 'x.wav', 'x'.repeat(101)]) await assert.rejects(target(UP, name, fake), /can't be the file's name: .*\. Nothing was done\.$/s, name);
  await assert.rejects(target('/no/such/folder', 'x'), /"\/no\/such\/folder" isn't there, so nobody can tell whether the name is taken\. Nothing was done\.$/);
});

test('on a real disk: a folder is made with those above it, and one that is there stays as it is', async () => {
  const folder = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-bounce-')), 'Logic', 'Bounces');
  await assert.rejects(target(folder, 'x'), /isn't there/);
  await disk.make!(folder);
  await writeFile(join(folder, 'Old.wav'), 'x');
  await disk.make!(folder);
  assert.deepEqual(await disk.list(folder), ['Old.wav']);
});

test('it is done only when the file has stopped growing and is complete', async () => {
  const { clock, write, wait, measured } = folder(['Old one.wav']);
  for (let at = 5000; at <= 20_000; at += 1000) write('Porch Light.wav', at, at);
  assert.deepEqual(await wait(), { path: '/Bounces/Porch Light.wav', sound: SOUND, also: [] });
  assert.ok(clock.now() >= 23_000 && clock.now() < 24_500, `${clock.now()}`);
  assert.equal(measured.length, 1);
});

test('a pause in the writing is not the end, and neither is a file that grows while we read it', async () => {
  const paused = folder();
  paused.write('Porch Light.wav', 1000, 10, false);
  paused.write('Porch Light.wav', 40_000, 20);
  assert.equal(typeof await paused.wait(), 'object');
  assert.ok(paused.clock.now() >= 43_000);

  const { clock, there, fake, wait } = folder(['Porch Light.wav']);
  const { measure } = fake;
  let times = 0;
  fake.measure = async (path) => {
    if (++times === 1) there.set('Porch Light.wav', { size: 200, changed: clock.now(), whole: true });
    return measure(path);
  };
  assert.equal(typeof await wait(), 'object');
  assert.equal(times, 2);
});

test('nothing, or half a file, is unknown and never done', async () => {
  const nothing = folder(['Something else.wav', 'Porch Light 2.wav', 'Porch Light.logicx']);
  assert.equal(await nothing.wait(), 'Unknown: no file called "Porch Light" has come into "/Bounces", and nothing has happened there for 60 s. It may still come. Ask the person whether Logic is still bouncing before you try again.');
  const half = folder();
  half.write('Porch Light.wav', 1000, 10, false);
  assert.match(String(await half.wait()), /^Unknown: "\/Bounces\/Porch Light\.wav" is there, but it is not complete, and nothing has happened there for 60 s\./);
  const cancelled = folder();
  cancelled.clock.after(2000, () => cancelled.cancel.abort());
  assert.match(String(await cancelled.wait()), /^Cancelled, so nobody watches any more\. Unknown: no file .* may still come\.$/);
  const away = folder();
  away.clock.after(2000, () => { away.fake.list = async () => { throw new Error('gone'); }; });
  assert.match(String(await away.wait()), /^Unknown: .* the folder can't be read any more\./);
});

test('what is said of an unfinished bounce is what was seen last', async () => {
  const growing = (then: (all: ReturnType<typeof folder>) => void) => {
    const all = folder();
    for (let at = 1000; at <= 30_000; at += 500) all.write('Porch Light.wav', at, at, false);
    all.clock.after(10_100, () => then(all));
    return all.wait();
  };
  const there = '"/Bounces/Porch Light.wav" is there, but nobody can tell yet whether it is complete';
  const careful = "Logic may still be writing it, so don't use it yet.";
  assert.equal(await growing(({ cancel }) => cancel.abort()), `Cancelled, so nobody watches any more. Unknown: ${there}. ${careful}`);
  const gone = `Unknown: ${there}, and now the folder can't be read any more. ${careful} Ask the person whether Logic is still bouncing before you try again.`;
  assert.equal(await growing(({ fake }) => { fake.list = async () => { throw new Error('EIO'); }; }), gone);
  assert.equal(await growing(({ fake }) => { fake.look = async () => { throw new Error('EACCES: permission denied'); }; }), gone);

  const taken = folder();
  taken.write('Porch Light.wav', 1000, 10, false);
  taken.clock.after(9000, () => taken.there.delete('Porch Light.wav'));
  assert.match(String(await taken.wait()), /^Unknown: no file called "Porch Light" has come into "\/Bounces", .* It may still come\./);
});

test('a WAVE file that nobody can read has to rest as long as the other formats', async () => {
  const { clock, write, wait, fake } = folder();
  fake.measure = async () => { throw new Error('This kind of WAVE file is not known here'); };
  write('Porch Light.wav', 1000, 10);
  write('Porch Light.wav', 8000, 20);
  const done = await wait();
  assert.ok(typeof done === 'object' && clock.now() >= 18_000, `${clock.now()}`);
  assert.match(described(done), /This kind of WAVE file is not known here\. Nor whether it is complete, only that it has stayed the same for 10 s\.$/);
});

test('several formats, or the two halves of a split file, are one bounce', async () => {
  const { write, wait } = folder();
  write('Porch Light.mp3', 9000, 10);
  write('Porch Light.wav', 2000, 10, false);
  write('Porch Light.wav', 8000, 20);
  write('Porch Light.Demo.wav', 8000, 20); // somebody else's
  assert.deepEqual(await wait(), { path: '/Bounces/Porch Light.wav', sound: SOUND, also: ['/Bounces/Porch Light.mp3'] });
  const accent = folder();
  accent.write('Café.wav'.normalize('NFD'), 1000, 10);
  assert.deepEqual(await accent.wait('Café'), { path: `/Bounces/${'Café.wav'.normalize('NFD')}`, sound: SOUND, also: [] });
  const other = folder();
  other.write('Porch Light.aif', 1000, 10);
  assert.deepEqual(await other.wait(), { path: '/Bounces/Porch Light.aif', sound: 'only WAVE files can be read', also: [] });
  assert.ok(other.clock.now() >= 11_000);
});

test('the answer says where, how long and how loud, and warns', () => {
  const said = (sound: Partial<Sound> | string, also: string[] = []) => described({ path: '/B/Porch Light.wav', sound: typeof sound === 'string' ? sound : { ...SOUND, ...sound }, also });
  assert.equal(said({}), 'Bounced to "/B/Porch Light.wav": 1 min 8 s, stereo, 44.1 kHz. Peak -6.2 dB, loudness -19.4 LUFS.\nThe level from beginning to end: ▁▃▅▇▅▃▁');
  assert.match(said({ peakDb: 0 }), /Peak 0\.0 dB, .* probably distorted there\. Lower the tracks/);
  assert.match(said({ peakDb: 2.44, float: true }), /Peak 2\.4 dB, loudness -19\.4 LUFS\. It goes over 0 dB, and in this file nothing is cut off there, because it is 32-bit float\. /);
  assert.doesNotMatch(said({ peakDb: 0, float: true }), /distorted|cut off/);
  assert.match(said({ peakDb: -Infinity, lufs: undefined }), /But it is silent from beginning to end\.$/);
  assert.match(said({ seconds: 59.41, channels: 1 }), /: 59\.4 s, mono/);
  assert.equal(said('only WAVE files can be read', ['/B/Porch Light.mp3']), 'Bounced to "/B/Porch Light.wav". How long and how loud it is, nobody can tell from here: only WAVE files can be read. Nor whether it is complete, only that it has stayed the same for 10 s. With it came "/B/Porch Light.mp3".');
});

test('on a real disk: a WAVE file that is written in two halves', async () => {
  const up = await mkdtemp(join(tmpdir(), 'logic-mcpl-bounce-'));
  const clock = new HandClock();
  const goal = await target(up, 'Porch Light');
  const head = Buffer.alloc(44);
  head.write('RIFF');
  head.write('WAVEfmt ', 8);
  [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, 8000, 4], [28, 16000, 4], [32, 2, 2], [34, 16, 2], [40, 16000, 4]].forEach(([at, value, size]) => head.writeUIntLE(value!, at!, size!));
  head.write('data', 36);
  const sound = Buffer.alloc(16000);
  for (let i = 0; i < 8000; i++) sound.writeInt16LE(Math.round(16384 * Math.sin(i / 3)), i * 2);
  const path = join(up, 'Porch Light.wav');
  await writeFile(path, Buffer.concat([head, sound.subarray(0, 9000)]));
  clock.after(10_000, () => void writeFile(path, Buffer.concat([head, sound])));
  // Files take real time, and this clock doesn't wait for them.
  const patient = { now: () => clock.now(), after: (ms: number, run: () => void) => { const timer = setTimeout(() => void clock.pass(ms).then(run), 2); return () => clearTimeout(timer); } };
  const bounced = await finished(goal, patient, new AbortController().signal, disk);
  assert.match(described(bounced), /Porch Light\.wav": 1\.0 s, mono, 8 kHz\. Peak -6\.0 dB, loudness -\d/);
  await assert.rejects(target(up, 'Porch Light'), /already in/);
});
