/** Automation lines: how they are written, and how they get into the simulated Logic. It says nothing about what the real one does. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINE_NOTATION, marksOf, parseLine, SCALES } from '../src/automation.js';
import type { SimLogic, SimOptions } from '../src/sim/logic.js';
import { together } from './together.js';

const BAR = 3840;

/** An agent, and a person's song. The playhead stands at bar 3, and the first track is selected. */
async function studio(change: (logic: SimLogic) => void = () => {}, options: SimOptions = { tracks: ['Drums', { name: 'Bass', volumeDb: -4 }, 'Strings'] }, prepare?: (logic: SimLogic) => void) {
  const all = await together('mcpl', options, undefined, prepare);
  const { logic } = all;
  const { regions } = logic.wires.ui!;
  // Asked first, because Logic tells nothing while it shows automation.
  logic.wires.ui!.regions = async (...asked) => { await regions!(...asked); return [{ name: 'Song', start: '1 bar', end: '49 bars', track: 1 }]; };
  await logic.wires.ui!.playhead!(logic.front, 3);
  await logic.clock.pass(5000);
  change(logic);
  await logic.clock.pass(5000);
  const drawn = (track: number, lane = 'Volume') => logic.automation.line(logic.tracks[track - 1]!, lane).map(({ at, value }) => [at, value]);
  const whole = (args: object = {}) => all.ask('logic_automate', { track: 2, name: 'Bass', what: 'volume', curve: '5-6 | -12 ~ | ~ 0 |', ...args });
  /** What is said about the line, without the picture of the track. */
  const line = async (args?: object) => (await whole(args)).split('\n\n')[0]!;
  return { ...all, drawn, whole, line };
}

test('a climb, and the line meets the old one at both ends', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  assert.equal(await line(), 'The volume of track 2 "Bass" moves now, as a line on the track: 5.1 -12.0 dB, 5.3 -12.0 dB ~ 6.3 0.0 dB, 7.1 as before (-4.0 dB). '
    + 'Logic has shown it so at 7 places. Before, it was -4.0 dB there.');
  assert.deepEqual(drawn(2), [[4 * BAR - 1, -4], [4 * BAR, -12], [4 * BAR + 1920, -12], [5 * BAR + 1920, 0], [6 * BAR - 1, 0], [6 * BAR, -4]]);
  for (const track of [1, 3]) assert.deepEqual(drawn(track), []);
  assert.deepEqual(drawn(2, 'Pan'), [], 'only what was asked for gets points');
  assert.equal(logic.position, 2 * BAR, 'the playhead is back where the person had it');
  assert.equal(logic.automation.shown, true, 'and the person sees the line');
  await hangUp();
});

test('the answer ends with the picture of the track', async () => {
  const { whole, hangUp } = await studio();
  assert.match(await whole({ curve: '13 0 ~ 17 -inf' }), /there\.\n\nTrack 2 "Bass"[^\n]*\n(?:  .*\n)*  lines: volume in bars 13-17, -∞ dB to 0\.0 dB\n/);
  assert.match(await whole({ what: 'pan', curve: '1-2 | L30 _ R20 _ |\n5 | C |' }), /\n  lines: pan in bars 1-2, L30 to R20; pan in bar 5, C\n/);
  const refused = await whole({ curve: '14 -6' });
  assert.match(refused, /Nothing (?:was|has been) /);
  assert.doesNotMatch(refused, /lines:/, 'a refusal has no picture');
  await hangUp();
});

test('in that picture the fader stands where the line is at the playhead, not where it was before', async () => {
  const { whole, hangUp } = await studio(); // at bar 3, and at -4 dB
  assert.match(await whole({ curve: '1 -20, 5 0' }), /\n\nTrack 2 "Bass": volume -20\.0 dB, /);
  await hangUp();
});

