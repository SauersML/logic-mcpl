import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTool } from '../src/tools/check.js';
import type { Condition } from '../src/wires.js';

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
    /Slow: something on this Mac has put Logic Pro, logic-mcpl and logic-mcpl's helper behind all other programs\. The sound can drop out/);
});

test('if Logic cannot be reached at all, the reason is the answer', async () => {
  assert.equal(await checkTool(async () => 'The helper program ended.').run({}, new AbortController().signal), 'The helper program ended.');
});
