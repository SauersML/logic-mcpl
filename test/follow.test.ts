/** What we remember of a track hangs on the track, not on its number. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OurTracks } from '../src/ours.js';
import { Placed } from '../src/tools/sound.js';
import type { Front } from '../src/wires.js';

const list = (...names: string[]) => ({ tracks: names.map((name, i) => ({ number: i + 1, name })), all: true });

test('a track is the same one under another number and another name', () => {
  const tracks = new OurTracks();
  tracks.saw(list('Drums', 'Waltz', 'Bass'));
  const waltz = tracks.handle({ number: 2, name: 'Waltz' });
  const is = (number: number, name: string, why: string) => assert.equal(tracks.handle({ number, name }), waltz, why);
  is(2, 'Waltz', 'asked twice');
  tracks.saw(list('Waltz', 'Bass'), true, { removed: 1 });
  is(1, 'Waltz', 'we took out the one above it');
  tracks.saw(list('Inst 1', 'Waltz', 'Bass'), true, { added: 1 });
  is(2, 'Waltz', 'we added one above it');
  tracks.saw(list('Inst 1', 'Bass', 'Waltz'));
  is(3, 'Waltz', 'the person moved it, and only one is called that');
  tracks.saw(list('Inst 1', 'Bass', 'Trio'), true);
  is(3, 'Trio', 'we renamed it');
  tracks.renamed({ number: 3, name: 'Trio' }, 'Solo');
  is(3, 'Solo', 'we renamed it, and the list has not been read yet');
  tracks.saw(list('Inst 1', 'Bass', 'Solo'));
  is(3, 'Solo', 'then it was read');
  tracks.saw(list('Inst 1', 'Bass', 'Finale'));
  assert.notEqual(tracks.handle({ number: 3, name: 'Finale' }), waltz, 'somebody else renamed it, or put another one there');
});

test('of two with one name it is known for as long as only we change something', () => {
  const tracks = new OurTracks();
  tracks.saw(list('Drums', 'Keys', 'Keys'));
  const lower = tracks.handle({ number: 3, name: 'Keys' });
  assert.notEqual(tracks.handle({ number: 2, name: 'Keys' }), lower);
  tracks.saw(list('Keys', 'Keys'), true, { removed: 1 });
  assert.equal(tracks.handle({ number: 2, name: 'Keys' }), lower);
  tracks.saw(list('Keys')); // which one went?
  assert.notEqual(tracks.handle({ number: 1, name: 'Keys' }), lower);
});

test('a track that we gave the name of another is not mistaken for that one', () => {
  const tracks = new OurTracks();
  tracks.saw(list('Deep Bass'));
  tracks.saw(list('Inst 1', 'Deep Bass'), true, { added: 1 });
  tracks.renamed({ number: 1, name: 'Inst 1' }, 'Deep Bass'); // by a sound, while the list can't be read to its end
  tracks.saw(list('Deep Bass')); // the person took ours away
  assert.equal(tracks.made(1), false);
});

test('one that is gone does not come back by its name, and neither does one from before another project', () => {
  const tracks = new OurTracks();
  tracks.saw(list('Drums', 'Waltz'));
  const waltz = tracks.handle({ number: 2, name: 'Waltz' }), drums = tracks.handle({ number: 1, name: 'Drums' });
  tracks.saw(list('Drums'), true, { removed: 2 });
  tracks.saw(list('Drums', 'Waltz'), true, { added: 2 });
  assert.notEqual(tracks.handle({ number: 2, name: 'Waltz' }), waltz);
  assert.equal(tracks.handle({ number: 1, name: 'Drums' }), drums);
  tracks.forget();
  tracks.saw(list('Drums', 'Waltz'));
  assert.notEqual(tracks.handle({ number: 1, name: 'Drums' }), drums);
});

test('new tracks keep their order below the one that the person has selected, also once that one or the last of ours is gone', () => {
  const tracks = new OurTracks();
  const see = (selected: number, names: string[], did?: Parameters<OurTracks['saw']>[2]) => tracks.saw({ all: true, tracks: names.map((name, i) => ({ number: i + 1, name, selected: i + 1 === selected })) }, did !== undefined, did);
  see(1, ['Notes', 'Voice']);
  const kick = tracks.comes({ number: 1, name: 'Notes' });
  see(2, ['Notes', 'Kick', 'Voice'], { added: 2 });
  kick({ number: 2, name: 'Kick' });
  const hat = tracks.comes({ number: 1, name: 'Notes' });
  see(3, ['Notes', 'Kick', 'Hat', 'Voice'], { added: 3 });
  hat({ number: 3, name: 'Hat' });
  assert.equal(tracks.lastBeside({ number: 1, name: 'Notes' })?.name, 'Hat');
  assert.equal(tracks.lastBeside({ number: 4, name: 'Voice' }), undefined, 'whoever selects another one chooses the place');
  see(1, ['Kick', 'Hat', 'Voice'], { removed: 1 });
  assert.equal(tracks.lastBeside({ number: 1, name: 'Kick' })?.name, 'Hat', 'the next one was selected then');
  see(1, ['Kick', 'Voice'], { removed: 2 });
  assert.equal(tracks.lastBeside({ number: 1, name: 'Kick' })?.name, 'Kick');
  tracks.chosen();
  assert.equal(tracks.lastBeside({ number: 1, name: 'Kick' }), undefined);
});

test('to remember something of a track does not make it ours', () => {
  const tracks = new OurTracks();
  tracks.saw(list('Drums', 'Waltz'));
  tracks.handle({ number: 1, name: 'Drums' });
  tracks.saw(list('Drums', 'Waltz', 'Inst 3'), true, { added: 3 });
  assert.deepEqual([1, 2, 3].map((number) => tracks.made(number)), [false, false, true]);
  assert.throws(() => tracks.find({ number: 1, name: 'Drums' }), /hasn't made it/);
});

test('a sound of ours is not taken for ours in another song that nobody has looked at yet', () => {
  const placed = new Placed(new OurTracks()), keys = { number: 1, name: 'Keys' };
  const song = (name: string) => ({ project: `/Music/Logic/${name}.logicx`, title: `${name} - Tracks` }) as Front;
  placed.note(song('Dawn'), keys, 'Sculpture');
  placed.addedEffect(song('Dawn'), keys, ['ChromaVerb'], 0);
  assert.ok(placed.isOurs(song('Dawn'), keys, 'Sculpture'));
  assert.ok(!placed.isOurs(song('Night Bus'), keys, 'Sculpture'));
  assert.deepEqual(placed.oursOf(song('Dawn'), keys, ['ChromaVerb']), [true]);
  assert.equal(placed.oursOf(song('Night Bus'), keys, ['ChromaVerb']), undefined);
});
