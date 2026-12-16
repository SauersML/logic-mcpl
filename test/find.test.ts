import { McplConnection } from '@animalabs/mcpl-core';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { serve } from '../src/app.js';
import { AREAS, areasOf, BESIDE } from '../src/areas.js';
import { Finder, meaning, readCommands } from '../src/commands.js';
import type { Command } from '../src/commands.js';
import { elsewhere, TOOLS } from '../src/elsewhere.js';
import { chosen, readTexts } from '../src/mac/texts.js';
import { findTool } from '../src/tools/find.js';
import { NOT_YET, PHRASES } from './phrases.js';
import { together } from './together.js';

/** A server with these tools, and no edit under way. For one with an edit, see server.test.ts. */
const offers = (has: (name: string) => boolean = () => true) => ({ has, isEditing: false });

/** Made up, in the form of Logic's two files. */
const STRINGS = String.raw`/* Alert Button
   Key Command (Global)
   Menu Item (Song > Send Off) */
"Sing" = "Sing";

/* Key command (Kazoo Window)
Key Command (Legacy Kazoo) */
"Buzz#key" = "Buzz \"Loudly\"…";

/*    Menu item (always disabled! Kazoo: View) */
"Tune" = "Tune";

/* Submenu Item (Song) */
"Send Off" = "Send Off";

/* Explanation why a menu item is disabled */
"it is asleep" = "it is asleep";

/* Key Command (Legacy Kazoo) */
"Wax Cylinder" = "Wax Cylinder";

/* Key Command (Global) */
"Sing %@" = "Sing %@";

/* Edit Menu
Plug-in Window menu */
"Unsing" = "Unsing";

/* Context menu item (Kazoo Window) */
"Polish" = "Polish";

/* Key Command for Stem Splitter Preset */
"Preset 9 (Kazoo)" = "Preset 9 (Kazoo)";

/* Menu item (Kazoo: Edit > Trim */
"Shorten" = "Shorten";

/* Edit Menu Bar Colors */
"Mauve" = "Mauve";
`;
const HELP = `<plist><dict>
  <key>KCE_001_Sing</key><dict><key>Anchor</key><string>a</string>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>High &amp; low.</string><key>Title</key><string>Sing</string></dict></dict>
  <key>PAB_002_Sing</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>Not this one.</string><key>Title</key><string>Sing</string></dict></dict>
  <key>AFE_003_Tune</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>One of two.</string><key>Title</key><string>Tune</string></dict></dict>
  <key>MIX_004_Tune</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>The other.</string><key>Title</key><string>Tune</string></dict></dict>
  <key>TCB_101_ContextSwapHum</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>Give the track this hum.</string><key>Title</key><string>Swap Hum</string></dict></dict>
  <key>TCB_115_ContextLike</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>Like it or not.</string><key>Title</key><string>Like / Unlike</string></dict></dict>
  <key>TCB_117_DeleteButton</key><dict>
    <key>_LOCALIZABLE_</key><dict><key>Text</key><string>Gone for good.</string><key>Title</key><string>Delete</string></dict></dict>
</dict></plist>`;

test("reads commands from Logic's notes, and only the explanation that is surely theirs", () => {
  assert.deepEqual(readCommands(STRINGS, HELP), [
    { name: 'Sing', keys: ['Global'], menus: ['Song > Send Off'], help: 'High & low.' },
    { name: 'Buzz "Loudly"…', keys: ['Kazoo Window'], menus: [], help: undefined },
    { name: 'Tune', keys: [], menus: ['Kazoo: View'], help: undefined },
    { name: 'Unsing', keys: [], menus: ['Edit'], help: undefined },
    { name: 'Polish', keys: [], menus: ['Kazoo Window: …'], help: undefined },
    { name: 'Preset 9 (Kazoo)', keys: ['Stem Splitter Preset'], menus: [], help: undefined },
    { name: 'Shorten', keys: [], menus: ['Kazoo: Edit > Trim'], help: undefined },
    { name: 'Swap Hum', keys: [], menus: ['Browser: …'], help: 'Give the track this hum.' },
    { name: 'Like', keys: [], menus: ['Browser: …'], help: 'Like it or not.' },
    { name: 'Unlike', keys: [], menus: ['Browser: …'], help: 'Like it or not.' },
  ]);
});

