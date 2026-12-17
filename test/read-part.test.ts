import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canList, lyingOn, notesOn } from '../src/event-list.js';
import type { SimOptions } from '../src/sim/logic.js';
import { together } from './together.js';

const PART = 'time 3/4\nvel 58\n1 | {Am} |\n2 | F2 (A2 C3):64 (A2 C3) |\n1 expression | 30 ~ 90 |\n2 expression | 90 ~ 30 |\n1-2 pedal | down |';

async function setUp(options: SimOptions = {}) {
  const song = await together('mcpl', { tracks: ['Drums', { name: 'Voice', kind: 'audio' }], tempo: 78, beatsPerBar: 3, ...options });
  return { ...song, read: (number: number, name: string, more: object = {}) => song.ask('logic_read_part', { track: number, name, time: '3/4', ...more }) };
}

test('a part that was played in is read back as it was written, can be written again, and leaves the window as it was', async () => {
  const { logic, ask, read, hangUp } = await setUp();
  logic.regions.front = 'Marker';
  let text = PART;
  for (const number of [2, 3]) {
    assert.match(await ask('logic_write_part', { part: text }), /^8 notes/);
    const answer = await read(number, `Inst ${number}`);
    assert.match(answer, new RegExp(`^Track ${number} "Inst ${number}", bars 1-2: 8 notes\\.\\n\\n`));
    text = answer.split('\n\n')[1]!;
    assert.equal(text, PART);
  }
  assert.deepEqual([logic.panes['List Editors'], logic.regions.front, logic.front.dialog], [false, 'Marker', null]);
  assert.equal(await read(1, 'Drums'), 'Track 1 "Drums" has no notes: nothing lies on it.');
  await hangUp();
});

test('automation steps aside while the notes are read, and comes back', async () => {
  const { logic, ask, read, hangUp } = await setUp();
  await ask('logic_write_part', { part: PART });
  logic.automation.shown = true;
  assert.match(await read(2, 'Inst 2'), /bars 1-2: 8 notes\.\n\n/);
  assert.equal(logic.automation.shown, true);
  await hangUp();
});

test('some bars, a clean score, and every tick', async () => {
  const notes = [[0, 2862, 50], [23, 2843, 64], [1456, 1410, 66], [2850, 2857, 57], [5760, 960, 69]].map(([at, length, pitch]) => ({ at: at!, length: length!, pitch: pitch!, velocity: 51 }));
  const { read, hangUp } = await setUp({ tracks: [{ name: 'Steel Guitar', notes }, 'Bass'] });
  assert.match(await read(1, 'Steel Guitar', { bars: '1', round: 150 }), /^Track 1 "Steel Guitar", bar 1: 3 of 5 notes\.\n\ntime 3\/4\nvel 51\n1 \| \(D2 E3\) \|\n1 \| \. \. \. F#3 _ _ \|\n\n- 3 notes are shown on the beat and are up to 23 ticks off it\. round: 0 shows how much\.$/);
  const second = await read(1, 'Steel Guitar', { bars: '2', round: 0 });
  assert.match(second, /bar 2: 1 of 5 notes\.\n\ntime 3\/4\nvel 51\n1 \| \. \|\n2 \| A2=2857-30 \|\n\n- A note begins just before bar 2, so the text starts with a silent bar 1/);
  assert.match(await read(1, 'Steel Guitar', { bars: '7-9' }), /has no notes in bars 7-9\. What lies on it is in bars 1-3\.$/);
  assert.match(await read(1, 'Steel Guitar', { bars: '9-7' }), /make no sense/);
  assert.match(await read(1, 'Steel Guitar', { bars: '1-99' }), /99 bars, and 64 is the most/);
  await hangUp();
});

test('what the text can\'t say is said beside it', async () => {
  const bend = Array.from({ length: 180 }, (_, i) => ({ at: i * 15, bytes: [0xe0, 0, 64 + Math.round(12 * Math.sin(i / 3))] }));
  const notes = [{ at: 0, length: 1000, pitch: 57, velocity: 90 }, { at: 960, length: 900, pitch: 57, velocity: 90 }];
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes, controls: [...bend, { at: 0, bytes: [0xb0, 7, 99] }] }] });
  logic.regions.bends = false;
  const answer = await read(1, 'Lead');
  assert.match(answer, /- Not in the text: 180 events of the kind "Pitch Bend"\. Written back, that would be missing\./);
  assert.match(answer, /- Not in the text: controller 7 \(volume\): once in bar 1\./);
  assert.match(answer, /- 1 note sounds into the next one of the same pitch\./);
  await hangUp();
});