test('a fade at the end of the song stays down, and the name alone is enough', async () => {
  const { line, drawn, hangUp } = await studio();
  assert.equal(await line({ track: undefined, name: 'Strings', curve: '13 | 0 dB ~ ~ -inf |\n14- | -inf |' }),
    'The volume of track 3 "Strings" moves now, as a line on the track: 13.1 0.0 dB, 13.2 0.0 dB ~ 13.4 -∞ dB, and stays there to the end of the song. Logic has shown it so at 4 places. Before, it was 0.0 dB there.');
  assert.deepEqual(drawn(3).map(([at]) => at), [12 * BAR - 1, 12 * BAR + 960, 12 * BAR + 3 * 960]);
  assert.equal(drawn(3).at(-1)![1], -Infinity);
  await hangUp();
});

test('pan, from bar 1 on, with a jump', async () => {
  const { line, drawn, hangUp } = await studio();
  assert.match(await line({ what: 'pan', curve: '1 | L30 _ R20 _ |' }), /^The pan of track 2 "Bass" moves now, as a line on the track: 1\.1 L30, 1\.3 R20, 2\.1 as before \(C\)\. Logic has shown it so at \d places\. Before, it was C there\.$/);
  assert.deepEqual(drawn(2, 'Pan'), [[0, -30], [1919, -30], [1920, 20], [BAR - 1, 20], [BAR, 0]]);
  assert.deepEqual(drawn(2), []);
  await hangUp();
});

test('a bar written for several comes again in each', async () => {
  const { line, drawn, hangUp } = await studio();
  assert.match(await line({ curve: '5-7 | -12 ~ 0 _ |' }), /: 5\.1 -12\.0 dB, 5\.2 -12\.0 dB ~ 5\.3 0\.0 dB, 6\.1 -12\.0 dB, 6\.2 .* ~ 7\.3 0\.0 dB, 8\.1 as before \(-4\.0 dB\)\./);
  assert.equal(drawn(2).length, 1 + 3 * 4 + 1);
  await hangUp();
});

test('in 3/4 the beats are where the song has them', async () => {
  const { line, drawn, hangUp } = await studio(undefined, { tracks: ['Drums', 'Bass'], beatsPerBar: 3 });
  assert.match(await line({ curve: 'time 3/4\n5 | -12 ~ 0 |' }), /: 5\.1 -12\.0 dB, 5\.2 -12\.0 dB ~ 5\.3 0\.0 dB, 6\.1 as before \(0\.0 dB\)\./);
  assert.equal(drawn(2)[1]![0], 4 * 3 * 960);
  assert.match(await line({ curve: '9 | -12 ~ 0 _ |' }), /Perhaps the song is in another time than 4 beats a bar\. If so, .* time 3\/4\. Nothing was drawn\./);
  await hangUp();
});

test('a track beyond the desk\'s eight strips', async () => {
  const { line, drawn, hangUp } = await studio(undefined, { tracks: Array.from({ length: 14 }, (_, i) => `Part ${i + 1}`) });
  assert.match(await line({ track: 12, name: 'Part 12' }), /^The volume of track 12 "Part 12" moves now, .* Before, it was 0\.0 dB there\.$/);
  assert.equal(drawn(12).length, 5);
  await hangUp();
});

test('what moves already is left as it is', async () => {
  const { line, drawn, hangUp, logic } = await studio((logic) => {
    logic.automation.line(logic.tracks[1]!, 'Volume').push({ at: 4 * BAR, value: -4 }, { at: 5 * BAR, value: -20 });
  });
  assert.match(await line(), /^The volume of track 2 "Bass" moves already where you want to draw: -4\.0 dB at 5\.1, -1\d\.\d dB at 5\.3\. Its old points .* Nothing was drawn\. This track may be selected now\.$/);
  assert.equal(drawn(2).length, 2);
  assert.equal(logic.position, 2 * BAR, 'the playhead is back');
  await hangUp();
});

