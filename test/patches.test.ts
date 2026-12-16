import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withPacks } from '../src/mac/packs.js';
import { readSounds } from '../src/mac/patches.js';
import { findSounds, readTags } from '../src/sounds.js';
import type { Sound } from '../src/sounds.js';
import { findTool } from '../src/tools/find.js';

type Tag = string | [pair: string, weight: number];

/** A patch's list about itself, in the shape Logic 13.0.1 keeps it. */
function tags(about: Record<string, Tag[]>, needs?: string[] | 'says nothing'): string {
  const dict = (tag: Tag) => (typeof tag === 'string' ? `<dict><key>MASKTagLabel</key><string>${tag}</string></dict>`
    : `<dict>\n<key>MASKTagLabel</key>\n<string>${tag[0]}</string>\n<key>MASKTagWeight</key>\n<real>${tag[1]}</real>\n</dict>`);
  const list = needs === undefined || needs === 'says nothing' ? '' : `<key>MASKAssetDependencies</key><array>${needs.map((file) => `<string>${file}</string>`).join('\n')}</array>`;
  return `<?xml version="1.0"?><plist version="1.0"><dict>${needs === 'says nothing' ? '' : `<key>MASKContentInfo</key><dict>${list}</dict>`}
    <key>MASKTagging</key><dict>${Object.entries(about).map(([key, all]) => `<key>${key}</key>\n<array>${all.map(dict).join('\n')}</array>`).join('\n')}</dict></dict></plist>`;
}

test('a patch says in its own words how it sounds', () => {
  const { words, plugIns, stack, needs } = readTags(tags({
    'Sound Descriptors': [['Cold / Warm', 0.66], ['Bright / Dark', 1], ['Soft / Hard', 0.5], ['Tonal / Non-Tonal', 0]],
    'Development Over Time': [['Fast / Slow Attack', 0]],
    Genres: [['Ambient', 1], ['Techno', 0]],
    PlugIns: ['Software Instrument', 'ES2'],
    'General Characteristics': ['Track Stack'],
    Maintenance: [['Progress', 1]],
  }, ['/there/R&amp;B.caf']));
  assert.deepEqual(words, ['dark', 'fast attack', 'ambient', 'warm']);
  assert.deepEqual([plugIns, stack, needs], [['ES2'], true, ['/there/R&B.caf']]);
  assert.equal(readTags(tags({}, 'says nothing')).needs, undefined);
});

/** A Logic with these patches, by path. */
function logic(patches: Record<string, string | undefined>, files: string[] = []): { app: string; library: string } {
  const home = mkdtempSync(join(tmpdir(), 'sounds-'));
  const app = join(home, 'Logic Pro.app'), library = join(home, 'library');
  mkdirSync(join(app, 'Contents/Resources/Library.bundle/Patches/Instrument'), { recursive: true });
  mkdirSync(join(app, 'Contents/Resources/UniversalPatches/Instrument'), { recursive: true });
  for (const [path, plist] of Object.entries(patches)) {
    const folder = join(app, 'Contents/Resources/UniversalPatches/Instrument', `${path}.patch`);
    mkdirSync(folder, { recursive: true });
    if (plist !== undefined) writeFileSync(join(folder, 'com.apple.musicapps.tags.plist'), plist);
  }
  for (const file of files) {
    mkdirSync(join(library, file, '..'), { recursive: true });
    writeFileSync(join(library, file), '');
  }
  return { app, library };
}

test('a sound is here only if all it needs is', () => {
  const { app, library } = logic({
    'Synthesizer/Pad/Needs nothing': tags({}),
    'Strings/Has all': tags({}, ['LOGIC_CONTENT/Samples/Bows &amp; Co/a.caf', '/Library/Application Support/com.apple.musicapps.content/Samples/b.caf']),
    'Strings/Lacks one': tags({}, ['LOGIC_CONTENT/Samples/Bows &amp; Co/a.caf', 'LOGIC_CONTENT/Samples/c.caf']),
    'Strings/Lacks an echo room': tags({}, ['LOGIC_CONTENT/Impulse Responses/hall.sdir']),
    "Keyboard/Doesn't say": tags({}, 'says nothing'),
    'Bass/Has no list': undefined,
    'Drums/z01 Kit Pieces/Kick': tags({}),
    'z_Legacy/Old': tags({}),
  }, ['Samples/Bows & Co/a.caf', 'Samples/b.caf']);
  const sounds = readSounds(app, [library]);
  assert.deepEqual(sounds.filter(({ here }) => here).map(({ name }) => name).sort(), ['Has all', 'Needs nothing', 'Old']);
  assert.deepEqual(sounds.filter(({ here }) => !here).map(({ name }) => name).sort(), ["Doesn't say", 'Has no list', 'Lacks an echo room', 'Lacks one']);
  assert.deepEqual(sounds.find(({ name }) => name === 'Old')?.place, ['Legacy']);
  assert.throws(() => readSounds('/no/such.app'), /^Error: There is no \/no\/such\.app on this computer/);
});