/** The commands that the phrases mean, and those that come close: names and places as in Logic 13.0.1. */
const some: Command[] = readFileSync(new URL('commands.txt', import.meta.url), 'utf8').trim().split('\n').map((line) => {
  const [name = '', keys, menus] = line.split(/ \| ?/);
  return { name, keys: keys ? keys.split('; ') : [], menus: menus ? menus.split('; ') : [] };
});

/** The phrases for which nothing right is among the first three answers, with what came instead. */
function lost(commands: Command[]): string[] {
  const tool = findTool(() => ({ commands }), offers((name) => name in TOOLS));
  return PHRASES.flatMap(([said, ...right]) => {
    const answer = tool.run({ for: said, count: 3 }, new AbortController().signal) as string;
    const names = [...answer.matchAll(/^(?:\d+\.|   or:) (.*?)(?: - (?:menu|key command) .*)?$/gm)].map(([, name]) => name!);
    return right.some((name) => names.includes(name)) ? [] : [`${said}: ${names.join(' / ')}`];
  });
}

// Which words are rare depends on the whole list, and this is a small part of it. So here a few may be missed.
test('nearly all everyday phrases find the right command', () => assert.ok(lost(some).length <= 5, lost(some).join('\n')));

const HERE = '/Applications/Logic Pro.app';
test("the same among all commands of the real Logic", { skip: !existsSync(HERE) && 'no Logic Pro on this computer' }, () => {
  const { commands } = readTexts(HERE);
  assert.ok(commands.length > 2000, `only ${commands.length} commands`);
  assert.deepEqual(lost(commands).map((line) => line.split(':')[0]), NOT_YET);
});

test('what deletes is found by whoever asks for it, and never more than that', () => {
  const finder = new Finder(some);
  const first = (said: string) => finder.find(said)[0]?.thing.name;
  assert.equal(first('add a marker here'), 'Create Marker');
  assert.equal(first('delete all automation on this track'), 'Delete All Automation on Selected Track');
});

test('says where a command is, puts the same ones together, and sends nobody to a tool that is missing', () => {
  const ask = (said: string, ...tools: string[]) => findTool(() => ({ version: '13.0.1', commands: some }), offers((name) => tools.includes(name)))
    .run({ for: said, count: 1 }, new AbortController().signal) as string;
  const lines = ask('export stems').split('\n');
  assert.equal(lines[0], `From the ${some.length} commands of Logic Pro 13.0.1:`);
  assert.match(lines[1]!, /^Not sure\. Rather read the area "bounce, export and share"/); // "stems" was only a guess
  assert.equal(lines[2], '1. All Tracks as Audio Files… - menu File > Export');
  assert.equal(lines[3], '   or: Export All Tracks as Audio Files… - key command (Global)');
  assert.match(lines[4]!, /^Nothing was pressed, and no tool here can press a command of Logic yet: .* tell the person where it is\.$/);
  assert.match(ask('export stems', 'logic_do'), /\nNothing was pressed\. What is in a menu of the menu bar, logic_do can press\.\n/);
  for (const said of ['toggle track freeze', 'all tracks as audio files', 'flatten take']) assert.doesNotMatch(ask(said), /Not sure/, said);
  assert.match(ask('freeze this track'), /1\. Toggle Track Freeze - key command \(Tracks\)[^]*we know no menu that has it\./);
  assert.match(ask('insert a reverb'), /1\. an effect\n {3}Not a command:/);
  assert.match(ask('play the song', 'logic_transport'), /1\. logic_transport\n/);
  assert.doesNotMatch(ask('play the song'), /logic_transport/);
  assert.match(ask('flibbertigibbet'), /^Nothing fits among the /);
});

test('our own tools come first when they are meant, and only then', () => {
  const tool = findTool(() => ({ commands: some }), offers((name) => name in TOOLS));
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  for (const said of ['play', 'pause the song', 'stop', 'record', 'start recording']) assert.match(answer(said), /\n1\. logic_transport\n/, said);
  for (const said of ['is Logic connected', 'why does nothing work']) assert.match(answer(said), /\n1\. logic_check\n/, said);
  assert.match(answer('add a marker at bar 9'), /\n1\. logic_markers\n/);
  assert.doesNotMatch(answer('copy this to another track'), /logic_/);
});

