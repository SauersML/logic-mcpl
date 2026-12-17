import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeFrom } from '../src/place.js';
import type { SimLogic } from '../src/sim/logic.js';
import type { UiWire } from '../src/wires.js';
import { together } from './together.js';

const at = (pitch: number, ...bars: number[]) => bars.map((bar) => ({ at: (bar - 1) * 3840, length: 480, pitch, velocity: 90 }));

/** "Keys" has regions at bars 1, 3 and 5, "Bass" one at bar 1 with the same name as the first of them. */
async function setUp() {
  const song = await together('mcpl', { tracks: [
    { name: 'Keys', notes: at(60, 1, 3, 5), regions: [{ name: 'Part', bar: 1, bars: 2 }, { name: 'Next', bar: 3, bars: 2 }, { name: 'End', bar: 5, bars: 1 }] },
    { name: 'Bass', notes: at(36, 1), regions: [{ name: 'Part', bar: 1, bars: 2 }] },
  ], tempo: 90 });
  const { logic, ask } = song, ui = logic.wires.ui!;
  const pressed: string[] = [], { menu, choose } = ui;
  ui.menu = async (path, seen) => { pressed.push(path.at(-1)!); return menu(path, seen); };
  ui.choose = async (seen, region) => { pressed.push(region.name); return choose!(seen, region); };
  return {
    ...song, ui, pressed,
    select: (place: string, track = 1, name = 'Keys') => ask('logic_select', { track, name, at: place }),
    picked: () => logic.regions.regions().filter(({ selected }) => selected).map(({ name, track }) => `${name} ${track}`),
  };
}

test('one region is selected, and what was selected before is not', async () => {
  const { logic, select, picked, pressed, hangUp } = await setUp();
  logic.regions.withTrack(logic.tracks[1]!);
  assert.equal(await select('3'), 'Selected: "Next" (3 1 1 1 to 5 1 1 1) on track 1 "Keys". No other region is.');
  assert.deepEqual(picked(), ['Next 1']);
  assert.deepEqual(pressed, ['Deselect All', 'Next']);
  assert.match(await select('1 1 1 1', 2, 'Bass'), /^Selected: "Part" \(1 1 1 1 to 3 1 1 1\) on track 2 "Bass"\./);
  assert.deepEqual(picked(), ['Part 2'], 'the one of the same name on the other track is left alone');
  await hangUp();
});

