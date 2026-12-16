import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OurTracks } from '../src/ours.js';
import type { SimOptions } from '../src/sim/logic.js';
import { nextName } from '../src/tools/replace.js';
import { together } from './together.js';

const BAR = 3840;
const PART = 'time 4/4\n1-4 | C3 E3 G3 E3 | F3 A3 C4 A3 | G3 B3 D4 B3 | C3 _ _ _ |\n1-3 pedal | down _ _ up |\n4 pedal | down |';
const THIRD = 'time 4/4\n3 | D4:110 B3 G3 D3 |';
const UNSEEN = /couldn't be seen whether notes in it are muted, whether notes in it have articulations and whether the region itself is muted, transposed, looped or quantized\. The new one has none of that: every note in it sounds, as it is written\. Edit > Undo in Logic brings the old region "Piano" back, step by step\. Go on until "Piano 2" is gone, because as long as both are there, both sound\.$/;

/** An agent, and a person's song in which track 2 is a piano. */
async function studio(piano: NonNullable<SimOptions['tracks']>[number] = 'Piano') {
  const all = await together('mcpl', { tracks: ['Drums', piano], tempo: 90 });
  const { logic, ask } = all;
  logic.show(); await logic.clock.pass(5000);
  const pressed: string[] = [];
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = (path, seen) => { pressed.push(path.at(-1)!); return menu(path, seen); };
  const write = (part: string, more: object = {}) => ask('logic_write_part', { part, track: 2, name: 'Piano', ...more });
  return {
    ...all, write, pressed,
    swap: (part: string, replace: string, more: object = {}) => write(part, { replace, ...more }),
    lie: () => logic.regions.regions(2).map(({ name, start, end }) => `${name}: ${start} to ${end}`),
    /** Every note and every move of a controller, with its bar in front. */
    sounds: () => [
      ...logic.tracks[1]!.notes.map(({ at, length, pitch, velocity }) => `${Math.floor(at / BAR) + 1} note ${at} ${length} ${pitch} ${velocity}`),
      ...logic.tracks[1]!.controls.map(({ at, bytes }) => `${Math.floor(at / BAR) + 1} move ${at} ${bytes.join(' ')}`),
    ].sort(),
    pitches: (bar: number) => logic.tracks[1]!.notes.filter(({ at }) => Math.floor(at / BAR) + 1 === bar).sort((a, b) => a.at - b.at).map(({ pitch }) => pitch),
  };
}

test('some bars are written anew, and all else is where it was, to the tick', async () => {
  const { write, swap, lie, sounds, pitches, logic, pressed, hangUp } = await studio();
  assert.match(await write(PART), /^13 notes, with pedal,/);
  const before = sounds();
  pressed.splice(0);
  const said = await swap(THIRD, '3');
  const [first] = said.split('\n') as [string];
  assert.equal(first.split(' Of the old region it ')[0], 'Bar 3 of "Piano" on track 2 "Piano" is written anew: 4 notes went, 4 came, and the other 9 are where they were. '
    + 'Read back from Logic, all of it is right to the tick. The region is called "Piano 2" now, and the old one is gone. Nothing was played. '
    + 'As before in this bar, because the part has no line for it: pedal.');
  assert.match(first, UNSEEN);
  assert.match(said, /\n\nTrack 2 "Piano"/);
  assert.deepEqual([lie(), pitches(3)], [['Piano 2: 1 bar to 5 bars'], [74, 71, 67, 62]]);
  const others = (all: string[]) => all.filter((one) => !one.startsWith('3 note'));
  assert.deepEqual(others(sounds()), others(before));
  assert.equal(before.filter((one) => one.startsWith('3 move')).length, 2, 'the pedal goes down and up in it');
  assert.equal(pressed.filter((one) => one === 'Delete').length, 1);
  assert.deepEqual([logic.panes['List Editors'], logic.tracks.length], [false, 2]);

  // Asked for once more, nothing happens.
  pressed.splice(0);
  assert.equal(await swap(THIRD, '3'), 'Bar 3 on track 2 "Piano" is like that already, to the tick. Nothing was changed.');
  assert.ok(!pressed.includes('Delete') && !pressed.includes('MIDI File…'));

  // The new one is as much ours as the old one was.
  assert.match(await swap('time 4/4\n1-2 | C3 _ _ _ | . |\n1 pedal | up |', '1-2'), /^Bars 1-2 of "Piano 2" on track 2 "Piano" are written anew: 8 notes went, 1 came, and the other 5 are where they were\. /);
  assert.deepEqual([lie(), pitches(1), pitches(2), pitches(4)], [['Piano 3: 1 bar to 5 bars'], [60], [], [60]]);
  await hangUp();
});

