import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mixer } from '../src/mixer.js';
import { OurTracks } from '../src/ours.js';
import { SimLogic } from '../src/sim/logic.js';
import { canRemove, removeTrackTool } from '../src/tools/remove-track.js';
import { atTheDesk } from './at-the-desk.js';
import { together } from './together.js';

const PART = '1-2 | C3 E3 G3 E3 |';
const OTHER = '1-3 | A2 _ A2 _ |';
const UNDO = 'If that was a mistake, Edit > Undo in Logic brings it back, as long as nothing else has been done since.';
type Song = Awaited<ReturnType<typeof setUp>>;

function handle(song: Awaited<ReturnType<typeof together>>) {
  const { logic, ask } = song;
  let presses = 0;
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = (path, seen) => {
    if (path.includes('Delete Track')) presses++;
    return menu(path, seen);
  };
  return {
    ...song,
    names: () => logic.tracks.map(({ name, notes }) => `${name} ${notes.length}`),
    /** How often Delete Track was pressed since the last time this was asked. */
    presses: () => [presses, presses = 0][0],
    remove: (number: number, name: string) => ask('logic_remove_track', { track: number, name }),
  };
}

/** A song with somebody's own tracks, and `parts` that we have written below the first. `live`: no window for files can be used, so they were played. */
async function setUp({ parts = [PART], alike = false, live = false } = {}) {
  const song = handle(await together('mcpl', { tracks: ['Drums', { name: 'Voice', kind: 'audio', regions: [{ name: 'Take 3', bar: 1, bars: 8 }] }, 'Bass'], tempo: 120, files: !live }));
  const { logic, ask } = song;
  if (alike) {
    logic.addTrack = (kind) => { // Logic names a new track after its sound, so they are all called the same
      SimLogic.prototype.addTrack.call(logic, kind);
      logic.selected.name = 'Deluxe Classic';
    };
  }
  for (const part of parts) assert.match(await ask('logic_write_part', { part }), live ? /^Played / : /^\d+ notes are on track [23] /);
  await logic.clock.pass(5000);
  song.heard();
  song.presses(); // the track that Logic brings the notes in on goes, too
  return song;
}

test('a part is taken back with its track, and all else stays as it was', async () => {
  const { logic, ask, remove, names, heard, hangUp } = await setUp();
  assert.deepEqual(names(), ['Drums 0', 'Inst 3 8', 'Voice 0', 'Bass 0']);
  logic.select(logic.tracks[3]!); // it works for one that isn't selected, too
  assert.equal(await remove(2, 'Inst 3'), `Took back track 2 "Inst 3", with a part in bars 1-2. Everything below it has moved up by one: "Voice" is 2 now, "Bass" is 3 now. ${UNDO}`);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  assert.equal(logic.front.dialog, null);
  await logic.clock.pass(5000);
  assert.deepEqual(heard(), []); // our own doing is no news
  assert.match(await ask('logic_session'), /3 {2}"Bass"/);
  await hangUp();
});

