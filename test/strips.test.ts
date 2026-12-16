import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Track } from '../src/logic.js';
import { squeeze } from '../src/sim/squeeze.js';
import { fits, likelyStrip, numbersOf, type SeenStrip } from '../src/strips.js';

const DC = 'Deluxe Classic';
const listOf = (names: string[], selected = -1): Track[] => names.map((name, i) => ({ number: i + 1, name, selected: i === selected }));
const stripsOf = (names: string[], selected = -1): SeenStrip[] => names.map((name, i) => ({ label: name === 'Stereo Out' ? 'St Out' : squeeze(name), selected: i === selected }));
const eight = (strips: SeenStrip[], from: number) => strips.slice(from, from + 8);
const _ = undefined;

test('the letters we have seen fit the names they stood for', () => {
  for (const [label, name] of [['AbsZer', 'Absolute Zero'], ['DelCls', DC], ['StdGrn', 'Studio Grand'], ['Audio1', 'Audio 1'], ['TrckNm', 'My very long track name'],
    ['Lead', 'Guitar with a long name\\Lead'], ['Baesse', 'Bässe'], ['Basse', 'Bässe'], ['Cafe', 'Café']] as const) {
    assert.ok(fits(label, name), `${label}: ${name}`);
  }
  assert.ok(!fits('DelCls', 'Studio Grand'));
  assert.ok(!fits('', 'Drums'));
  assert.ok(fits('Pad', '弦'), 'nobody knows how Logic writes this');
  assert.ok(fits('Pad', undefined));
  assert.ok(fits('Master', 'Master') && fits('St Out', 'Stereo Out'));
  assert.ok(!fits('Master', 'Master Keys') && !fits('St Out', 'Stereo Outro'), 'that is an output');
});

test('with names of their own, all tracks are certain from the first strip on, and elsewhere if the selected one is in view', () => {
  const song = ['Kick', 'Snare', 'Hat', 'Bass', 'Piano', 'Organ', 'Vocals', 'Choir', 'Strings', 'Flute'];
  const strips = stripsOf([...song, 'Stereo Out']);
  assert.deepEqual(numbersOf(strips, listOf(song), true), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, _]);
  for (const selected of [3, 7, 9]) {
    const lit = stripsOf([...song, 'Stereo Out'], selected);
    assert.deepEqual(numbersOf(eight(lit, 3), listOf(song, selected), false), [4, 5, 6, 7, 8, 9, 10, _]);
  }
  assert.deepEqual(numbersOf(eight(stripsOf([...song, 'Stereo Out'], 0), 3), listOf(song, 0), false), Array(8).fill(_));
});

test('a closed stack at the end can hold a copy of the whole song, so letters alone prove nothing', () => {
  const song = ['Kick', 'Snare', 'Bass', 'Piano', 'Vocals'];
  const both = [...song, 'Copy', ...song]; // the list ends with the stack
  const list = (selected: number) => listOf(both, selected).slice(0, 6);
  assert.deepEqual(numbersOf(eight(stripsOf(both, 7), 3), list(7), false), Array(8).fill(_), 'the selected one is in the stack');
  assert.deepEqual(numbersOf(eight(stripsOf(both, 1), 3), list(1), false), Array(8).fill(_), 'or not in view');
  assert.deepEqual(numbersOf(eight(stripsOf(both, 4), 3), list(4), false), [_, 5, 6, _, _, _, _, _], 'there are two pianos in view');
});

test('what is certain by the light ends where the count or the letters stop agreeing', () => {
  const song = ['Kick', DC, DC, 'Bass', 'Piano', 'Vocals', DC, DC];
  assert.deepEqual(numbersOf(stripsOf(song, 4), listOf(song, 4), false), [1, 2, 3, 4, 5, 6, _, _], 'nothing holds the last two from the right');
  const shared = song.filter((_name, i) => i !== 2); // two tracks on one strip
  assert.deepEqual(numbersOf(stripsOf(shared, 3), listOf(song, 4), false), [_, _, 4, 5, 6, _, _]);
  assert.deepEqual(numbersOf(stripsOf(['Copy', ...song], 5), listOf(song, 4), false), [_, 1, 2, 3, 4, 5, 6, _, _], 'the desk need not begin with track 1');
  assert.deepEqual(numbersOf(stripsOf(['Kick', 'Bass', 'Flute'], 0), listOf(['Kick', 'Bass'], 0), false), [1, 2, _], 'the list knows no third');
});