test('a bend comes back as it was written, and can be written again', async () => {
  const { ask, read, hangUp } = await setUp({ beatsPerBar: 4 });
  let text = 'time 4/4\n1 | A2 |\n1 bend | 0 _ ~ 2 0 _ _ _ |';
  const seen: string[] = [];
  for (const number of [2, 3]) {
    assert.match(await ask('logic_write_part', { part: text }), /^1 note/);
    const answer = await read(number, `Inst ${number}`, { time: '4/4' });
    assert.doesNotMatch(answer, /Not in the text|times as far/);
    seen.push(text = answer.split('\n\n')[1]!);
  }
  assert.match(seen[0]!, /\n1 bend \| 0 _ ~ 2 0 _ _ _ \|/);
  assert.equal(seen[1], seen[0]);
  await hangUp();
});

test('if a track sets how far its pitch wheel goes, the answer says what that makes of its bends', async () => {
  const range = [[101, 0], [100, 0], [6, 12]].map(([number, value]) => ({ at: 0, bytes: [0xb0, number!, value!] }));
  const { read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960), controls: [...range, { at: 960, bytes: [0xe0, 0, 96] }, { at: 1920, bytes: [0xe0, 0, 64] }] }] });
  assert.match(await read(1, 'Lead'), /\n- This track sets its pitch wheel to go 12 semitones each way, and the text counts as if it went 2\. So its bends go 6 times as far as the text says\.\n?/);
  await hangUp();
});

const at = (...ticks: number[]) => ticks.map((tick) => ({ at: tick, length: 960, pitch: 60, velocity: 90 }));

test('several regions are read one after the other, and only those with the bars that were asked for', async () => {
  const notes = at(0, 960, 2880 * 4, 2880 * 8 + 1920);
  const regions = [{ name: 'Lead', bar: 9, bars: 4 }, { name: 'Lead', bar: 1, bars: 4 }, { name: 'Lead', bar: 5, bars: 4 }];
  const { logic, read, hangUp } = await setUp({ tracks: ['Drums', { name: 'Lead', notes, regions }, { name: 'Bass', notes: at(0) }] });
  const chosen: string[] = [];
  const { choose } = logic.regions;
  logic.regions.choose = (region) => { chosen.push(region.start); choose.call(logic.regions, region); };
  assert.match(await read(2, 'Lead'), /^Track 2 "Lead", bars 1-9: 4 notes\.\n\ntime 3\/4\n1 \| C3 C3 \. \|\n/);
  assert.deepEqual(chosen.splice(0), ['1 bar', '5 bars', '9 bars']);
  assert.match(await read(2, 'Lead', { bars: 'bars 5 to 8' }), /^Track 2 "Lead", bars 5-8: 1 note\.\n\ntime 3\/4\n5 \| C3 \. \. \|/);
  assert.deepEqual(chosen.splice(0), ['1 bar', '5 bars']); // the first one ends where bar 5 begins
  assert.match(await read(2, 'Lead', { bars: '6' }), /^Track 2 "Lead" has no notes in bar 6\. What lies on it is in bars 1-12\.$/);
  assert.match(await read(2, 'Lead', { bars: '20-30' }), /has no notes in bars 20-30\. What lies on it is in bars 1-12\.$/);
  assert.match(await read(2, 'Lead', { bars: 'the chorus' }), /"the chorus" can't be read\. Write it like "9-16"/);
  await hangUp();
});

test('what is selected with the track, or by a person, is never taken for the region', async () => {
  const regions = [{ name: 'Lead', bar: 1, bars: 2 }, { name: 'Lead', bar: 3, bars: 2 }];
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 5760), regions }, { name: 'Bass', notes: at(960) }] });
  logic.regions.withTrack(logic.tracks[1]!);
  await logic.clock.pass(1000);
  const selected = () => logic.regions.regions().map((one) => one.selected);
  assert.match(await read(1, 'Lead'), /, bars 1-3: 2 notes\./);
  assert.deepEqual(selected(), [false, false, true], "the person's own is selected again");
  logic.regions.lagsMs = 1800; // the list still shows the first when the second is selected
  assert.match(await read(1, 'Lead'), /, bars 1-3: 2 notes\./);
  assert.deepEqual(selected(), [false, false, true]);
  await hangUp();
});

