import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const BAR = 3840;
const at = (...bars: number[]) => bars.map((bar) => ({ at: (bar - 1) * BAR, length: 480, pitch: 60, velocity: 90 }));

/** Bars 5-8 are whole on "Keys", in the middle of the one region of "Bass", and empty on "Drums", which begins at bar 9. */
async function setUp(prepare?: (logic: SimLogic) => void) {
  const song = await together('mcpl', { tracks: [
    { name: 'Keys', notes: at(1, 5, 9), regions: [{ name: 'A', bar: 1, bars: 4 }, { name: 'B', bar: 5, bars: 4 }, { name: 'C', bar: 9, bars: 4 }] },
    { name: 'Bass', notes: at(2, 6, 10), regions: [{ name: 'Line', bar: 1, bars: 12 }] },
    { name: 'Drums', notes: at(9), regions: [{ name: 'Beat', bar: 9, bars: 4 }] },
  ], tempo: 120 }, undefined, (logic) => {
    logic.cycle = { on: false, from: 0, to: 2 * BAR };
    prepare?.(logic);
  });
  const { logic, ask } = song;
  return {
    ...song,
    section: (args: object, ...during: [ms: number, what: () => void][]) => {
      for (const [ms, what] of during) logic.clock.after(ms, what);
      return ask('logic_section', { bars: '5-8', ...args });
    },
    /** Each track with its regions, by their first and last bar, and with the bars in which its notes begin. */
    lie: () => logic.tracks.filter(({ regions }) => regions).map(({ name, regions, notes }) => `${name}: ${[...regions!].sort((a, b) => a.bar - b.bar).map((one) => `${one.name} ${one.bar}-${one.bar + one.bars - 1}`).join(', ')}; ${notes.map((note) => note.at / BAR + 1).sort((a, b) => a - b).join(' ')}`),
  };
}
const ALL = ['Keys: A 1-4, B 5-8, C 9-12; 1 5 9', 'Bass: Line 1-12; 2 6 10', 'Drums: Beat 9-12; 9'];

test('a section goes, comes twice or makes room on all tracks, and every region is where it should be', async () => {
  const back = /Read back: all \d regions that Logic shows lie where they should\. Whether tempo changes, markers and automation have moved along can't be seen from here\. .*Edit > Undo in Logic takes it back\. The left locator is at bar 5, the right one at bar 9\. Before, they were at bar 1 and bar 3\. Cycle is off, as before\.$/;
  for (const [what, says, now] of [
    ['cut', /^Cut out of .*: bars 5-8, on all tracks\. What was at bar 9 is at bar 5 now\. Gone whole: "B" on track 1 \(5 bars to 9 bars\)\. Gone in part: "Line" on track 2 \(1 bar to 13 bars\)\. Read back: all 5 .* What was cut is in Logic's clipboard now/,
      ['Keys: A 1-4, C 5-8; 1 5', 'Bass: Line 1-4, Line 5-8; 2 6', 'Drums: Beat 5-8; 5']],
    ['insert', /^Made room in .*, on all tracks: bars 5-8 are empty now\. What was at bar 5 is at bar 9 now\. Read back: all 6 /,
      ['Keys: A 1-4, B 9-12, C 13-16; 1 9 13', 'Bass: Line 1-4, Line 9-16; 2 10 14', 'Drums: Beat 13-16; 13']],
    ['repeat', /^Repeated in .*, on all tracks: bars 5-8, once more from bar 9 on\. What was there has moved along\. Read back: all 8 /,
      ['Keys: A 1-4, B 5-8, B 9-12, C 13-16; 1 5 9 13', 'Bass: Line 1-8, Line 9-12, Line 13-16; 2 6 10 14', 'Drums: Beat 13-16; 13']],
  ] as const) {
    const { logic, section, lie, hangUp } = await setUp();
    logic.regions.withTrack(logic.tracks[0]!); // the person has selected something
    logic.automation.shown = true;
    const said = await section({ do: what });
    assert.match(said, says);
    assert.match(said, back);
    assert.deepEqual(lie(), now);
    assert.equal(logic.automation.shown, true, 'the window is as it was');
    await hangUp();
  }
});