test('every tool that the server offers is known here, and stands in an area', async () => {
  const { offered, hangUp } = await together('mcp');
  const names = (await offered()).filter((name) => name !== 'logic_find' && name !== 'logic_do'); // these two are the way to all the others
  await hangUp();
  assert.ok(names.length > 6);
  assert.deepEqual(names.filter((name) => !TOOLS[name]), [], 'say in elsewhere.ts what people call this');
  const nowhere = names.filter((name) => !Object.values(BESIDE).flat().includes(name));
  assert.deepEqual(nowhere, ['logic_session', 'logic_listen'], 'say in areas.ts where this belongs');
  const tool = findTool(() => ({ commands: some }), offers());
  for (const said of ['bounce the song', 'mix down', 'how loud is my mix']) assert.match(tool.run({ for: said }, new AbortController().signal) as string, /\n1\. logic_bounce\n/, said);
  for (const said of ['export stems', 'bounce this region in place']) assert.doesNotMatch(tool.run({ for: said }, new AbortController().signal) as string, /\n1\. logic_bounce\n/, said);
});

test('two that say the opposite with the same words stay apart', () => {
  const [a, b] = [{ name: 'Name Track by Region Name' }, { name: 'Name Regions by Track Name' }];
  assert.notEqual(meaning(a), meaning(b));
  for (const [one, other] of [['Fade-In', 'Fade-Out'], ['Page Up', 'Page Down'], ['Set Punch In Locator by Playhead', 'Set Punch Out Locator by Playhead'], ['Note Off', 'Note On'],
    ['Go Into Folder or Region', 'Go Out of Folder or Region'], ['Play/Stop Region from Anchor', 'Play/Stop Region to Anchor'], ['Note “A”', 'Note “A#”']]) {
    assert.notEqual(meaning({ name: one! }), meaning({ name: other! }), one);
  }
  assert.equal(meaning({ name: 'New Tracks with Duplicate Settings' }), meaning({ name: 'New Track With Duplicate Settings', menus: ['Track > New Track'] }));
  assert.equal(meaning({ name: 'Open Audio File Editor…' }), meaning({ name: 'Open in Audio File Editor' }));
  assert.equal(meaning({ name: 'Export Regions/Cells as Audio Files…' }), meaning({ name: 'Regions as Audio Files…', menus: ['File > Export'] }));
});

test('a command is where people look for it, and not only in its window', () => {
  const areas = (name: string, keys: string[], menus: string[] = []) => areasOf({ name, keys, menus });
  assert.ok(areas('Autopunch Mode', ['Global']).includes('recording and punching in'));
  assert.deepEqual(areas('Open Score Editor…', ['Global']), ['show, hide and open windows', 'sheet music (Score)']);
  assert.ok(areas('Create MIDI Track from Flex Pitch Data', [], ['Audio Track Editor: Edit']).includes('pitch and transpose'));
  assert.deepEqual(areas('Hide Rests', ['Score Window']), ['sheet music (Score)']);
  assert.deepEqual(areas('Whatever', ['Global']), ['the rest']);
  assert.ok(!areas('Insert Silence at Locators', ['Tracks']).includes('plug-ins, effects and channel strips'));
  assert.ok(!areas('Note End to Following Notes (8 Ticks Gap)', [], ['Edit > Trim']).includes('Drummer and Session Players'));
});