test('a region of the same name on another track is never read instead', async () => {
  const part = [{ name: 'Part', bar: 1, bars: 1 }];
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960), regions: part }, { name: 'Bass', notes: at(0, 960).map((note) => ({ ...note, pitch: 36 })), regions: part }] });
  logic.pane('List Editors', true);
  logic.regions.withTrack(logic.tracks[1]!);
  await logic.clock.pass(1000);
  logic.regions.lagsMs = 1800;
  assert.match(await read(1, 'Lead'), /\n1 \| C3 C3 \. \|/);
  assert.match(await read(2, 'Bass'), /\n1 \| C1 C1 \. \|/);
  logic.regions.lagsMs = Infinity;
  assert.match(await read(1, 'Lead'), /^Track 1 "Lead": Nothing is selected, and the Event List still shows a region "Part"\. So it can't be told whose notes these are\. Nothing in the song was changed\.$/);
  await hangUp();
});

test('one look that fails doesn\'t mean that the list has let go, and somebody who comes meanwhile is the reason', async () => {
  const part = [{ name: 'Part', bar: 1, bars: 1 }];
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960), regions: part }, { name: 'Bass', notes: at(0, 960).map((note) => ({ ...note, pitch: 36 })), regions: part }] });
  logic.pane('List Editors', true);
  logic.regions.withTrack(logic.tracks[1]!);
  await logic.clock.pass(1000);
  logic.regions.lagsMs = 1800;
  const { events, menu } = logic.wires.ui!;
  let fails = false;
  logic.wires.ui!.menu = async (path, seen) => {
    fails ||= path.at(-1) === 'Deselect All';
    return menu!(path, seen);
  };
  logic.wires.ui!.events = async (seen) => {
    if (!fails) return events!(seen);
    fails = false;
    throw new Error('No answer in time (-25204)');
  };
  assert.match(await read(1, 'Lead'), /\n1 \| C3 C3 \. \|/);
  logic.regions.lagsMs = Infinity;
  logic.wires.ui!.events = async (seen) => {
    const list = await events!(seen);
    logic.front.typing = true;
    return list;
  };
  assert.match(await read(2, 'Bass'), /^Track 2 "Bass": Someone is typing in Logic\./);
  await hangUp();
});

test('a selected region that nobody can see doesn\'t come between, nor does a new name for the track', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960) }, { name: 'Bass', notes: at(960) }] });
  const { regions } = logic.wires.ui!;
  logic.regions.withTrack(logic.tracks[1]!);
  logic.wires.ui!.regions = async (seen, track) => (await regions!(seen, track)).filter((one) => one.track === 1); // "Bass" is below the window
  assert.match(await read(1, 'Lead'), /\n1 \| C3 C3 \. \|/);
  logic.wires.ui!.regions = regions!;
  logic.regions.withTrack(logic.tracks[1]!);
  logic.tracks[1]!.name = 'Solo Cello';
  assert.deepEqual(logic.regions.regions().map(({ name, selected }) => [name, selected]), [['Lead', false], ['Solo Cello', true]]);
  assert.match(await read(1, 'Lead'), /\n1 \| C3 C3 \. \|/);
  await hangUp();
});

