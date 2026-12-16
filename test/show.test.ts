import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { canShow } from '../src/tools/show.js';
import { together } from './together.js';

const OPEN = { Mixer: false, Editors: false, 'Smart Controls': false };

async function studio() {
  const all = await together('mcpl', { tracks: ['nylon', { name: 'voice', kind: 'audio' }], tempo: 78 });
  return { ...all, show: (what: string, open?: boolean) => all.ask('logic_show', { what, ...(open !== undefined && { open }) }) };
}

test('a part is opened, stays open, and is closed when asked', async () => {
  const { logic, show, hangUp } = await studio();
  assert.equal(await show('mixer'), 'The Mixer is open now.');
  assert.equal(await show('mixer', true), 'The Mixer was open already.');
  assert.equal(await show('smart controls'), 'The Smart Controls are open now. Logic has closed the Mixer for that.');
  assert.deepEqual(logic.panes, { ...OPEN, 'Smart Controls': true });
  assert.equal(await show('smart controls', false), 'The Smart Controls are closed now.');
  assert.equal(await show('automation'), 'Automation is shown now.');
  assert.equal(logic.automation.shown, true);
  assert.equal(await show('automation', false), 'Automation is hidden now.');
  assert.deepEqual([logic.panes, logic.automation.shown], [OPEN, false]);
  await hangUp();
});

test('the piano roll comes with what it shows', async () => {
  const { logic, ask, show, hangUp } = await studio();
  await ask('logic_session');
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

test('what did not work is told, with what is different now, and what has nothing to do with it does no harm', async () => {
  const cases: [string, string, (logic: SimLogic) => void, RegExp][] = [
    ['an audio track has no piano roll', 'piano roll', (logic) => logic.select(logic.tracks[1]!), /^Only in part: the editor is open now, but it has no piano roll for what is selected\. It has one for a region with notes: select such a track first, with logic_set_track\.$/],
    ['the same with the editor open before', 'piano roll', (logic) => { logic.select(logic.tracks[1]!); logic.panes.Editors = true; }, /^The editor was open already and stays so, but it has no piano roll/],
    ['Logic does nothing', 'mixer', (logic) => { logic.wires.ui!.pane = async () => 'unknown'; }, /^Unknown: Logic was asked once to show the Mixer, and it can't be seen that it did\. Look with logic_look before you try again\.$/],
    ['macOS refuses', 'mixer', (logic) => { logic.wires.ui!.pane = async () => { throw new Error('macOS would not press the switch for Mixer (error -25202). Nothing was pressed.'); }; }, /^macOS would not press the switch for Mixer \(error -25202\)\. Nothing was done\.$/],
    ['no switch to be sure of', 'automation', (logic) => { logic.wires.ui!.views = async () => ({}); }, /^It can't be told for certain which switch in Logic's window is for the automation\. Nothing was done\.$/],
    ['a switch elsewhere can\'t be read', 'mixer', (logic) => { logic.wires.ui!.views = async () => { throw new Error('no'); }; }, /^The Mixer is open now\.$/],
    ['someone types', 'mixer', (logic) => { logic.front.typing = true; }, /^Someone is typing in Logic\. Nothing was done\.$/],
  ];
  for (const [claim, what, before, why] of cases) {
    const { logic, show, hangUp } = await studio();
    before(logic);
    assert.match(await show(what), why, claim);
    await hangUp();
  }
});

test('it is only offered where Logic\'s window can be read and pressed', async () => {
  assert.equal(canShow(undefined), false);
  const { logic, hangUp } = await studio();
  const { views, ...rest } = logic.wires.ui!;
  assert.deepEqual([canShow(logic.wires.ui), canShow(rest), typeof views], [true, false, 'function']);
  await hangUp();
});
