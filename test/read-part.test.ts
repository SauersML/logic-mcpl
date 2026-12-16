import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimOptions } from '../src/sim/logic.js';
import { together } from './together.js';

const PART = 'time 3/4\nvel 58\n1 | (A2 C3 E3) |\n2 | F2 (A2 C3):64 (A2 C3) |\n1 expression | 30 ~ 90 |\n2 expression | 90 ~ 30 |\n1-2 pedal | down |';

async function setUp(options: SimOptions = {}) {
  const song = await together('mcpl', { tracks: ['Drums', { name: 'Voice', kind: 'audio' }], tempo: 78, beatsPerBar: 3, ...options });
  return { ...song, read: (number: number, name: string, more: object = {}) => song.ask('logic_read_part', { track: number, name, ...more }) };
}

test('a part that was played in is read back as it was written, can be written again, and leaves nothing behind', async () => {
  const { logic, ask, read, hangUp } = await setUp();
  let text = PART;
  for (const number of [2, 3]) {
    assert.match(await ask('logic_write_part', { part: text }), /^Played 8 notes/);
    const answer = await read(number, `Inst ${number}`);
    assert.match(answer, new RegExp(`^Track ${number} "Inst ${number}", bars 1-2: 8 notes\\.\\n\\n`));
    text = answer.split('\n\n')[1]!;
    assert.equal(text, PART);
  }
  assert.deepEqual([[...logic.exports.files], logic.front.dialog, logic.front.typing], [[], null, false]);
  assert.match(await read(1, 'Drums'), /^Track 1 "Drums": it isn't among the tracks with notes that Logic wrote out\. Perhaps it is an audio track, or it is empty\. Nothing in the song was changed\.$/);
  await hangUp();
});

test('some bars, a clean score, and every tick', async () => {
  const notes = [[0, 2862, 50], [23, 2843, 64], [1456, 1410, 66], [2850, 2857, 57], [5760, 960, 69]].map(([at, length, pitch]) => ({ at: at!, length: length!, pitch: pitch!, velocity: 51 }));
  const { read, hangUp } = await setUp({ tracks: [{ name: 'Steel Guitar', notes }, 'Bass'] });
  assert.match(await read(1, 'Steel Guitar', { bars: '1', round: 150 }), /^Track 1 "Steel Guitar", bar 1: 3 of 5 notes\.\n\ntime 3\/4\nvel 51\n1 \| \(D2 E3\) \|\n1 \| \. \. \. F#3 _ _ \|\n\n- 3 notes are shown on the beat and are up to 150 ticks off it\. round: 0 shows how much\.$/);
  const second = await read(1, 'Steel Guitar', { bars: '2', round: 0 });
  assert.match(second, /bar 2: 1 of 5 notes\.\n\ntime 3\/4\nvel 51\n1 \| \. \|\n2 \| A2=2857-30 \|\n\n- A note begins just before bar 2, so the text starts with a silent bar 1/);
  assert.match(await read(1, 'Steel Guitar', { bars: '7-9' }), /has no notes in bars 7-9\. Its notes are in bars 1-3\.$/);
  assert.match(await read(1, 'Steel Guitar', { bars: '9-7' }), /make no sense/);
  assert.match(await read(1, 'Steel Guitar', { bars: '1-99' }), /99 bars, and 64 is the most/);
  await hangUp();
});

test('what the text can\'t say is said beside it', async () => {
  const bend = Array.from({ length: 180 }, (_, i) => ({ at: i * 15, bytes: [0xe0, 0, 64 + Math.round(12 * Math.sin(i / 3))] }));
  const notes = [{ at: 0, length: 1000, pitch: 57, velocity: 90 }, { at: 960, length: 900, pitch: 57, velocity: 90 }];
  const { read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes, controls: [...bend, { at: 0, bytes: [0xb0, 7, 99] }] }] });
  const answer = await read(1, 'Lead');
  assert.match(answer, /- Not in the text: bend, which moves too finely for text: \d+ steps between -0\.\d+ and 0\.\d+ in bar 1\. Written back, that would be missing\./);
  assert.match(answer, /- Not in the text: controller 7 \(volume\): once in bar 1\./);
  assert.match(answer, /- 1 note sounds into the next one of the same pitch\./);
  await hangUp();
});

