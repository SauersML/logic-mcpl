/**
 * logic_region in the open song. An agent and a person are at the same simulated Logic, whose Edit > Move is a guess: nobody has
 * chosen it in the real one from here.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OurTracks } from '../src/ours.js';
import type { SimLogic } from '../src/sim/logic.js';
import type { Region, UiWire } from '../src/wires.js';
import { together } from './together.js';

const BAR = 3840;
const notes = (pitch: number, ...bars: number[]) => bars.map((bar) => ({ at: (bar - 1) * BAR, length: 480, pitch, velocity: 90 }));

/** The person has the last track selected, with the region on it, and the playhead at bar 3. */
async function studio() {
  const song = await together('mcp', { tempo: 120, tracks: [
    { name: 'Keys', notes: notes(60, 1, 2, 5), regions: [{ name: 'Verse', bar: 1, bars: 2 }, { name: 'Chorus', bar: 5, bars: 4 }] },
    { name: 'Bass', notes: notes(36, 1), regions: [{ name: 'Low', bar: 1, bars: 2 }] },
    { name: 'Choir', notes: notes(72, 7), regions: [{ name: 'Ah', bar: 7, bars: 1 }] },
  ] }, undefined, (one) => { one.wires.ui!.toPlayhead = (seen) => one.toPlayhead(seen); }); // it has to be there when the tools are made
  const { logic } = song, ui = logic.wires.ui!, { menu } = ui, chosen: string[] = [];
  ui.menu = (path, seen) => { chosen.push(path.at(-1)!); return menu(path, seen); };
  ui.toPlayhead = (seen) => { chosen.push('To Playhead'); return logic.toPlayhead(seen); };
  ui.toFocused = (seen) => { chosen.push('To Focused Track'); return logic.toFocused(seen); };
  logic.select(logic.tracks[2]!);
  logic.locate(2 * BAR);
  await logic.clock.pass(5000);
  const lie = () => logic.regions.regions().map(({ name, start, end, track }) => `${track} ${name}: ${start} to ${end}`).sort();
  const sound = () => logic.tracks.map((track) => track.notes.map(({ at }) => at / BAR + 1).sort((one, other) => one - other).join(' '));
  const theirs = () => [logic.selected.name, logic.regions.regions().filter(({ selected }) => selected).map(({ name }) => name).join(), logic.position / BAR + 1];
  return { ...song, ui, chosen, lie, sound, theirs, move: (args: object) => song.ask('logic_region', args) };
}
const WAS = ['1 Chorus: 5 bars to 9 bars', '1 Verse: 1 bar to 3 bars', '2 Low: 1 bar to 3 bars', '3 Ah: 7 bars to 8 bars'];
const THEIRS = ['Choir', 'Ah', 3];

test('a region goes to another bar with its notes, and the person has everything as before', async () => {
  const { move, lie, sound, theirs, chosen, hangUp } = await studio();
  assert.equal(await move({ name: 'Keys', region: '1', to: '9' }),
    'The region "Verse" lies on track 1 "Keys" from 9 to 11 now. Before, it lay on track 1 "Keys" from 1 to 3. Edit > Undo in Logic takes it back.');
  assert.deepEqual([lie(), sound()], [['1 Chorus: 5 bars to 9 bars', '1 Verse: 9 bars to 11 bars', ...WAS.slice(2)], ['5 9 10', '1', '7']]);
  assert.deepEqual([theirs(), chosen], [THEIRS, ['To Playhead']]);
  await hangUp();
});