test('an early note and one that rings on are found in the region before', async () => {
  const [pad, early, note] = [{ ...at(0)[0]!, length: 2880 + 960, pitch: 48 }, at(2880 - 10)[0]!, at(2880 + 960)[0]!];
  const { read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: [pad, early, note], regions: [{ name: 'One', bar: 1, bars: 1 }, { name: 'Two', bar: 2, bars: 1 }] }] });
  const answer = await read(1, 'Lead', { bars: '2' });
  assert.match(answer, /^Track 1 "Lead", bar 2: 2 of 3 notes\./);
  assert.match(answer, /- Not in the text: C2 from before, still sounding until bar 2, beat 2\./);
  assert.match(await read(1, 'Lead', { bars: '3' }), /has no notes in bar 3\. What lies on it is in bars 1-2\.$/);
  await hangUp();
});

test('a list that shows something else at first is waited for', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960) }] });
  const { events } = logic.wires.ui!;
  let first = true;
  logic.wires.ui!.events = async (seen) => {
    if (!first) return events!(seen);
    first = false;
    throw new Error('the Event List has other columns than expected');
  };
  assert.match(await read(1, 'Lead'), /: 2 notes\./);
  await hangUp();
});

test('a part that is not there as a whole is not read at all', async () => {
  type Song = Awaited<ReturnType<typeof setUp>>;
  const cases: [what: string, change: (song: Song) => void, says: RegExp][] = [
    ['only the rows in sight', ({ logic }) => { logic.regions.most = 12; logic.regions.front = 'Tempo'; }, /"Lead": The Event List doesn't show the region "Lead" as it should: Logic counts 40 events, and 12 of them can be seen\. Nothing in the song was changed\.$/],
    ['hidden notes', ({ logic }) => { logic.regions.hidden = ['Notes']; }, /Somebody has hidden the notes in Logic's Event List\. The button "Notes" above the list shows them again/],
    ['a region that stays unselected', ({ logic }) => { logic.regions.stiff = true; logic.regions.pick([]); }, /asked to select the region "Lead" and no other, and it can't be seen that it did/],
    ['a list that never follows', ({ logic }) => { logic.regions.lagsMs = Infinity; logic.regions.pick([]); }, /as it should: it shows ""/],
    ['a pane that stays shut', ({ logic }) => { logic.pane = () => {}; }, /asked once to open its List Editors, and it can't be seen that it did/],
    ['somebody types', ({ logic }) => { logic.front.typing = true; }, /Someone is typing in Logic\. Nothing in the song was changed/],
    ['another metre', ({ logic }) => { logic.changeTempo(78); (logic as unknown as { bar: number }).bar = 3840; }, /Logic counts 4 beats or more in a bar, and as far as I know the song is in 3\/4/],
  ];
  for (const [what, change, says] of cases) {
    const song = await setUp({ tracks: [{ name: 'Lead', notes: at(...Array.from({ length: 40 }, (_, i) => i * 960)) }] });
    await song.logic.clock.pass(500);
    change(song);
    await song.logic.clock.pass(500);
    assert.match(await song.read(1, 'Lead'), says, what);
    assert.deepEqual([song.logic.panes['List Editors'], song.logic.regions.front], [false, what === 'only the rows in sight' ? 'Tempo' : 'Event'], what);
    await song.hangUp();
  }
});

test('the notes can be read while the person plays, and they play on', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960) }] });
  logic.play();
  await logic.clock.pass(500);
  assert.match(await read(1, 'Lead'), /: 2 notes\./);
  assert.equal(logic.state, 'playing');
  await hangUp();
});

