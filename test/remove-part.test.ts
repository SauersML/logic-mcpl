import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mixer } from '../src/mixer.js';
import { OurTracks } from '../src/ours.js';
import { SimLogic } from '../src/sim/logic.js';
import { canRemove, removePartTool } from '../src/tools/remove-part.js';
import { atTheDesk } from './at-the-desk.js';
import { together } from './together.js';

const PART = '1-2 | C3 E3 G3 E3 |';
const OTHER = '1-3 | A2 _ A2 _ |';

/** A song with somebody's own tracks, and `parts` that we have written below the first. */
async function setUp({ parts = [PART], alike = false } = {}) {
  const song = await together('mcpl', { tracks: ['Drums', { name: 'Voice', kind: 'audio', regions: [{ name: 'Take 3', from: 1, to: 9 }] }, 'Bass'], tempo: 120 });
  const { logic, ask } = song;
  if (alike) {
    logic.addTrack = () => { // Logic names a new track after its sound, so they are all called the same
      SimLogic.prototype.addTrack.call(logic);
      logic.selected.name = 'Deluxe Classic';
    };
  }
  let presses = 0;
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = (path, seen) => {
    if (path.includes('Delete Track')) presses++;
    return menu(path, seen);
  };
  for (const part of parts) assert.match(await ask('logic_write_part', { part }), /^Played /);
  await logic.clock.pass(5000);
  song.heard();
  const names = () => logic.tracks.map(({ name, notes }) => `${name} ${notes.length}`);
  return { ...song, names, presses: () => presses, remove: (number: number, name: string) => ask('logic_remove_part', { track: number, name }) };
}

test('a part is taken back with its track, and all else stays as it was', async () => {
  const { logic, ask, remove, names, heard, hangUp } = await setUp();
  assert.deepEqual(names(), ['Drums 0', 'Inst 3 8', 'Voice 0', 'Bass 0']);
  logic.select(logic.tracks[3]!); // it works for one that isn't selected, too
  assert.equal(await remove(2, 'Inst 3'), 'Took back track 2 "Inst 3", with 8 notes in bars 1-2. Everything below it has moved up by one: "Voice" is 2 now, "Bass" is 3 now. '
    + 'If that was a mistake, the person can choose Edit > Undo in Logic, as long as nothing else has been done since.');
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  assert.equal(logic.front.dialog, null);
  await logic.clock.pass(5000);
  assert.deepEqual(heard(), []); // our own doing is no news
  assert.match(await ask('logic_session'), /3 {2}"Bass"/);
  await hangUp();
});

test('of tracks with one name the right one goes, whatever we have added since', async () => {
  for (const [number, left] of [[3, ['Drums 0', 'Deluxe Classic 6', 'Voice 0', 'Bass 0']], [2, ['Drums 0', 'Deluxe Classic 8', 'Voice 0', 'Bass 0']]] as const) {
    const { logic, ask, remove, names, hangUp } = await setUp({ parts: [PART], alike: true });
    logic.select(logic.tracks[0]!); // so the second part goes above the first
    assert.match(await ask('logic_write_part', { part: OTHER }), /new track 2 "Deluxe Classic"/);
    assert.deepEqual(names(), ['Drums 0', 'Deluxe Classic 6', 'Deluxe Classic 8', 'Voice 0', 'Bass 0']);
    assert.match(await remove(number, 'Deluxe Classic'), number === 3 ? /with 8 notes in bars 1-2/ : /with 6 notes in bars 1-3/);
    assert.deepEqual(names(), left);
    assert.match(await remove(2, 'Deluxe Classic'), /^Took back track 2/); // the other one is still known
    assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
    await hangUp();
  }
});

