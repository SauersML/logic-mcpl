import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { carryOut, plan } from '../src/song-audio.js';
import type { Wish } from '../src/song-audio.js';

const NAMES = ['1 Drums', '2 Sub', '3 Größe'];

/** A short WAVE file in which every sample is `level`. Logic's copy has two more parts at its end [measured]. */
function wave(level: number, { frames = 4800, rate = 48000, copy = false } = {}): Buffer {
  const head = Buffer.from('RIFF    WAVEfmt \x10\0\0\0\x01\0\x02\0        \x06\0\x18\0data    ', 'latin1');
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 6, 28);
  head.writeUInt32LE(frames * 6, 40);
  const pictures = copy ? [Buffer.from('LGWV\x04\0\0\0wavyovvw\x02\0\0\0~~', 'latin1')] : [];
  const all = Buffer.concat([head, Buffer.alloc(frames * 6, level), ...pictures]);
  all.writeUInt32LE(all.length - 8, 4);
  return all;
}

/** A closed song with three stems in it, the files they came from, and new ones. */
async function shelf() {
  const home = await mkdtemp(join(tmpdir(), 'logic-mcpl-'));
  const song = join(home, 'Goes Hard.logicx');
  const inside = (name: string) => join(song, 'Media/Audio Files', `${name}.wav`);
  const old = (name: string) => join(home, 'old', `${name}.wav`);
  const fresh = (name: string) => join(home, 'new', `${name}.wav`);
  for (const folder of [join(song, 'Media/Audio Files'), join(home, 'old'), join(home, 'new')]) await mkdir(folder, { recursive: true });
  for (const [i, name] of NAMES.entries()) {
    await writeFile(inside(name), wave(i + 1, { copy: true }));
    await writeFile(old(name), wave(i + 1));
    await writeFile(fresh(name), wave(i + 11));
  }
  await writeFile(inside('my own voice'), wave(99, { copy: true }));
  await writeFile(inside('broken'), 'no sound at all');
  const wishes = (names = NAMES): Wish[] => names.map((name) => ({ old: old(name), new: fresh(name) }));
  /** The first sample of each file in the song tells which sound it has. */
  const sounds = () => Promise.all([...NAMES, 'my own voice'].map(async (name) => (await readFile(inside(name)))[44]));
  const refused = async (why: RegExp, list = wishes()) => {
    await assert.rejects(plan(song, list), (error: Error) => why.test(error.message) && error.message.endsWith('. Nothing was done.') || assert.fail(error.message));
    assert.deepEqual(await sounds(), [1, 2, 3, 99]);
  };
  return { song, inside, old, fresh, wishes, sounds, refused };
}

test('new sounds take the place of the old ones, in the same files, and nothing else is touched', async () => {
  const { song, inside, wishes, sounds } = await shelf();
  const before = await stat(inside('1 Drums'));
  const what = await plan(song, wishes());
  assert.deepEqual([what.swaps.length, what.already, await sounds()], [3, [], [1, 2, 3, 99]], 'a plan only reads');
  await carryOut(what);
  assert.deepEqual(await sounds(), [11, 12, 13, 99]);
  const after = await stat(inside('1 Drums'));
  assert.deepEqual([after.ino, after.size], [before.ino, 44 + 4800 * 6], 'the same file, without the pictures of the old sound');
  assert.deepEqual(await plan(song, wishes()), { swaps: [], already: NAMES.map((name) => `${name}.wav`) }, 'asked again, there is nothing left to do');
});

test('a sound is found under any name, and by its name only if several files have it', async () => {
  const { song, inside, old, fresh, refused } = await shelf();
  await writeFile(old('8 FX'), wave(3));
  assert.deepEqual((await plan(song, [{ old: old('8 FX'), new: fresh('1 Drums') }])).swaps.map(({ target }) => target.split('/').at(-1)), ['3 Größe.wav']);
  await writeFile(inside('3 Größe#01'), wave(3, { copy: true }));
  const apart = old('3 Größe'.normalize('NFD')); // macOS can write it so
  await writeFile(apart, wave(3));
  const { swaps } = await plan(song, [{ old: apart, new: fresh('3 Größe') }]);
  assert.deepEqual(swaps.map(({ target }) => target.split('/').at(-1)), ['3 Größe.wav']);
  await refused(/^2 files in the song sound exactly like ".*8 FX\.wav", and none of them is called like it/, [{ old: old('8 FX'), new: fresh('1 Drums') }]);
});

test('what stays the same is left alone', async () => {
  const { song, old, fresh, wishes, sounds } = await shelf();
  await writeFile(fresh('2 Sub'), await readFile(old('2 Sub')));
  const what = await plan(song, wishes());
  assert.deepEqual([what.swaps.length, what.already], [2, ['2 Sub.wav']]);
  await carryOut(what);
  assert.deepEqual(await sounds(), [11, 2, 13, 99]);
});