test('nine of one name: certain from the first strip to the first output, or where the one selected track is', () => {
  const nine = Array<string>(9).fill(DC);
  const strips = stripsOf([...nine, 'Stereo Out'], 4);
  assert.deepEqual(numbersOf(strips, listOf(nine, 4), true), [1, 2, 3, 4, 5, 6, 7, 8, 9, _]);
  assert.deepEqual(numbersOf(eight(strips, 0), listOf(nine, 4), false), [1, 2, 3, 4, 5, _, _, _]);
  assert.deepEqual(numbersOf(eight(strips, 2), listOf(nine, 4), false), [_, _, 5, 6, 7, 8, 9, _]);
  const unlit = strips.map(({ label }) => ({ label }));
  assert.deepEqual(numbersOf(eight(unlit, 0), listOf(nine, 4), false), Array(8).fill(_));
});

test('a track whose selection could not be read is not taken for the selected one', () => {
  const lit = [{ label: 'Keys', selected: true }]; // it can be another "Keys", one that the window doesn't show
  assert.deepEqual(numbersOf(lit, [{ number: 1, name: 'Keys' }], false), [_]);
  assert.deepEqual(numbersOf(lit, [{ number: 1, name: 'Keys', selected: true }], false), [1]);
});

test('twins between two names of their own are certain only if none is missing or too many', () => {
  const song = ['Kick', DC, DC, DC, 'Bass'];
  assert.deepEqual(numbersOf(stripsOf(song), listOf(song), true), [1, 2, 3, 4, 5]);
  assert.deepEqual(numbersOf(stripsOf(song, 0), listOf(song, 0), false), [1, 2, 3, 4, 5]);
  assert.deepEqual(numbersOf(stripsOf(['Kick', DC, DC, 'Bass']), listOf(song), true), [_, _, _, _]);
  assert.deepEqual(numbersOf(stripsOf(['Kick', DC, DC, DC, DC, 'Bass']), listOf(song), true), [_, _, _, _, _, _]);
});

test('two names that may be shortened to the same letters are twins as well', () => {
  const song = ['Kick', 'Verse Lead Vocal', 'Bass', 'Chorus Lead Vocal', 'Piano'];
  assert.deepEqual(stripsOf(song).map(({ label }) => label), ['Kick', 'LedVcl', 'Bass', 'LedVcl', 'Piano']);
  assert.deepEqual(numbersOf(stripsOf(song), listOf(song), true), [1, 2, 3, 4, 5]);
  // The first of them is deleted after the list was read. The other one is still the list's number 4, and never taken for number 2.
  const oneGone = stripsOf(['Kick', 'Bass', 'Chorus Lead Vocal', 'Piano']);
  assert.deepEqual(numbersOf(oneGone, listOf(song), true), [_, _, 4, _]);
});

test('if the window and the desk disagree about what is selected, nothing near it is certain', () => {
  const song = ['Kick', DC, DC, DC, 'Bass'];
  assert.deepEqual(numbersOf(stripsOf(song, 1), listOf(song, 0), true), [_, _, _, _, _]);
  assert.equal(numbersOf(stripsOf(song, 0), listOf(song, 4), true).filter(Boolean).length, 0);
});

test('a light proves a strip only if it is the only one, and one track is selected for certain', () => {
  const list = listOf([DC, DC, DC, 'Bass'], 0);
  const lit = stripsOf([DC, DC, DC, 'Bass'], 0);
  assert.deepEqual(numbersOf(lit, list, false), [1, 2, 3, 4]);
  const two = lit.map((strip, i) => ({ ...strip, selected: i < 2 }));
  assert.deepEqual(numbersOf(two, list.filter(({ number }) => number !== 2), false), [_, _, _, _], 'the second is hidden in the window, and selected too');
  const unread = list.map(({ selected, ...track }) => (selected ? { ...track, selected } : track));
  assert.deepEqual(numbersOf(lit, unread, false), [_, _, _, _], 'others may be selected too');
});