test('nothing is touched if the call is wrong', async () => {
  const { line, drawn, hangUp, logic } = await studio(undefined, undefined, ({ slots }) => { Object.assign(slots, { turn: undefined }); }); // so far, nothing turns knobs in the real Logic
  const before = logic.position;
  assert.equal(await line({ what: 'filter cutoff' }), 'Only volume and pan can move with this tool yet, not "filter cutoff". Nothing was done.');
  assert.match(await line({ what: 'gain' }), /You may mean volume\. Nothing was done\.$/);
  assert.match(await line({ track: undefined, name: 'Stereo Out', curve: '13 | 0 ~ ~ -inf |' }), /^"Stereo Out" is no track, .*Track > Show Output Track in Logic.*give every track the same line\. Nothing was done\.$/);
  assert.match(await line({ name: 'Piano' }), /^Track 2 is "Bass", not "Piano"\. Nothing was done\.$/);
  assert.equal(logic.position, before);
  assert.equal(logic.selected, logic.tracks[0]);
  logic.play();
  await logic.clock.pass(500);
  assert.equal(await line(), 'Logic is playing; stop it with logic_transport first. Nothing was done.');
  assert.deepEqual(drawn(2), []);
  await hangUp();
});

test('a line that is not complete says how far it came', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  afterTwo(logic, () => logic.select(logic.tracks[2]!));
  const said = await line();
  assert.match(said, /2 of 6 points were asked for, up to 5\.1, so the line is not complete\. Edit > Undo in Logic takes them back one by one\.$/);
  assert.equal(drawn(2).length, 2);
  assert.deepEqual(drawn(3), []);
  assert.equal(logic.position, 4.5 * BAR, 'where the next point would have been');
  await hangUp();
});

/** Lets something happen once Logic has been asked for the second point. */
function afterTwo(logic: SimLogic, happens: () => void): void {
  const { menu } = logic.wires.ui!;
  let points = 0;
  logic.wires.ui!.menu = async (path, seen) => {
    if (++points === 2) logic.clock.after(250, happens);
    return menu(path, seen);
  };
}

/** Messages to Logic that begin with one of these never arrive. */
const loses = (from: number, to: number) => (logic: SimLogic) => {
  logic.gremlin = ([status = 0], where) => (where === 'logic' && status >= from && status <= to ? 'lost' : 'arrives');
};