const sound = (name: string, place: string, words: string, more: Partial<Sound> = {}): Sound => (
  { name, place: place.split(' > '), words: words.split(', '), plugIns: [], stack: false, here: true, ...more });

const SOUNDS = [
  sound('Grand Organ', 'Keyboard > Organ', 'wide, vintage'),
  sound('Synth Piano', 'Synthesizer > Keyboard', 'digital, soft'),
  sound('Wide Suitcase', 'Keyboard > Electric Piano', 'analog, warm, 70s'),
  sound('Warm Tides', 'Synthesizer > Pad', 'bright, evolving'),
  sound('Glass Pad', 'Synthesizer > Pad', 'cold, bright'),
  sound('Tough Kit', 'Drums > Electronic Drums', 'aggressive', { stack: true }),
  sound('Steinway Grand Piano', 'Keyboard > Acoustic Piano', 'warm', { here: false, packs: [{ name: 'Studio Pianos', bytes: 3_510_000_000 }] }),
];

test('a sound is found by name, by folder and by character', () => {
  const first = (wish: string) => findSounds(SOUNDS.filter(({ here }) => here), wish, 1)[0]?.sound.name;
  assert.equal(first('glass pad'), 'Glass Pad');
  assert.equal(first('a warm pad please'), 'Warm Tides');
  assert.equal(first('cold pads'), 'Glass Pad');
  assert.equal(first('rhodes'), 'Wide Suitcase');
  assert.equal(first('drums'), 'Tough Kit');
  assert.notEqual(first('grand piano'), 'Grand Organ', 'the last word is the thing itself');
  assert.equal(first('bagpipe'), undefined);
  const pads = [sound('Warm Arp Pad', 'Synthesizer > Arpeggiated', 'cold, mellow'), sound('Warm Synth Pad', 'Synthesizer > Pad', 'warm, pad')];
  assert.deepEqual(findSounds(pads, 'warm pad', 2).map(({ sound: { name } }) => name), ['Warm Synth Pad', 'Warm Arp Pad'], 'not warm by its name only');
});

test('the answer says what is missing, and what would need a download', () => {
  const tool = findTool(() => assert.fail('commands were not asked for'), { has: (name) => name !== 'logic_sound', isEditing: false }, () => SOUNDS);
  const answer = (said: string) => tool.run({ for: said, among: 'sounds' }, new AbortController().signal) as string;
  assert.match(answer('grand piano'), /^Of Logic's own .*\nWhat fits "grand piano" best can't be chosen from here:\n- As far as we can tell, they need a download first, and that is for the person to decide: Keyboard > Acoustic Piano > Steinway Grand Piano \(in Apple's sound pack "Studio Pianos", 3\.5 GB\)\.\nNo acoustic piano is ready\. Nearest by name:\n1\. .* > (?:Synth Piano|Wide Suitcase)\n   .*Not known as "grand"\.\n/, 'before all electric ones');
  assert.doesNotMatch(answer('synth piano'), /can't be chosen|Less close/, 'the best one is here');
  assert.match(answer('tough kit'), /^1\. Drums > Electronic Drums > Tough Kit\n   aggressive\. Brings several tracks/m);
  assert.doesNotMatch(answer('glass pad'), /download/);
  assert.match(answer('bagpipe'), /Nothing fits among those that are here/);
});

test('for a missing sound, Logic\'s own list names the packs that bring it, the smallest first', () => {
  const list = join(mkdtempSync(join(tmpdir(), 'logic-mcpl-packs-')), 'index.db');
  const [organ, piano] = [SOUNDS[0]!, sound('Steinway Grand Piano', 'Legacy > Piano', 'warm', { here: false })];
  const row = (path: string, name: string, bytes: number) => ({ path: `ADDI_CNT/Patches/Instrument/${path}.patch`, name, bytes });
  const answers = JSON.stringify([row('z_Legacy/Piano/Steinway Grand Piano', 'Big', 2e9), row('z_Legacy/Piano/Steinway Grand Piano', 'Small', 5e7), row('Keyboard/Organ/Grand Organ', 'Big', 2e9)]);
  assert.deepEqual(withPacks([organ, piano], list, () => assert.fail('there is no list')), [organ, piano]);
  writeFileSync(list, '');
  assert.deepEqual(withPacks([organ, piano], list, () => answers), [organ, { ...piano, packs: [{ name: 'Small', bytes: 5e7 }, { name: 'Big', bytes: 2e9 }] }]);
  for (const odd of [() => '', () => 'no such table: ZITEM', () => { throw new Error('sqlite3 is not there'); }]) assert.deepEqual(withPacks([piano], list, odd), [piano]);
});