test('one name in two spellings means that something is not as it seems', () => {
  const song = ['Kick', 'Keys', 'Keys', 'Bass'];
  const strips = stripsOf(song).map((strip, i) => (i === 2 ? { ...strip, label: 'Kys' } : strip));
  assert.deepEqual(numbersOf(strips, listOf(song), true), [_, _, _, _]);
});

test('an output is never taken for a track, whatever its letters fit', () => {
  const outputs: SeenStrip[] = [{ label: 'St Out', selected: false }, { label: 'Master', selected: false }];
  // Here the two outputs stand as far apart as the two tracks.
  const twice = ['Keys 2', 'Keys 2', 'Keys 2', 'Stereo Outro', 'Master Keys'];
  assert.deepEqual(numbersOf([...stripsOf(twice, 2), ...outputs, { label: '' }], listOf(twice, 2), true), [1, 2, 3, 4, 5, _, _, _]);
  // Here the tracks' own letters fit two names each, so only the outputs seem to be sure.
  const own = [['StrOut', 'Stereo Outro'], ['StrOut', 'Stormy Trout'], ['Mstr', 'Master Keys'], ['Mstr', 'Mustard']] as const;
  const strips = [...own.map(([label]) => ({ label, selected: false })), ...outputs];
  const numbers = numbersOf(strips, listOf(own.map(([, name]) => name)), true);
  assert.deepEqual(numbers.slice(4), [_, _]);
});

test('a track called like an output is certain only by its light', () => {
  const song = ['Keys', 'Keys', 'Bass', 'Master'];
  const strips = (selected: number): SeenStrip[] => [...stripsOf(song, selected), { label: 'Master', selected: false }, { label: '' }];
  assert.deepEqual(numbersOf(strips(0), listOf(song, 0), true), [1, 2, _, _, _, _]);
  assert.deepEqual(numbersOf(strips(3), listOf(song, 3), true), [1, 2, 3, 4, _, _]);
});

test('a hidden group with the names of a visible one is not taken for it', () => {
  const song = ['Kick', DC, 'Bass', 'Kick', DC, 'Bass', 'Vocals'];
  const list = listOf(song).filter(({ number }) => number < 4 || number > 6);
  assert.deepEqual(numbersOf([...stripsOf(song), { label: 'Master', selected: false }], list, true), [_, _, _, _, _, _, _, _]);
});

test('if there are as many tracks as strips, the last strip is the last track', () => {
  const song = Array<string>(8).fill(DC);
  assert.deepEqual(numbersOf(stripsOf(song, 2), listOf(song, 2), true), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(numbersOf(stripsOf(song, 2), listOf(song, 2), false), [1, 2, 3, _, _, _, _, _]);
  // Two tracks share a strip, so an output is in view. It must not pass for the last track.
  const shared = [...song.slice(1), 'Master Keys'];
  const strips: SeenStrip[] = [...stripsOf(song.slice(1), 2), { label: 'Master', selected: false }];
  assert.deepEqual(numbersOf(strips, listOf(shared, 2), true).slice(3), [_, _, _, _, _]);
});

test('a track that the window does not show takes nothing with it but its neighbours', () => {
  const song = ['Kick', DC, 'Violin', 'Cello', DC, 'Bass', 'Vocals', 'Choir'];
  const list = listOf(song).filter(({ number }) => number !== 3 && number !== 4);
  assert.deepEqual(numbersOf(stripsOf(song), list, true), [_, _, _, _, _, _, 7, 8]);
  const gone = song.filter((name) => name !== 'Violin' && name !== 'Cello');
  assert.deepEqual(numbersOf(stripsOf(gone), list, true), [_, _, _, _, 7, _]);
});

test('a strip is worth a try only if its letters fit this track alone, and no other strip has them', () => {
  const song = ['Kick', DC, 'Bass', DC, 'Master Keys'];
  const strips: SeenStrip[] = [...stripsOf(song, 0), { label: 'Master', selected: false }];
  const list = listOf([...song, 'Flute'], 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((number) => likelyStrip(strips, list, number)), [0, -1, 2, -1, 4, -1]);
  assert.equal(likelyStrip([...strips, { label: 'Bass', selected: false }], list, 3), -1);
  assert.equal(likelyStrip(stripsOf(song, 2), list, 3), -1, 'this one is selected, and track 3 is not');
});

test('"Bass" could be short for "Brass", and is tried for the track "Bass" all the same', () => {
  const song = ['Claps and dust', 'Bass', 'Brass', 'Lead', 'Lead, second voice', 'Pad'];
  const list = listOf(song, 3);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((number) => likelyStrip(stripsOf(song, 3), list, number)), [0, 1, 2, 3, 4, 5]);
  const unread = list.map((track) => (track.number === 3 ? { number: 3, selected: false } : track));
  assert.equal(likelyStrip(stripsOf(song, 3), unread, 2), -1, 'the track without a name could be called that too');
  assert.equal(likelyStrip(stripsOf([...song, 'Bass'], 3), listOf([...song, 'Bass'], 3), 2), -1, 'twins');
});