test('without exactly one region at that place, nothing is pressed, and it says what is there', async () => {
  const cases: [string, (logic: SimLogic) => void, Parameters<Awaited<ReturnType<typeof setUp>>['select']>, RegExp][] = [
    ['another beat', () => {}, ['3 2'], /^No region begins at 3 2 1 1 on track 1 "Keys"\. There: "Part" \(1 1 1 1 to 3 1 1 1\); "Next" \(3 1 1 1 to 5 1 1 1\); "End" \(5 1 1 1 to 6 1 1 1\)\. Nothing was done\.$/],
    ['two of them', (logic) => { logic.tracks[0]!.regions!.push({ name: 'Other', bar: 3, bars: 1 }); }, ['3'], /^2 regions begin at 3 1 1 1 on track 1 "Keys", and it can't be told which one is meant\. Nothing was done\.$/],
    ['another track', () => {}, ['3', 2, 'Keys'], /^Track 2 is "Bass", not "Keys"\. Nothing was done\.$/],
    ['no place', () => {}, ['3/2'], /^"3\/2" is no place in the song\. .* Nothing was done\.$/],
    ['a dialog', (logic) => { logic.front.dialog = 'Save?'; }, ['3'], /^A dialog is open in Logic, .* Nothing was done\.$/],
  ];
  for (const [what, change, asked, says] of cases) {
    const { logic, select, picked, pressed, hangUp } = await setUp();
    logic.regions.withTrack(logic.tracks[1]!);
    change(logic);
    assert.match(await select(...asked), says, what);
    assert.deepEqual([picked(), pressed], [['Part 2'], []], what);
    await hangUp();
  }
});

test('whatever isn\'t certain is unknown, because the next command may be Delete', async () => {
  const cases: [string, (song: { logic: SimLogic; ui: UiWire }) => void, RegExp][] = [
    ['it does not get selected', ({ logic }) => { logic.regions.stiff = true; }, /^Unknown: Logic was asked once to select "Next" .* and no other, and it can't be seen that it did\. It shows none as selected\.$/],
    ['another one does, too', ({ logic, ui }) => {
      const { choose } = ui;
      ui.choose = async (seen, region) => { const said = await choose!(seen, region); logic.regions.choose(logic.regions.regions(2)[0]!); return said; };
    }, /^Unknown: .* It shows as selected: "Next" \(3 1 1 1 to 5 1 1 1\) on track 1; "Part" \(1 1 1 1 to 3 1 1 1\) on track 2\.$/],
    ['no Deselect All', ({ logic }) => { logic.grey.add('Edit > Select > Deselect All'); },
      /^Unknown: "Next" .* is selected, and no other one that Logic shows\. But one that is scrolled out of sight may be, too, .* Deselect All is greyed out\. Don't cut or delete now\.$/],
    ['nobody says what is selected', ({ ui }) => { const { regions } = ui; ui.regions = async (...asked) => (await regions!(...asked)).map(({ selected: _, ...one }) => one); },
      /^Unknown: Logic was asked to select nothing, and it can't be seen that it did\. Logic doesn't say of every region whether it is selected\. Perhaps nothing is selected any more; the song is as it was\.$/],
  ];
  for (const [what, change, says] of cases) {
    const song = await setUp();
    change(song);
    assert.match(await song.select('3'), says, what);
    await song.hangUp();
  }
});

test('behind another program Logic stays there, also if the menu item is grey', async () => {
  const { logic, select, picked, hangUp } = await setUp();
  logic.behind = true;
  logic.grey.add('Edit > Select > Deselect All');
  assert.match(await select('5'), /^Unknown: "End" .* Deselect All is greyed out while Logic is in the background, and it isn't brought to the front for that\. /);
  assert.deepEqual([logic.behind, picked()], [true, ['End 1']]);
  await hangUp();
});

test('the playhead goes to a bar and a beat, and the answer is what the display shows', async () => {
  const { logic, ask, hangUp } = await setUp();
  const go = (place: string) => ask('logic_playhead', { at: place });
  assert.equal(await go('5 3 1 1'), 'The playhead is at 5 3 1 1.');
  assert.equal(logic.position, 4 * 3840 + 2 * 960);
  assert.equal(await go('5 3'), 'The playhead is at 5 3 1 1 already. Nothing was pressed.');
  assert.equal(await go('2'), 'The playhead is at 2 1 1 1.');
  assert.match(await go('5 7'), /^Unknown: the playhead was sent to 5 7 1 1 once, and Logic's display shows it at 6 3 1 1\. Perhaps that bar has fewer beats, .* Don't paste, split or record/);
  assert.match(await go('0'), /^"0" is no place in the song\./);
  await hangUp();
});

test('with a dialog open the playhead is left alone, and while Logic plays it plays on from the new place', async () => {
  const { logic, ask, hangUp } = await setUp();
  logic.front.dialog = 'Save?';
  assert.match(await ask('logic_playhead', { at: '5' }), /^A dialog is open in Logic, .* Nothing was done\.$/);
  logic.front.dialog = null;
  logic.play();
  await logic.clock.pass(500);
  assert.match(await ask('logic_playhead', { at: '5' }), /^The playhead is at 5 1 1 1\.[^]*playback stood still for \d+\.\d s\.$/);
  assert.equal(logic.state, 'playing');
  assert.ok(logic.position >= 4 * 3840 && logic.position < 6 * 3840, `it plays on at ${logic.position}`);
  await hangUp();
});

test('a place is one to four numbers from 1', () => {
  assert.deepEqual(['148', '148 3', '148 3 1 1', ' 148.3.2.120 '].map(placeFrom), [[148, 1, 1, 1], [148, 3, 1, 1], [148, 3, 1, 1], [148, 3, 2, 120]]);
  for (const wrong of ['', 'bar 3', '3 0', '-1', '1 2 3 4 5', '1.5.']) assert.throws(() => placeFrom(wrong), /is no place in the song/, wrong);
});