test('regions that were brought in go along with their notes, and one bar is called so', async () => {
  const { logic, section, lie, hangUp } = await setUp((logic) => {
    const [, , drums] = logic.tracks, laid = at(9, 10, 11);
    Object.assign(drums!, { notes: laid, regions: undefined });
    logic.scores.push({ name: 'Beat', bar: 9, bars: 4, on: drums!, laid });
  });
  assert.match(await section({ do: 'cut', bars: '10' }), /^Cut out of .*: bar 10, on all tracks\. What was at bar 11 is at bar 10 now\. Gone in part: "C" on track 1 .*, "Line" on track 2 .*, "Beat" on track 3 \(9 bars to 13 bars\)\./);
  assert.deepEqual(logic.scores.map(({ name, bar, bars }) => [name, bar, bars]), [['Beat', 9, 1], ['Beat', 10, 2]]);
  assert.deepEqual(logic.tracks[2]!.notes.map((note) => note.at / BAR + 1), [9, 10]);
  assert.equal(lie().length, 2);
  await hangUp();
});

test('Logic is asked to select nothing only if something is selected', async () => {
  const { logic, section, lie, hangUp } = await setUp();
  logic.grey.add('Edit > Select > Deselect All');
  assert.match(await section({ do: 'cut' }), /^Cut out of /);
  const cut = lie();
  logic.regions.withTrack(logic.tracks[0]!);
  assert.match(await section({ do: 'cut' }), /Edit > Select > Deselect All is greyed out\. All regions are as they were\. The locators are at the section now\.$/);
  assert.deepEqual(lie(), cut);
  await hangUp();
});

test('without a command it only says what lies there', async () => {
  const { logic, section, lie, hangUp } = await setUp();
  assert.match(await section({}), /^In bars 5-8 of .* Logic shows 2 regions on 2 tracks\. Whole: "B" on track 1 \(5 bars to 9 bars\)\. Only in part, so that it would be cut through: "Line" on track 2 \(1 bar to 13 bars\)\. Later begin 2 more\. Nothing was changed\.$/);
  assert.match(await section({ bars: '40' }), /^In bar 40 of .* Logic shows no region\. None begins later\. Nothing was changed\.$/);
  assert.deepEqual([lie(), logic.cycle], [ALL, { on: false, from: 0, to: 2 * BAR }]);
  await hangUp();
});

test('in a song that gets faster a cut is asked about first, because Logic can lose that', async () => {
  const faster = (...tempos: { at: number; bpm: number }[]) => (logic: SimLogic) => {
    logic.front.project = '/Music/Logic/Tide.logicx';
    logic.front.title = 'Tide - Tracks';
    logic.songs.timeLine = async () => ({ ...(tempos.length && { tempos }) });
  };
  const loses = "The song's file has 2 tempos on the way\\. When Logic cuts bars out, it can lose tempo changes, also those before the section, and then all that was recorded is out of step\\.";
  const two = await setUp(faster({ at: 0, bpm: 135 }, { at: 2 * BAR, bpm: 180 }));
  assert.match(await two.section({}), new RegExp(`Nothing was changed\\. ${loses}$`));
  assert.match(await two.section({ do: 'cut' }), new RegExp(`^${loses} If that is all right, call again with sure: true\\. Nothing was done\\.$`));
  assert.deepEqual([two.lie(), two.logic.cycle], [ALL, { on: false, from: 0, to: 2 * BAR }]);
  assert.match(await two.section({ do: 'cut', sure: true }), /^Cut out of .* The song had 2 tempos: save it and compare them with logic_look\. /);
  assert.match(await two.section({ do: 'insert' }), /^Made room in .* The song had 2 tempos: /);
  await two.hangUp();
  const one = await setUp(faster({ at: 0, bpm: 135 }));
  assert.doesNotMatch(await one.section({ do: 'cut' }), /How many tempos|The song had|out of step/);
  await one.hangUp();
  const unread = await setUp(faster());
  assert.match(await unread.section({ do: 'cut' }), /^Cut out of .* How many tempos the song had can't be read from its file, so look /);
  await unread.hangUp();
});

test('nothing is done if it makes no sense, or if something is in the way', async () => {
  const cases: [args: object, why: RegExp, prepare?: (logic: SimLogic) => void][] = [
    [{ do: 'cut', bars: '9-8' }, /^Bars 9 to 8 make no sense; the first bar is 1\. /],
    [{ do: 'cut', bars: '990-999' }, /^Bar 998 is the last one that this can reach\. /],
    [{ do: 'insert', bars: '13-16' }, /^Everything that Logic shows of .* would lie just as before, so nobody could see whether it worked\. /],
    [{ do: 'cut' }, /^A dialog is open in Logic, and only the person can answer it: "Save\?"\. /, (logic) => { logic.front.dialog = 'Save?'; }],
    [{ do: 'cut' }, /^An editor is open below the tracks, such as the Piano Roll\. Edit > Cut\/Insert Time could take what is selected in it\. Close it first\. /, (logic) => logic.pane('Editors', true)],
    [{ do: 'cut' }, /^The List Editors are open beside the tracks\. /, (logic) => logic.pane('List Editors', true)],
  ];
  for (const [args, why, prepare] of cases) {
    const { logic, section, lie, hangUp } = await setUp();
    prepare?.(logic);
    await logic.clock.pass(1000);
    const said = await section(args);
    assert.match(said, why);
    assert.match(said, /Nothing was done\.$/);
    assert.deepEqual([lie(), logic.cycle.to], [ALL, 2 * BAR]);
    await hangUp();
  }
});

test('while the person plays a section goes all the same, and they play on', async () => {
  const { logic, section, lie, hangUp } = await setUp();
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await section({ do: 'cut' }), /^Cut out of .*: bars 5-8, on all tracks\.[^]*The person was playing: .*playback stood still for \d+\.\d s\.$/);
  assert.deepEqual([logic.state, lie()], ['playing', ['Keys: A 1-4, C 5-8; 1 5', 'Bass: Line 1-4, Line 5-8; 2 6', 'Drums: Beat 5-8; 5']]);
  await hangUp();
});

