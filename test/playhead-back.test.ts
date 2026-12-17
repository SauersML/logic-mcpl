/**
 * A tool that needs the playhead gives it back to the person. An agent and a person are at the same simulated Logic. It says nothing
 * about what the real one does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

const BAR = 3840;
/** Bar 17, beat 3: nobody gets there by chance. */
const THEIRS = 16 * BAR + 2 * 960;
const PART = { part: '5 | C3 . . . |', track: 2, name: 'Bass' };
const DONE = /^1 note is on track 2 "Bass", bar 5: /;

async function studio() {
  const song = await together('mcp', { tracks: ['Drums', 'Bass'], tempo: 120 });
  const { logic } = song;
  logic.locate(THEIRS);
  await logic.clock.pass(3000);
  return song;
}

test('after a part the playhead is where the person had it, and nothing is said about it', async () => {
  const { logic, ask, hangUp } = await studio();
  for (const part of ['5 | C3 . . . |', '1 | C3 . . . |']) {
    assert.doesNotMatch(await ask('logic_write_part', { ...PART, part }), /playhead/);
    assert.equal(logic.position, THEIRS, part);
  }
  await hangUp();
});

test('the same after some bars were played, and after the locators were looked at', async () => {
  const { logic, ask, hangUp } = await studio();
  logic.panes.Mixer = true;
  assert.match(await ask('logic_play_through', { firstBar: 3, lastBar: 4 }), /^Played bars 3-4 and stopped\./);
  assert.equal(logic.position, THEIRS);
  assert.match(await ask('logic_locators', { left: 9, right: 17 }), /^The left locator is at bar 9, the right one at bar 17\./);
  assert.equal(logic.position, THEIRS);
  await hangUp();
});

test('where the person puts it meanwhile, it stays', async () => {
  // Logic takes 200 ms to paste here. Whoever moves it before that takes the notes along, and the answer says where they are.
  for (const [after, said] of [[300, DONE], [100, /^They should begin at bar 5\. The notes are in the song: on track 2, bar 31\. Edit > Undo in Logic takes them back\.$/]] as const) {
    const { logic, ask, hangUp } = await studio();
    const { menu } = logic.wires.ui!;
    logic.wires.ui!.menu = async (path, seen) => {
      const done = await menu(path, seen);
      if (path.at(-1) === 'Paste') logic.clock.after(after, () => logic.locate(30 * BAR));
      return done;
    };
    assert.match(await ask('logic_write_part', PART), said);
    assert.equal(logic.position, 30 * BAR);
    await hangUp();
  }
});

test('whoever moves it between two steps of ours gets it back to there, not to where it was at first', async () => {
  const { logic, ask, hangUp } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    const done = await menu(path, seen);
    if (path.at(-1) === 'Cut') logic.locate(30 * BAR);
    return done;
  };
  assert.match(await ask('logic_write_part', PART), DONE);
  assert.equal(logic.position, 30 * BAR);
  await hangUp();
});

test('somebody who plays by then keeps on playing', async () => {
  const { logic, ask, hangUp } = await studio();
  const { menu, playhead } = logic.wires.ui!;
  let [pasted, sent] = [false, 0];
  logic.wires.ui!.menu = async (path, seen) => {
    const done = await menu(path, seen);
    if (path.at(-1) === 'Paste') {
      pasted = true;
      logic.clock.after(100, () => logic.play());
    }
    return done;
  };
  logic.wires.ui!.playhead = async (...place) => {
    if (pasted) sent++;
    return playhead!(...place);
  };
  await ask('logic_write_part', PART);
  assert.deepEqual([logic.state, pasted, sent], ['playing', true, 0]);
  await hangUp();
});

test('if it can not be put back, the answer says where it was', async () => {
  const { logic, ask, hangUp } = await studio();
  delete logic.wires.ui!.playhead;
  assert.match(await ask('logic_write_part', { ...PART, part: '1 | C3 . . . |' }), /The playhead was at 17 3 1 1 before this, and it couldn't be put back: nothing here can move it there yet\.$/);
  assert.equal(logic.position, 0);
  await hangUp();
});

test('if nobody knows where it was, the answer says so, and where it is now', async () => {
  const { ask, hangUp } = await together('mcp', { tracks: ['Drums', 'Bass'], tempo: 120, showsPlace: false });
  const said = await ask('logic_write_part', PART);
  assert.match(said, DONE);
  assert.match(said, /The playhead is at \d+ 1 1 1 now, and where it was before this couldn't be read\.$/);
  assert.doesNotMatch(await ask('logic_write_part', { ...PART, part: '9 | C3 . . . |' }), /playhead/, 'from then on the clock shows it');
  await hangUp();
});

test('if a window of Logic\'s is open in the end, it can\'t go back, and the answer says so', async () => {
  const { logic, ask, hangUp } = await studio();
  const { menu } = logic.wires.ui!;
  logic.wires.ui!.menu = async (path, seen) => {
    const done = await menu(path, seen);
    if (path.at(-1) === 'Paste') logic.clock.after(200, () => logic.openDialog('The disk is too slow.')); // right after the notes are there
    return done;
  };
  assert.match(await ask('logic_write_part', PART), /The playhead was at 17 3 1 1 before this, and it couldn't be put back: Logic doesn't say now what it does\. A window of its own may be open\./);
  await hangUp();
});

test('to bar 1 it goes back even where nothing else can move it', async () => {
  const { logic, ask, hangUp } = await studio();
  delete logic.wires.ui!.playhead;
  logic.panes.Mixer = true;
  await ask('logic_transport', { action: 'to start' });
  assert.match(await ask('logic_play_through', { lastBar: 2 }), /^Played bars 1-2 and stopped\./);
  assert.equal(logic.position, 0);
  await hangUp();
});

test('where the agent has asked for it, it stays', async () => {
  const { logic, ask, hangUp } = await studio();
  assert.equal(await ask('logic_transport', { action: 'to start' }), 'At bar 1.');
  await logic.clock.pass(3000);
  assert.equal(logic.position, 0);
  assert.equal(await ask('logic_playhead', { at: '9' }), 'The playhead is at 9 1 1 1.');
  await logic.clock.pass(3000);
  assert.equal(logic.position, 8 * BAR);
  assert.match(await ask('logic_write_part', PART), DONE);
  assert.equal(logic.position, 8 * BAR, 'and from then on that is where the person has it');
  await hangUp();
});
