/** Sound files in numbers, and one against another. No Logic is needed for it. */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listenTool } from '../src/tools/listen.js';
import type { Decode } from '../src/tools/listen.js';

const RATE = 48_000;
const folder = await mkdtemp(join(tmpdir(), 'logic-mcpl-listen-'));

/** 16-bit, mono. Heights are peaks: [Hz, height]. */
async function saved(name: string, seconds: number, tones: (t: number) => [hertz: number, height: number][]): Promise<string> {
  const data = Buffer.alloc(seconds * RATE * 2);
  for (let i = 0; i < seconds * RATE; i++) data.writeInt16LE(Math.round(32767 * tones(i / RATE).reduce((sum, [hertz, height]) => sum + height * Math.sin(2 * Math.PI * hertz * i / RATE), 0)), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  const path = join(folder, name);
  await writeFile(path, Buffer.concat([head, data]));
  return path;
}

const hear = (args: object, decode?: Decode, cancelled = new AbortController().signal) => Promise.resolve(listenTool(folder, decode).run(args as never, cancelled)).then(String, (error: Error) => error.message);

const mine = await saved('Mine.wav', 20, (t) => [[300, t < 10 ? 0.05 : 0.2], [1000, t < 10 ? 0.05 : 0.2]]);
const theirs = await saved('Theirs.wav', 20, () => [[110, 0.4], [300, 0.1], [1000, 0.4]]);

test('a file alone: how loud, how its tones are spread, and that piece by piece', async () => {
  const lines = (await hear({ file: 'Mine.wav' })).split('\n');
  assert.match(lines[0]!, /^"Mine\.wav": 20\.0 s, mono, 48 kHz\. Peak -8\.\d dB, loudness -\d+\.\d LUFS\.$/);
  assert.match(lines[3]!, /^all of it: -\d+\.\d LUFS; -\d\d, -\d\d, -3, -3, nothing, nothing$/);
  assert.equal(lines.length, 12);
  const loud = lines.slice(4).map((line) => Number(/: (-[\d.]+) LUFS/.exec(line)![1]));
  assert.ok(loud[7]! - loud[0]! > 11.9 && loud[7]! - loud[0]! < 12.2, 'four times as high is 12 dB');
  assert.match(lines[4]!, /^0:00-0:03: /);
});

test('against another: which is louder, and what the first has too much or too little of', async () => {
  const last = (await hear({ file: mine, against: theirs })).split('\n').at(-1)!;
  assert.match(last, /^The first is \d+\.\d dB quieter than the second\. Made equally loud, the first has: 37 dB less at 60-200 Hz; 12 dB more at 200-500 Hz\.$/);
  const [, , same] = (await hear({ file: mine, against: mine })).split('\n\n');
  assert.equal(same, 'The first is as loud as the second. Made equally loud, their tones are spread alike, within 2 dB in each range.');
  // Their verse with ours, and ours with itself later on.
  assert.match(await hear({ file: mine, part: '0:00-0:10', against: mine, againstPart: '0:10 - 0:20' }), /\n0:00-0:10: [^]*\n0:10-0:20: [^]*\n\nThe first is 12\.0 dB quieter than the second\. Made equally loud, their tones are spread alike/);
});

test('what is no WAVE file is made into one first, where the Mac can do that', async () => {
  const song = join(folder, 'Song.m4a');
  await writeFile(song, 'no sound');
  assert.equal(await hear({ file: song }), '"Song.m4a" can\'t be measured: only WAVE files can be read here. Nothing was measured.');
  const asked: string[] = [];
  assert.match(await hear({ file: song }, async (path, use) => { asked.push(path); return use(theirs); }), /^"Song\.m4a": 20\.0 s, mono, 48 kHz\. /);
  assert.deepEqual(asked, [song]);
  assert.equal(await hear({ file: song }, async () => { throw new Error("macOS can't read it as sound"); }), '"Song.m4a" can\'t be measured: macOS can\'t read it as sound. Nothing was measured.');
});

test('what can\'t be, is said', async () => {
  assert.match(await hear({ file: 'None.wav' }), /^".*None\.wav" isn't there\. Nothing was measured\.$/);
  assert.match(await hear({ file: folder }), /^".*" is no file\. Nothing was measured\.$/);
  assert.equal(await hear({ file: mine, part: '0:12-0:10' }), '"0:12-0:10" doesn\'t go forward. Nothing was measured.');
  assert.equal(await hear({ file: mine, part: '0:10-0:40' }), '"0:10-0:40" goes over the end, which is at 0:20. Nothing was measured.');
  assert.equal(await hear({ file: mine, againstPart: '0:10-0:20' }), 'againstPart needs against. Nothing was measured.');
  const silent = await saved('Silent.wav', 2, () => []);
  assert.match(await hear({ file: mine, against: silent }), /It is silent from beginning to end\.\n\nOne of them is silent there, so they can't be compared\.$/);
});
