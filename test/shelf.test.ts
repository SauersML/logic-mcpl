import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { richTexts, shelf } from '../src/mac/shelf.js';

/** A marker as Logic 13.0.1 saves it, shortened. */
const marker = (text: string) => `\0\0{\\rtf1\\ansi\\ansicpg1252\\cocoartf2870\n\\cocoatextscaling0{\\fonttbl\\f0\\fnil\\fcharset0 HelveticaNeue;}\n{\\colortbl;\\red255\\green255\\blue255;}\n`
  + `\\pard\\tx560\\tx1120\\pardirnatural\\partightenfactor0\n\n\\f0\\fs24 \\cf2 ${text}}qSxT\x01\0`;

test('markers are read as whole names, and nothing else is taken for one', () => {
  const data = Buffer.from(`arrang\0\0\0Solo Vox\0${marker('Intro: the screen wakes up')}Drop\0${marker('Caf\\\'e9 \\{1\\}')}${marker('\\uc0\\u55358 \\u56713  hoot')}{\\rtf1 broken`, 'latin1');
  assert.deepEqual(richTexts(data), ['Intro: the screen wakes up', 'Café {1}', '🦉 hoot']);
});

test('a saved song says its tempo and time signature, and which markers it lacks', { skip: process.platform !== 'darwin' }, async () => {
  const song = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), 'A.logicx');
  const inside = join(song, 'Alternatives', '000');
  assert.equal(await shelf.read(song, []), undefined);
  await mkdir(inside, { recursive: true });
  await writeFile(join(inside, 'ProjectData'), marker('Drop'), 'latin1');
  await writeFile(join(inside, 'MetaData.plist'), '<plist version="1.0"><dict><key>BeatsPer');
  assert.equal(await shelf.read(song, []), undefined); // half written
  await writeFile(join(inside, 'MetaData.plist'), '<plist version="1.0"><dict><key>BeatsPerMinute</key><real>140.5</real><key>SongSignatureNumerator</key><integer>7</integer><key>SongSignatureDenominator</key><integer>8</integer></dict></plist>');
  assert.deepEqual(await shelf.read(song, ['Drop', 'Dro', 'Solo']), { tempo: 140.5, time: '7/8', missing: ['Dro', 'Solo'] });
});

test('the file for Logic lies in a folder of its own, and only that goes away again', async () => {
  const path = await shelf.lay('Goes Hard', Uint8Array.of(1, 2));
  const other = await shelf.lay('Goes Hard', Uint8Array.of(3));
  assert.notEqual(path, other);
  assert.deepEqual([...await readFile(path)], [1, 2]);
  await shelf.clear(path);
  await assert.rejects(access(dirname(path)), /ENOENT/);
  await writeFile(join(dirname(other), 'letter.txt'), 'x');
  await assert.rejects(shelf.clear(other), /ENOTEMPTY/);
  assert.equal(await readFile(join(dirname(other), 'letter.txt'), 'utf8'), 'x');
});
