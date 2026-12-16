/** The simulated song breathes: its playhead follows all tempos, as the song has them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SimLogic } from '../src/sim/logic.js';
import { onwards, secondsAt, tempoAt } from '../src/sim/tempos.js';

const BAR = 4 * 960;
/** Two bars at 120 take 4 s, one at 60 takes 4 s, and then it goes on at 240. */
const TEMPOS = [{ at: 0, bpm: 120 }, { at: 2 * BAR, bpm: 60 }, { at: 3 * BAR, bpm: 240 }];

test('ticks and seconds, there and back, also before bar 1', () => {
  assert.deepEqual([-BAR, 0, BAR, 2 * BAR, 2.5 * BAR, 3 * BAR, 4 * BAR].map((tick) => secondsAt(TEMPOS, tick)), [-2, 0, 2, 4, 6, 8, 9]);
  for (const from of [-BAR, 0, 100, 2 * BAR]) {
    for (const ms of [0, 1500, 4000, 9000]) assert.ok(Math.abs(secondsAt(TEMPOS, onwards(TEMPOS, from, ms)) - secondsAt(TEMPOS, from) - ms / 1000) < 1e-9, `${from} and ${ms} ms`);
  }
  assert.deepEqual([-1, 0, 2 * BAR - 1, 2 * BAR, 9 * BAR].map((tick) => tempoAt(TEMPOS, tick)), [120, 120, 120, 60, 240]);
  assert.equal(onwards([{ at: 0, bpm: 118 }], 7, 1234), 7 + (1234 * 118 * 960) / 60_000, 'with one tempo, to the last digit as before');
});

test('the playhead slows down and speeds up with the song, and shows the tempo where it is', async () => {
  const logic = new SimLogic();
  logic.songs.show({ tempo: 120, tempos: TEMPOS, beats: 4, unit: 4, markers: [], tracks: 1 }, '/Music/Logic/Tide.logicx');
  const at = async (ms: number) => {
    await logic.clock.pass(ms);
    return [logic.position / BAR + 1, logic.tempo];
  };
  logic.play();
  assert.deepEqual(await at(2000), [2, 120]);
  assert.deepEqual(await at(4000), [3.5, 60]);
  assert.deepEqual(await at(3000), [5, 240]);
  logic.stop();
  assert.equal(logic.tempo, 240, 'it stays where it stopped');

  // Around and around in bars 2 and 3: 2 s and 4 s.
  Object.assign(logic.cycle, { on: true, from: BAR, to: 3 * BAR });
  logic.locate(BAR);
  logic.play();
  assert.deepEqual(await at(5000), [3.75, 60]);
  assert.deepEqual(await at(2000), [2.5, 120]);
  assert.deepEqual(await at(12_000), [2.5, 120]);
});