test('whatever gets in between ends it, and nothing lands anywhere else', async () => {
  const cases: [what: string, args: object, change: (logic: SimLogic) => void, says: RegExp, points: number][] = [
    ['another project', {}, (logic) => afterTwo(logic, () => { logic.front.title = 'Other - Tracks'; }), /^Another project is in front now\. 2 of 6 points/, 2],
    ['a dialog', {}, (logic) => afterTwo(logic, () => logic.openDialog('Save?')), /2 of 6 points/, 2],
    ['someone plays', {}, (logic) => afterTwo(logic, () => logic.play()), /2 of 6 points/, 2],
    ['the lane shows something else', {}, (logic) => { logic.wires.ui!.lane = async () => 'Pan'; }, /^The track's automation should show Volume, and shows "Pan"\. Nothing was drawn\./, 0],
    ['the lane can not be read', {}, (logic) => { logic.wires.ui!.lane = async () => undefined; }, /we can't read what it shows\. Nothing was drawn\./, 0],
    ['the playhead is moved', {}, (logic) => {
      const { lane } = logic.wires.ui!;
      logic.wires.ui!.lane = async (...asked) => {
        logic.locate(0);
        await new Promise<void>((resolve) => logic.clock.after(200, resolve));
        return lane!(...asked);
      };
    }, /^Someone has moved the playhead\. Nothing was drawn\./, 0],
    ['no answer from the menu', {}, (logic) => { logic.wires.ui!.menu = async () => 'unknown'; }, /that one may be there or not\. 1 of 6 points were asked for/, 0],
    ['the fader stays', {}, loses(0xe0, 0xe8), /^The volume went to -4\.0 dB, not to -12\.0 dB\. 1 of 6 points/, 1],
    ['the pan stays', { what: 'pan', curve: '5 | L30 |' }, loses(0xb0, 0xb0), /^The pan went to .*, not to L30.*1 of 4 points/, 1],
  ];
  for (const [what, args, change, says, points] of cases) {
    const { line, drawn, hangUp, logic } = await studio(change);
    assert.match(await line(args), says, what);
    assert.ok(drawn(2).length + drawn(2, 'Pan').length <= points, what);
    for (const track of [1, 3]) assert.deepEqual([...drawn(track), ...drawn(track, 'Pan')], [], what);
    await logic.clock.finish(hangUp());
  }
});

test('as long as nothing is drawn, fader and playhead go back', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  const bass = logic.tracks[1]!;
  const faders: number[] = [];
  const looks = (then: () => void = () => {}) => async () => { faders.push(bass.volumeDb); then(); await new Promise<void>((resolve) => logic.clock.after(200, resolve)); return undefined; };
  const curve = '1-2 | -12 |'; // from bar 1 on nothing stands before it, so the fader goes there at once
  logic.wires.ui!.lane = looks();
  assert.match(await line({ curve }), /we can't read what it shows\. Nothing was drawn\. This track may be selected now\.$/);
  assert.deepEqual([faders[0]!.toFixed(1), bass.volumeDb.toFixed(1), logic.position], ['-12.0', '-4.0', 2 * BAR]);

  logic.wires.ui!.lane = looks(() => logic.locate(20 * BAR));
  assert.match(await line({ curve }), /Nothing was drawn\. This track may be selected now\. The playhead is somewhere else than before\.$/);
  assert.deepEqual([bass.volumeDb.toFixed(1), logic.position], ['-4.0', 20 * BAR], 'where the person has put it, it stays');

  logic.wires.ui!.lane = looks(() => { logic.front.title = 'Other - Tracks'; });
  assert.match(await line({ curve }), /This track may be selected now\. The volume may not be back at -4\.0 dB\. The playhead is somewhere else than before\.$/);
  assert.equal(bass.volumeDb.toFixed(1), '-12.0', 'in another project nothing is touched');
  assert.deepEqual(drawn(2), []);
  await hangUp();
});

test('nobody waits any more, and nothing is drawn yet: fader and playhead go back all the same', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  let gone: Promise<void> | undefined;
  const { lane } = logic.wires.ui!;
  logic.wires.ui!.lane = async (...asked) => { gone ??= hangUp(); await new Promise<void>((resolve) => logic.clock.after(200, resolve)); return lane!(...asked); };
  void line({ curve: '1-2 | -12 |' }).catch(() => {});
  for (let i = 0; i < 100 && !gone; i++) await logic.clock.pass(500);
  assert.equal(logic.tracks[1]!.volumeDb.toFixed(1), '-12.0');
  await logic.clock.finish(gone!);
  await logic.clock.pass(30_000);
  assert.deepEqual([logic.tracks[1]!.volumeDb.toFixed(1), logic.position, drawn(2)], ['-4.0', 2 * BAR, []]);
});

test('when nobody waits any more, no further point is made', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  void line().catch(() => {});
  for (let i = 0; i < 100 && drawn(2).length < 2; i++) await logic.clock.pass(500);
  assert.equal(drawn(2).length, 2);
  await logic.clock.finish(hangUp());
  await logic.clock.pass(30_000);
  assert.equal(drawn(2).length, 2);
});