test('"Audio1" could be short for "Audio 10", and is tried for "Audio 1" all the same', () => {
  for (const kind of ['Audio', 'Inst']) {
    const song = Array.from({ length: 12 }, (_, i) => `${kind} ${i + 1}`);
    for (const lit of [-1, 0, 3, 11]) {
      assert.deepEqual(song.map((_, i) => likelyStrip(stripsOf(song, lit), listOf(song, lit), i + 1)), song.map((_, i) => i), `${kind}, ${lit}`);
    }
  }
  const twins = ['Audio 1', 'Audio1', 'Audio 10'];
  assert.deepEqual([1, 2, 3].map((number) => likelyStrip(stripsOf(twins), listOf(twins), number)), [-1, -1, 2]);
});

test('ten thousand songs: a strip is never given the number of another track', () => {
  let seed = 7;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const NAMES = [DC, DC, DC, 'Keys', 'Keys', 'Keys 2', 'Bass', 'Bass Synth', 'Kick', 'Snare', 'Studio Grand', 'Audio 1', 'Audio 2', 'Vocals', 'Lead Vocals', 'Master Keys', 'Stereo Outro'];
  const counts = { said: 0, all: 0 };
  for (let song = 0; song < 10_000; song++) {
    const names = Array.from({ length: 1 + random(20) }, () => NAMES[random(NAMES.length)]!);
    const selected = random(names.length);
    const odd = (['nothing', 'hidden, with a strip', 'hidden, without', 'two on one strip', 'closed at the end'] as const)[random(5)]!;
    const at = random(names.length);
    const until = at + 1 + random(3);
    const inside = (i: number) => i >= at && i < until;
    let list = listOf(names, selected);
    let strips = names.map((name, i) => ({ number: i + 1, seen: { label: squeeze(name), selected: i === selected } }));
    if (odd.startsWith('hidden')) list = list.filter((_, i) => !inside(i));
    if (odd === 'closed at the end') list = list.slice(0, until);
    if (odd === 'hidden, without' || odd === 'two on one strip') strips = strips.filter((_, i) => !inside(i));
    strips.push(...['St Out', 'Master', '', ''].map((label) => ({ number: 0, seen: { label, selected: false } })));
    const from = random(2) ? 0 : random(strips.length);
    const seen = strips.slice(from, from + (random(2) ? 8 : 99));
    const whole = from === 0 && seen.length >= names.length && odd !== 'closed at the end';
    const numbers = numbersOf(seen.map((strip) => strip.seen), list, whole);
    const enough = whole || seen.some((strip) => strip.seen.selected);
    numbers.forEach((number, i) => {
      if (number !== undefined) assert.equal(number, seen[i]!.number, `song ${song}, ${odd} at ${at + 1}, from ${from}: ${names.join(', ')}`);
      if (odd === 'nothing' && enough && seen[i]!.number) { counts.all++; if (number) counts.said++; }
    });
  }
  assert.ok(counts.said / counts.all > 0.8, JSON.stringify(counts));
});
