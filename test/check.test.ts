import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTool } from '../src/tools/check.js';
import type { Condition, Front } from '../src/wires.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const FINE: Condition = { running: 1, greeted: true, locked: false, allowed: true, lowered: [] };

async function check(now: Partial<Condition>, problem?: string) {
  let looked = 0;
  const tool = checkTool(async () => ({ ...FINE, ...now }), async () => { looked++; return problem; });
  return { text: String(await tool.run({}, new AbortController().signal)), looked };
}

test('all open: it says so, and what only the person can see', async () => {
  const { text } = await check({});
  assert.match(text, /^Logic Pro is running\.\nPlay, record and faders: open\..*\nTrack names and menus: open\.\nCan't be seen from here: .*"Any"/);
  assert.doesNotMatch(text, /Slow/);
});

test('what is closed comes with the way to open it', async () => {
  assert.match((await check({ greeted: false })).text, /faders: closed\..*Control Surfaces > Setup .*"logic-mcpl" as its Output Port and Input Port/);
  assert.match((await check({ allowed: false })).text, /menus: closed\. .*Privacy & Security > Accessibility/);
  assert.match((await check({}, 'Someone is typing in Logic, so the list of tracks is from 5 s ago.')).text, /menus: Someone is typing in Logic, so/);
});

test('nobody looks at the windows when the screen is locked, Accessibility is not allowed, or Logic is not there', async () => {
  for (const now of [{ locked: true }, { allowed: false }, { running: 0 }]) assert.equal((await check(now)).looked, 0, JSON.stringify(now));
  assert.equal((await check({ running: 0, greeted: false })).text, "Logic Pro isn't running.");
  assert.match((await check({ running: 2 })).text, /^2 Logic Pros are running\. Only one may\./);
});

test('it names what stands behind all others, and only as a fact', async () => {
  assert.match((await check({ lowered: ['Logic Pro', 'logic-mcpl', "logic-mcpl's helper"] })).text,
    /Slow: something on this Mac gives Logic Pro, logic-mcpl and logic-mcpl's helper less computing time than all other programs\. The sound can drop out/);
});

test('it says which windows on the screen are Logic\'s, and that all others aren\'t', async () => {
  const said = async (screen: Condition['screen'], front: Front | Error = {}, now: Partial<Condition> = {}) => {
    let asked = 0;
    const tool = checkTool(async () => ({ ...FINE, ...now, screen }), undefined, [], false, undefined, async () => { asked++; if (front instanceof Error) throw front; return front; });
    const text = String(await tool.run({}, new AbortController().signal));
    return { line: text.split('\n').find((one) => one.startsWith('On the screen')), asked };
  };
  const rest = 'All other windows are from other programs or from macOS. This server has none of its own.';
  assert.deepEqual(await said({ windows: 0, front: false }), { line: "On the screen: no window of Logic's. What has come up there is from another program or from macOS. This server has no windows of its own.", asked: 0 });
  assert.equal((await said({ windows: 1, front: false }, { title: 'Night Bus - Tracks', dialog: null })).line, `On the screen: one window of Logic's, the one called "Night Bus - Tracks". Logic is behind another program. ${rest}`);
  assert.equal((await said({ windows: 4, front: true }, { title: 'Night Bus - Tracks', plugIn: true, dialog: 'Save changes?' })).line,
    `On the screen: 4 windows of Logic's, among them the one called "Night Bus - Tracks", a plug-in's and one that says "Save changes?". Logic is in front of the other programs. ${rest}`);
  assert.equal((await said({ windows: 2, front: false }, new Error('Someone is typing in Logic'))).line, `On the screen: 2 windows of Logic's. Logic is behind another program. ${rest}`);
  assert.equal((await said({ windows: 2, front: false }, { title: 'X' }, { allowed: false })).asked, 0);
  assert.equal((await said(undefined)).line, undefined);
});

test('it says when the Mac has far more to do than it can', async () => {
  assert.match((await check({ crowd: 7.9 })).text, /\nSlow: this Mac has far more to do than it can, about 8 programs for each processor\. One look at Logic can take over a minute then/);
  assert.doesNotMatch((await check({ crowd: 1.3 })).text, /Slow/);
});

test('what nobody has seen in the real Logic yet comes with what the person can do, and goes once it is open', async () => {
  const told = async (untried?: string) => {
    const asThere = untried === undefined ? undefined : await onTheMac(untried);
    const { ask, hangUp } = await together('mcp', undefined, undefined, (logic) => {
      logic.wires.check = async () => FINE; // the pretended one has none
      asThere?.(logic);
    });
    const text = await ask('logic_check');
    await hangUp();
    return text.split('\n').filter((line) => line.startsWith('- '));
  };
  const all = await told('');
  assert.equal(all.length, 16, all.join('\n'));
  for (const line of all) assert.match(line, /: .*\b(?:the person|you) .*[^.…]\.$/);
  for (const [untried, gone] of [
    ['rename', /^- Names for tracks/], ['flip', /^- Record enable and input monitoring/], ['playhead', /^- A later bar/], ['playhead,locators', /^- (?:A later bar|logic_locators)/], ['playhead,locators,section', /^- (?:A later bar|logic_locators|logic_section)/], ['playhead,lane', /^- (?:A later bar|logic_automate)/],
    ['playing', /^- Volume, pan, mute and solo while/],
    ['sends,effects,out', /^- logic_(?:effect|send)/], ['read,drag', /^- (?:logic_read_part|logic_select|Writing some bars)/],
  ] as const) assert.deepEqual(await told(untried), all.filter((line) => !gone.test(line)), untried);
  assert.match((await told('effects')).join('\n'), /^- Taking out an effect/m);
  assert.deepEqual(await told(), [], 'the pretended Logic has everything');
});

test('an open microphone and an armed track are named, and nobody takes them away from the person unasked', async () => {
  const tracks = () => [{ number: 4, name: 'Voice', monitor: true }, { number: 7, name: 'Keys', monitor: true, armed: true }, { number: 8, name: 'Bass' }];
  const says = async (canArm: boolean) => String(await checkTool(async () => FINE, undefined, [], false, undefined, undefined, { tracks, canArm }).run({}, new AbortController().signal));
  const [can, cannot] = [await says(true), await says(false)];
  assert.match(can, /Input monitoring is on at 4 "Voice" and 7 "Keys": .* ask the person first: .* all: true and monitor: false .*\nRecord enable is on at 7 "Keys": .* ask the person first: .* all: true and arm: false /);
  assert.match(cannot, /Input monitoring is on at 4 "Voice" and 7 "Keys": .* The person can switch it off, with the I button .*\nRecord enable is on at 7 "Keys": .* with the R button /);
  assert.doesNotMatch(cannot, /logic_set_track/, 'it has no such switch then');
});

test('if Logic cannot be reached at all, the reason is the answer', async () => {
  assert.equal(await checkTool(async () => 'The helper program ended.').run({}, new AbortController().signal), 'The helper program ended.');
});