test('bends stay where they are, unless the new text has a line for them', async () => {
  const { write, swap, sounds, pitches, hangUp } = await studio();
  await write('time 4/4\n1-4 | C3 _ _ _ | D3 _ _ _ | E3 _ _ _ | C3 _ _ _ |\n2-3 bend | 0 ~ 2 0 | 0 ~ -1 0 |');
  const moves = () => sounds().filter((one) => one.includes(' move '));
  const before = moves(), bends = (all: string[], bar: number) => all.filter((one) => one.startsWith(`${bar} move`) && / 224 \d+ \d+$/.test(one));
  assert.ok(bends(before, 2).length > 2 && bends(before, 3).length > 2, before.join('; '));
  assert.match(await swap(THIRD, '3'), /^Bar 3 of "Piano" .* As before in this bar, because the part has no line for it: bend\. /);
  assert.deepEqual([moves(), pitches(3)], [before, [74, 71, 67, 62]]);
  assert.match(await swap('time 4/4\n3 | E3 _ _ _ |\n3 bend | 0 |', '3'), /^Bar 3 of "Piano 2" on track 2 "Piano" is written anew: /);
  assert.deepEqual([bends(moves(), 2), bends(moves(), 3).length < bends(before, 3).length], [bends(before, 2), true]);
  await hangUp();
});

test('a region that isn\'t ours needs a yes of its own, each time', async () => {
  const notes = [0, 1, 2, 3].map((bar) => ({ at: bar * BAR + 7, length: 900, pitch: 60 + bar, velocity: 77 }));
  const { swap, lie, sounds, pitches, hangUp } = await studio({ name: 'Piano', notes, regions: [{ name: 'Take', bar: 1, bars: 4 }] });
  const before = sounds();
  const no = /^This server can't tell that "Take( 2)?" is only yours: .* It can't be seen from here whether notes in it are muted, whether notes in it have articulations and whether the region itself is muted, transposed, looped or quantized\. The new region has none of that: .* If the person wants it changed, call again with theirs: true\. Nothing was changed\.$/;
  assert.match(await swap(THIRD, '3'), no);
  assert.deepEqual([lie(), sounds()], [['Take: 1 bar to 5 bars'], before]);
  assert.match(await swap(THIRD, '3', { theirs: true }), /^Bar 3 of "Take" on track 2 "Piano" is written anew: 1 note went, 4 came, and the other 3 are where they were\. /);
  assert.deepEqual([lie(), pitches(1), pitches(3)], [['Take 2: 1 bar to 5 bars'], [60], [74, 71, 67, 62]]);
  assert.match(await swap('time 4/4\n1 | C3 |', '1'), no, 'there are still notes of theirs in it');
  await hangUp();
});

test('so does one of ours that somebody has worked on', async () => {
  const { write, swap, logic, lie, sounds, hangUp } = await studio();
  await write(PART);
  logic.tracks[1]!.notes[5]!.pitch += 1;
  const before = sounds();
  assert.match(await swap(THIRD, '3'), /^Somebody has changed "Piano" since you wrote it\. .* If the person wants it changed, call again with theirs: true\. Nothing was changed\.$/);
  assert.deepEqual([lie(), sounds()], [['Piano: 1 bar to 5 bars'], before]);
  await hangUp();
});