test('somebody who comes while the list is read is left alone, and learns what is still open', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960) }] });
  const { events } = logic.wires.ui!;
  logic.wires.ui!.events = async (seen) => {
    const list = await events!(seen);
    logic.front.typing = true;
    return list;
  };
  assert.match(await read(1, 'Lead'), /^Track 1 "Lead": Someone is typing in Logic\. The List Editors were opened for this, and are still open: Someone is typing in Logic\. Nothing in the song was changed\.$/);
  await hangUp();
});

test('a list that is open stays open, and what lies beyond the region is named', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960, 2880 * 3), regions: [{ name: 'Lead', bar: 1, bars: 2 }] }] });
  logic.pane('List Editors', true);
  logic.regions.hidden = ['Aftertouch'];
  assert.equal(await read(1, 'Lead'), ['Track 1 "Lead", bar 1: 2 notes.', '', 'time 3/4', '1 | C3 C3 . |', '',
    '- Somebody has hidden "Aftertouch" in Logic\'s Event List, so it can\'t be told whether there are any.',
    "- 1 event lies beyond the borders of the region, where Logic doesn't play it. Not in the text."].join('\n'));
  assert.equal(logic.panes['List Editors'], true);
  await hangUp();
});

/** 250 notes in one region. Each piece that is asked for is written down, and `then` happens after it was given. */
async function long(then: (song: Awaited<ReturnType<typeof setUp>>, from: number) => void = () => {}) {
  const notes = Array.from({ length: 250 }, (_, i) => ({ at: i * 240, length: 240, pitch: 40 + (i % 50), velocity: 90 }));
  const song = await setUp({ tracks: [{ name: 'Lead', notes, regions: [{ name: 'Lead', bar: 1, bars: 22 }] }] });
  const { events } = song.logic.wires.ui!, asked: number[] = [];
  song.logic.wires.ui!.events = async (seen, piece) => {
    const list = await events!(seen, piece);
    if (piece?.most === 0) assert.equal(list?.rows.length, 0);
    else {
      asked.push(piece!.from);
      assert.ok(piece!.most <= 101);
      then(song, piece!.from);
    }
    return list;
  };
  return { ...song, notes: song.logic.tracks[0]!.notes, asked };
}

test('a long list is read in pieces, and comes out whole', async () => {
  const { logic, notes, asked, hangUp } = await long();
  const { ui } = logic.wires;
  assert.ok(canList(ui));
  logic.show();
  await logic.clock.pass(1000);
  const front = await ui.front();
  const { track } = await logic.clock.finish(notesOn({ ui, clock: logic.clock }, front, await lyingOn(ui, front, 1, '3/4'), '3/4', () => undefined, new AbortController().signal), 60_000);
  assert.deepEqual(track.notes, notes.map(({ at: start, ...rest }) => ({ start, ...rest })));
  assert.deepEqual(asked, [0, 99, 199]);
  await hangUp();
});

test('between two pieces the client can cancel, and nothing more is asked', async () => {
  const no = new AbortController();
  const { logic, asked, hangUp } = await long((_, from) => { if (from === 99) no.abort(); });
  const { ui } = logic.wires;
  assert.ok(canList(ui));
  logic.show();
  await logic.clock.pass(1000);
  const front = await ui.front();
  const lies = await lyingOn(ui, front, 1, '3/4');
  await assert.rejects(logic.clock.finish(notesOn({ ui, clock: logic.clock }, front, lies, '3/4', () => undefined, no.signal), 60_000), /^Error: The client has cancelled\./);
  assert.deepEqual(asked, [0, 99]);
  await hangUp();
});

