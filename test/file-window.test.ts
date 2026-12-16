import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileWindow } from '../src/tools/file-window.js';
import type { Clock, Control, DialogUi, UiWire } from '../src/wires.js';

const clock = { now: () => 0, after: (_ms: number, then: () => void) => { queueMicrotask(then); } } as unknown as Clock;
const FILE = '/Users/x/Music/Logic/parts/Kick.mid';
const shows = (folder: string): Control[] => [{ kind: 'PopUpButton', id: 'where popup', value: folder }, { kind: 'Button', name: 'Cancel' }, { kind: 'Button', name: 'Import', id: 'OKButton' }];

/** A window that stands in the folder Private. `byPath` says what becomes of the whole path. */
function open(byPath?: () => Promise<'pressed' | 'unknown' | 'no'>) {
  const did: string[] = [];
  let folder = 'Private';
  const dialog: DialogUi = {
    controls: async () => shows(folder),
    set: async (_seen, _which, to) => {
      did.push(`up to ${to}`);
      if (to !== 'Music') throw new Error('not offered');
      folder = String(to);
      return 'pressed';
    },
    press: async () => 'pressed',
    ...byPath && { byPath: async (_seen: Control[], path: string) => { did.push(`by path ${path}`); return byPath(); } },
  };
  const window = fileWindow({ dialog } as UiWire & { dialog: DialogUi }, clock, async (seen, path) => { did.push(`from ${seen[0]!.value} to ${path}`); return 'pressed'; });
  return { did, choose: () => window.choose(shows('Private'), FILE), moved: (to: string) => { folder = to; } };
}

test('a file is brought in by its whole path, whatever folder the window shows', async () => {
  for (const answer of ['pressed', 'unknown'] as const) {
    const { did, choose } = open(async () => answer);
    await choose();
    assert.deepEqual(did, [`by path ${FILE}`]);
  }
});

test('where that way is closed, the list is used, from where the window stands by then', async () => {
  const far = open(async () => 'no');
  await far.choose();
  assert.deepEqual(far.did, [`by path ${FILE}`, 'up to parts', 'up to Logic', 'up to Music', `from Music to ${FILE}`]);
  const near = open(async () => { near.moved('parts'); return 'no'; });
  await near.choose();
  assert.deepEqual(near.did, [`by path ${FILE}`, `from parts to ${FILE}`]);
  const without = open();
  await without.choose();
  assert.deepEqual(without.did, far.did.slice(1));
});

test('if a person has typed, the list is not tried either', async () => {
  const { did, choose } = open(async () => { throw new Error('Someone has typed meanwhile. The file was not opened.'); });
  await assert.rejects(choose(), /Someone has typed/);
  assert.deepEqual(did, [`by path ${FILE}`]);
});