test('if anything speaks against it, nothing is changed', async () => {
  type Song = Awaited<ReturnType<typeof studio>>;
  const cases: [what: string, ask: (song: Song) => Promise<string>, says: RegExp][] = [
    ['nothing there', ({ swap }) => swap('time 4/4\n9 | C3 |', '9'), /^Nothing lies on track 2 "Piano" in bar 9, so there is nothing to replace\. .* Nothing was changed\.$/],
    ['more than was said', ({ swap }) => swap('time 4/4\n3-4 | C3 | D3 |', '3'), /^Only bar 3 should change, and the part goes over bars 3-4\. Nothing was changed\.$/],
    ['no time signature', ({ swap }) => swap('3 | C3 |', '3'), /^Logic hasn't told which time signature the song has\. Write it above the part, like "time 4\/4"\. If you don't know it, ask the person\. Nothing was changed\.$/],
    ['two regions', ({ swap }) => swap('time 4/4\n4-5 | C3 | D3 |', '4-5'), /^2 regions lie on track 2 "Piano" in bars 4-5: "Piano" from 1 bar to 5 bars; "Piano" from 5 bars to 7 bars\. Only one can change at a time/],
    ['it would ring into the next', ({ swap }) => swap('time 4/4\n4 | . . . C3=1900 |', '4'), /^The new region would go over bars 1-5, as far as its notes ring, and "Piano" lies there from 5 bars to 7 bars\. Nothing was changed\.$/],
    ['nothing would be left', ({ swap }) => swap('time 4/4\n1-4 | . |', '1-4'), /^Then "Piano" would have no notes left at all\. /],
    ['nonsense', ({ swap }) => swap(THIRD, 'the chorus'), /^bars: "the chorus" can't be read\. .* Nothing was changed\.$/],
    ['on top, too', ({ swap }) => swap(THIRD, '3', { onTop: true }), /^With replace, .* Leave from, bar and onTop out\. Nothing was done\.$/],
    ['no track', ({ ask }) => ask('logic_write_part', { part: THIRD, replace: '3' }), /^With replace, say track and name, too: .* Nothing was done\.$/],
    ['another name', ({ swap }) => swap(THIRD, '3', { name: 'Organ' }), /Nothing was changed\.$/],
    ['an editor', ({ swap, logic }) => { logic.pane('Editors', true); return swap(THIRD, '3'); }, /^An editor is open below the tracks, .* Nothing was changed\.$/],
    ['the lists', ({ swap, logic }) => { logic.pane('List Editors', true); return swap(THIRD, '3'); }, /^The List Editors are open beside the tracks\. .* Nothing was changed\.$/],
    ['another Drag mode', ({ swap, logic }) => { logic.drag = 'No Overlap'; return swap(THIRD, '3'); }, /^The Drag mode above the tracks is "No Overlap", and then Logic may change other regions by itself\. Choose Overlap in the Drag menu above the tracks first\. Nothing was changed\.$/],
    ['no word on the Drag mode', ({ swap, logic }) => { logic.wires.ui!.drag = async () => { throw new Error('no such menu'); }; return swap(THIRD, '3'); }, /^It can't be seen which Drag mode is set above the tracks, .* Nothing was changed\.$/],
    ['a muted note', ({ swap, logic }) => { logic.regions.muted = [960]; return swap(THIRD, '3', { theirs: true }); }, /^The region "Piano" can't be written anew without losing something: there is 1 muted event \(bar 1\) in it, and a MIDI file can't mute anything\. Nothing was changed\.$/],
    ['hidden kinds', ({ swap, logic }) => { logic.regions.hidden = ['Aftertouch']; return swap(THIRD, '3'); }, /^The region "Piano" can't be written anew without losing something: .* Nothing was changed\.$/],
  ];
  for (const [what, ask, says] of cases) {
    const song = await studio();
    await song.write(PART);
    await song.write('5-6 | A2 | A2 |');
    const [lie, sounds, files] = [song.lie(), song.sounds(), song.logic.imports.contents.size];
    assert.match(await ask(song), says, what);
    assert.deepEqual([song.lie(), song.sounds(), song.logic.imports.contents.size], [lie, sounds, files], what);
    await song.hangUp();
  }
});

test('if Logic shows the new region otherwise, it goes again, and the old one stays', async () => {
  const { write, swap, logic, lie, sounds, hangUp } = await studio();
  await write(PART);
  const before = sounds(), { events } = logic.wires.ui!;
  logic.wires.ui!.events = async (seen) => {
    const list = await events!(seen);
    const note = list?.region === 'Piano 2' ? list.rows.findIndex(({ kind }) => kind === 'Note') : -1;
    return list && { ...list, rows: list.rows.map((row, i) => (i === note ? { ...row, value: 1 } : row)) };
  };
  assert.match(await swap(THIRD, '3'), /^Logic shows the new region otherwise than it was written: 1 of 13 notes aren't there as they were written, .*\. The new region is out again\. The old region "Piano" is still there; we haven't touched it\.$/);
  assert.deepEqual([lie(), sounds()], [['Piano: 1 bar to 5 bars'], before]);
  await hangUp();
});

test('what somebody changes in the old region meanwhile is never lost', async () => {
  const { write, swap, logic, lie, pitches, hangUp } = await studio();
  await write(PART);
  const { menu } = logic.wires.ui!, mine = logic.tracks[1]!.notes[0]!;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1) === 'Paste') mine.pitch = 48;
    return menu(path, seen);
  };
  assert.equal(await swap(THIRD, '3'), 'Somebody has changed "Piano" meanwhile. The new region is out again. The old region "Piano" is still there; we haven\'t touched it.');
  assert.deepEqual([lie(), pitches(1), pitches(3)], [['Piano: 1 bar to 5 bars'], [48, 64, 67, 64], [67, 71, 74, 71]]);
  await hangUp();
});

