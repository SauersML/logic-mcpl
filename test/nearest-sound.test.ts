/** What logic_find says if the sound that was asked for isn't ready: what comes nearest, and where the real one would come from. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Sound } from '../src/sounds.js';
import { findTool } from '../src/tools/find.js';

const plain = { words: [], plugIns: [], stack: false };
/** Settings that need no download: names as in Logic 13.0.1. */
const READY: Sound[] = [
  'Drum Synth > Kicks > Air Kick', 'Drum Synth > Kicks > Hard Kick', 'Drum Synth > Kicks > A Little Saturated', 'Drum Synth > Snares and Claps > Air Snare', 'Drum Synth > Snares and Claps > Dark Snare',
  'Drum Synth > Hats and Cymbals > Fizzy Hi-Hat', 'Drum Synth > Hats and Cymbals > Brushed Hi-Hat', 'Drum Synth > Hats and Cymbals > Bell Cymbal', 'Drum Synth > Percussion > Low Tom', 'Drum Synth > Percussion > Glass',
  'Sculpture > 01 Modeled Bass > Double Bass', 'Sculpture > 01 Modeled Bass > Semi Acoustic Bass', 'Sculpture > 01 Modeled Bass > Sub Bass', 'Sculpture > 03 Modeled Keyboards > Electric Grand Chorus',
  'Sculpture > 03 Modeled Keyboards > Electric Grand', 'Sculpture > 03 Modeled Keyboards > Hybrid Grand', 'Sculpture > 04 Modeled Bells > Felt Bells', 'Sculpture > 05 Modeled Percussion > Skin Drum',
  'Sculpture > 07 Blown Instruments > Airy Lead', 'Sculpture > 07 Blown Instruments > Mountain Flute', 'Vintage Electric Piano > Electra Piano', 'ES2 > 03 Synth Bass > Kick Box', 'EVOC 20 PS > 01 Synthesizer > Brush Strings',
].map((line) => setting(line));
const AWAY: Sound[] = [
  { ...plain, name: 'Speakeasy', place: ['Drums & Percussion', 'Acoustic Drums'], words: ['brushes', 'jazz'], here: false, packs: [{ name: 'Acoustic Drums', bytes: 3.5e9 }] },
  { ...plain, name: 'Chinese Kit', place: ['Drums & Percussion', 'Percussion'], here: false, packs: [{ name: 'Chinese Traditional', bytes: 167e6 }] },
  { ...plain, name: 'Steinway Grand Piano', place: ['Keyboard', 'Acoustic Piano'], here: false, packs: [{ name: 'Studio Instrument Essentials', bytes: 1.9e9 }] },
  { ...plain, name: 'Roots Upright', place: ['Bass'], here: false, packs: [{ name: 'Studio Basses', bytes: 5.9e9 }] },
  { ...plain, name: 'Clarinet Solo', place: ['Legacy', 'Orchestral', 'Woodwinds'], here: false, packs: [{ name: 'Orchestral Instruments', bytes: 3.6e9 }] },
];
const PATCH: Sound = { ...plain, name: 'Empty Kit', place: ['Drums & Percussion', 'Electronic Drums'], here: true };

function setting(line: string): Sound {
  const place = line.split(' > '), name = place.pop()!;
  return { ...plain, name, place, here: true, instrument: place[0]! };
}
function ask(wish: string, count = 5, more: Sound[] = []): string {
  const tool = findTool(() => ({ commands: [] }), { has: () => true, isEditing: false }, () => [...READY, ...AWAY, PATCH, ...more]);
  return tool.run({ among: 'sounds', for: wish, count }, new AbortController().signal) as string;
}
/** Only the lines that logic_sound takes. */
const lines = (answer: string) => [...answer.matchAll(/^\d+\. (.*)$/gm)].map(([, line]) => line);

