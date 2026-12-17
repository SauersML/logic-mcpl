/** The mix as logic_session shows it: what the desk can prove, and nothing else. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { together } from './together.js';

/** The line of each track, without the level's picture. */
const rows = (look: string) => look.split('\n').filter((line) => /^ *\d+ +"/.test(line)).map((line) => line.replace(/[▁▂▃▄▅▆▇█] +/u, '').replace(/ {2,}/g, '  ').trim());

test('what was set is in the next look, and it is no news', async () => {
  const { logic, ask, hangUp } = await together('mcpl', { tracks: ['Drums', 'Bass', { name: 'Keys', volumeDb: -7.3, pan: 12 }] });
  assert.deepEqual(rows(await ask('logic_session')), ['1  "Drums"  0.0  C  selected', '2  "Bass"  0.0  C', '3  "Keys"  ≈-7.3  R12']);
  await ask('logic_set_track', { track: 2, name: 'Bass', volumeDb: -6, pan: -20, mute: true });
  const look = await ask('logic_session');
  assert.equal(rows(look)[1], '2  "Bass"  -6.0  L20  muted');
  assert.match(look, /≈ is our own estimate/);
  assert.doesNotMatch(look, /lower or higher/);
  assert.doesNotMatch(look, /Since you last looked/); // before, its own mute came back to it as news

  // The person moves a fader. The next look has it.
  await logic.clock.pass(3000);
  logic.tracks[0]!.volumeDb = -3;
  logic.tracks[0]!.pan = 5;
  logic.show();
  await logic.clock.pass(1000);
  assert.equal(rows(await ask('logic_session'))[0], '1  "Drums"  ≈-3.0  R5  selected');
  await hangUp();
});

test('a track that follows our line says so, and turning it up doesn\'t pretend to help', async () => {
  const { logic, ask, hangUp } = await together('mcpl', { tracks: ['Drums', 'Bass'] });
  assert.match(await ask('logic_automate', { track: 2, name: 'Bass', what: 'volume', curve: '3 0 ~ 5 -inf' }), /^The volume of track 2 "Bass" moves now/);
  await logic.wires.ui!.playhead!(logic.front, 6);
  await logic.clock.pass(3000);
  const look = await ask('logic_session');
  assert.deepEqual(rows(look), ['1  "Drums"  0.0  C  selected', '2  "Bass"  -∞  C  (volume follows a line)']);
  assert.match(look, /\nWhat follows a line \(logic_automate\) stands where the line is at the playhead, and moves when the song plays\. A line that the person has taken back can't be told from here\./);

  assert.match(await ask('logic_set_track', { track: 2, name: 'Bass', volumeDb: -3 }), /^Track 2 "Bass": volume -3\.0 dB .*\. But logic_automate has drawn a line for its volume: when the song plays, that counts, and not what was set now\./);
  for (const [track, name, set] of [[2, 'Bass', { pan: 10 }], [2, 'Bass', { mute: true }], [1, 'Drums', { volumeDb: -3 }]] as const) {
    assert.doesNotMatch(await ask('logic_set_track', { track, name, ...set }), /line/);
  }

  // A new track above it: now it is number 3.
  await ask('logic_set_track', { track: 1, name: 'Drums', select: true });
  await ask('logic_add_track');
  assert.deepEqual(rows(await ask('logic_session')).map((row) => /^\d+ {2}"[^"]+"/.exec(row)![0] + (row.includes('follows a line') ? ' *' : '')), ['1  "Drums"', '2  "Inst 3"', '3  "Bass" *']);
  await hangUp();
});

test('a line that may have been taken back only may be followed, until it is drawn again', async () => {
  const { ask, hangUp, logic } = await together('mcpl', { tracks: ['Drums', 'Bass'] });
  const line = { track: 2, name: 'Bass', what: 'volume', curve: '3 0 ~ 7 -12' };
  const bass = async () => rows(await ask('logic_session'))[1]!;
  await ask('logic_automate', line);
  assert.match(await bass(), /\(volume follows a line\)/);

  // Which step an Undo takes back has another name each time, so any of them makes us unsure.
  assert.match(await ask('logic_do', { command: '+1 Semitone' }), /pressed/);
  assert.match(await bass(), /\(volume follows a line\)/);
  const asked = await ask('logic_do', { command: 'Undo Transpose' });
  await ask('logic_do', { command: 'Undo Transpose', yes: JSON.parse(/yes: (".*")\. Nothing/.exec(asked)?.[1] ?? assert.fail(asked)) });
  assert.match(await bass(), /\(volume may follow a line\)/);
  assert.match(await ask('logic_session'), /Where it says "may", something was undone since/);
  const shorter = { ...line, curve: '3 -3 ~ 4 -6' };
  assert.match(await ask('logic_automate', shorter), /^As we have left it, the volume of track 2 "Bass" still moves after the last place you have written/, 'it is still there');
  assert.match(await bass(), /\(volume may follow a line\)/);
  assert.match(await ask('logic_set_track', { track: 2, name: 'Bass', volumeDb: -3 }), / logic_automate has drawn a line for its volume\. It may be gone by now, but if it is still there, it counts/);

  logic.automation.line(logic.tracks[1]!, 'Volume').length = 0; // and now it is gone
  assert.match(await ask('logic_automate', shorter), / moves now, /);
  assert.match(await bass(), /\(volume follows a line\)/);
  await hangUp();
});

test('a look right after the first selection has the levels, too', async () => {
  const { ask, hangUp } = await together('mcp', { tracks: ['Drums', { name: 'nylon', volumeDb: -20 }, 'Keys'] });
  assert.match(await ask('logic_set_track', { track: 2, name: 'nylon', select: true }), /selected/);
  assert.deepEqual(rows(await ask('logic_session')), ['1  "Drums"  0.0  C', '2  "nylon"  <-9.0  C  selected', '3  "Keys"  0.0  C']);
  await hangUp();
});

test('a look right after somebody has clicked on a track has them, too', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', { name: 'nylon', volumeDb: -20 }, 'Keys'] });
  logic.select(logic.tracks[1]!);
  assert.deepEqual(rows(await ask('logic_session')), ['1  "Drums"  0.0  C', '2  "nylon"  <-9.0  C  selected', '3  "Keys"  0.0  C']);
  await hangUp();
});

test('out of the desk\'s view a level stays as it was last seen, with its age', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: Array.from({ length: 12 }, (_, i) => `Part ${i + 1}`) });
  await ask('logic_set_track', { track: 1, name: 'Part 1', volumeDb: -6 });
  assert.match(rows(await ask('logic_session'))[0]!, /^1 {2}"Part 1" {2}-6\.0 {2}C {2}selected$/);
  await ask('logic_set_track', { track: 12, name: 'Part 12', select: true });
  await logic.clock.pass(60_000);
  const look = rows(await ask('logic_session'));
  assert.match(look[0]!, /-6\.0 {2}C {2}\(level seen \d+ s ago\)$/);
  assert.match(look[11]!, /^12 {2}"Part 12" {2}0\.0 {2}C {2}selected$/);
  await hangUp();
});

test('while Logic plays, automation may move the faders, so the last level from before stays', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', 'Bass'] });
  await ask('logic_session');
  await ask('logic_transport', { action: 'play' });
  await logic.clock.pass(10_000);
  logic.tracks[1]!.volumeDb = -20;
  logic.show();
  await logic.clock.pass(1000);
  assert.match(rows(await ask('logic_session'))[1]!, /^2 {2}"Bass" {2}0\.0 {2}C {2}\(level seen 1\d s ago\)$/);
  await ask('logic_transport', { action: 'stop' });
  await logic.clock.pass(1000);
  assert.equal(rows(await ask('logic_session'))[1], '2  "Bass"  <-9.0  C');
  await hangUp();
});

test('no level is shown for a track that the desk can\'t tell from another', async () => {
  // A row of twins, and one of them out of sight in Logic's window: the count disagrees.
  const { ask, hangUp } = await together('mcp', { tracks: ['Kick', 'Same', { name: 'Same', volumeDb: -20, noHeader: true }, 'Same', 'Bass'] });
  const look = await ask('logic_session');
  assert.deepEqual(rows(look).map((row) => row.split('  ')[2]), ['0.0', '?', '?', '?']);
  await hangUp();
});