test('nobody hears that the old region is still there unless it is', async () => {
  type Song = Awaited<ReturnType<typeof studio>>;
  const old = ({ logic }: Song) => logic.scores.find(({ name }) => name === 'Piano')!;
  const takeAway = (song: Song) => {
    const { on, laid = [] } = old(song), { logic } = song;
    Object.assign(on, { notes: on.notes.filter((one) => !laid.includes(one)), controls: on.controls.filter((one) => !laid.includes(one)) });
    logic.scores = logic.scores.filter((one) => one !== old(song));
  };
  /** In the moment when the new region is there. */
  const onPaste = (does: (song: Song) => void) => (song: Song) => {
    const ui = song.logic.wires.ui!, { menu } = ui;
    ui.menu = async (path, seen) => {
      const pressed = await menu(path, seen);
      if (path.at(-1) === 'Paste') song.logic.clock.after(200, () => does(song));
      return pressed;
    };
  };
  const CHANGED = 'The old region "Piano" isn\'t as it was any more: it is different now, or gone\\. Edit > Undo in Logic brings it back, step by step\\.$';
  const cases: [what: string, prepare: (song: Song) => void, says: RegExp, lies: string[] | undefined][] = [
    ['Logic shortens it', onPaste((song) => { old(song).bars = 2; }), new RegExp(`^Logic has changed what was there before: "Piano", bars 1-4\\. .* ${CHANGED}`), ['Piano 2: 1 bar to 5 bars', 'Piano: 1 bar to 3 bars']],
    ['somebody chooses No Overlap on the way', (song) => {
      const ui = song.logic.wires.ui!, { menu } = ui;
      ui.menu = (path, seen) => { if (path.at(-1) === 'Paste') song.logic.drag = 'No Overlap'; return menu(path, seen); };
    }, new RegExp(`^Logic has changed what was there before: "Piano", bars 1-4\\. .* ${CHANGED}`), ['Piano 2: 1 bar to 5 bars']],
    ['Logic takes it away', onPaste(takeAway), new RegExp(`^Logic has changed what was there before: "Piano", bars 1-4\\. .* ${CHANGED}`), ['Piano 2: 1 bar to 5 bars']],
    ['nobody can see it', onPaste(({ logic }) => { logic.wires.ui!.regions = async () => { throw new Error('The tracks can\'t be seen'); }; }), /It isn't clear where the notes are\. .* It can't be seen whether the old region "Piano" is still as it was\.$/, undefined],
    ['somebody deletes it while the new one is read', (song) => {
      const ui = song.logic.wires.ui!, { events } = ui;
      ui.events = async (seen) => {
        const list = await events!(seen);
        if (list?.region === 'Piano 2' && old(song)) takeAway(song);
        return list;
      };
    }, new RegExp(`\\. The new region is out again\\. ${CHANGED}`), []],
  ];
  for (const [what, prepare, says, lies] of cases) {
    const song = await studio();
    await song.write(PART);
    prepare(song);
    const said = await song.swap(THIRD, '3');
    assert.match(said, says, what);
    assert.doesNotMatch(said, /we haven't touched it/, what);
    if (lies) assert.deepEqual(song.lie().sort(), lies, what);
    await song.hangUp();
  }
});

test('if somebody chooses Shuffle on the way, the old region stays, and what lies behind it doesn\'t move', async () => {
  const { write, swap, logic, lie, pressed, hangUp } = await studio();
  await write(PART);
  await write('5-6 | A2 | A2 |');
  const ui = logic.wires.ui!, { menu } = ui;
  ui.menu = (path, seen) => { if (path.at(-1) === 'Paste') logic.drag = 'Shuffle R'; return menu(path, seen); };
  pressed.splice(0);
  assert.match(await swap(THIRD, '3'), /^The new region "Piano 2" is there and right, but the old one should go, and that isn't certain: The Drag mode above the tracks is "Shuffle R", .* The region "Piano" on track 2 is still there\. As long as both are there, both sound\.$/);
  assert.deepEqual([lie().sort(), pressed.includes('Delete')], [['Piano 2: 1 bar to 5 bars', 'Piano: 1 bar to 5 bars', 'Piano: 5 bars to 7 bars'], false]);
  await hangUp();
});

test('an old region that doesn\'t go is never tried a second time, and the answer says that both sound', async () => {
  const { write, swap, logic, lie, pressed, hangUp } = await studio();
  await write(PART);
  logic.deaf.add('Edit > Delete');
  pressed.splice(0);
  assert.match(await swap(THIRD, '3'), /^The new region "Piano 2" is there and right, but the old one should go, and that isn't certain: .* Unknown: Edit > Delete was pressed once for the region "Piano" on track 2, .* As long as both are there, both sound\.$/);
  assert.deepEqual([lie().sort(), pressed.filter((one) => one === 'Delete').length], [['Piano 2: 1 bar to 5 bars', 'Piano: 1 bar to 5 bars'], 1]);
  await hangUp();
});

test('where nothing can move the playhead, a part that was written for a later bar can be changed, too', async () => {
  const { write, swap, lie, pitches, logic, hangUp } = await studio();
  delete logic.wires.ui!.playhead;
  assert.match(await write('5-6 | C3 E3 G3 E3 | F3 A3 C4 A3 |'), /bars 5-6: .* The region begins at bar 1, with silence before the notes/);
  assert.match(await swap('time 4/4\n6 | G3 _ _ _ |', '6'), /^Bar 6 of "Piano" on track 2 "Piano" is written anew: 4 notes went, 1 came, and the other 4 are where they were\. /);
  assert.deepEqual([lie(), pitches(5), pitches(6)], [['Piano 2: 1 bar to 7 bars'], [60, 64, 67, 64], [67]]);
  await hangUp();
});

test('a track of ours can still be taken back afterwards', async () => {
  const { ask, logic, hangUp } = await studio();
  assert.match(await ask('logic_write_part', { part: PART }), /^13 notes, with pedal, are on track 2 "Inst 3"/);
  assert.match(await ask('logic_write_part', { part: THIRD, replace: '3', track: 2, name: 'Inst 3' }), /The region is called "Inst 3 2" now/);
  assert.match(await ask('logic_remove_track', { track: 2, name: 'Inst 3' }), /^Took back track 2 "Inst 3"/);
  assert.deepEqual(logic.tracks.map(({ name }) => name), ['Drums', 'Piano']);
  await hangUp();
});

test('but not once somebody else\'s notes are woven into what is on it', () => {
  const ours = new OurTracks(), region = { name: 'Take', start: '1 bar', end: '5 bars', track: 2 };
  const [drums, inst] = [{ number: 1, name: 'Drums' }, { number: 2, name: 'Inst 3' }];
  ours.saw({ tracks: [drums], all: true });
  ours.saw({ tracks: [drums, inst], all: true }, true, { added: 2 });
  ours.laid(2, { ...region, name: 'Take 2' }, 'a part in bars 1-4');
  assert.equal(ours.find(inst).regions!.length, 1);
  ours.tookOut(2, region, true);
  assert.throws(() => ours.find(inst), /^Error: You may have made it, but a region on it has notes in it that somebody else wrote$/);
});

test('the new region gets the next name that is free', () => {
  const regions = ['Piano', 'Piano 2', 'Take 5'].map((name) => ({ name, start: '1 bar', end: '2 bars', track: 1 }));
  assert.deepEqual(['Piano', 'Take 5', 'Take 4', 'Lead'].map((name) => nextName(name, regions)), ['Piano 3', 'Take 6', 'Take 6', 'Lead 2']);
  assert.equal(nextName('Inst 3', regions, 'Inst 3'), 'Inst 3 2', 'its number is the track\'s');
});
