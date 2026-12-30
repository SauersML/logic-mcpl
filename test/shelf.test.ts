import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { timeLineIn } from '../src/mac/project-data.js';
import { richTexts, shelf, temposIn } from '../src/mac/shelf.js';

/** A marker as Logic 13.0.1 saves it, shortened. */
const marker = (text: string) => `\0\0{\\rtf1\\ansi\\ansicpg1252\\cocoartf2870\n\\cocoatextscaling0{\\fonttbl\\f0\\fnil\\fcharset0 HelveticaNeue;}\n{\\colortbl;\\red255\\green255\\blue255;}\n`
  + `\\pard\\tx560\\tx1120\\pardirnatural\\partightenfactor0\n\n\\f0\\fs24 \\cf2 ${text}}qSxT\x01\0`;

test('markers are read as whole names, and nothing else is taken for one', () => {
  const data = Buffer.from(`arrang\0\0\0Solo Vox\0${marker('Intro: the screen wakes up')}Drop\0${marker('Caf\\\'e9 \\{1\\}')}${marker('\\uc0\\u55358 \\u56713  hoot')}{\\rtf1 broken`, 'latin1');
  assert.deepEqual(richTexts(data), ['Intro: the screen wakes up', 'Café {1}', '🦉 hoot']);
});

/** A list of tempos as Logic 13.0.1 saves it, with places and values as it writes them. */
const list = (...tempos: [number, number][]) => {
  const events = tempos.map(([place, value]) => Buffer.from(`60000000${le(place)}000000007f000080${le(value)}000040880000000000000000`, 'hex'));
  return Buffer.concat([Buffer.from(`71537645010003000000000000000d000000ffffffff020000000200${le(tempos.length * 32 + 16)}00000000`, 'hex'), ...events, Buffer.from('f1000000ffffff3f0000000000000000', 'hex')]);
};
const le = (n: number) => { const four = Buffer.alloc(4); four.writeUInt32LE(n); return four.toString('hex'); };

test('every tempo is read with its place, and only from a list that is whole', () => {
  // These bytes are from a song at 140 bpm.
  const real = Buffer.from('71537645010003000000000000000d000000ffffffff020000000200300000000000000060000000009600000000000 07f000080c05c15000000408800000000 00000000f1000000ffffff3f0000000000000000'.replace(/ /g, ''), 'hex');
  assert.deepEqual(real, list([38_400, 1_400_000]));
  assert.deepEqual(temposIn(Buffer.concat([Buffer.from('xx'), real])), [{ at: 0, bpm: 140 }]);
  const three = list([38_400, 700_000], [38_880, 704_400], [47_040, 780_000]);
  assert.deepEqual(temposIn(Buffer.concat([real, three, real])), [{ at: 0, bpm: 70 }, { at: 480, bpm: 70.44 }, { at: 8640, bpm: 78 }]);
  assert.equal(temposIn(three.subarray(0, -20)), undefined);
  assert.equal(temposIn(Buffer.from('nothing qSvE')), undefined);
});

test('a tempo may have more rows than it needs, and a list may end with 0', () => {
  // From a song that gets faster: its first, second and last tempo, as Logic 13.0.1 saved them.
  const body = Buffer.from([
    '6000000000960000000000007f000001',
    '709914000000408800dd6d0000000000',
    '00000000000000b10000000000000000',
    '6000000080500200000000007f000040',
    '9dad140000004088b9766f0000000000',
    '6000000000660300000000007f000001',
    '40771b0000000088b460700000000000',
    '0000e80303ff00b40000000000000000',
    '00000000000000b10000000000000000',
    '00000000ffffff3f0000000000000000',
  ].join(''), 'hex');
  const data = Buffer.concat([Buffer.from(`715376450100030000000000000001000000ffffffff020000000100${le(body.length)}00000000`, 'hex'), body]);
  const tempos = [{ at: 0, bpm: 135 }, { at: 113_280, bpm: 135.5165 }, { at: 184_320, bpm: 180 }];
  assert.deepEqual(temposIn(data), tempos);
  assert.deepEqual(timeLineIn(data, () => undefined), { tempos });
  assert.equal(temposIn(data.subarray(0, -16)), undefined);
});

test('a saved song says its tempo and time signature, and which markers it lacks', { skip: process.platform !== 'darwin' }, async () => {
  const song = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), 'A.logicx');
  const inside = join(song, 'Alternatives', '000');
  assert.equal(await shelf.read(song, []), undefined);
  await mkdir(inside, { recursive: true });
  await writeFile(join(inside, 'ProjectData'), Buffer.concat([list([38_400, 1_400_000]), Buffer.from(marker('Drop'), 'latin1')]));
  await writeFile(join(inside, 'MetaData.plist'), '<plist version="1.0"><dict><key>BeatsPer');
  assert.equal(await shelf.read(song, []), undefined); // half written
  await writeFile(join(inside, 'MetaData.plist'), '<plist version="1.0"><dict><key>BeatsPerMinute</key><real>140.5</real><key>SongSignatureNumerator</key><integer>7</integer><key>SongSignatureDenominator</key><integer>8</integer></dict></plist>');
  assert.deepEqual(await shelf.read(song, ['Drop', 'Dro', 'Solo']), { tempo: 140.5, tempos: [{ at: 0, bpm: 140 }], time: '7/8', missing: ['Dro', 'Solo'] });
});

test('the time line comes from the one alternative that a song has, and from no other', async () => {
  const song = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), 'A.logicx');
  await assert.rejects(shelf.timeLine!(song), /^Error: its file can't be read$/);
  for (const number of ['000', '001']) {
    await mkdir(join(song, 'Alternatives', number), { recursive: true });
    await writeFile(join(song, 'Alternatives', number, 'ProjectData'), list([38_400, 1_400_000], [46_080, 900_000]));
    if (number === '000') assert.deepEqual(await shelf.timeLine!(song), { tempos: [{ at: 0, bpm: 140 }, { at: 7680, bpm: 90 }] });
  }
  await assert.rejects(shelf.timeLine!(song), /several alternatives/);
});

test('the file for Logic lies in a folder of its own, and only that goes away again', async () => {
  const path = await shelf.lay('Paper Harbor', Uint8Array.of(1, 2));
  const other = await shelf.lay('Paper Harbor', Uint8Array.of(3));
  assert.notEqual(path, other);
  assert.deepEqual([...await readFile(path)], [1, 2]);
  await shelf.clear(path);
  await assert.rejects(access(dirname(path)), /ENOENT/);
  await writeFile(join(dirname(other), 'letter.txt'), 'x');
  await assert.rejects(shelf.clear(other), /ENOTEMPTY/);
  assert.equal(await readFile(join(dirname(other), 'letter.txt'), 'utf8'), 'x');
});

test('a MIDI file is only read from a whole path, and only if it is a file', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sheet-'));
  await writeFile(join(folder, 'a.mid'), 'MThd');
  assert.equal(Buffer.from(await shelf.midi(join(folder, 'a.mid'))).toString(), 'MThd');
  await assert.rejects(shelf.midi('a.mid'), /has to begin with "\/"/);
  for (const path of [folder, join(folder, 'b.mid')]) await assert.rejects(shelf.midi(path), /there is no such file/);
});