test('onto another track it goes while the person plays, and playback runs on', async () => {
  const { move, lie, sound, logic, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(1000);
  let stood = 0;
  for (let i = 1; i < 400; i++) logic.clock.after(i * 50, () => { if (logic.state !== 'playing') stood++; });
  assert.match(await move({ name: 'Keys', region: '5', toName: 'Bass' }),
    /^The region "Chorus" lies on track 2 "Bass" from 5 to 9 now\. Before, it lay on track 1 "Keys" from 5 to 9\. Edit > Undo in Logic takes it back\.\nThe person was playing: their selected track was another one for \d+\.\d s\.$/);
  assert.deepEqual([lie(), sound()], [['1 Verse: 1 bar to 3 bars', '2 Chorus: 5 bars to 9 bars', ...WAS.slice(2)], ['1 2', '1 5', '7']]);
  assert.deepEqual([stood, logic.state, logic.selected.name], [0, 'playing', 'Choir']);
  await hangUp();
});

test('to another bar while the person plays: playback stands still for it, and goes on', async () => {
  const { move, lie, logic, hangUp } = await studio();
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await move({ name: 'Keys', region: '5', to: '9' }), /^The region "Chorus" lies on track 1 "Keys" from 9 to 13 now\. [^]*\nThe person was playing: playback stood still for \d+\.\d s\.$/);
  assert.deepEqual([lie()[0], logic.state], ['1 Chorus: 9 bars to 13 bars', 'playing']);
  await hangUp();
});

test('both at once are two steps for Undo, and what it overlaps with is said', async () => {
  const { move, lie, theirs, chosen, hangUp } = await studio();
  assert.equal(await move({ track: 1, name: 'Keys', region: '5', to: '2 3', toName: 'Bass', toTrack: 2 }),
    'The region "Chorus" lies on track 2 "Bass" from 2 3 to 6 3 now. Before, it lay on track 1 "Keys" from 5 to 9. It overlaps there with "Low" (from 1 to 3). Edit > Undo in Logic takes it back, in two steps.');
  assert.deepEqual([lie()[1], theirs(), chosen], ['2 Chorus: 2 bars 3 beats to 6 bars 3 beats', THEIRS, ['To Focused Track', 'To Playhead']]);
  await hangUp();
});

test('who has the region selected that is moved, has it selected where it lies then', async () => {
  for (const names of [['Verse'], ['Verse', 'Chorus'], ['Chorus']]) for (const [args, on] of [[{ to: '9' }, '1'], [{ toName: 'Bass' }, '2']] as const) {
    const { move, lie, logic, hangUp } = await studio();
    logic.select(logic.tracks[0]!);
    logic.regions.repick(logic.regions.regions().filter(({ name }) => names.includes(name)));
    await logic.clock.pass(1000);
    assert.match(await move({ name: 'Keys', region: '1', ...args }), /^The region "Verse" lies on /);
    const now = logic.regions.regions().filter(({ selected }) => selected).map(({ name }) => name);
    assert.deepEqual([now.sort(), logic.selected.name, lie().some((one) => one.startsWith(`${on} Verse`))], [[...names].sort(), 'Keys', true], `${names} ${on}`);
    await hangUp();
  }
});