test('nobody can lose a sound of which there is no other copy', async () => {
  const { song, inside, old, fresh, wishes, refused } = await shelf();
  await writeFile(old('1 Drums'), wave(50));
  await refused(/^No file in the song sounds exactly like ".*old\/1 Drums\.wav"/);
  await refused(/my own voice\.wav" is the song's own file\. Name one outside of it/, [{ old: inside('my own voice'), new: fresh('1 Drums') }]);
  await link(inside('my own voice'), old('a second name'));
  await symlink(inside('my own voice'), old('a sign to it'));
  for (const name of ['a second name', 'a sign to it']) await refused(/is the song's own file/, [{ old: old(name), new: fresh('1 Drums') }]);
  await refused(/is the song's own file/, [{ old: old('2 Sub'), new: inside('my own voice') }]);
  await writeFile(join(song, 'Media/loop.wav'), wave(2));
  await refused(/loop\.wav" is the song's own file/, [{ old: join(song, 'Media/loop.wav'), new: fresh('2 Sub') }]);
  await writeFile(old('2 Sub again'), wave(2));
  await refused(/^No file in the song sounds exactly like ".*2 Sub again\.wav"/, [...wishes(['2 Sub']), { old: old('2 Sub again'), new: fresh('1 Drums') }]);
  await refused(/^One of the old files is named twice/, [...wishes(['2 Sub']), ...wishes(['2 Sub'])]);
});

test('another length, another kind, a missing file or a song without a folder of its own is refused', async () => {
  const { song, inside, fresh, old, wishes, refused } = await shelf();
  await writeFile(fresh('2 Sub'), wave(12, { frames: 4801 }));
  await refused(/^"2 Sub\.wav" is of another kind than the old one: 4801 samples, stereo, 48 kHz, 24 bit instead of 4800 samples, /);
  await writeFile(fresh('2 Sub'), wave(12, { rate: 44100 }));
  await refused(/44\.1 kHz, 24 bit instead of/);
  await writeFile(fresh('2 Sub'), 'RIFF');
  await refused(/new\/2 Sub\.wav" can't be read: /);
  await unlink(fresh('2 Sub'));
  await refused(/^There is no file ".*new\/2 Sub\.wav"/);
  await unlink(inside('1 Drums'));
  await symlink(old('1 Drums'), inside('1 Drums'));
  await assert.rejects(plan(song, wishes(['1 Drums'])), /No file in the song sounds exactly like/, 'a link in the song leads to a file that is not its own');
  await assert.rejects(plan(join(song, 'gone'), wishes()), /^Error: There is no song at ".*gone"\. Nothing was done\.$/);
  await assert.rejects(plan(join(song, 'Media'), wishes()), /^Error: The song has no folder "Media\/Audio Files" of its own\. /);
  await mkdir(join(song, '../Other.logicx'));
  await symlink(join(song, 'Media'), join(song, '../Other.logicx/Media'));
  await assert.rejects(plan(join(song, '../Other.logicx'), wishes(['3 Größe'])), /^Error: The song has no folder "Media\/Audio Files" of its own\. /);
});

test('if one can\'t be replaced, all get their old sound back', async () => {
  for (const [what, spoil] of [
    ['the new file has changed', async ({ fresh }) => writeFile(fresh('3 Größe'), wave(77))],
    ['the new file is gone', async ({ fresh }) => unlink(fresh('2 Sub'))],
    ['the song has changed', async ({ inside }) => writeFile(inside('3 Größe'), wave(55))],
    ['the old file is gone', async ({ old }) => unlink(old('2 Sub'))],
  ] as [string, (all: Awaited<ReturnType<typeof shelf>>) => Promise<void>][]) {
    const all = await shelf();
    const found = await plan(all.song, all.wishes());
    await spoil(all);
    const now = await all.sounds();
    await assert.rejects(carryOut(found), /^Error: The sounds can't be replaced: .*\. The song has all of its old sounds\.$/, what);
    assert.deepEqual(await all.sounds(), now, what);
  }
});

test('a sound that can\'t be put back is named, with the file that had it', async () => {
  const { song, old, fresh, wishes, sounds } = await shelf();
  const { swaps } = await plan(song, wishes());
  await writeFile(fresh('2 Sub'), wave(77));
  // Someone deletes the first old file after it was looked at for the last time.
  const second = { ...swaps[1]!, get new() { rmSync(old('1 Drums'), { force: true }); return fresh('2 Sub'); } };
  await assert.rejects(carryOut({ swaps: [swaps[0]!, second, swaps[2]!], already: [] }), /didn't get their old sound back, so someone has to copy it there while the song is closed: ".*1 Drums\.wav" from ".*old\/1 Drums\.wav"\.$/);
  assert.deepEqual(await sounds(), [11, 2, 3, 99]);
});