test('while a region is still selected nothing is cut, because then only that one would be', async () => {
  const { logic, section, lie, hangUp } = await setUp();
  logic.regions.withTrack(logic.tracks[0]!);
  logic.deaf.add('Edit > Select > Deselect All');
  assert.match(await section({ do: 'cut' }), /^Logic was asked to select nothing, and it can't be seen that no region is\. With a region selected it would work on that one only\. All regions are as they were\. The locators are at the section now\.$/);
  assert.deepEqual(lie(), ALL);
  await hangUp();
});

test('if Logic does something else than expected, that is seen and said', async () => {
  const cases: [does: (logic: SimLogic) => void, why: RegExp][] = [
    [() => {}, /^Unknown: Logic's command for it was chosen once\. All regions still lie where they were\. Look before you try again\. Edit > Undo in Logic takes it back, if it was done\.$/],
    // The copy lies on top of what comes next, and nothing has moved.
    [(logic) => logic.tracks[0]!.regions!.push({ name: 'B', bar: 9, bars: 4 }), /^Unknown: .* What Logic shows now is something else than should have come of it\. On track 1 lie "A" .*, and there should be something from bar 1 to bar 17\. On track 2 lies "Line" .* Look before you try again\./],
    [(logic) => { logic.front.dialog = 'Do you also want to move global events?'; }, /^Unknown: .* A dialog is open in Logic, and only the person can answer it: "Do you also want to move global events\?"\. Look before/],
  ];
  for (const [does, why] of cases) {
    const { logic, section, hangUp } = await setUp();
    logic.wires.ui!.section = async () => { does(logic); return 'pressed'; };
    assert.match(await section({ do: 'repeat' }), why);
    await hangUp();
  }
});

test('if somebody plays in between, it is all or nothing, and the answer knows which', async () => {
  const ends = { done: 0, stays: 0, unknown: 0 };
  for (let ms = 0; ms <= 15_000; ms += 500) {
    const { logic, section, lie, hangUp } = await setUp();
    const said = await section({ do: 'cut' }, [ms, () => logic.play()]);
    const same = lie().join() === ALL.join();
    if (/^Cut out of /.test(said)) { ends.done++; assert.ok(!same, said); }
    else if (/^Unknown: /.test(said)) ends.unknown++;
    else { ends.stays++; assert.match(said, /Nothing was done\.|All regions are as they were\./, `${ms} ms`); assert.ok(same, `${ms} ms: ${said}`); }
    await hangUp();
  }
  assert.ok(ends.done > 0 && ends.stays > 0, JSON.stringify(ends));
});

test('it is offered on the Mac once the locators are, and its own way is open', async () => {
  for (const [untried, there] of [['section', false], ['playhead,locators', false], ['playhead,locators,section', true]] as const) {
    const { offered, hangUp } = await together('mcpl', undefined, undefined, await onTheMac(untried));
    assert.equal((await offered()).includes('logic_section'), there, untried);
    await hangUp();
  }
});