test('instead of a kit there are single drums, one of each kind', () => {
  const answer = ask('drum kit');
  assert.match(answer, /need a download first, and that is for the person to decide: Drums & Percussion > Acoustic Drums > Speakeasy \(in Apple's sound pack "Acoustic Drums", 3\.5 GB\); .*Chinese Kit/);
  assert.match(answer, /no tool here can choose one yet: Drums & Percussion > Electronic Drums > Empty Kit\./);
  assert.match(answer, /\nNo drum kit is ready as one sound, but single drums are\. Each goes on a track of its own:\n1\. /);
  assert.deepEqual(lines(answer), ['Drum Synth > Kicks > Air Kick', 'Drum Synth > Snares and Claps > Air Snare', 'Drum Synth > Hats and Cymbals > Fizzy Hi-Hat', 'Drum Synth > Hats and Cymbals > Bell Cymbal', 'Drum Synth > Percussion > Low Tom']);
  assert.match(answer, /\nFor more of one kind, ask here for that word alone: kick, snare, hi-hat, cymbal, tom\.\n/);
  assert.doesNotMatch(answer, /Nothing that is ready|Steinway/);
  for (const said of ['kit', 'a drum set', 'drumkit please']) assert.deepEqual(lines(ask(said)), lines(answer), said);
  assert.deepEqual(lines(ask('drum kit', 2)), lines(answer).slice(0, 2));
});

test('the drums are those that fit the word before the kit', () => {
  for (const said of ['brushed kit', 'brushes drum kit', 'brush drums']) {
    const answer = ask(said);
    assert.match(answer, /\n1\. Drum Synth > Kicks > Air Kick\n {3}Not known as "brush"\.\n/, said);
    assert.match(answer, /\n3\. Drum Synth > Hats and Cymbals > Brushed Hi-Hat\n4\. /, said);
    assert.match(answer, /to decide: Drums & Percussion > Acoustic Drums > Speakeasy/, said);
    assert.doesNotMatch(answer, /Brush Strings/, said);
  }
  assert.deepEqual(lines(ask('hard dark kit')).slice(0, 2), ['Drum Synth > Kicks > Hard Kick', 'Drum Synth > Snares and Claps > Dark Snare']);
});

test('what is a drum and no kit stays what it is', () => {
  assert.equal(lines(ask('drums', 8))[5], 'Sculpture > 05 Modeled Percussion > Skin Drum');
  for (const said of ['steel drums', 'skin drum', 'kick']) assert.doesNotMatch(ask(said), /No drum kit/, said);
  assert.doesNotMatch(ask('drum kit', 5, [setting('Drum Synth > logic-mcpl > Basement Kit')]), /No drum kit/, 'now there is one');
});

test('an upright bass is a double bass, and the real ones are named first', () => {
  const answer = ask('upright bass');
  assert.match(answer, /to decide: Bass > Roots Upright \(in Apple's sound pack "Studio Basses", 5\.9 GB\)\.\n[^]*Less close, but ready:\n1\. Sculpture > 01 Modeled Bass > Double Bass\n2\. /);
  assert.deepEqual(lines(ask('acoustic bass')).slice(0, 2), ['Sculpture > 01 Modeled Bass > Semi Acoustic Bass', 'Sculpture > 01 Modeled Bass > Double Bass']);
  assert.ok(!lines(ask('upright piano', 8)).some((line) => line!.endsWith('Double Bass')));
});

test('whoever wants a piano hears that none of the ready ones is acoustic', () => {
  for (const said of ['piano', 'soft felt piano', 'acoustic piano', 'upright piano']) {
    const answer = ask(said);
    assert.match(answer, /to decide: Keyboard > Acoustic Piano > Steinway Grand Piano \(in Apple's sound pack "Studio Instrument Essentials", 1\.9 GB\)\.\n/, said);
    assert.match(answer, /\nNo acoustic piano is ready\. Nearest by name:\n/, said);
    assert.deepEqual(lines(answer).slice(0, 3), ['Sculpture > 03 Modeled Keyboards > Hybrid Grand', 'Sculpture > 03 Modeled Keyboards > Electric Grand', 'Vintage Electric Piano > Electra Piano'], said);
  }
  for (const said of ['warm electric piano', 'E-Piano', 'stage piano']) assert.doesNotMatch(ask(said), /No acoustic piano/, said);
});

/** Names as in Logic 13.0.1. */
const STRINGS: Sound[] = [
  ...[
    'Retro Synth > 04 Synth Strings > Eerie Strings', 'Retro Synth > 04 Synth Strings > Retro Strings', 'ES1 > 04 Synth Strings > Warm Synth String', 'ES2 > 04 Synth Strings > Air Cello',
    'Sculpture > 09 Bowed Instruments > Bowed Lead', 'Sculpture > 09 Bowed Instruments > Solo Bow', 'Sculpture > 09 Bowed Instruments > Solo Cello',
  ].map((line) => setting(line)),
  { ...plain, name: 'Studio Cellos', place: ['Strings', 'Studio Strings'], here: false },
  { ...plain, name: 'Full Strings', place: ['Legacy', 'Orchestral', 'Strings'], here: false, packs: [{ name: 'Orchestral Instruments', bytes: 3.6e9 }] },
];
const [BOW, CELLO] = ['Sculpture > 09 Bowed Instruments > Solo Bow', 'Sculpture > 09 Bowed Instruments > Solo Cello'];

test('strings are bowed ones, too, and the recorded ones are named with their download', () => {
  for (const said of ['strings', 'string quartet', 'an orchestral string section', 'sad strings']) {
    const answer = ask(said, 8, STRINGS);
    assert.match(answer, /to decide: Strings > Studio Strings > Studio Cellos; Legacy > Orchestral > Strings > Full Strings \(in Apple's sound pack "Orchestral Instruments", 3\.6 GB\)\.\n/, said);
    assert.match(answer, /\nBy their names, none that is ready is a recording of strings\. Nearest are bowed ones and synth strings:\n1\. /, said);
    assert.deepEqual(lines(answer).slice(0, 4), [BOW, CELLO, 'Retro Synth > 04 Synth Strings > Eerie Strings', 'Retro Synth > 04 Synth Strings > Retro Strings'], said);
    assert.equal(answer.includes('Solo Bow\n   Not known as "sad".\n'), said === 'sad strings', said);
  }
  assert.deepEqual(lines(ask('warm string ensemble', 3, STRINGS)), ['ES1 > 04 Synth Strings > Warm Synth String', BOW, CELLO], 'what is all of it comes first');
  assert.equal(lines(ask('eerie strings', 3, STRINGS))[0], 'Retro Synth > 04 Synth Strings > Eerie Strings');
});

test('a cello is a cello first, then what else is bowed', () => {
  const answer = ask('solo cello', 5, STRINGS);
  assert.match(answer, /to decide: Strings > Studio Strings > Studio Cellos\.\n/);
  assert.deepEqual(lines(answer), [CELLO, BOW, 'ES2 > 04 Synth Strings > Air Cello']);
  assert.match(answer, /Solo Bow\n {3}Not known as "cello"\.\n/);
  assert.deepEqual(lines(ask('cello', 5, STRINGS)), [CELLO, 'ES2 > 04 Synth Strings > Air Cello', BOW]);
});

test('whoever asks for synth strings or plucked ones means those', () => {
  for (const said of ['synth strings', 'string machine', 'plucked strings', 'nylon strings', 'a string pad']) assert.doesNotMatch(ask(said, 5, STRINGS), /recording of strings/, said);
  assert.doesNotMatch(ask('strings', 5, [...STRINGS, setting('Studio Strings > Quiet Violas')]), /recording of strings/, 'now there are some');
});

test('an instrument that is not ready has relatives that are', () => {
  const answer = ask('sad clarinet');
  assert.match(answer, /to decide: Legacy > Orchestral > Woodwinds > Clarinet Solo \(/);
  assert.match(answer, /\nNone that is ready is called "clarinet"\. Nearest by name:\n1\. Sculpture > 07 Blown Instruments > Mountain Flute\n/);
  assert.match(ask('music box'), /\nNone that is ready is called "music box"\. Nearest by name:\n1\. Sculpture > 04 Modeled Bells > Felt Bells\n/);
  assert.doesNotMatch(ask('clarinet', 5, [setting('Sculpture > 07 Blown Instruments > Marsh Clarinet')]), /None that is ready/, 'now there is one');
  assert.match(ask('kazoo'), /\nNothing fits among those that are here\. Try one word/);
});
