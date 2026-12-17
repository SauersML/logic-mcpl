import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { canShow } from '../src/tools/show.js';
import { together } from './together.js';

const SHUT = { Mixer: false, Editors: false, 'List Editors': false, 'Smart Controls': false };

async function studio() {
  const all = await together('mcpl', { tracks: ['nylon', { name: 'voice', kind: 'audio' }], tempo: 78 });
  return { ...all, show: (what: string, shown?: boolean) => all.ask('logic_show', { what, ...(shown !== undefined && { shown }) }) };
}

test('what is opened stays open, and its faders come along', async () => {
  const { logic, show, hangUp } = await studio();
  assert.match(await show('mixer'), /^The Mixer is open now\.\n\n"Untitled" .*\n[^]*\n1 {2}"nylon" .* 0\.0 {2}C {4}selected\n2 {2}"voice" .* 0\.0 {2}C$/);
  assert.match(await show('mixer', true), /^The Mixer was open already\.\n\n/);
  assert.match(await show('smart controls'), /^The Smart Controls are open now\. Logic has closed the Mixer for that\.\n\nTrack 1 "nylon"[^]*\n\nThe knobs can't be read in words yet\.$/);
  assert.deepEqual(logic.panes, { ...SHUT, 'Smart Controls': true });
  assert.equal(await show('smart controls', false), 'The Smart Controls are closed now.');
  assert.match(await show('automation'), /^Automation is shown now\.\n\nTrack 1 "nylon"[^]*\n\nThe lines can't be read in words yet\.$/);
  assert.equal(await show('automation', false), 'Automation is hidden now.');
  assert.deepEqual([logic.panes, logic.automation.shown], [SHUT, false]);
  logic.wires.ui!.photo = async () => new Uint8Array();
  assert.match(await show('automation'), /in words yet\. logic_look with picture: true shows them\.$/);
  await hangUp();
});

test('the piano roll comes with its notes', async () => {
  const { logic, show, hangUp } = await studio();
  logic.wires.ui!.regions = async () => [{ name: 'strum', track: 1, start: '1 bar', end: '3 bars' }];
  logic.wires.ui!.roll = async () => (logic.panes.Editors && logic.tab === 'Piano Roll' ? { region: 'strum', track: 'nylon', notes: [{ at: '1 bar', pitch: 40 }, { at: '2 bars 2 beats', pitch: 64 }] } : null);
  assert.equal(await show('piano roll'), 'The piano roll is open now.\n\nTrack 1 "nylon": volume 0.0 dB, pan C\n  regions: "strum" bars 1-2\n  notes: 2 in bars 1-2, E1 to E3 in "strum", as far as the piano roll shows them\n  not looked at: sound, effects, lines');
  logic.tab = 'Score';
  assert.equal(await show('piano roll', false), "The piano roll isn't open. The editor shows something else, and that was left alone.");
  assert.equal(logic.panes.Editors, true);
  assert.match(await show('piano roll'), /^The piano roll is open now\.\n\nTrack 1 /);
  assert.equal(logic.tab, 'Piano Roll');
  assert.equal(await show('piano roll', false), 'The piano roll is closed now.');
  assert.equal(await show('piano roll', false), 'The piano roll was closed already.');
  await hangUp();
});

test('all that these calls have changed can be put back at once, and what the person did stays', async () => {
  const { logic, ask, show, hangUp } = await studio();
  assert.equal(await show('as it was'), 'There is nothing to put back.');
  logic.pane('Mixer', true);
  await show('piano roll');
  await show('smart controls');
  await show('automation');
  assert.equal(await show('as it was'), 'The window is as it was before.');
  assert.deepEqual([logic.panes, logic.automation.shown], [{ ...SHUT, Mixer: true }, false]);
  assert.equal(await show('as it was'), 'There is nothing to put back.');

  await show('automation');
  await show('smart controls');
  logic.pane('Smart Controls', false); // by the person
  assert.equal(await show('as it was'), 'The window is as it was before.');
  assert.deepEqual([logic.panes, logic.automation.shown], [{ ...SHUT, Mixer: true }, false]);

  logic.pane('Editors', true);
  logic.tab = 'Score';
  await show('piano roll');
  assert.equal(await show('as it was'), 'The window is as it was before. Only the editor is still at the piano roll; it showed something else.');

  await show('automation');
  Object.assign(logic.front, { title: 'Other - Tracks', project: '/Music/Logic/Other.logicx/' });
  assert.match(await ask('logic_session'), /^"Other"/); // from here on, calls are for this one
  assert.equal(await show('as it was'), 'There is nothing to put back.');
  assert.equal(logic.automation.shown, true);
  await hangUp();
});

test('after a line automation is as it was: hidden, or in sight if the person had it there', async () => {
  const { logic, ask, show, hangUp } = await studio();
  const draw = (curve: string) => ask('logic_automate', { name: 'nylon', what: 'volume', curve });
  const { lane } = logic.wires.ui!, seen: boolean[] = [];
  logic.wires.ui!.lane = async (...asked) => { const says = await lane!(...asked); seen.push(logic.automation.shown); return says; };
  assert.match(await draw('1 -12 ~ 3 -6'), /^The volume of track 1 "nylon" moves now/);
  assert.deepEqual([seen.length > 0 && seen.every(Boolean), logic.automation.shown], [true, false], 'in sight only while the points are made');
  assert.equal(await show('as it was'), 'There is nothing to put back.');
  assert.match(await draw('1 -12 ~ 3 -6'), /moves like that already/);
  assert.equal(logic.automation.shown, false);

  logic.automation.shown = true; // by the person
  assert.match(await draw('17 -12 ~ 19 -6'), /moves now/);
  assert.deepEqual([await show('as it was'), logic.automation.shown], ['There is nothing to put back.', true]);
  assert.match(await draw('17 -12 ~ 19 -6'), /moves like that already/);
  assert.equal(logic.automation.shown, true);
  await hangUp();
});

test('after a line that broke off it is as it was, too', async () => {
  const { logic, ask, hangUp } = await studio();
  const { menu } = logic.wires.ui!;
  let points = 0;
  logic.wires.ui!.menu = async (path, seen) => {
    if (path.at(-1)!.startsWith('Create 1 Automation Point') && ++points === 2) throw new Error('macOS would not press the menu item. Nothing was pressed.');
    return menu(path, seen);
  };
  const half = await ask('logic_automate', { name: 'nylon', what: 'volume', curve: '1 -12 ~ 3 -6' });
  assert.match(half, /1 of \d+ points were asked for/);
  assert.doesNotMatch(half, /Automation was/);
  assert.equal(logic.automation.shown, false);
  await hangUp();
});

test('if automation can not be hidden again after a line, the answer says so', async () => {
  const { logic, ask, show, hangUp } = await studio();
  const draw = (curve: string) => ask('logic_automate', { name: 'nylon', what: 'volume', curve });
  const { pane } = logic.wires.ui!;
  logic.wires.ui!.pane = async () => 'unknown'; // the switch does nothing
  const left = "Automation was shown for this, and may still be: Logic was asked once to hide it, and it can't be seen that it did. logic_show can hide it again.";
  const said = await draw('9 -6 ~ 11 -12');
  assert.match(said, /^The volume of track 1 "nylon" moves now/);
  assert.ok(said.endsWith(`\n\n${left}`), said);
  assert.equal(logic.automation.shown, true);
  logic.wires.ui!.pane = pane;
  assert.equal(await show('automation', false), 'Automation is hidden now.');

  logic.front.typing = true; // it was never shown, so nothing is said about it
  assert.doesNotMatch(await draw('17 -6 ~ 19 -12'), /Automation was/);
  await hangUp();
});

test('what did not work is told, with what is different now, and what has nothing to do with it does no harm', async () => {
  const cases: [string, string, (logic: SimLogic) => void, RegExp][] = [
    ['an audio track has no piano roll', 'piano roll', (logic) => logic.select(logic.tracks[1]!), /^Only in part: the editor is open now, but it has no piano roll for what is selected\. It has one for a region with notes: select such a track first, with logic_set_track\.$/],
    ['the same with the editor open before', 'piano roll', (logic) => { logic.select(logic.tracks[1]!); logic.panes.Editors = true; }, /^The editor is open, but it has no piano roll for what is selected\. .* with logic_set_track\. Nothing was done\.$/],
    ['nothing is selected', 'automation', (logic) => { logic.selected = logic.stereoOut; }, /^Automation is shown now\.\n\nNot exactly one track is selected, so there may be nothing to see\. logic_set_track selects one\./],
    ['Logic does nothing', 'mixer', (logic) => { logic.wires.ui!.pane = async () => 'unknown'; }, /^Unknown: Logic was asked once to show the Mixer, and it can't be seen that it did\. Look with logic_look before you try again\.$/],
    ['macOS refuses', 'mixer', (logic) => { logic.wires.ui!.pane = async () => { throw new Error('macOS would not press the switch for Mixer (error -25202). Nothing was pressed.'); }; }, /^macOS would not press the switch for Mixer \(error -25202\)\. Nothing was done\.$/],
    ['no switch to be sure of', 'automation', (logic) => { logic.wires.ui!.views = async () => ({}); }, /^It can't be told for certain which switch in Logic's window is for the automation, so only the person can press it\. Nothing was done\.$/],
    ["a switch elsewhere can't be read", 'mixer', (logic) => { logic.wires.ui!.views = async () => { throw new Error('no'); }; }, /^The Mixer is open now\.\n/],
    ['someone types', 'mixer', (logic) => { logic.front.typing = true; }, /^Someone is typing in Logic\. Nothing was done\.$/],
  ];
  for (const [claim, what, before, why] of cases) {
    const { logic, show, hangUp } = await studio();
    before(logic);
    assert.match(await show(what), why, claim);
    await hangUp();
  }
});

test('what was opened before something went wrong can be put back, too', async () => {
  const { logic, show, hangUp } = await studio();
  logic.select(logic.tracks[1]!);
  assert.match(await show('piano roll'), /^Only in part: the editor is open now/);
  assert.equal(await show('as it was'), 'The window is as it was before.');
  assert.deepEqual(logic.panes, SHUT);
  await hangUp();
});

test('it is only offered where Logic\'s window can be read and pressed', async () => {
  assert.equal(canShow(undefined), false);
  const { logic, hangUp } = await studio();
  const { views, ...rest } = logic.wires.ui!;
  assert.deepEqual([canShow(logic.wires.ui), canShow(rest), typeof views], [true, false, 'function']);
  await hangUp();
});
