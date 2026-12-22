/** A first song, call by call, as an agent makes it: four tracks with Patina, one line on a fader, and a file. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { diskOf, together } from './together.js';

// Still locked on the Mac, and this song needs them: the tracks' names, and the line. Each word goes once that has worked in the real Logic.
const LOCKED = 'rename,playhead,lane';

const CALLS: [tool: string, args: object][] = [
  ['logic_new_song', {"name": "Four Doors Down", "tempo": 124, "time": "4/4", "markers": [{"bar": 1, "name": "From far"}, {"bar": 5, "name": "Here"}]}],
  ['logic_write_part', {"name": "Drums", "part": "1-8 C-2 | x x x x |\n1-8 D#-2 | . x . x |"}],
  ['logic_write_part', {"name": "Hats", "part": "1-8 F-2 | . x:80 . x:70 . x:80 . x:90 |"}],
  ['logic_write_part', {"name": "Bass", "part": "1-8 | . A0 A0 A1' . A0 C1 A0 | . F0 F0 F1' . F0 G0 F0 |"}],
  ['logic_write_part', {"name": "Chords", "part": "1-8 | {Am7}:75 _ _ _ | {Fmaj7}:75 _ _ _ |"}],
  ['logic_sound', {"track": 2, "name": "Drums", "sound": "Patina"}],
  ['logic_sound', {"track": 3, "name": "Hats", "sound": "Patina"}],
  ['logic_sound', {"track": 4, "name": "Bass", "sound": "Patina"}],
  ['logic_sound', {"track": 5, "name": "Chords", "sound": "Patina"}],
  ['logic_set_track', {"track": 3, "name": "Hats", "volumeDb": -9}],
  ['logic_set_track', {"track": 4, "name": "Bass", "volumeDb": -4}],
  ['logic_automate', {"track": 5, "name": "Chords", "what": "volume", "curve": "1 -24 ~ 5 -8"}],
  ['logic_play_through', {"lastBar": 8}],
  ['logic_bounce', {"name": "Four Doors Down", "bars": "1-8"}],
  ['logic_save', {}],
];

test('a first song: its calls make four tracks with Patina, with notes, a line and a file', async () => {
  let song: SimLogic | undefined;
  const disk = diskOf(() => song, { seconds: 16, channels: 2, sampleRate: 44100, peakDb: -6, lufs: -19, picture: '▁▃▅▇▅▃▁' });
  const { logic, raw, hangUp } = await together('mcp', { newInstrument: 'Deluxe Classic' }, { folder: '/Music/Logic/Bounces', disk }, await onTheMac(LOCKED), { pluginWindows: false }); // as the server starts by itself
  song = logic;
  logic.songs.show(undefined, null, ''); // no song is open
  logic.click = true; // so it was in the first real song [measured]
  await logic.clock.pass(1000);
  for (const [tool, args] of CALLS) {
    const { content, isError } = await raw(tool, args);
    assert.ok(!isError, `${tool} ${JSON.stringify(args)}: ${content[0]!.text}`);
  }
  const [, ...tracks] = logic.tracks;
  assert.deepEqual(tracks.map(({ name, instrument, notes }) => [name, instrument, notes.length]), [['Drums', 'Patina', 48], ['Hats', 'Patina', 32], ['Bass', 'Patina', 48], ['Chords', 'Patina', 32]]);
  const [far, near, here, end] = [1, 3, 5, 8].map((bar) => Math.round(logic.automation.at(tracks[3]!, (bar - 1) * 3840).volumeDb));
  assert.deepEqual([far, here, end], [-24, -8, -8]);
  assert.ok(near! > -24 && near! < -8, `${near} dB at bar 3`);
  assert.deepEqual(logic.bounce.made.map(({ name }) => name), ['Four Doors Down']);
  assert.equal(logic.click, true, 'on again after the listen and the bounce');
  await hangUp();
});