test('of tracks with one name the right one goes, whatever we have added since', async () => {
  for (const [number, left] of [[3, ['Drums 0', 'Deluxe Classic 6', 'Voice 0', 'Bass 0']], [2, ['Drums 0', 'Deluxe Classic 8', 'Voice 0', 'Bass 0']]] as const) {
    const { ask, remove, names, hangUp } = await setUp({ alike: true });
    await ask('logic_set_track', { track: 1, name: 'Drums', select: true }); // so the second part goes above the first
    assert.match(await ask('logic_write_part', { part: OTHER }), /on track 2 "Deluxe Classic"/);
    assert.deepEqual(names(), ['Drums 0', 'Deluxe Classic 6', 'Deluxe Classic 8', 'Voice 0', 'Bass 0']);
    assert.match(await remove(number, 'Deluxe Classic'), number === 3 ? /with a part in bars 1-2\./ : /with a part in bars 1-3\./);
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

test('several parts on one track of ours go together, in whatever order they came', async () => {
  const { ask, remove, names, hangUp } = await setUp({ parts: ['5-6 | C3 E3 G3 E3 |'] });
  assert.match(await ask('logic_write_part', { part: PART, track: 2, name: 'Inst 3' }), /^8 notes are on track 2/);
  assert.match(await remove(2, 'Inst 3'), /^Took back track 2 "Inst 3", with a part in bars 5-6 and a part in bars 1-2\./);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test('a part that was played live goes the same way, also one that was cut short', async () => {
  const whole = await setUp({ live: true });
  assert.match(await whole.remove(2, 'Inst 3'), /^Took back track 2 "Inst 3", with 8 notes in bars 1-2\./);
  assert.deepEqual(whole.names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await whole.hangUp();

  const { logic, ask, remove, names, hangUp } = await setUp({ parts: [], live: true });
  logic.clock.after(6000, () => logic.stop());
  assert.match(await ask('logic_write_part', { part: '1-8 | C3 E3 G3 E3 |' }), /not complete/);
  assert.match(await remove(2, 'Inst 3'), /with what was played of 32 notes\./);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test('a track is still ours after we have renamed it, and after somebody has moved it, as long as its name is the only one', async () => {
  const { logic, ask, remove, names, hangUp } = await setUp();
  await ask('logic_set_track', { track: 2, name: 'Inst 3', newName: 'Melody' });
  logic.tracks.push(...logic.tracks.splice(1, 1));
  assert.match(await remove(4, 'Melody'), /^Took back track 4 "Melody", with a part in bars 1-2\. If that/);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

test("another track that goes through logic_do doesn't put ours in its place", async () => {
  const { logic, ask, remove, names, hangUp } = await setUp();
  logic.select(logic.tracks[0]!);
  await logic.clock.pass(3000);
  await ask('logic_session');
  const yes = JSON.parse(/yes: (".*")\. Nothing/.exec(await ask('logic_do', { command: 'Delete Track' }))![1]!) as string;
  assert.match(await ask('logic_do', { command: 'Delete Track', yes }), /No longer in the track list: "Drums"/);
  assert.deepEqual(names(), ['Inst 3 8', 'Voice 0', 'Bass 0']);
  assert.match(await remove(2, 'Voice'), /^Track 2 "Voice" stays\. This server hasn't made it/);
  assert.match(await remove(1, 'Inst 3'), /^Took back track 1 "Inst 3"/);
  await hangUp();
});

test('what is left of a part that never got to its track can be cleared away', async () => {
  const { logic, ask, remove, names, hangUp } = await setUp({ parts: [] });
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = (path, seen) => (path.includes('Cut') ? Promise.reject(new Error('Edit > Cut is greyed out')) : menu(path, seen));
  assert.match(await ask('logic_write_part', { part: PART, track: 3, name: 'Bass' }), /on a new track, 4 "GM Device 1", where they are silent\.$/);
  logic.wires.ui!.menu = menu;
  assert.match(await remove(4, 'GM Device 1'), /^Took back track 4 "GM Device 1", with a part for bars 1-2\. If that/);
  assert.deepEqual(names(), ['Drums 0', 'Voice 0', 'Bass 0']);
  await hangUp();
});

/** A new song of ours, as Logic makes it: with one track that nobody wanted. */
async function newSong(more: string[] = [PART]) {
  const song = handle(await together('mcpl', {}));
  song.logic.songs.show(undefined, null, '');
  await song.logic.clock.pass(1000);
  assert.match(await song.ask('logic_new_song', { name: 'Dawn', tempo: 88 }), /Logic has put "GM Device 1" into it, .* Once there is another track, logic_remove_track takes that one away\./);
  for (const part of more) assert.match(await song.ask('logic_write_part', { part }), /on track \d "Inst 1"/);
  await song.logic.clock.pass(5000);
  song.presses();
  return song;
}

test('the empty track that Logic puts into a new song goes, once there is another', async () => {
  const { ask, remove, names, presses, hangUp } = await newSong([]);
  assert.equal(await remove(1, 'GM Device 1'), 'Track 1 "GM Device 1" stays. It is the only track, and Logic wants a song to have one. Once there is another, it can go. Nothing was done.');
  assert.equal(presses(), 0);
  await ask('logic_write_part', { part: PART });
  assert.equal(await remove(1, 'GM Device 1'), `Took back track 1 "GM Device 1", with the one silent note that came with your new song. Everything below it has moved up by one: "Inst 1" is 1 now. ${UNDO}`);
  assert.deepEqual(names(), ['Inst 1 8']);
  assert.match(await ask('logic_session'), /1 {2}"Inst 1"/);
  await hangUp();
});

test('once the empty first track is gone, a new part still goes below the last one', async () => {
  const { logic, ask, remove, hangUp } = await newSong([]);
  for (const name of ['Kick', 'Hat']) assert.match(await ask('logic_write_part', { part: PART, name }), /^8 notes/);
  assert.match(await remove(1, 'GM Device 1'), /^Took back track 1 /);
  assert.match(await ask('logic_write_part', { part: PART, name: 'Bass' }), /^8 notes are on track 3 "Bass"/);
  assert.deepEqual(logic.tracks.map(({ name }) => name), ['Kick', 'Hat', 'Bass']);
  await hangUp();
});

test('that track stays as soon as anything about it is different from how it came', async () => {
  const cases: [what: string, name: string, before: (song: Song) => unknown, why: RegExp][] = [
    ['another name, by us', 'Choir', ({ ask }) => ask('logic_set_track', { track: 1, name: 'GM Device 1', newName: 'Choir' }), /It came with your new song, but it has another name now than the one Logic gave it, so it is in use\. Nothing was done\. If the person/],
    ['another name, by them', 'Choir', ({ logic }) => { logic.tracks[0]!.name = 'Choir'; }, /stays\. This server hasn't made it since it started\./],
    ['a part of ours on it', 'GM Device 1', ({ ask }) => ask('logic_write_part', { part: '5-6 | C3 E3 G3 E3 |', track: 1, name: 'GM Device 1' }), /It came with your new song, but you have written onto it since then\. Nothing was done\./],
    ['a region of theirs on it', 'GM Device 1', ({ logic }) => { logic.audio.push({ name: 'Take 1', bar: 5, bars: 4, on: logic.tracks[0]! }); }, /Somebody has worked on it: there are 2 regions on it now, and you left 1 region\./],
    ['its region is longer', 'GM Device 1', ({ logic }) => { logic.audio[0]!.bars = 4; }, /Somebody has worked on it: what is on it has another name or place now/],
    ['a take', 'GM Device 1', async ({ logic }) => {
      logic.record();
      await logic.clock.pass(5000);
      logic.stop();
      await logic.clock.pass(2000);
    }, /It came with your new song, but somebody has recorded since then/],
    ['another song in between', 'GM Device 1', async ({ logic, ask }) => {
      const { project } = logic.front;
      logic.front.project = '/Songs/Other.logicx';
      await ask('logic_session');
      logic.front.project = project;
      await ask('logic_session'); // or the call would be for the other one
    }, /You may have made it, but another project was in front since then/],
  ];
  for (const [what, name, before, why] of cases) {
    const song = await newSong();
    await before(song);
    song.presses();
    const names = song.names();
    assert.match(await song.remove(1, name), why, what);
    assert.deepEqual([song.presses(), song.names()], [0, names], what);
    await song.hangUp();
  }
});

test("what lies on the first track of a new song isn't what we know: then it isn't ours to take", async () => {
  const song = handle(await together('mcpl', {}, undefined, (logic) => {
    const { regions } = logic.wires.ui!;
    logic.wires.ui!.regions = async (seen, number) => (await regions!(seen, number)).map((one) => ({ ...one, name: 'Strings' }));
  }));
  song.logic.songs.show(undefined, null, '');
  await song.logic.clock.pass(1000);
  assert.match(await song.ask('logic_new_song', { name: 'Dawn' }), /The person can delete that track once there are others\./);
  await song.ask('logic_add_track');
  assert.match(await song.remove(1, 'GM Device 1'), /it came with your new song, and what lies on it isn't the one silent note that we know\. Nothing was done\./);
  assert.deepEqual([song.presses(), song.names().length], [0, 2]);
  await song.hangUp();
});

test('whatever may be somebody else\'s stays, and nothing is pressed', async () => {
  const BY_HAND = /Nothing was done\. If the person wants it gone, logic_do can choose Track > Delete Track for them\.$/;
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
    ['a region more', 2, 'Inst 3', ({ logic }) => logic.scores.push({ ...logic.scores[0]!, bar: 5 }), /Somebody has worked on it: there are 2 regions on it now, and you left 1 region\./],
    ['a region less', 2, 'Inst 3', ({ logic }) => { logic.scores = []; logic.tracks[1]!.notes = []; }, /Somebody has worked on it: there is nothing on it now, and you left 1 region\./],
    ['a region that grew', 2, 'Inst 3', ({ logic }) => { logic.scores[0]!.bars = 8; }, /Somebody has worked on it: what is on it has another name or place now/],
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
      await ask('logic_session'); // or the call would be for the other one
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

test('while the person plays our track goes all the same, and they play on', async () => {
  const { logic, remove, names, presses, hangUp } = await setUp(), { name } = logic.selected;
  logic.play();
  await logic.clock.pass(1000);
  assert.match(await remove(2, 'Inst 3'), /^Took back track 2 "Inst 3"/);
  assert.deepEqual([presses(), names(), logic.state], [1, ['Drums 0', 'Voice 0', 'Bass 0'], 'playing']);
  if (name !== 'Inst 3') assert.equal(logic.selected.name, name);
  await hangUp();
});

test('nothing is pressed while a person types or is asked something', async () => {
  const cases: [string, (logic: SimLogic) => void, RegExp][] = [
    ['typing', (logic) => { logic.front.typing = true; }, /Someone is typing in Logic\. Nothing was done\.$/],
    ['a dialog', (logic) => { logic.front.dialog = 'Save the changes?'; }, /A dialog is open in Logic, and only the person can answer it: "Save the changes\?"\. Nothing was done\.$/],
    ['half a list', (logic) => { logic.typingAfter = 1; }, /couldn't be read to its end; try again in a moment\. Nothing was done\.$/],
    ['more tracks below the window', ({ wires: { ui } }) => {
      const { tracks } = ui!;
      ui!.tracks = async (seen) => ({ ...await tracks(seen), more: true });
    }, /There may be tracks below the last one that Logic's window shows, and one of them may be selected as well\. .*Nothing was done\.$/],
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

test('automation steps aside while it looks at the regions, and comes back', async () => {
  const { logic, remove, names, hangUp } = await setUp();
  logic.automation.shown = true;
  assert.match(await remove(3, 'Voice'), /This server hasn't made it/);
  const pressed: boolean[] = [], ui = logic.wires.ui!, { pane } = ui;
  ui.pane = (seen, which, shown) => { pressed.push(shown); return pane!(seen, which, shown); };
  assert.match(await remove(2, 'Inst 3'), /^Took back track 2 "Inst 3"/);
  assert.deepEqual([names().length, pressed, logic.automation.shown], [3, [false, true], true]);
  await hangUp();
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
  empty.logic.tracks[1]!.regions = [{ name: 'Hidden', bar: 1, bars: 1 }];
  empty.logic.wires.ui!.regions = async (seen, number) => (await regions!(seen, number)).filter(({ name }) => name !== 'Hidden');
  assert.match(await empty.remove(2, 'Inst 3'), /We answered "Cancel", because .*somebody has worked on it\./);
  assert.equal(empty.names().length, 4);
  await empty.hangUp();
});

test('a track of theirs that looks just like ours is never taken for it', async () => {
  const { logic, ask, remove, names, presses, hangUp } = await setUp({ parts: [], alike: true });
  const theirs = logic.tracks[2]!;
  theirs.name = 'Deluxe Classic';
  assert.match(await ask('logic_write_part', { part: PART }), /on track 2 "Deluxe Classic"/);
  await logic.clock.pass(5000);
  presses();
  const swap = () => { [logic.tracks[1], logic.tracks[3]] = [logic.tracks[3]!, logic.tracks[1]!]; };

  theirs.regions = [{ name: 'Deluxe Classic', bar: 1, bars: 2 }];
  swap(); // the list of names reads as before
  assert.match(await remove(2, 'Deluxe Classic'), /You may have made it, but track 4, which you haven't made, looks just the same, and somebody may have swapped the two\. Nothing was done\./);
  assert.deepEqual([presses(), names()], [0, ['Drums 0', 'Deluxe Classic 0', 'Voice 0', 'Deluxe Classic 8']]);

  swap();
  theirs.regions[0]!.bars = 8; // now they can be told apart, if both can be seen
  const ui = logic.wires.ui!;
  const { regions } = ui;
  ui.regions = async (seen, number) => (number === 4 ? Promise.reject(new Error('no row for track 4')) : regions!(seen, number));
  assert.match(await remove(2, 'Deluxe Classic'), /track 4, which you haven't made, has the same name, and what is on it can't be seen, and somebody may/);
  assert.equal(presses(), 0);
  ui.regions = regions;
  assert.match(await remove(2, 'Deluxe Classic'), /^Took back track 2 "Deluxe Classic", with a part in bars 1-2/);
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
    assert.match(await remove(2, 'Inst 3'), ends ? /^Took back track 2 "Inst 3", with a part/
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
  blind.logic.wires.ui!.tracksBehind = async () => { throw new Error('A dialog is open in Logic'); };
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
    logic.scores.push({ ...logic.scores[0]!, bar: 5 });
  };
  assert.match(await remove(2, 'Inst 3'), /Somebody has worked on it: .*\. Nothing was deleted, but another track may be selected now than before\. If the person/);
  assert.deepEqual([presses(), names().length], [0, 4]);
  await hangUp();
});

test('who cancels before Logic has asked gets no yes', async () => {
  const logic = new SimLogic({ tracks: ['Drums', { name: 'Hook', regions: [{ name: 'Hook', bar: 1, bars: 2 }] }] });
  const { desk } = atTheDesk(logic);
  logic.select(logic.tracks[1]!);
  await logic.clock.pass(3000);
  const ours = new OurTracks();
  const { ui } = logic.wires;
  if (!canRemove(ui)) return assert.fail('the simulator has all it takes');
  const front = await ui.front();
  ours.saw(await ui.tracks(front), true, { added: 2 });
  ours.wrote(2, '8 notes in bars 1-2', await ui.regions(front, 2));
  const cancel = new AbortController();
  const { deleteTrack } = logic;
  logic.deleteTrack = () => {
    deleteTrack.call(logic);
    cancel.abort();
  };
  const tool = removeTrackTool(ui, logic.clock, {} as Mixer, ours, (_, list, byUs, did) => ours.saw(list, byUs, did));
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
  for (const missing of ['regions', 'dialog', 'tracksBehind']) assert.equal(canRemove({ ...ui!, [missing]: undefined }), false, missing);
  assert.equal(canRemove(undefined), false);
});
