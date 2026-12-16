import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { nearIn } from '../src/nearby.js';

test('a file gets a copy in our folder, once, and never in the place of another one', async () => {
  const home = await mkdtemp(join(tmpdir(), 'logic-mcpl-near-')), ours = join(home, 'songs', 'ours'), near = nearIn(ours);
  const [rain, snow] = [join(home, 'rain.wav'), join(home, 'snow.wav')];
  await writeFile(rain, 'drip');
  await writeFile(snow, 'hush'); // as long as the other
  assert.equal(await near(rain, 'Storm rain.wav'), join(ours, 'Storm rain.wav'));
  assert.equal(await near(rain, 'Storm rain.wav'), join(ours, 'Storm rain.wav'), 'the same again');
  await assert.rejects(near(snow, 'Storm rain.wav'), /^Error: There is another file "Storm rain\.wav" already in ".*ours", and it stays as it is\. The person can move it away$/);
  await assert.rejects(near(join(home, 'gone.wav'), 'Storm gone.wav'), /ENOENT/);
  await assert.rejects(near(rain, '../Storm rain.wav'), /can't be called/);
  assert.deepEqual([(await readdir(ours)).sort(), await readdir(join(home, 'songs'))], [['Storm rain.wav', 'logic-mcpl part.mid'], ['ours']]);
  await writeFile(join(ours, 'logic-mcpl part.mid'), 'notes');
  await near(snow, 'Storm snow.wav');
  assert.equal(await readFile(join(ours, 'logic-mcpl part.mid'), 'utf8'), 'notes', 'made once, and never emptied');
  assert.deepEqual([await readFile(join(ours, 'Storm rain.wav'), 'utf8'), await readFile(rain, 'utf8')], ['drip', 'drip']);
});