test('whoever comes between two pieces is seen, and two lists are never put together as one', async () => {
  type Song = Awaited<ReturnType<typeof setUp>>;
  const cases: [what: string, happens: (song: Song) => void, says: RegExp, asked: number[], after?: number][] = [
    ['somebody types', ({ logic }) => { logic.front.typing = true; }, /^Track 1 "Lead": Someone is typing in Logic\./, [0, 99]],
    ['somebody plays', ({ logic }) => logic.play(), /: 250 notes\./, [0, 99, 199], 0], // and that is no reason to stop
    ['the region is moved', ({ logic }) => { logic.tracks[0]!.regions![0]!.bars = 23; }, /"Lead" as it should: while it was read, the region was moved, or isn't the one that is selected any more\. Nothing in the song was changed\.$/, [0, 99, 0]],
    ['nothing is selected any more', ({ logic }) => logic.regions.pick([]), /"Lead" as it should: it shows ""\. Nothing in the song was changed\.$/, [0, 99, 0, 0, 0]],
    ['a note is taken out', ({ logic }) => { logic.tracks[0]!.notes.pop(); }, /: 249 notes\./, [0, 99, 199, 0, 99, 199]],
    ['a note is moved', ({ logic }) => { logic.tracks[0]!.notes[199]!.at += 10; }, /: 250 notes\./, [0, 99, 199, 0, 99, 199]],
  ];
  for (const [what, happens, says, expected, after = 99] of cases) {
    let once = true;
    const { read, asked, hangUp } = await long((song, from) => {
      if (from === after && once) happens(song);
      once &&= from !== after;
    });
    assert.match(await read(1, 'Lead'), says, what);
    assert.deepEqual(asked, expected, what);
    await hangUp();
  }
});

test('a piece that fails once is asked for again, and one that always fails ends it soon', async () => {
  for (const [fails, says, expected] of [[1, /: 250 notes\./, [0, 99, 99, 199]], [Infinity, /as it should: No answer in time \(-25204\)\. Nothing in the song was changed\.$/, [0, 99, 99, 0, 99, 99]]] as const) {
    let left: number = fails;
    const { read, asked, hangUp } = await long((_, from) => { if (from === 99 && left-- > 0) throw new Error('No answer in time (-25204)'); });
    assert.match(await read(1, 'Lead'), says);
    assert.deepEqual(asked, expected);
    await hangUp();
  }
});

test('a muted note is in the text, and the answer says that Logic does not play it', async () => {
  const { logic, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 960, 1920) }] });
  logic.regions.muted = [960];
  assert.match(await read(1, 'Lead'), /\n- 1 muted event \(bar 1\) is in the text like all others, and Logic doesn't play it\. Written back, it would sound\.$/);
  logic.regions.muted = [960, 1920];
  assert.match(await read(1, 'Lead'), /\n- 2 muted events \(the first in bar 1\) are in the text like all others, and Logic doesn't play them\. Written back, they would sound\.$/);
  await hangUp();
});

test('without a time signature nothing is guessed', async () => {
  const { logic, ask, read, hangUp } = await setUp({ tracks: [{ name: 'Lead', notes: at(0, 2880) }] });
  assert.match(await ask('logic_read_part', { track: 1, name: 'Lead' }), /^Logic hasn't told which time signature the song has, .* Ask again with time, like "4\/4" or "3\/4"\. If you don't know it, ask the person\. Nothing in the song was changed\.$/);
  assert.match(await read(1, 'Lead', { time: 'waltz' }), /"waltz" is not a time signature/);
  assert.equal(logic.panes['List Editors'], false);
  assert.match(await read(1, 'Lead', { time: '3/4' }), /\n\ntime 3\/4\n1-2 \| C3 \. \. \|/);
  await hangUp();
});

test('divisions other than sixteenths are noticed as soon as a number is too high for sixteenths', async () => {
  const { read, hangUp } = await setUp({ division: 8, tracks: [{ name: 'Lead', notes: at(0, 300) }] });
  assert.match(await read(1, 'Lead'), /doesn't count in sixteenths here, as it does in a new song/);
  await hangUp();
});