test('a new track without notes goes without a question', async () => {
  const { ask, remove, names, hangUp } = await setUp({ parts: [] });
  await ask('logic_add_track');
  assert.match(await remove(2, 'Inst 3'), /^Took back track 2 "Inst 3"; it was empty\./);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test('a part cut short can be taken back', async () => {
  const { logic, ask, remove, names, hangUp } = await setUp({ parts: [] });
  logic.clock.after(6000, () => logic.stop());
  assert.match(await ask('logic_write_part', { part: '1-8 | C3 E3 G3 E3 |' }), /not complete/);
  assert.match(await remove(2, 'Inst 3'), /with what was played of 32 notes\./);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test('a part is still ours after somebody has moved it, as long as its name is the only one', async () => {
  const { logic, remove, names, hangUp } = await setUp();
  logic.tracks.push(...logic.tracks.splice(1, 1));
  assert.match(await remove(4, 'Inst 3'), /^Took back track 4 "Inst 3", with 8 notes in bars 1-2\. If that/);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test('whatever may be somebody else\'s stays, and nothing is pressed', async () => {
  const BY_HAND = /Nothing was done\. If the person wants it gone, they can select it and choose Track > Delete Track in Logic\.$/;
  type Song = Awaited<ReturnType<typeof setUp>>;
  const cases: [what: string, number: number, name: string, before: (song: Song) => unknown, why: RegExp, alike?: true][] = [
    ['a track that was there before', 3, 'Voice', () => {}, /^Track 3 "Voice" stays\. This server hasn't made it since it started\. Nothing was done\. If the person/],
    ['another number', 3, 'Inst 3', () => {}, /^Track 3 is "Voice", not "Inst 3"\. Nothing was done\.$/],
    ['no such number', 9, 'Inst 3', () => {}, /^No track 9 has been seen\. Nothing was done\.$/],
    ['another name', 2, 'Hook', ({ logic }) => { logic.tracks[1]!.name = 'Hook'; }, /stays\. This server hasn't made it/],
    ['another name for a while', 2, 'Inst 3', async ({ logic, ask }) => {
      logic.tracks[1]!.name = 'Hook';
      await ask('logic_session');
      logic.tracks[1]!.name = 'Inst 3';
    }, /You may have made it, but since then it was renamed or taken away/],
    ['a region more', 2, 'Inst 3', ({ logic }) => logic.tracks[1]!.regions.push({ name: 'Inst 3', from: 5, to: 7 }), /Somebody has worked on it: there are 2 regions on it now, and you left 1 region\./],
    ['a region less', 2, 'Inst 3', ({ logic }) => logic.tracks[1]!.regions.pop(), /Somebody has worked on it: there is nothing on it now, and you left 1 region\./],
    ['a region that grew', 2, 'Inst 3', ({ logic }) => { logic.tracks[1]!.regions[0]!.to = 9; }, /Somebody has worked on it: what is on it has another name or place now/],
    ['a take of theirs', 2, 'Inst 3', async ({ logic }) => {
      logic.record();
      await logic.clock.pass(5000);
      logic.stop();
      await logic.clock.pass(2000);
    }, /You may have made it, but somebody has recorded since then, perhaps onto it/],
    ['a take that we started for them', 2, 'Inst 3', async ({ logic, ask }) => {
      await ask('logic_transport', { action: 'record' });
      await logic.clock.pass(5000);
      await ask('logic_transport', { action: 'stop', endTake: true });
      await logic.clock.pass(2000);
    }, /somebody has recorded since then/],
    ['another project in between', 2, 'Inst 3', async ({ logic, ask }) => {
      logic.front.project = '/Songs/Other.logicx';
      await ask('logic_session');
      logic.front.project = null;
    }, /You may have made it, but another project was in front since then/],
    ['twins that somebody has moved', 3, 'Deluxe Classic', ({ logic }) => { logic.tracks.unshift(...logic.tracks.splice(2, 1)); }, /more than one has this name/, true],
  ];
  for (const [what, number, name, before, why, alike] of cases) {
    const song = await setUp(alike ? { parts: [PART, OTHER], alike } : {});
    await before(song);
    const names = song.names();
    const answer = await song.remove(number, name);
    assert.match(answer, why, what);
    assert.match(answer, /Nothing was done\./, what);
    if (/ stays\. (You|This|Some)/.test(answer)) assert.match(answer, BY_HAND, what);
    assert.deepEqual([song.presses(), song.names()], [0, names], what);
    await song.hangUp();
  }
});

test('nothing is pressed while Logic runs, or a person types or is asked something', async () => {
  const cases: [string, (logic: SimLogic) => void, RegExp][] = [
    ['playing', (logic) => logic.play(), /Logic is running; stop it first\. Nothing was done\.$/],
    ['typing', (logic) => { logic.front.typing = true; }, /Someone is typing in Logic\. Nothing was done\.$/],
    ['a dialog', (logic) => { logic.front.dialog = 'Save the changes?'; }, /A dialog is open in Logic: "Save the changes\?"\. Nothing was done\.$/],
    ['half a list', (logic) => { logic.typingAfter = 1; }, /couldn't be read to its end\. Nothing was done\.$/],
  ];
  for (const [what, before, why] of cases) {
    const { logic, remove, names, presses, hangUp } = await setUp();
    before(logic);
    await logic.clock.pass(1000);
    assert.match(await remove(2, 'Inst 3'), why, what);
    assert.deepEqual([presses(), names().length], [0, 4], what);
    await hangUp();
  }
});

test('only the one question that we know is answered with yes', async () => {
  const automation = await setUp();
  automation.logic.deleteTrack = () => automation.logic.openDialog('Automation data exists for that track.\nDo you want to delete the automation data too?', ['Delete', 'Cancel'], 'Caution', (button) => {
    assert.equal(button, 'Cancel');
  });
  assert.match(await automation.remove(2, 'Inst 3'), /^Track 2 "Inst 3": Logic asked: "Automation data exists for that track\. Do you want to delete the automation data too\?"\. We answered "Cancel", because .*somebody has worked on it\. The track is still there\. Ask the person\.$/);
  assert.equal(automation.logic.front.dialog, null);
  assert.equal(automation.names().length, 4);
  assert.match(await automation.remove(2, 'Inst 3'), /Logic was asked once before to delete it/);
  assert.equal(automation.presses(), 1);
  await automation.hangUp();

  const strange = await setUp();
  strange.logic.deleteTrack = () => strange.logic.openDialog('This track is haunted.', ['Boo']);
  assert.match(await strange.remove(2, 'Inst 3'), /^Track 2 "Inst 3": Logic asks: "This track is haunted\."\. We left that open, because it has no button "Cancel"\. Nothing else works in Logic until the person has answered it\./);
  assert.equal(strange.logic.front.dialog, 'This track is haunted.');
  await strange.hangUp();

  const empty = await setUp({ parts: [] }); // we left nothing on it, and Logic says that there is something
  await empty.ask('logic_add_track');
  const { regions } = empty.logic.wires.ui!;
  empty.logic.tracks[1]!.regions.push({ name: 'Hidden', from: 1, to: 2 });
  empty.logic.wires.ui!.regions = async (seen, number) => (await regions!(seen, number)).filter(({ name }) => name !== 'Hidden');
  assert.match(await empty.remove(2, 'Inst 3'), /We answered "Cancel", because .*somebody has worked on it\./);
  assert.equal(empty.names().length, 4);
  await empty.hangUp();
});

test('a track of theirs that looks just like ours is never taken for it', async () => {
  const { logic, ask, remove, names, presses, hangUp } = await setUp({ parts: [], alike: true });
  const theirs = logic.tracks[2]!;
  theirs.name = 'Deluxe Classic';
  assert.match(await ask('logic_write_part', { part: PART }), /new track 2 "Deluxe Classic"/);
  await logic.clock.pass(5000);
  const mine = logic.tracks[1]!;
  const swap = () => { [logic.tracks[1], logic.tracks[3]] = [logic.tracks[3]!, logic.tracks[1]!]; };

  theirs.regions.push(...mine.regions.map((one) => ({ ...one })));
  swap(); // the list of names reads as before
  assert.match(await remove(2, 'Deluxe Classic'), /You may have made it, but track 4, which you haven't made, looks just the same, and somebody may have swapped the two\. Nothing was done\./);
  assert.deepEqual([presses(), names()], [0, ['Drums 0', 'Deluxe Classic 0', 'Voice 0', 'Deluxe Classic 8']]);

  swap();
  theirs.regions[0]!.to = 9; // now they can be told apart, if both can be seen
  const ui = logic.wires.ui!;
  const { regions } = ui;
  ui.regions = async (seen, number) => (number === 4 ? Promise.reject(new Error('no row for track 4')) : regions!(seen, number));
  assert.match(await remove(2, 'Deluxe Classic'), /track 4, which you haven't made, has the same name, and what is on it can't be seen, and somebody may/);
  assert.equal(presses(), 0);
  ui.regions = regions;
  assert.match(await remove(2, 'Deluxe Classic'), /^Took back track 2 "Deluxe Classic", with 8 notes/);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Deluxe Classic 0']);
  await hangUp();
});

test('a window that asks nothing is left alone', async () => {
  for (const ends of [true, false]) {
    const { logic, remove, names, hangUp } = await setUp();
    const pressed: string[] = [];
    logic.deleteTrack = () => {
      logic.openDialog("Saving 'Night Bus'", ['Cancel'], 'Message', (button) => pressed.push(button));
      if (ends) {
        logic.clock.after(600, () => {
          logic.closeDialog();
          SimLogic.prototype.deleteTrack.call(logic);
        });
      }
    };
    assert.match(await remove(2, 'Inst 3'), ends ? /^Took back track 2 "Inst 3", with 8 notes/
      : /Unknown: Delete Track was chosen once, but Logic shows "Saving 'Night Bus'", which asks nothing, so we left it alone\. The track may still go\./);
    assert.deepEqual([pressed, names().length, logic.front.dialog], [[], ends ? 3 : 4, ends ? null : "Saving 'Night Bus'"]);
    await hangUp();
  }
});

test('if Logic asks about another track than ours, it is no', async () => {
  const theirs = await setUp();
  theirs.logic.deleteTrack = () => {
    theirs.logic.select(theirs.logic.tracks[2]!); // a person clicks right after our press, and the same question comes up for "Voice"
    SimLogic.prototype.deleteTrack.call(theirs.logic);
  };
  assert.match(await theirs.remove(2, 'Inst 3'), /We answered "Cancel", because it doesn't say which track it means, and by then track 3 "Voice" was selected\. The track is still there\./);
  assert.deepEqual([theirs.names().length, theirs.logic.front.dialog], [4, null]);
  await theirs.hangUp();

  const blind = await setUp();
  const { tracks } = blind.logic.wires.ui!;
  blind.logic.wires.ui!.tracks = async (seen) => {
    if (seen.dialog) throw new Error('A dialog is open in Logic');
    return tracks(seen);
  };
  assert.match(await blind.remove(2, 'Inst 3'), /We answered "Cancel", because .* can't be seen while it is open: A dialog is open in Logic\. The track is still there\./);
  assert.equal(blind.names().length, 4);
  await blind.hangUp();
});

test('a track whose row is out of sight stays', async () => {
  const { logic, remove, names, presses, hangUp } = await setUp();
  const { regions } = logic.wires.ui!;
  logic.wires.ui!.regions = async (seen, number) => {
    if (number === 2) throw new Error('the tracks area shows no row for track 2');
    return regions!(seen, number);
  };
  assert.match(await remove(2, 'Inst 3'), /the tracks area shows no row for track 2\. Nothing was done\./);
  assert.deepEqual([presses(), names().length], [0, 4]);
  await hangUp();
});

test('what somebody does while we select the track counts too', async () => {
  const { logic, remove, names, presses, hangUp } = await setUp();
  logic.select(logic.tracks[3]!);
  await logic.clock.pass(3000);
  const { select } = logic;
  logic.select = (track) => {
    select.call(logic, track);
    logic.tracks[1]!.regions.push({ name: 'Inst 3', from: 5, to: 7 });
  };
  assert.match(await remove(2, 'Inst 3'), /Somebody has worked on it: .*\. Nothing was deleted, but another track may be selected now than before\. If the person/);
  assert.deepEqual([presses(), names().length], [0, 4]);
  await hangUp();
});

test('who cancels before Logic has asked gets no yes', async () => {
  const logic = new SimLogic({ tracks: ['Drums', { name: 'Hook', regions: [{ name: 'Hook', from: 1, to: 3 }] }] });
  const { desk } = atTheDesk(logic);
  logic.select(logic.tracks[1]!);
  await logic.clock.pass(3000);
  const ours = new OurTracks();
  const { ui } = logic.wires;
  if (!canRemove(ui)) return assert.fail('the simulator has all it takes');
  const front = await ui.front();
  ours.saw(await ui.tracks(front), true, { added: 2 });
  ours.wrote(2, '8 notes in bars 1-2', await ui.regions!(front, 2));
  const cancel = new AbortController();
  const { deleteTrack } = logic;
  logic.deleteTrack = () => {
    deleteTrack.call(logic);
    cancel.abort();
  };
  const tool = removePartTool(ui, logic.clock, desk, {} as Mixer, ours, (_, list, byUs, did) => ours.saw(list, byUs, did));
  await assert.rejects(logic.clock.finish(Promise.resolve(tool.run({ track: 2, name: 'Hook' }, cancel.signal))), /^Error: Track 2 "Hook": Cancelled\. The track is still there\.$/);
  assert.deepEqual([logic.tracks.length, logic.front.dialog], [2, null]);
});

test('what came of the press is told as it is', async () => {
  const slow = await setUp();
  slow.logic.deleteTrack = () => {};
  assert.match(await slow.remove(2, 'Inst 3'), /^Track 2 "Inst 3": Unknown: Delete Track was chosen once, but the track is still in the list\. The track may still go\. /);
  assert.match(await slow.remove(2, 'Inst 3'), /Logic was asked once before to delete it.*Nothing was done\./);
  assert.equal(slow.presses(), 1);
  await slow.hangUp();

  const quick = await setUp();
  quick.logic.deleteTrack = () => {
    quick.logic.select(quick.logic.tracks[0]!); // the person clicks at that very moment
    SimLogic.prototype.deleteTrack.call(quick.logic);
  };
  assert.match(await quick.remove(2, 'Inst 3'), /^Track 2 "Inst 3" was meant to go, but track 1 "Drums" went: .*Tell the person right away: Edit > Undo in Logic brings it back\.$/);
  await quick.hangUp();

  const busy = await setUp();
  busy.logic.deleteTrack = () => {
    SimLogic.prototype.deleteTrack.call(busy.logic);
    busy.logic.tracks.at(-1)!.name = 'Sub Bass';
  };
  assert.match(await busy.remove(2, 'Inst 3'), /Unknown: Delete Track was chosen once and Logic's question answered with "Delete", but the track list has changed in another way/);
  await busy.hangUp();
});

test('it is only offered where regions can be seen and questions answered', async () => {
  const { ui } = new SimLogic().wires;
  assert.equal(canRemove(ui), true);
  assert.equal(canRemove({ ...ui!, regions: undefined }), false);
  assert.equal(canRemove({ ...ui!, dialog: undefined }), false);
  assert.equal(canRemove(undefined), false);
});