test('tracks of one name are told apart by their order, or not at all', async () => {
  const note = (pitch: number) => [{ at: 0, length: 960, pitch, velocity: 90 }];
  const both = await setUp({ tracks: [{ name: 'Inst', notes: note(60) }, 'Bass', { name: 'Inst', notes: note(64) }] });
  assert.match(await both.read(3, 'Inst'), /\n1 \| E3 \. \. \|/);
  assert.match(await both.read(2, 'Bass'), /Track 2 "Bass": it isn't among the tracks with notes .* Nothing in the song was changed\.$/);
  await both.hangUp();
  const one = await setUp({ tracks: [{ name: 'Inst', notes: note(60) }, { name: 'Inst' }] });
  assert.match(await one.read(1, 'Inst'), /2 tracks have this name, and Logic wrote out 1 of them, so nobody can tell/);
  await one.hangUp();
});

test('if the window is another than we expect, it is closed, and the answer says so', async () => {
  const notes = [{ at: 0, length: 960, pitch: 60, velocity: 90 }];
  type Song = Awaited<ReturnType<typeof setUp>>;
  const cases: [what: string, change: (song: Song) => void, says: RegExp, open?: true][] = [
    ['an unknown folder', ({ logic }) => Object.assign(logic.exports, { where: 'Secret Songs', folders: ['Secret Songs'] }), /would put the MIDI file into "Secret Songs", and we don't know where that is\. .* The window is closed again\. Nothing in the song was changed\.$/],
    ['a name that stays', ({ logic }) => { logic.exports.stubborn = 'saveAsNameTextField'; }, /doesn't take the name we give it\. The window is closed again/],
    ['a Save that does nothing', ({ logic }) => { logic.exports.stubborn = 'Save'; }, /Logic has written no file that we can find\. If it still comes, it is called "logic-mcpl [0-9a-f]{8}\.mid"/, true],
    ['no file', ({ logic }) => { logic.exports.writesMs = Infinity; }, /Logic has written no file that we can find/],
    ['half a file', ({ logic }) => { logic.exports.writesMs = 60_000; }, /can't be read: This MIDI file is cut short/],
    ['no window', ({ logic }) => { logic.exports.start = () => {}; }, /was asked for once, and it can't be seen\. The window is closed again/],
    ['somebody types', ({ logic }) => { logic.front.typing = true; }, /Someone is typing in Logic\. Nothing in the song was changed/],
    ['a run', ({ logic }) => logic.play(), /Logic is running; stop it first/],
  ];
  for (const [what, change, says, open] of cases) {
    const song = await setUp({ tracks: [{ name: 'Lead', notes }] });
    change(song);
    await song.logic.clock.pass(500);
    assert.match(await song.read(1, 'Lead'), says, what);
    assert.equal(song.logic.exports.open, open ?? false, what);
    await song.hangUp();
  }
});

test('the folder is changed to one that we know, and a slow disk is waited for', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: [{ at: 0, length: 960, pitch: 60, velocity: 90 }] }] });
  logic.exports.where = 'Desktop';
  logic.exports.writesMs = 3000;
  assert.match(await read(1, 'Lead'), /\n1 \| C3 \. \. \|/);
  assert.deepEqual([logic.exports.where, [...logic.exports.files]], ['Logic', []]);
  await hangUp();
});

test('a change of time signature is counted right', async () => {
  const notes = [0, 5760, 9600].map((at) => ({ at, length: 960, pitch: 60, velocity: 90 }));
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes }] });
  const { files } = logic.exports;
  const put = files.set.bind(files);
  files.set = (path, file) => put(path, withFourFour(file));
  assert.equal(await read(1, 'Lead', { bars: '3-4' }), 'Track 1 "Lead", bars 3-4: 2 of 3 notes.\n\n3-4 | C3 . . . |');
  assert.match(await read(1, 'Lead', { bars: '2-3' }), /The time signature changes in bar 3\. Ask for bar 2 and for the rest one after the other\./);
  await hangUp();
});

/** The simulator writes one time signature. This adds 4/4 from tick 5760 on, which is bar 3, to its first track. */
function withFourFour(file: Uint8Array): Uint8Array {
  const bytes = [...file];
  const at = bytes.findIndex((_, i) => bytes.slice(i, i + 4).join() === '0,255,47,0');
  if (at < 0) return file;
  bytes.splice(at, 1, 0xad, 0x00, 0xff, 0x58, 4, 4, 2, 24, 8, 0);
  bytes[21]! += 9;
  return Uint8Array.from(bytes);
}