test('an area shows all its commands by menu, and what else belongs there', () => {
  const numbered = Array.from({ length: 90 }, (_, i) => ({ name: `Fade Preset ${i + 1}`, keys: ['Global'], menus: [] }));
  const tool = findTool(() => ({ commands: [
    { name: 'Create Volume Fade-Out on Main Output', keys: ['Tracks'], menus: ['Mix'], help: 'Down it goes.' }, { name: 'Remove Fades', keys: ['Tracks'], menus: [] },
    { name: 'Fade-In', keys: [], menus: ['Audio File Editor: Functions'] }, { name: 'Split', keys: [], menus: ['Edit'] }, { name: 'Trim Silence', keys: [], menus: ['Project Audio: Audio File', 'Tracks: Edit > Trim'] }, ...numbered,
  ] }), offers((name) => name === 'logic_write_part'));
  const ask = (args: object) => tool.run(args, new AbortController().signal) as string;
  const fades = ask({ area: 'fades' });
  assert.match(fades, /^fades: 92 of the 95 commands of Logic Pro\.\nNo commands, but they belong here:\na curve\n.*\nIn menus:\nMix: Create Volume Fade-Out on Main Output\n/);
  assert.match(fades, /\nKey commands, in no menu we know: Remove Fades \| Fade Preset 1 \(and 89 more like it, to Fade Preset 90\)\n/);
  assert.doesNotMatch(fades, /Split|Fade-In|Down it goes/, 'the Audio File Editor has an area of its own');
  assert.match(ask({ area: 'fades', for: 'volume fade out' }), /\nNearest to what you said:\nCreate Volume Fade-Out on Main Output - menu Mix; key command \(Tracks\)\n {3}Down it goes\.\n/);
  assert.match(fades, /no tool here can press a command of Logic yet/);
  assert.match(ask({ area: 'split, join and trim' }), /\nEdit > Trim \(inside the Tracks area\): Trim Silence\n/, 'not the menu of a window that has to be opened first');
  assert.match(ask({ area: 'Audio File Editor' }), /\nFunctions \(inside the Audio File Editor\): Fade-In\n/);
  assert.doesNotMatch(ask({ area: 'recording and punching in' }), /logic_transport/, 'this server has none');
  assert.throws(() => ask({}), /Choose an area/);
  assert.throws(() => ask({ among: 'sounds' }), /what it should sound like/);
});

test('every command is in an area, and no area is empty or too long to read', { skip: !existsSync(HERE) && 'no Logic Pro on this computer' }, () => {
  const { commands } = readTexts(HERE), tool = findTool(() => ({ commands }), offers());
  assert.deepEqual(commands.filter((command) => !areasOf(command).every((area) => AREAS.includes(area))), []);
  for (const area of AREAS) {
    const answer = tool.run({ area }, new AbortController().signal) as string;
    assert.ok(answer.length < 14_000, `${area}: ${answer.length} letters`);
    assert.doesNotMatch(answer, /: 0 of /, area);
  }
  assert.deepEqual(Object.keys(BESIDE).filter((area) => !AREAS.includes(area)), []);
  const beside = new Set([...Object.keys(TOOLS), ...elsewhere(() => true).map(({ name }) => name)]);
  assert.deepEqual(Object.values(BESIDE).flat().filter((name) => !beside.has(name)), []);
});

test('it says what does not fit, and which menus are inside a window', () => {
  const tool = findTool(() => ({ commands: [
    { name: 'Flatten Take Folder', keys: ['Tracks'], menus: [] },
    { name: 'Region to New Track', keys: [], menus: ['Tracks: Edit > Move'] },
    { name: 'Quantize Notes', keys: [], menus: ['Piano Roll: Functions'] },
    { name: 'Print', keys: [], menus: ['File'] },
  ] }), offers());
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  assert.match(answer('flatten the take folder'), /:\n1\. Flatten Take Folder - key command/);
  assert.match(answer('flatten the take folder of my yodelling uncle'), /\nOnly part of it fits: the first one says nothing about "yodelling", "uncle"\. Logic may have nothing for that\.\n1\. Flatten Take Folder/);
  assert.match(answer('yodel'), /^Nothing fits among .*choose the area/);
  assert.match(answer('move region to new track'), / - menu Edit > Move \(inside the Tracks area\)$/m);
  assert.match(answer('quantize notes'), / - menu Functions \(inside the Piano Roll\)$/m);
  assert.match(answer('print'), / - menu File$/m);
});

test('who says a name exactly gets that one first, and twins say how they differ', () => {
  const cut = (name: string, menus: string[] = []) => ({ name: `Cut Section Between Locators${name}`, keys: menus.length ? [] : ['Tracks'], menus });
  const tool = findTool(() => ({ commands: [cut(' (Selection)'), cut(' (Global)'), cut('', ['Tracks: Edit > Snip and Splice Time']), { name: 'Polish Take', keys: [], menus: ['Tracks: …'] }, { name: 'Create Take', keys: ['Tracks'], menus: [] }] }), offers());
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  assert.match(answer('cut section between locators'), /:\n1\. Cut Section Between Locators - menu Edit > Snip and Splice Time [^]* \(Global\) - .*\n {3}For everything, selected or not\./);
  assert.match(answer('polish take'), /:\n1\. Polish Take - right-click in the Tracks area\n/);
  assert.doesNotMatch(answer('click right'), /Polish/);
  assert.match(answer('put a cowbell in'), /^Nothing fits among /, 'only "put" fits, and that says nothing');
});

