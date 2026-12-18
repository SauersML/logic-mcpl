import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hearingFilters, measure, measureAll, UnfinishedError } from '../src/sound.js';

const folder = await mkdtemp(join(tmpdir(), 'logic-mcpl-'));
let files = 0;

/** A 24 bit WAVE file; `sound` gives the sample for a time and a channel. */
function wave(sound: (seconds: number, channel: number) => number, { seconds = 5, rate = 48000, channels = 2 } = {}): Buffer {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * channels * 3);
  for (let i = 0; i < frames * channels; i++) {
    data.writeIntLE(Math.round(sound(Math.floor(i / channels) / rate, i % channels) * (2 ** 23 - 1)), i * 3, 3);
  }
  const head = Buffer.alloc(54);
  head.write('RIFF');
  head.writeUInt32LE(46 + data.length, 4);
  head.write('WAVEJUNK', 8);
  head.writeUInt32LE(2, 16);
  head.write('fmt ', 22);
  head.writeUInt32LE(16, 26);
  head.writeUInt16LE(1, 30);
  head.writeUInt16LE(channels, 32);
  head.writeUInt32LE(rate, 34);
  head.writeUInt32LE(rate * channels * 3, 38);
  head.writeUInt16LE(channels * 3, 42);
  head.writeUInt16LE(24, 44);
  head.write('data', 46);
  head.writeUInt32LE(data.length, 50);
  return Buffer.concat([head, data]);
}

async function saved(bytes: Buffer): Promise<string> {
  const path = join(folder, `${++files}.wav`);
  await writeFile(path, bytes);
  return path;
}

const tone = (db: number, hertz = 1000) => (t: number): number => 10 ** (db / 20) * Math.sin(2 * Math.PI * hertz * t);
const near = (a: number | undefined, b: number, by: number): void => assert.ok(a !== undefined && Math.abs(a - b) <= by, `${a} should be ${b}`);

test('the filters are the ones BS.1770 prints for 48 kHz', () => {
  const printed = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ];
  hearingFilters(48000).forEach((filter, i) => filter.forEach((x, j) => near(x, printed[i]![j]!, 1e-7)));
});

test('in a file of floating-point numbers, what goes over 0 dB is all there', async () => {
  const whole = wave(() => 0, { seconds: 1, channels: 1 }), frames = 36_000; // the same bytes, but four for each sample
  whole.writeUInt16LE(3, 30);
  whole.writeUInt16LE(4, 42);
  whole.writeUInt16LE(32, 44);
  for (let i = 0; i < frames; i++) whole.writeFloatLE(tone(6)(i / 48_000), 54 + i * 4);
  const sound = await measure(await saved(whole));
  near(sound.peakDb, 6, 0.05);
  assert.deepEqual([sound.float, sound.seconds], [true, 0.75]);
  assert.ok(!('float' in await measure(await saved(wave(tone(-6), { seconds: 1 })))));
});

test('a stereo tone at -23 dB reads -23 LUFS at any sample rate (EBU Tech 3341, case 1)', async () => {
  for (const rate of [44100, 48000, 96000]) {
    const sound = await measure(await saved(wave(tone(-23), { rate })));
    near(sound.lufs, -23, 0.1);
    near(sound.peakDb, -23, 0.05);
    assert.deepEqual([sound.seconds, sound.channels, sound.sampleRate], [5, 2, rate]);
  }
});

test('long quiet stretches do not pull the loudness down', async () => {
  const sound = await measure(await saved(wave((t) => (t < 5 ? tone(-23)(t) : tone(-60)(t)), { seconds: 15 })));
  near(sound.lufs, -23, 0.2);
});

test('the picture shows where it is loud and where it is silent', async () => {
  const sound = await measure(await saved(wave((t) => (t < 1 ? 0 : tone(t < 2 ? -40 : t < 3 ? -20 : 0)(t)), { seconds: 4 })), 4);
  assert.equal(sound.picture, '.▁▅█');
});

test('the course of a file is kept, if somebody asks for it: when it is loud, and in which range', async () => {
  const path = await saved(wave((t) => (t < 2 ? tone(-20, 110) : tone(-10, 4000))(t), { seconds: 4 }));
  const { course } = await measure(path, 40, true);
  assert.equal(course!.heard.length, 40);
  for (const [tenth, range] of [[5, 1], [15, 1], [25, 4], [35, 4]] as const) {
    const powers = course!.ranges[tenth]!;
    assert.equal(powers.indexOf(Math.max(...powers)), range, `in tenth ${tenth}: ${powers}`);
  }
  assert.ok(!('course' in await measure(path)));
});

test('silence is silence, not an error', async () => {
  const sound = await measure(await saved(wave(() => 0, { seconds: 1 })), 3);
  assert.deepEqual([sound.peakDb, sound.lufs, sound.picture], [-Infinity, undefined, '...']);
});

test('a file still being written is called unfinished, another kind is refused', async () => {
  const whole = wave(tone(-20), { seconds: 1 });
  for (const part of [Buffer.alloc(0), Buffer.alloc(4096), whole.subarray(0, 40), whole.subarray(0, 5000)]) {
    await assert.rejects(measure(await saved(part)), UnfinishedError);
  }
  await assert.rejects(measure(await saved(Buffer.from('not a sound file at all'))), /not a WAVE file/);
});

test('files that begin together are added up, the shorter ones with silence after their end', async () => {
  const half = await saved(wave(() => 0.5, { seconds: 1 }));
  const long = await saved(wave((t) => (t < 1 ? 0.25 : 0.6), { seconds: 3 }));
  const against = await saved(wave(() => -0.5, { seconds: 1 }));
  const { each, peakDb } = await measureAll([half, long]);
  near(peakDb, 20 * Math.log10(0.75), 0.01);
  assert.deepEqual(each, [await measure(half), await measure(long)]);
  assert.ok((await measureAll([half, against])).peakDb! < -130, 'all but the rounding is gone');
  assert.equal((await measureAll([half, await saved(wave(() => 0.5, { seconds: 1, channels: 1 }))])).peakDb, undefined, 'Logic decides how loud a mono file is on each side');
  await assert.rejects(measureAll([half, await saved(wave(() => 0.5, { seconds: 1 }).subarray(0, 5000))]), UnfinishedError);
});
