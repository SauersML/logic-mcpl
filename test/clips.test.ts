/** One sentence after the person has played, if the output clipped, and silence otherwise. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

/** At 120 bpm a bar takes two seconds. */
const BAR_MS = 2000;

/** `mac`: only with what the Mac has, and these locks open. `showsPlace`: whether the clock shows a place before anything has moved. */
async function setUp({ looked = true, mac, showsPlace = true }: { looked?: boolean; mac?: string; showsPlace?: boolean } = {}) {
  const asThere = mac === undefined ? undefined : await onTheMac(mac);
  /** What Logic was doing each time somebody asked for the output's peak. */
  const asked: string[] = [];
  const song = await together('mcpl', { tracks: ['Drums'], tempo: 120, showsPlace }, undefined, (logic) => {
    asThere?.(logic);
    const ui = logic.wires.ui!, { output } = ui;
    if (output) ui.output = (seen) => { asked.push(logic.state); return output(seen); };
  });
  const { logic, ask, heard } = song;
  if (looked) await ask('logic_session');
  heard();
  return {
    ...song, asked,
    /** Somebody plays so many bars from bar 1, as loud as this. What the agent hears of it. */
    async plays(db: number, bars = 2, then: (logic: SimLogic) => void = (one) => one.stop()) {
      logic.locate(0);
      await logic.clock.pass(1000); // the time is on the surface before the person presses Play
      loud(logic, db);
      logic.play();
      await logic.clock.pass(bars * BAR_MS);
      then(logic);
      await logic.clock.pass(20_000);
      return heard();
    },
  };
}

function loud(logic: SimLogic, db: number): void {
  logic.stereoOut.sounds.splice(0, Infinity, ...[1, 2, 3, 4, 5].map((bar) => ({ bar, db })));
}

test('when the person has played and the output clipped, the agent hears it once', async () => {
  for (const [showsPlace, played] of [[true, 'bars 1-2'], [false, 'about 4 s, up to bar 3']] as const) { // with a blank clock nobody sees where it began
    const { plays, asked, hangUp } = await setUp({ showsPlace });
    const told = await plays(3.9);
    assert.equal(told.length, 1);
    assert.deepEqual(told[0]![0], ['logic:clip']);
    assert.equal(told[0]![1], `The output clipped: peak +3.9 dB (played: ${played}).`);
    assert.ok(asked.length > 1 && asked.every((state) => state === 'stopped'), `asked while Logic was ${asked}`);
    await hangUp();
  }
});

test('nothing is said if it did not clip, and nothing of a light that may be an old one', async () => {
  const { plays, hangUp } = await setUp();
  assert.deepEqual(await plays(-1), []);
  assert.equal((await plays(3.9)).length, 1);
  assert.deepEqual(await plays(3.9), [], 'the same once more');
  assert.match(String((await plays(5))[0]?.[1]), /^The output clipped: peak \+5\.0 dB \(played: bars 1-2\)\.$/, 'another peak is a new one');
  assert.deepEqual(await plays(-1), []);
  assert.equal((await plays(5)).length, 1, 'it was off in between');
  await hangUp();
});

test('a light that is still on from before is not taken for a new clip', async () => {
  const { logic, plays, hangUp } = await setUp();
  assert.equal((await plays(3.9)).length, 1);
  logic.stillLit.add(logic.stereoOut);
  assert.deepEqual(await plays(-1), [], 'somebody has turned it down');
  assert.deepEqual(await plays(-Infinity), [], 'nothing was to be heard');
  assert.match(String((await plays(2))[0]?.[1]), /^The output clipped: peak \+2\.0 dB/, 'this peak has lit it anew');
  await hangUp();
});

test('a dialog that comes while it plays hides nothing', async () => {
  const { plays, hangUp } = await setUp();
  const told = await plays(3.9, 2, (one) => {
    one.openDialog('The disk is too slow.');
    one.clock.after(1000, () => { one.stop(); one.closeDialog(); });
  });
  assert.match(String(told[0]?.[1]), /^The output clipped: peak \+3\.9 dB/);
  assert.equal(told.length, 1);
  await hangUp();
});

test('on the Mac nobody looks by itself until somebody has tried it there', async () => {
  for (const [mac, times] of [['', 0], ['output', 1]] as const) {
    const { plays, hangUp } = await setUp({ mac });
    assert.equal((await plays(3.9)).length, times, `with ${mac || 'no lock'} open`);
    await hangUp();
  }
});

test('if nobody knows what the light showed before, the agent hears nothing', async () => {
  const { plays, hangUp } = await setUp({ looked: false });
  assert.deepEqual(await plays(3.9), []);
  assert.match(String((await plays(5))[0]?.[1]), /peak \+5\.0 dB/, 'by then it has been seen');
  await hangUp();
});

test('whoever plays on at once is not asked in between', async () => {
  const { logic, plays, asked, hangUp } = await setUp();
  asked.splice(0);
  assert.deepEqual(await plays(3.9, 1, (one) => { one.stop(); one.clock.after(400, () => one.play()); }), []);
  assert.equal(logic.state, 'playing');
  assert.deepEqual(asked, []);
  await hangUp();
});

test('what the agent stops itself is no news, and what it started is, if somebody else stops it', async () => {
  const { logic, ask, heard, hangUp } = await setUp();
  loud(logic, 3.9);
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(BAR_MS);
  await ask('logic_transport', { action: 'stop' });
  await logic.clock.pass(20_000);
  assert.deepEqual(heard(), []);
  loud(logic, 4.5);
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(BAR_MS);
  logic.stop();
  await logic.clock.pass(20_000);
  assert.deepEqual(heard().map(([tags]) => tags), [['logic:stopped'], ['logic:clip']]);
  await hangUp();
});

test('a take is not judged by the output, and another output is called by its name', async () => {
  const { logic, plays, heard, hangUp } = await setUp();
  loud(logic, 3.9);
  logic.tracks[0]!.armed = true;
  logic.record();
  await logic.clock.pass(3 * BAR_MS);
  logic.stop();
  await logic.clock.pass(20_000);
  assert.ok(!heard().some(([tags]) => String(tags) === 'logic:clip'));
  logic.stereoOut.name = 'Output 3-4';
  assert.deepEqual(await plays(-1), []);
  assert.match(String((await plays(3.9))[0]?.[1]), /^The output "Output 3-4" clipped: peak \+3\.9 dB/);
  await hangUp();
});
