import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readMidi } from '../src/midiread.js';
import { readPatina } from '../src/patina-folder.js';
import type { SimLogic } from '../src/sim/logic.js';
import { midiAt } from '../src/songs.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const path = fileURLToPath(new URL('./pad-and-sub', import.meta.url));
/** Two bars of 7/4. */
const TWO_BARS = 13_440;

test('with nothing but what the Mac has, a Patina song gets its sounds, faders and notes, and what is missing is named', async () => {
  const [whole, bytes, asThere] = await Promise.all([readPatina(path), midiAt(join(path, 'song.mid')), onTheMac('patina')]);
  // In a real song somebody comes in late, and what brings notes to a later bar here may be missing there.
  const file = later(bytes, 'sub', TWO_BARS), patina = { ...whole, bars: whole.bars + 2 };
  let logic!: SimLogic;
  const { ask, files, hangUp } = await together('mcp', undefined, undefined, (one) => {
    logic = one;
    Object.assign(one.songs, { midi: async () => file, patina: async () => patina });
    asThere(one);
  });
  files.set(join(path, 'song.mid'), file);

  const said = await ask('logic_open_patina_song', { path });
  assert.match(said, /\n2 of the 3 tracks of Patina's song are in it now, and it is saved\. Nobody has listened to it\.\n"rain \(audio\)" isn't in it: /, said);
  const { tracks } = readMidi(file);
  for (const [name, volumeDb, pan] of [['pad', -4.2, -8], ['sub', -6, 0]] as const) {
    const [region, ...more] = logic.scores.filter((one) => one.name === name);
    assert.ok(region?.held && !more.length, name);
    const { on } = region;
    assert.deepEqual([on.name, on.instrument, on.setting, on.volumeDb, on.pan], [`Pad and Sub ${name}`, 'Patina Test', `Pad and Sub ${name}`, volumeDb, pan]);
    const meant = tracks.find((one) => one.name === name)!.notes, start = (region.bar - 1) * TWO_BARS / 2;
    assert.deepEqual(region.held.notes.map(({ at, length, pitch, velocity }) => ({ start: start + at, length, pitch, velocity })), meant, name);
  }
  // Nothing is left out in silence.
  assert.match(said, /"how 'Filter Cutoff' moves \([^)]*\)"/);
  assert.match(said, /"how its volume moves \([^)]*\)"/);

  const before = logic.tracks.length;
  assert.match(await ask('logic_open_patina_song', { path }), /^"Pad and Sub" was open already, with 2 of these tracks in it\.\n/);
  assert.deepEqual([logic.tracks.length, logic.scores.length], [before, 2]);
  await hangUp();
});

/** As on a Mac where nothing can move the playhead. */
const stuck = (logic: SimLogic) => { delete logic.wires.ui!.playhead; };

// What somebody has who just installs it, and where the playhead can't be moved.
for (const moves of [true, false]) {
  test(`with every lock closed${moves ? '' : ' and a playhead that stays'}, a part that is written for bar 5 sounds in bar 5, and nothing is played`, async () => {
    const asThere = await onTheMac('');
    let logic!: SimLogic;
    const { ask, hangUp } = await together('mcpl', { tracks: ['Drums', 'Keys'], tempo: 90 }, undefined, (one) => {
      logic = one;
      asThere(one);
      if (!moves) stuck(one);
    });
    logic.show(); await logic.clock.pass(5000);
    const said = await ask('logic_write_part', { part: '5 | C3 E3 G3 C4 |' });
    const [track, ...more] = logic.tracks.filter(({ notes }) => notes.length);
    assert.ok(track && !more.length, said);
    assert.deepEqual(track.notes.map(({ at, pitch }) => [Math.round(at / 960), pitch]), [[16, 60], [17, 64], [18, 67], [19, 72]], said);
    assert.deepEqual(logic.scores.map(({ bar }) => bar), [moves ? 5 : 1], said);
    await hangUp();
  });
}

test('what logic_write_part says of itself is so where it is said', async () => {
  const says = async (asThere?: (logic: SimLogic) => void) => {
    const { about, hangUp } = await together('mcpl', undefined, undefined, asThere);
    const text = await about('logic_write_part');
    await hangUp();
    return [/new tracks; logic_sound gives it another\. /, / take logic_automate; the expression line /, / each new region begins at bar 1, with silence before the notes: /].map((one) => one.test(text));
  };
  assert.deepEqual(await says(), [true, true, false]);
  const closed = await onTheMac('');
  assert.deepEqual(await says(closed), [true, false, false]);
  assert.deepEqual(await says((logic) => { closed(logic); stuck(logic); }), [true, false, true]);
  assert.deepEqual(await says(await onTheMac('lane')), [true, true, false]);
});

test('on the Mac, bars are only written anew where the Drag mode can be read', async () => {
  for (const [untried, there] of [['read', false], ['read,drag', true]] as const) {
    const { about, hangUp } = await together('mcpl', undefined, undefined, await onTheMac(untried));
    assert.equal(/say which with `replace`/.test(await about('logic_write_part')), there, untried);
    await hangUp();
  }
});

/** The same file, but this track of it comes in later: its first event waits. */
function later(file: Uint8Array, name: string, ticks: number): Uint8Array {
  const bytes = Buffer.from(file), title = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name)]);
  const at = bytes.indexOf(title), next = at + title.length;
  assert.ok(at > 0 && bytes[next] === 0, `${name} begins at once`);
  const late = Buffer.concat([bytes.subarray(0, next), Buffer.from([(ticks >> 7) | 128, ticks & 127]), bytes.subarray(next + 1)]);
  late.writeUInt32BE(bytes.readUInt32BE(at - 4) + 1, at - 4); // the track is one byte longer
  return late;
}