test('one old step can be taken back alone, and a bounce has no notes in it', () => {
  const tool = findTool(() => ({ commands: some }), offers());
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  for (const said of ['undo history', 'undo one old step']) assert.match(answer(said), /\n1\. undo\n(?: {3}or: .*\n)?.*Command-click takes back only that one/, said);
  assert.match(answer('export the song as midi'), /\n1\. the song as MIDI\n/);
  assert.match(answer('remove the vocals from this song'), /\n1\. Stem Splitter\n/);
  for (const said of ['export stems', 'tune the vocals', 'import a midi file']) assert.doesNotMatch(answer(said), /\n1\. (?:Stem Splitter|the song as MIDI)\n/, said);
});

test('what changes the recording itself says so, and what only looks at it does not', () => {
  const menus = ['Audio File Editor: Functions'];
  const tool = findTool(() => ({ commands: ['Fade-In', 'Fade-Out', 'Search Silence', 'Zoom', 'Zoom Horizontal In'].map((name) => ({ name, keys: [], menus: name.startsWith('Zoom') ? ['View'] : menus })) }), offers());
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  assert.match(answer('fade in'), /\n1\. logic_automate\n[^]*\n3\. Fade-In - menu Functions \(inside the Audio File Editor\)\. It changes the audio file itself, and so every region that uses it\n4\. Fade-Out - /);
  assert.doesNotMatch(answer('search silence'), /changes the audio file/);
  assert.match(answer('zoom in'), /Not sure\./, '"in" is half of what was asked');
  assert.doesNotMatch(answer('zoom'), /Not sure\./);
});

test('a search never holds up the rest', () => {
  const tool = findTool(() => ({ commands: some }), offers());
  const answer = (said: string) => tool.run({ for: said }, new AbortController().signal) as string;
  assert.match(answer('make it swell'), /1\. a curve\n   In a part you write, logic_write_part does it/);

  const before = process.cpuUsage(); // not the clock: a busy computer may be ten times slower
  answer('add new song takes to loop later and copy the drums notes louder before the verse section, change key time and tempo faster, chop glue merge the parts, move color everything after the chorus twice'.slice(0, 200));
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 2_000_000, `${(user + system) / 1000} ms`);
});

test('it says when the menus show other names', () => {
  const answer = (language?: string) => findTool(() => ({ commands: some, language }), offers()).run({ for: 'loop this region' }, new AbortController().signal) as string;
  assert.doesNotMatch(answer('en'), /English/);
  assert.match(answer('de'), /English names\. By this Mac's settings Logic runs in German/);
  assert.match(answer(), /English names\. If Logic runs in another language/);

  const has = ['de.lproj', 'en.lproj', 'zh_CN.lproj', 'Library.bundle'];
  assert.equal(chosen('(\n    "en-US"\n)\n', has), 'en');
  assert.equal(chosen('(\n    "da-DK",\n    "de-DE",\n    en\n)\n', has), 'de', 'Logic has no Danish');
  assert.equal(chosen('(\n    "zh-Hans-CN"\n)\n', has), 'zh');
  assert.equal(chosen('(\n    da\n)\n', has), 'en');
});

test('without a Logic it says so', () => {
  assert.throws(() => readTexts('/no/such.app'), /^Error: There is no \/no\/such\.app on this computer/);
});

test('how something is done can be asked even without a way into Logic', async () => {
  const [up, down] = [new PassThrough(), new PassThrough()];
  const texts = () => ({ commands: [{ name: 'Sing', keys: ['Global'], menus: [] }] });
  const served = serve(McplConnection.fromStreams(up, down), { problem: 'There are no ports.' }, { texts });
  const host = McplConnection.fromStreams(down, up);
  await host.sendRequest('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '0' }, capabilities: {} });
  const { content } = await host.sendRequest('tools/call', { name: 'logic_find', arguments: { for: 'sing' } }) as { content: { text: string }[] };
  assert.match(content[0]!.text, /^1\. Sing - key command \(Global\)$/m);
  up.end();
  await served;
});