test('what can\'t be done says why, and nothing is touched', async () => {
  const { move, lie, theirs, chosen, logic, ui, hangUp } = await studio();
  const no = async (args: object, why: RegExp) => {
    const said = await move(args);
    assert.match(said, why);
    assert.match(said, / Nothing was done\.$/);
  };
  await no({ name: 'Keys', region: '1' }, /^Give at least one of to and toName\./);
  await no({ name: 'Keys', region: '1', toTrack: 2 }, /^toTrack needs toName, too, as a check\./);
  await no({ name: 'Keys', region: '1', to: '9', end: '12' }, /^In the open song a region can't be made shorter or longer from here yet: leave end out\./);
  await no({ name: 'Keys', region: '1', to: '1' }, /^The region "Verse" lies there already, on track 1 "Keys" from 1 to 3\./);
  await no({ name: 'Keys', region: '2', to: '9' }, /^No region begins at 2 1 1 1 on track 1 "Keys"\./);
  await no({ name: 'Keys', region: '1', to: 'the end' }, /^"the end" is no place in the song\./);
  await no({ name: 'Organ', region: '1', to: '9' }, /Organ/);
  logic.pane('Editors', true);
  await no({ name: 'Keys', region: '1', to: '9' }, /^An editor is open below the tracks, such as the Piano Roll\. Edit > Move could move what is selected in it\. Close it first\./);
  logic.pane('Editors', false);
  logic.drag = 'Shuffle L';
  await no({ name: 'Keys', region: '1', to: '9' }, /^The Drag mode above the tracks is "Shuffle L", /);
  logic.drag = 'Overlap';
  delete ui.toFocused;
  await no({ name: 'Keys', region: '1', toName: 'Bass' }, /^No region of the open song can be laid on another track from here yet\./);
  assert.deepEqual([lie(), theirs(), chosen], [WAS, THEIRS, []]);
  await hangUp();
});

test('if a step fails, the answer says where the region is, and nothing is tried twice', async () => {
  const cases: [string, (logic: SimLogic, ui: UiWire) => void, RegExp, boolean][] = [
    ['greyed out', (_, ui) => { ui.toPlayhead = async () => { throw new Error('The menu item Edit > Move > To Playhead is greyed out. Nothing was pressed.'); }; },
      /^The menu item Edit > Move > To Playhead is greyed out\. The region is where it was\.$/, false],
    ['can\'t be selected', (logic) => { logic.regions.stiff = true; }, /^Logic was asked to select it and no other region, and it can't be seen that it did\. The region is where it was\./, false],
    ['no change', (_, ui) => { ui.toPlayhead = async () => 'unknown'; },
      /^Logic shows no change\. Unknown: Edit > Move > To Playhead was chosen once for it, and it can't be seen what came of it\. Look before you try again\. Edit > Undo in Logic takes it back\.$/, false],
    ['somewhere else', (logic, ui) => { ui.toPlayhead = (seen) => { logic.locate(10 * BAR); return logic.toPlayhead(seen); }; },
      /^The region "Verse" lies on track 1 from 11 to 13 now, and that isn't where it should\. Edit > Undo in Logic takes it back\./, true],
  ];
  for (const [what, spoil, why, moved] of cases) {
    const { move, lie, logic, ui, hangUp } = await studio();
    spoil(logic, ui);
    assert.match(await move({ name: 'Keys', region: '1', to: '9' }), why, what);
    if (!moved) assert.deepEqual(lie(), WAS, what);
    await hangUp();
  }
});

test('in a take it isn\'t moved to another bar, and the take runs on', async () => {
  const { move, lie, logic, hangUp } = await studio();
  logic.record();
  await logic.clock.pass(1000);
  assert.match(await move({ name: 'Keys', region: '1', to: '9' }), /^A take is running, and this needs the playhead\./);
  assert.deepEqual([logic.state, lie()], ['recording', WAS]);
  await hangUp();
});

test('a region of somebody else\'s on a track that we made keeps us from taking that track away', () => {
  const tracks = new OurTracks(), list = (...names: string[]) => ({ tracks: names.map((name, i) => ({ number: i + 1, name })), all: true });
  const part = (name: string, track: number, bar: number): Region => ({ name, track, start: `${bar} bars`, end: `${bar + 2} bars` });
  tracks.saw(list('Keys'));
  tracks.saw(list('Keys', 'New'), true, { added: 2 });
  tracks.saw(list('Keys', 'New', 'Next'), true, { added: 3 });
  tracks.laid(2, part('New', 2, 5), 'a part in bars 5-6');
  tracks.moved(2, part('New', 2, 5), 3, part('New', 3, 9)); // ours, onto another one of ours
  assert.deepEqual([tracks.find({ number: 2, name: 'New' }).regions, tracks.find({ number: 3, name: 'Next' }).regions], [[], [part('New', 3, 9)]]);
  tracks.moved(1, part('Verse', 1, 3), 2, part('Verse', 2, 3));
  assert.throws(() => tracks.find({ number: 2, name: 'New' }), /^Error: You may have made it, but a region on it isn't from you$/);
});