test('an open end looks for old points up to the last region', async () => {
  const { line, drawn, hangUp } = await studio((logic) => {
    logic.wires.ui!.regions = async () => [{ name: 'Riff', start: '1 bar', end: '21 bars', track: 2 }];
    logic.automation.line(logic.tracks[1]!, 'Volume').push({ at: 14 * BAR, value: -4 }, { at: 15 * BAR, value: -20 });
  });
  const already = 2;
  assert.match(await line({ curve: '5- | -6 |' }), /moves already where you want to draw: -4\.0 dB at 5\.1, -20\.0 dB at 16\.1\. Your line goes to the end of the song\. To leave what comes later as it is, end yours before that: write the bars it is for, like 9-12 \|, not 9- \|\. Nothing was drawn/);
  assert.match(await line({ curve: '5 -6' }), /end yours before that: add ", 6 as before"\. Nothing was drawn/);
  for (const curve of ['5 -6, 20 as before', '14 -6 ~ 16 0']) assert.match(await line({ curve }), /Its old points would stay between the new ones/); // to the end or not: they are in the way
  assert.match(await line({ curve: '5 -6, 6 as before' }), /^The volume of track 2 "Bass" moves now/);
  assert.equal(drawn(2).length, already + 4);
  await hangUp();
});

test('a second line knows where the song ends, too: the first one steps aside for that look', async () => {
  const { whole, logic, hangUp } = await studio();
  const { pane } = logic.wires.ui!, pressed: [string, boolean][] = [];
  logic.wires.ui!.pane = async (seen, which, shown) => { pressed.push([which, shown]); return pane!(seen, which, shown); };
  const drums = { track: 1, name: 'Drums' };
  assert.match(await whole({ ...drums, curve: '13- | -6 ~ -12 _ |' }), /\n  regions: "Song" bars 1-48\n/);
  assert.deepEqual(pressed, [], 'there was nothing to hide');

  const second = await whole({ ...drums, what: 'pan', curve: '13- | L30 _ R20 _ |' });
  assert.match(second, /\n  regions: "Song" bars 1-48\n/);
  assert.doesNotMatch(second, /can't see where the song ends|hide that/);
  assert.deepEqual([pressed.splice(0), logic.automation.shown], [[['Automation', false]], true], 'the new line shows it again');

  assert.match(await whole({ ...drums, curve: '13-14 | -3 |' }), /moves already/);
  assert.deepEqual([pressed.splice(0), logic.automation.shown], [[['Automation', false], ['Automation', true]], true], 'a refusal leaves the lines in sight, too');

  assert.match(await whole({ curve: '13-14 | -3 |' }), /\nTrack 2 "Bass".*\n(?:  .*\n)*  regions: none\n/, 'that one lies on another track');
  const { regions } = logic.wires.ui!;
  logic.wires.ui!.regions = async (...asked) => (await regions!(...asked)).map(({ track, ...rest }) => rest);
  assert.match(await whole({ what: 'pan', curve: '13-14 | L10 |' }), /\n  not looked at: .*regions \(/, 'and nobody knows on which this one lies');
  pressed.length = 0;

  logic.wires.ui!.views = async () => ({});
  assert.match(await whole({ name: 'Strings', track: 3, curve: '13- | -6 |' }), /We can't see where the song ends/);
  assert.deepEqual(pressed, [], 'nobody presses a switch that can\'t be told for certain');
  await hangUp();
});

test('the same pattern a second time is no news to the bar lines, but to its corners', async () => {
  const { line, drawn, hangUp } = await studio();
  const pattern = { curve: '13-16 | 0 ~ ~ -inf |' };
  assert.match(await line(pattern), / dB\)\. The pattern of one bar comes 4 times in bars 13-16; one slope over all of them is written as places\. Logic has shown/);
  const { length } = drawn(2);
  assert.match(await line(pattern), /moves already where you want to draw: 0\.0 dB at 13\.1, -∞ dB at 13\.4\. Its old points .*\. Nothing was drawn/);
  assert.equal(drawn(2).length, length);
  await hangUp();
});

test('a fade-in before a fade-out, when nobody can tell where the song ends', async () => {
  const { line, drawn, hangUp, logic } = await studio((logic) => { logic.wires.ui!.regions = undefined; });
  assert.match(await line({ curve: '13 0 ~ 17 -inf' }), /Before, it was -4\.0 dB there\. We can't see where the song ends, and have looked for older points only up to 81\.1: any that come later are still there\.$/);
  assert.match(await line({ curve: '1 -inf ~ 5 0' }), /moves already where you want to draw: .* Your line goes to the end of the song\. .* add ", 6 as before"\. Nothing was drawn/);
  const { length } = drawn(2);
  assert.match(await line({ curve: '1 -inf ~ 5 0, 6 as before' }), /: 1\.1 -∞ dB ~ 5\.1 0\.0 dB, 6\.1 as before \(-4\.0 dB\)\. .* Before, it was -4\.0 dB there\.$/);
  assert.ok(drawn(2).length > length);
  // A Logic that lets the playhead go only as far as bar 30.
  const { playhead } = logic.wires.ui!;
  logic.wires.ui!.playhead = async (seen, bar, ...rest) => playhead!(seen, Math.min(bar, 30), ...rest);
  assert.match(await line({ track: 3, name: 'Strings', curve: '13 0 ~ 17 -6' }), /only up to 25\.1: any that come later are still there\.$/);
  assert.match(await line({ track: 1, name: 'Drums', curve: '30 -6' }), /only up to 30\.1: any that come later are still there\./);
  await hangUp();
});

test('too many corners for one call', async () => {
  const { line, drawn, hangUp } = await studio();
  assert.match(await line({ curve: '1-16 | -12 ~ 0 _ |' }), /^This line has 65 corners, and each takes about four seconds\. That is about 4 minutes in which nobody can use Logic\. If that is fine, call again with canWait: true\. Or write fewer bars at a time\. Nothing was drawn\./);
  assert.match(await line({ curve: '1-40 | -12 ~ 0 _ -12 ~ 0 _ |', canWait: true }), /^This line has 321 corners, and each takes about four seconds\. 200 are the most in one call: write fewer bars at a time\. Nothing was drawn\./);
  assert.deepEqual(drawn(2), []);
  assert.match(await line({ curve: '1-16 | -12 ~ 0 _ |', canWait: true }), /^The volume of track 2 "Bass" moves now, /);
  assert.equal(drawn(2).length, 65);
  await hangUp();
});

test('a line that Logic does not follow is no success', async () => {
  const { line, hangUp, logic } = await studio();
  logic.automation.point = () => {}; // the menu item does nothing
  assert.match(await line(), /^Logic shows .*-4\.0 dB at 5\.1, not -12\.0 dB.*All 6 points were asked for, but the line isn't as it should be\./);
  await hangUp();
});

test('a line that could not be looked at to its end is not called wrong', async () => {
  const { line, drawn, hangUp, logic } = await studio();
  const { playhead } = logic.wires.ui!;
  let checks = 0;
  logic.wires.ui!.playhead = async (...to) => {
    if (drawn(2).length === 6 && ++checks === 3) throw new Error('Someone is typing in Logic');
    return playhead!(...to);
  };
  assert.equal(await line(), 'Someone is typing in Logic. All 6 points were asked for, but only 2 of the 7 places where we check the line were looked at. Edit > Undo in Logic takes them back one by one.');
  await hangUp();
});

/** Bars 1 to 45 of a waltz, for a guitar that leads and steps back again. */
const WALTZ = `time 3/4
  1 -3 ~ 13 -3 ~ 20.2 -3.5 ~ 21 -3 ~ 24.2 -2 ~ 25.3 -0.5
  ~ 27 -2 ~ 28.3 -4 ~ 31 -3 ~ 38.2 -4 ~ 39 -5 ~ 46 -7`;

test('a slow line over a whole song, written as places, and taken to another track as the answer said it', async () => {
  const { line, drawn, hangUp } = await studio(undefined, { tracks: ['Drums', 'Bass', 'Strings'], beatsPerBar: 3 });
  const said = await line({ curve: WALTZ });
  assert.match(said, /^The volume of track 2 "Bass" moves now, as a line on the track: 1\.1 -3\.0 dB ~ 13\.1 -3\.0 dB ~ 20\.2 -3\.5 dB ~ .* ~ 46\.1 -7\.0 dB, and stays there to the end of the song\. Logic has shown it so at 22 places\. Before, it was 0\.0 dB there\.$/);
  const beat = (bar: number, of = 1) => ((bar - 1) * 3 + of - 1) * 960;
  assert.deepEqual(drawn(2).map(([at]) => at), [beat(1), beat(13), beat(20, 2), beat(21), beat(24, 2), beat(25, 3), beat(27), beat(28, 3), beat(31), beat(38, 2), beat(39), beat(46)]);
  const again = /on the track: (.*)\. Logic has shown/.exec(said)![1]!;
  assert.match(await line({ track: 3, name: 'Strings', curve: `time 3/4\n${again}` }), /^The volume of track 3 "Strings" moves now/);
  assert.deepEqual(drawn(3), drawn(2));
  await hangUp();
});

test('places go back to what was there, at once or in a slope', async () => {
  const { line, drawn, hangUp } = await studio();
  assert.match(await line({ curve: '5 -12 ~ 6 0, 7 as before\n9.3 -20 ~ 10 as before' }), /: 5\.1 -12\.0 dB ~ 6\.1 0\.0 dB, 7\.1 as before \(-4\.0 dB\); 9\.3 -20\.0 dB ~ 10\.1 as before \(-4\.0 dB\)\. /);
  assert.deepEqual(drawn(2), [[4 * BAR - 1, -4], [4 * BAR, -12], [5 * BAR, 0], [6 * BAR - 1, 0], [6 * BAR, -4], [8 * BAR + 1919, -4], [8 * BAR + 1920, -20], [9 * BAR, -4]]);
  await hangUp();
});

test('a song whose time is known needs no time in the line', async () => {
  const { line, drawn, hangUp, ask, logic } = await studio();
  assert.match(await ask('logic_new_song', { name: 'Waltz', tempo: 78, time: '3/4' }), /3\/4/);
  await ask('logic_add_track', {});
  const { name } = logic.selected;
  const track = logic.tracks.indexOf(logic.selected) + 1;
  assert.match(await line({ track, name, curve: '5.4 -6' }), /beats in a bar go from 1 to 3/);
  assert.match(await line({ track, name, curve: '5.3 -6, 6 as before' }), /: 5\.3 -6\.0 dB, 6\.1 as before \(0\.0 dB\)\. /);
  assert.deepEqual(drawn(track)[1], [14 * 960, -6]);
  await hangUp();
});

test('every example in the notation works', () => {
  const [fade, places, more, ...bars] = LINE_NOTATION.split('\n').filter((line) => /^ {2}\d/.test(line));
  assert.deepEqual(parseLine(SCALES.volume, fade!).stretches, [{ from: 12 * BAR, points: [{ at: 12 * BAR, value: 0, glides: true }, { at: 16 * BAR, value: -Infinity, glides: false }] }]);
  assert.equal(parseLine(SCALES.volume, places!).stretches[0]!.points.length, 5);
  assert.deepEqual(parseLine(SCALES.volume, more!).stretches.map(({ from, until }) => [from / BAR + 1, until! / BAR + 1]), [[16.5, 17]]);
  assert.equal(parseLine(SCALES.volume, '9.3.2.21 -6').stretches[0]!.from, 8 * BAR + 2 * 960 + 240 + 20);
  const { stretches } = parseLine(SCALES.volume, bars.join('\n'));
  assert.deepEqual(stretches.map(({ from, until }) => [from / BAR + 1, until === undefined ? undefined : until / BAR + 1]), [[9, undefined]]);
  const two = parseLine(SCALES.volume, '17- | 0 _ ~ ~ | -6 |').stretches[0]!;
  assert.deepEqual([two.until, two.points.at(-1)], [undefined, { at: 17 * BAR, value: -6, glides: false }]);
  assert.deepEqual(marksOf(parseLine(SCALES.volume, '1 | -12 0 ~ ~ |').stretches[0]!, () => -4).map(({ value }) => value), [-12, -12, 0, 0, -12, -4]);
  assert.equal(parseLine(SCALES.volume, '1-8 | -12 ~ 0 _ |').stretches[0]!.points.filter(({ glides }) => glides).length, 8);
});

test('mistakes are named with their place', () => {
  const said = (what: 'volume' | 'pan', text: string) => {
    try { parseLine(SCALES[what], text); } catch (error) { return (error as Error).message; }
    return 'fine';
  };
  assert.match(said('volume', '5 | 20% ~ 0 _ |'), /^line 1, bar 5: "20%" is not a volume\. Write dB/);
  assert.match(said('volume', '5 | 9 |'), /outside -60 to 6 dB, which is the top/);
  assert.match(said('volume', '5 | -80 |'), /For silence write -inf/);
  assert.match(said('pan', '5 | L70 |'), /outside L64 to R63/);
  assert.match(said('volume', '5 | 0 ~ -6 |'), /has 3 cells, which don't fit 4 beats/);
  assert.match(said('volume', '5 | ~ 0 |'), /no number before it to glide from/);
  assert.match(said('volume', '5 | 0 |\n5 | -6 |'), /a second line for volume here/);
  assert.match(said('volume', '5- | 0 |\n9 | -6 |'), /bar 5 goes to the end of the song, so no later bar/);
  assert.match(said('volume', ''), /there is no place in it/);
  assert.match(said('volume', '|'), /is not a bar/);
  assert.match(said('volume', 'fade out over 8 bars'), /^"fade out over 8 bars" is not a place with a value\. Write 13\.2 -6 for bar 13, beat 2; or write whole bars/);
  assert.match(said('volume', '5.5 0'), /^there is no place 5\.5: beats in a bar go from 1 to 4 in 4\/4\. If the song is in another time, begin with a line like: time 3\/4$/);
  assert.match(said('volume', '13 | 0 ~ 17 | -inf'), /has 3 cells, .*places, like 13 0 ~ 17 -inf, are written without any \|$/);
  for (const [text, pan] of [['30L', -30], ['left 30', -30], ['20 right', 20], ['R20', 20], ['center', 0], ['centre', 0], ['C', 0]] as const) {
    assert.equal(parseLine(SCALES.pan, `5 ${text}`).stretches[0]!.points[0]!.value, pan, text);
  }
  assert.deepEqual(parseLine(SCALES.volume, '1-8 | -6 _ | -6 |').again, []);
  assert.deepEqual(parseLine(SCALES.volume, '1-8 | -6 ~ | -12 |').again, ['The pattern of 2 bars comes 4 times in bars 1-8; one slope over all of them is written as places']);
  assert.deepEqual(parseLine(SCALES.pan, '1-2 | L30 R30 |').again, ['The pattern of one bar comes 2 times in bars 1-2']);
  assert.match(said('volume', '5 0, 4 -6, 7 20%'), /^"4 -6" is not after the place before it\n"20%" is not a volume/);
  assert.match(said('volume', '5 0 ~'), /^the last ~ leads nowhere/);
  assert.match(said('volume', '~ 5 0'), /^a ~ needs a place before it/);
  assert.match(said('volume', '5 as before'), /none has begun/);
  assert.match(said('volume', '5 0, 6 as before ~ 7 0'), /can't glide on/);
  assert.match(said('volume', '5 0\ntime 3/4'), /must come before the first place/);
  assert.match(said('volume', 'time 3/5\n5 0'), /"3\/5" is not a time signature/);
  assert.match(said('pan', '5 0, and stays there to the end of the song, 9 C'), /^"9 C" comes after the line has gone to the end/);
  assert.equal(said('volume', '# loud\n5 | 0 dB ~ ~ -inf |'), 'fine');
});

test('three corners of one height are two', () => {
  const { stretches: [stretch] } = parseLine(SCALES.volume, '1-4 | -6 |');
  assert.deepEqual(marksOf(stretch!, () => -6), [{ at: 0, value: -6 }, { at: 4 * BAR, value: -6 }]);
});
