import assert from 'node:assert/strict';
import { test } from 'node:test';
import { careFor } from '../src/care.js';
import type { Command } from '../src/commands.js';
import { SimLogic } from '../src/sim/logic.js';
import type { SimOptions } from '../src/sim/logic.js';
import { doTool } from '../src/tools/do.js';
import type { UiWire } from '../src/wires.js';
import { together } from './together.js';

const notes = [{ at: 0, length: 960, pitch: 50, velocity: 90 }];
const KEYS: Command[] = [
  { name: 'Toggle Track Freeze', keys: ['Tracks'], menus: [] },
  { name: 'Legato', keys: [], menus: ['Piano Roll: Functions'] },
];

/** The tool alone at a simulated Logic. */
function setUp(options: SimOptions = { tracks: ['Drums', { name: 'Bass', notes: structuredClone(notes) }] }, has = (_: string) => true, twist: (ui: UiWire) => Partial<UiWire> = () => ({})) {
  const logic = new SimLogic(options);
  const ui = logic.wires.ui!, tool = doTool({ ui: { ...ui, ...twist(ui) }, clock: logic.clock, saw: () => {}, server: { has }, texts: () => ({ commands: KEYS }) });
  const ask = (args: object, left = new AbortController()) =>
    logic.clock.finish((async () => String(await tool.run(args as never, left.signal)))().catch((error: Error) => `ERROR ${error.message}`), 600_000) as Promise<string>;
  return { logic, ask, names: () => logic.tracks.map(({ name }) => name) };
}

test('it presses once, and says what is different then', async () => {
  const { logic, ask } = setUp();
  logic.selected = logic.tracks[1]!;
  assert.equal(await ask({ command: '+1 Semitone' }), 'Edit > Transpose > +1 Semitone: pressed. Logic\'s last step is now "Transpose".');
  assert.equal(logic.tracks[1]!.notes[0]!.pitch, 51);
  assert.equal(await ask({ command: 'show tempo track' }), 'Track > Global Tracks > Show Tempo Track: pressed. The menu now offers "Hide Tempo Track" in its place.');
  assert.equal(await ask({ command: 'Track > Global Tracks > Show Tempo Track' }), 'It is so already: the menu now offers "Track > Global Tracks > Hide Tempo Track". Nothing was pressed.');
  assert.equal(logic.tempoTrack, true);
});

test('what takes something away needs a yes that names what it would hit', async () => {
  const { logic, ask, names } = setUp();
  const refusal = await ask({ command: 'Delete Track' });
  assert.equal(refusal, 'ERROR This needs a yes, because it takes something away. If the person wants it, or if it is about your own work, call again with yes: '
    + String.raw`"Track > Delete Track, with track 1 \"Drums\" selected, in \"Untitled\"". Nothing was pressed.`);
  const yes = JSON.parse(/yes: (".*")\. Nothing/.exec(refusal)![1]!) as string;
  logic.selected = logic.tracks[1]!; // the person has clicked another track meanwhile
  assert.match(await ask({ command: 'Delete Track', yes }), /^ERROR That yes was for something else\. Now it would be: .*track 2 .*Nothing was pressed\.$/);
  assert.match(await ask({ command: 'Delete Track', yes: 'yes' }), /something else/);
  assert.deepEqual(names(), ['Drums', 'Bass']);
  logic.selected = logic.tracks[0]!;
  assert.equal(await ask({ command: 'Delete Track', yes }),
    'Track > Delete Track: pressed. Logic\'s last step is now "Delete Track". No longer in the track list: "Drums". The list has 1 track now, and the numbers may have moved. Selected now: 1 "Bass".');
  const back = await ask({ command: 'Undo Delete Track' });
  assert.match(back, /^ERROR This needs a yes, because it takes back or repeats the last step in this song, and that may be the person's own\./);
  assert.match(await ask({ command: 'Undo Delete Track', yes: JSON.parse(/yes: (".*")\. Nothing/.exec(back)![1]!) }), /New in the track list: "Drums"/);
  assert.deepEqual(names(), ['Drums', 'Bass']);
});

test('a dialog that its own press has opened is shown, and one button can be pressed', async () => {
  const { logic, ask, names } = setUp();
  logic.selected = logic.tracks[1]!;
  const yes = 'Track > Delete Track, with track 2 "Bass" selected, in "Untitled"';
  const shown = 'Track > Delete Track: pressed. A dialog is open, and Logic does nothing else until it is answered: "Delete Track and Regions? Deleting this track also deletes the regions on the track.". '
    + 'Buttons: "Cancel", "Delete". Press one with logic_do and "press", or leave it to the person.';
  assert.equal(await ask({ command: 'Delete Track', yes }), shown);
  assert.match(await ask({ command: 'Show Tempo Track' }), /^ERROR A dialog is open in Logic: .* It was opened by your last command: answer it with "press"\. Nothing was pressed\.$/);
  assert.match(await ask({ press: 'Maybe' }), /^ERROR The dialog has no button "Maybe"\. .*Nothing was pressed\.$/);
  assert.equal(await ask({ press: 'cancel' }), '"Cancel" in the dialog of Track > Delete Track: pressed, and the dialog is closed. Nothing that we can see is different from before Track > Delete Track.');
  assert.deepEqual(names(), ['Drums', 'Bass']);
  assert.equal(await ask({ command: 'Delete Track', yes }), shown);
  assert.match(await ask({ press: 'Delete' }), /^"Delete" in the dialog of Track > Delete Track: pressed\. Logic's last step is now "Delete Track"\. No longer in the track list: "Bass"\./);
  assert.match(await ask({ press: 'Delete' }), /^ERROR There is no dialog that was opened from here\./);
});

/** What New Tracks… might ask. The real one is another. */
const FORM = [
  { kind: 'StaticText', value: 'Number of tracks:' }, { kind: 'TextField', value: '1', enabled: true },
  { kind: 'PopUpButton', name: 'Output', value: 'Stereo Out', enabled: true },
  { kind: 'RadioButton', name: 'Folder Stack', value: true, enabled: true }, { kind: 'RadioButton', name: 'Summing Stack', value: false, enabled: true },
  { kind: 'CheckBox', name: 'Open Library', value: true, enabled: true }, { kind: 'CheckBox', name: 'Ascending', value: false, enabled: false },
  { kind: 'CheckBox', name: 'Don’t ask again', value: false, enabled: true },
];

test('what a dialog asks for is filled in, and each thing is read back before the button is pressed', async () => {
  const { logic, ask } = setUp();
  let pressed = '';
  logic.deaf.add('Track > Global Tracks > Show Tempo Track');
  logic.offers.set('Output', ['Stereo Out', 'Bus 3']);
  const fields = structuredClone(FORM);
  logic.clock.after(300, () => logic.openDialog('Create a stack', ['Cancel', 'Create'], 'Alert', (button) => { pressed = button; }, fields));
  assert.match(await ask({ set: [{ name: 'Output', to: 'Bus 3' }] }), /^ERROR There is no dialog that was opened from here\. .* Nothing was set\.$/);
  assert.match(await ask({ command: 'Show Tempo Track' }), / In it: "Number of tracks:": "1"; "Output": "Stereo Out"; "Folder Stack": true; "Summing Stack": false; "Open Library": true; "Ascending": false \(greyed out\); "Don’t ask again": false\. /);
  assert.match(await ask({ set: [{ name: 'number of tracks', to: '3' }, { name: 'Summing Stack', to: true }, { name: 'Open Library', to: false }] }),
    /^Set, and nothing is confirmed yet: "number of tracks" to "3", "Summing Stack" to true, "Open Library" to false\. A dialog is open, .* In it: "Number of tracks:": "3"; "Output": "Stereo Out"; "Folder Stack": false; "Summing Stack": true; "Open Library": false; /);
  assert.equal(pressed, '');

  // What can't be stops it, says what was set before that, and presses nothing.
  assert.match(await ask({ set: [{ name: 'Number of tracks:', to: '4' }, { name: 'Output', to: 'Bus 9' }], press: 'Create' }), /^ERROR Set: "Number of tracks:" to "4"\. "Output" can't be set: Output offers no 'Bus 9'\.$/);
  for (const [name, to, why] of [
    ['Ascending', true, 'is greyed out'], ['Folder Stack', false, 'goes off only by choosing another one'], ['Don\'t ask again', true, "that is the person's to decide"],
    ['Open Library', 'no', 'takes true or false'], ['Output', true, 'takes a text'], ['Colour', 'red', 'nothing called "Colour" that can be set'], ['Create', true, 'nothing called "Create"'],
  ] as const) assert.match(await ask({ set: [{ name, to }] }), new RegExp(`^ERROR .*${why}.*Nothing was set\\.$`), name);
  assert.equal(pressed, '');
  await ask({ set: [{ name: 'Output', to: 'Bus 3' }], press: 'Create' });
  assert.deepEqual([pressed, fields.map(({ value }) => value)], ['Create', ['Number of tracks:', '4', 'Bus 3', false, true, false, false, false]]);
});

test('a field that shows something else afterwards is said, and nothing is pressed', async () => {
  const { logic, ask } = setUp(undefined, undefined, ({ dialog }) => ({ dialog: { ...dialog!, controls: () => dialog!.controls(), press: (seen, which) => dialog!.press(seen, which), set: async () => 'pressed' } }));
  logic.deaf.add('Track > Global Tracks > Show Tempo Track');
  logic.clock.after(300, () => logic.openDialog('Create a stack', ['Cancel', 'Create'], 'Alert', undefined, structuredClone(FORM)));
  await ask({ command: 'Show Tempo Track' });
  assert.match(await ask({ set: [{ name: 'Output', to: 'Bus 3' }], press: 'Create' }), /^ERROR "Output" was set once, but it shows "Stereo Out"\. A dialog is open, /);
  assert.match(await ask({ press: 'Cancel' }), /the dialog is closed/);
});

test("a dialog that isn't ours, or has changed, is the person's", async () => {
  const { logic, ask } = setUp();
  logic.openDialog('Save the changes?', ['Save', 'Cancel']);
  assert.match(await ask({ command: 'Show Tempo Track' }), /^ERROR A dialog is open in Logic, and only the person can answer it: "Save the changes\?"\. Nothing was pressed\.$/);
  assert.match(await ask({ press: 'Save' }), /^ERROR There is no dialog that was opened from here\. .*the person's to answer\. Nothing was pressed\.$/);
  logic.closeDialog();
  await ask({ command: 'Create Track Stack…' });
  logic.openDialog('Something else entirely', ['Create']);
  assert.match(await ask({ press: 'Create' }), /^ERROR .*not what was seen before/);
  assert.equal(logic.tracks.length, 2);
});

for (const [what, text] of [['password', 'Enter your password to go on'], ['licence', 'To go on, accept the Software License Agreement.']] as const) {
  test(`about money, passwords and agreements only Cancel can be pressed: ${what}`, async () => {
    const { logic, ask } = setUp();
    logic.deaf.add('Track > Global Tracks > Show Tempo Track');
    logic.clock.after(300, () => logic.openDialog(text, ['Cancel', 'OK']));
    assert.ok((await ask({ command: 'Show Tempo Track' })).includes(text));
    assert.match(await ask({ press: 'OK' }), /^ERROR This dialog is about the person's account, money, password or an agreement, so only they can answer it\./);
    assert.match(await ask({ press: 'Cancel' }), /the dialog is closed/);
  });
}

test('no button that loses something, and no download that nobody asked for', async () => {
  const { logic, ask } = setUp();
  logic.songs.edited = true;
  assert.match(await ask({ command: 'Close Project', yes: 'File > Close Project, in "Untitled"' }), /Do you want to save the changes/);
  assert.match(await ask({ press: "Don't Save" }), /^ERROR "Don’t Save" can lose something for good, so only the person can press it\. .*Nothing was pressed\.$/);
  const save = await ask({ press: 'Save' });
  assert.equal(save, 'ERROR That writes over the song as it was last saved. If the person wants that, or if it is your own song, call again with yes: '
    + String.raw`"\"Save\" in the dialog of File > Close Project, in \"Untitled\"". Nothing was pressed.`);
  assert.match(await ask({ press: 'Save', yes: 'File > Close Project, in "Untitled"' }), /^ERROR That writes over/, 'the yes to closing is none to saving');
  assert.equal(logic.songs.edited, true);
  assert.match(await ask({ press: 'Cancel' }), /the dialog is closed/);
  logic.deaf.add('Track > Global Tracks > Show Tempo Track');
  let pressed = '';
  logic.clock.after(300, () => logic.openDialog('Some sounds are missing.', ['Cancel', 'Download'], 'Alert', (button) => { pressed = button; }));
  await ask({ command: 'Show Tempo Track' });
  const refusal = await ask({ press: 'Download' });
  assert.match(refusal, /^ERROR That starts a download\. Only if the person has asked for it, /);
  assert.equal(pressed, '');
  await ask({ press: 'Download', yes: JSON.parse(/yes: (".*")\. Nothing/.exec(refusal)![1]!) });
  assert.equal(pressed, 'Download');
});

test('after Cancel it says only what it has seen', async () => {
  const late = setUp();
  late.logic.clock.after(300, () => late.logic.openDialog('Some sounds are missing.', ['Cancel', 'OK']));
  await late.ask({ command: 'Show Tempo Track' });
  assert.equal(await late.ask({ press: 'Cancel' }), '"Cancel" in the dialog of Track > Global Tracks > Show Tempo Track: pressed, and the dialog is closed. '
    + 'But something is different from before Track > Global Tracks > Show Tempo Track: The menu now offers "Hide Tempo Track" in its place.');

  let blind = false;
  const lost = setUp(undefined, undefined, ({ front, tracks, dialog }) => ({
    front: async () => { if (blind) throw new Error("Logic didn't answer"); return front(); }, tracks,
    dialog: { ...dialog!, controls: () => dialog!.controls(), press: async () => { blind = true; return 'unknown'; } },
  }));
  await lost.ask({ command: 'Create Track Stack…' });
  assert.equal(await lost.ask({ press: 'Cancel' }), "ERROR Unknown: \"Cancel\" in the dialog of Track > Create Track Stack… was pressed once, but what came of it can't be seen (Logic didn't answer). Look with logic_look before you go on.");
});

test('a list that goes on below the window is not taken for all of it', async () => {
  let from = 0;
  const { logic, ask } = setUp({ tracks: ['Drums', 'Bass', 'Keys'] }, undefined, ({ tracks }) => ({
    tracks: async (seen) => { const list = await tracks(seen); return { ...list, more: true, tracks: list.tracks.slice(from, from + 2) }; },
  }));
  logic.selected = logic.tracks[2]!;
  assert.match(await ask({ command: 'Delete Track' }), /^ERROR No track that is in sight is selected, and the track list goes on below the window, /);
  logic.selected = logic.tracks[1]!;
  assert.ok((await ask({ command: 'Delete Track' })).includes(String.raw`with track 2 \"Bass\" selected, and perhaps others below the window, in \"Untitled\""`));
  logic.clock.after(100, () => { from = 1; });
  const said = await ask({ command: 'Show Tempo Track' });
  assert.match(said, /No longer in sight in the track list: "Drums"\. New in sight in the track list: "Keys"\. The list goes on below the window, so that may only have moved it\.$/);
});

test('for the Edit menu a yes names the selected regions', async () => {
  const { ask, logic } = setUp({ tracks: ['Drums', { name: 'Bass', notes: structuredClone(notes) }, { name: 'Keys', notes: structuredClone(notes) }] });
  const says = async () => JSON.parse(/yes: (".*")\. Nothing/.exec(await ask({ command: 'Edit > Delete' }))![1]!) as string;
  assert.equal(await says(), 'Edit > Delete, with no region selected that is in sight, with track 1 "Drums" selected, in "Untitled"');
  logic.regions.choose(logic.regions.regions(2)[0]!);
  const yes = await says();
  assert.equal(yes, 'Edit > Delete, on region "Bass" at 1 bar (track 2), with track 1 "Drums" selected, in "Untitled"');
  logic.regions.choose(logic.regions.regions(3)[0]!); // the person has clicked one more meanwhile
  assert.match(await ask({ command: 'Edit > Delete', yes }), /^ERROR That yes was for something else\. Now it would be: "Edit > Delete, on regions \\"Bass\\" at 1 bar \(track 2\), \\"Keys\\" at 1 bar \(track 3\), with/);
  logic.pane('Editors', true);
  assert.match(await says(), /"Keys" at 1 bar \(track 3\), or on the selected notes in the editor, which can't be named from here, with track 1/);
});

test('if the regions cannot be read, the yes says that nobody can name them', async () => {
  const { ask, logic } = setUp(undefined, undefined, () => ({ regions: async () => { throw new Error('someone began to type'); } }));
  assert.ok((await ask({ command: 'Edit > Delete' })).includes(String.raw`yes: "Edit > Delete, on the selected regions or notes, which can't be named from here, with track 1 \"Drums\" selected, in \"Untitled\""`));
  const silent = setUp(undefined, undefined, () => ({ regions: async () => [{ name: 'Riff', start: '1 bar', end: '5 bars', track: 2 }] }));
  assert.match(await silent.ask({ command: 'Edit > Delete' }), /which can't be named from here, with track 1/, 'Logic does not say whether it is selected');
  await ask({ command: '+1 Semitone' });
  assert.ok((await ask({ command: 'Undo Transpose' })).includes(String.raw`yes: "Edit > Undo Transpose, in \"Untitled\""`), 'an Undo is about its step');
  assert.equal(logic.tracks[0]!.name, 'Drums');
});

test('nothing is said to have happened when nothing is seen', async () => {
  const { ask, logic } = setUp();
  assert.match(await ask({ command: 'Select > All' }), /^ERROR Unknown: Edit > Select > All was pressed once, and nothing that we can see is different: the Edit menu still begins with "Can’t Undo", and windows and tracks are as before\. It may have happened/);
  logic.selected = logic.tracks[1]!;
  await ask({ command: '+1 Semitone' });
  assert.match(await ask({ command: '+1 Semitone' }), /^ERROR Unknown: .*still begins with "Undo Transpose"/); // twice the same step has the same name
  logic.vague = true;
  assert.match(await ask({ command: '+1 Semitone' }), /^ERROR Unknown: .*still begins with "Undo", and/);
  for (const command of ['Undo', 'Edit > Undo', 'Undo …']) {
    assert.equal(await ask({ command }), `ERROR Logic's Edit menu doesn't say at the moment what "${command.replace('Edit > ', '')}" would act on, so nobody could agree to it. Nothing was pressed.`);
  }
  logic.vague = false;
  assert.match(await ask({ command: 'Undo' }), /so nobody could agree to it\. For the last step it has "Edit > Undo Transpose"\. Nothing was pressed\.$/);
  logic.play();
  assert.match(await ask({ command: 'Show Tempo Track' }), /^Track > Global Tracks > Show Tempo Track: pressed\./, 'while the person plays, too');
  assert.deepEqual([logic.state, logic.tempoTrack], ['playing', true]);
  assert.match(await ask({}), /^ERROR Give either a command/);
  assert.match(await ask({ command: 'x', press: 'y' }), /^ERROR Give either a command/);
});

test('no way around our own tools, and some doors stay closed', async () => {
  const { ask } = setUp();
  assert.equal(await ask({ command: 'Save' }), 'ERROR File > Save has a tool of its own here: logic_save. Nothing was pressed.');
  assert.match(await ask({ command: 'New Software Instrument Track' }), /logic_add_track/);
  assert.match(await ask({ command: 'Mail…', yes: 'File > Share > Mail, in "Untitled"' }), /^ERROR File > Share > Mail… is for the person alone: it hands the song to another program or to other people\. Tell them where it is\. Nothing was pressed\.$/);
  assert.match(await ask({ command: 'Quit Logic Pro' }), /for the person alone/);
  const bare = setUp(undefined, () => false);
  assert.match(await bare.ask({ command: 'Save' }), /^ERROR This needs a yes, because it needs care\./);
});

test('what is grey, unknown, or somewhere else is said', async () => {
  const { ask } = setUp();
  assert.match(await ask({ command: 'Next Marker' }), /^ERROR Navigate > Go To > Next Marker is greyed out in Logic now\. .*Nothing was pressed\.$/);
  assert.match(await ask({ command: 'toggle track freeze' }), /^ERROR Logic's menu bar has no "toggle track freeze" now\. By Logic's files it is a key command, and those can't be reached from here yet\./);
  assert.match(await ask({ command: 'Legato' }), /it is in a menu inside a window \(Piano Roll: Functions\)/);
  assert.match(await ask({ command: 'Transpose by one semitone' }), /Nearest: Edit > Transpose > \+1 Semitone/);
});

test("while a plug-in's window is in front, nothing in the Edit menu is taken for the song's", async () => {
  const { ask, logic } = setUp();
  logic.selected = logic.tracks[1]!;
  logic.plugInFront = true;
  assert.match(await ask({ command: '+1 Semitone' }), /^ERROR Logic's menu bar has no "\+1 Semitone" now\..* Logic's Edit menu is the short one, .*"Window > Hide All Plug-in Windows" should bring the whole one back\. Nothing was pressed\.$/);
  assert.match(await ask({ command: 'Edit > Delete' }), /^ERROR Edit > Delete may act in a plug-in's window now, and not on the song\. .*Nothing was pressed\.$/);
  assert.match(await ask({ command: 'Hide All Plug-in Windows' }), /^Window > Hide All Plug-in Windows: pressed\. The Edit menu is the whole one again\./);
  assert.match(await ask({ command: '+1 Semitone' }), /pressed\. Logic's last step is now "Transpose"/);
  logic.plugInFront = true;
  assert.match(await ask({ command: 'Undo Transpose' }), /yes: "Edit > Undo Transpose, in /, 'an Undo with a name says what it takes back');
});

test('where plug-in windows stay shut, no menu command opens them, and they can still be hidden', async () => {
  const items = ['Show All Plug-in Windows', 'Show/Hide All Plug-in Windows', 'Hide All Plug-in Windows'].map((name) => ({ path: ['Window', name], on: true }));
  for (const shut of [true, false]) {
    const pressed: string[] = [];
    const { ask } = setUp(undefined, undefined, ({ strip }) => ({
      more: { menus: async () => ({ items, empty: [], all: true }) }, menu: async (path) => { pressed.push(path[1]!); return 'pressed'; },
      ...shut && { strip: { look: strip!.look.bind(strip), insert: strip!.insert.bind(strip) } },
    }));
    for (const { path } of items) {
      const said = await ask({ command: path[1]! });
      if (shut && path[1]!.startsWith('Show')) assert.match(said, /^ERROR Window > Show.* would bring plug-in windows up in front of whatever the person is doing\. They stay shut, unless the person allows them by starting this server with LOGIC_MCPL_PLUGIN_WINDOWS=1\. Nothing was pressed\.$/);
    }
    assert.deepEqual(pressed, items.map(({ path }) => path[1]!).slice(shut ? 2 : 0));
  }
});

test("Logic's Sound Library is never opened, from no menu and by no button", async () => {
  for (const name of ['Open Sound Library Manager…', 'Download All Available Sounds', 'Reinstall Sound Library']) assert.equal(careFor(['Logic Pro', 'Sound Library', name]).kind, 'never', name);
  let pressed = 0;
  const asks = [{ kind: 'StaticText', value: 'Some sounds are missing.' }, { kind: 'Button', name: 'Open Sound Library Manager…' }, { kind: 'Button', name: 'Cancel' }];
  const { ask } = setUp(undefined, undefined, (wires) => ({ dialog: { ...wires.dialog!, controls: async () => (await wires.dialog!.controls()) && asks, press: async () => { pressed++; return 'pressed'; } } }));
  assert.match(await ask({ command: 'Create Track Stack' }), /Buttons: "Open Sound Library Manager…", "Cancel"/);
  assert.match(await ask({ press: 'Open Sound Library Manager' }), /^ERROR "Open Sound Library Manager…" brings Logic's Sound Library up in front of whatever the person is doing, so only they press it\. .*Nothing was pressed\.$/);
  assert.equal(pressed, 0);
});

test('how careful to be with a command', () => {
  const kind = (path: string) => { const care = careFor(path.split(' > ')); return care.kind === 'ours' ? care.tool : care.kind; };
  // Paths as the real menus have them, seen in Logic 13.0.1.
  assert.equal(careFor(['Window', 'Lid Closed.logicx - Mixer'], 'Lid Closed.logicx - Tracks').kind, 'free', 'another window of the same song');
  for (const title of ['Night Bus.logicx - Tracks', '']) assert.equal(careFor(['Window', 'Lid Closed.logicx - Tracks'], title).kind, 'yes', 'perhaps another song');
  // The long Edit menu, as it was printed on Dec. 16. "Unused" takes nothing away there: it only selects.
  const free = ['Edit > Select Tracks > Unused', 'Edit > Split > Regions at Playhead', 'Edit > Split > Regions at Locators', 'Edit > Repeat > Once', 'Edit > Repeat > Multiple…', 'Edit > Length > Double', 'Edit > Length > Change…', 'Edit > Move > To Recorded Position',
    'Edit > Move > To Focused Track', 'Edit > Move > Shuffle Left', 'Edit > Move > Nudge Right', 'Edit > Copy MIDI Events…', 'Edit > Tempo > Show Tempo List', 'Window > Hide All Plug-in Windows', 'Edit > Select > All Following of Same Track', 'Edit > Select > Muted Regions', 'Edit > Select > Deselect All', 'Edit > Move > To Playhead', 'Track > New Tracks…', 'Track > Other > New Track With Same Channel',
    'Track > Global Tracks > Show Tempo Track', 'Track > Create Track Stack…', 'Track > Hide Selected Track', 'Track > Sort Tracks by > Track Name', 'Track > Assign Track Color…', 
    'Mix > Create Automation > Create 1 Automation Point at Region Borders', 'View > Show Inspector', 'Window > Open Event List', 'Window > Open Audio File Editor', 'Edit > Transpose > -12 Semitones', 'Navigate > Go To > Next Marker', 'Navigate > Set Locators by Selection and Enable Cycle', 'Navigate > Go To > Selection Start', 'Navigate > Create Marker'];
  const yes = ['Edit > Select > All and Delete the Rest', 'Edit > Separate MIDI Events > Separate by Note Pitch', 'Edit > Move > Set Nudge Value to > 1/16 Note', 'Edit > Time Stretch > Time Stretching Algorithm > Complex', 'Edit > Time Stretch > Time Stretch Region Length to Locators', 'Edit > Cut/Insert Time > Insert Section at Playhead',
    'Edit > Trim > Fill within Locators', 'Edit > Delete MIDI Events > Duplicates', 'Edit > Convert > To Pattern Regions', 'Edit > Tempo > Write Project Tempo to Audio Files', 'Edit > Flex Pitch/Time', 'Track > Delete Unused Tracks', 'Record > Record Button Options > Record', 'Navigate > Stop Button Options > Stop', 'Navigate > Play Button Options > Play from Cycle Start', 'Navigate > Auto Set Locators > Enable Auto Set Locators', 'Edit > Undo …', 'Edit > Undo Move', 'Edit > Redo', 'Edit > Delete', 'Edit > Cut', 'Edit > Paste Replace', 'Edit > Join Regions/Notes', 'Edit > Delete Undo History', 'Track > Delete Unused Tracks', 'Track > Flatten Stack',
    'Track > Convert Folder Stack to Summing Stack', 'Track > Replace or Double Drum Track…', 'Mix > Delete Automation > Delete All Track Automation', 'Mix > Mastering Assistant…', 'Navigate > Delete Marker at Playhead Position',
    'File > Close Project', 'File > Save As…', 'File > Revert to > Saved\t\t12/15/26, 10:19:53 PM', 'File > Project Management > Clean Up…', 'File > Project Settings > Import Project Settings…', 'File > Import > MIDI File…',
    'File > Export > Selection as MIDI File…', 'File > Bounce > Track in Place…', 'File > Movie > Remove Movie', 'File > Project Management > Rename…', 'File > Something New', 'Jam > Summon the Horns', 'File > Project Settings > Metronome…', 'Mix > Autoselect Automation Parameter in Read Mode',
    'Window > Summon the Horns', 'Mix > Create Track Automation > Summon the Horns', 'Edit > Select > Summon the Horns', 'View > Enter Full Screen', 'Window > Minimize All', 'Window > Cycle Through Windows', 'Window > Full Screen Tile > Left of Screen',
    'Mix > Move Track Automation with Regions > Always', 'Record > Overlapping Audio Recordings > Create Tracks', 'File > Open Recent > Night Bus.logicx', 'File > Export > Project as Final Cut Pro XML…'];
  const never = ['Edit > Open in External Sample Editor', 'Logic Pro > Learn About Apple Creator Studio…', 'File > Share > AirDrop…', 'File > Share > Song to Music…', 'File > Share > Anything Else', 'Logic Pro > Quit Logic Pro', 'Logic Pro > Settings > My Info…', 'Logic Pro > Control Surfaces > Bypass All Control Surfaces',
    'Logic Pro > Key Commands > Edit Assignments…', 'Help > Provide Feedback', 'Track > Rename Track', 'Navigate > Rename Marker',
    'Window > Show Musical Typing', 'View > Hide Control Bar', 'Mix > Enable Automation Quick Access', 'Mix > Search and Add Plug-in…', 'Track > Search and Select Track…', 'Logic Pro > Hide Others', 'File > Open Recent > Clear Menu',
    'Logic Pro > Sound Library > Open Sound Library Manager…', 'Logic Pro > Sound Library > Download All Available Sounds', 'Logic Pro > Sound Library > Reinstall Sound Library', 'Logic Pro > Sound Library > Relocate Sound Library…', 'Logic Pro > Settings > Reset All Settings Except Key Commands…', 'Edit > AutoFill > Passwords…', 'Edit > Start Dictation…'];
  for (const [all, one] of [[free, 'free'], [yes, 'yes'], [never, 'never']] as const) for (const path of all) assert.equal(kind(path), one, path);
  const because = (path: string) => { const care = careFor(path.split(' > ')); return ('because' in care ? care.because : undefined) ?? care.kind; };
  assert.match(because('Edit > Delete Undo History'), /nobody, not even the person, can take back/, 'not the mild reason of an Undo');
  assert.match(because('Edit > Cut/Insert Time > Copy Section Between Locators'), /on all tracks/, 'the "Cut" is in the name of its menu');
  assert.match(because('Edit > Cut/Insert Time > Cut Section Between Locators'), /on all tracks/, 'the reason stays where the tool is still locked');
  for (const [path, tool] of [['Record > Record', 'logic_transport'], ['File > Bounce > Project or Section…', 'logic_bounce'], ['File > New', 'logic_new_song'], ['File > Import > Audio File…', 'logic_import_audio'], ['Mix > Show Automation', 'logic_show'], ['View > Hide Mixer', 'logic_show'], ['File > New from Template…', 'logic_new_song'],
    ['Edit > Cut/Insert Time > Insert Silence at Locators', 'logic_section'], ['Edit > Cut/Insert Time > Cut Section Between Locators', 'logic_section'], ['Edit > Cut/Insert Time > Repeat Section Between Locators', 'logic_section']] as const) assert.equal(kind(path), tool, path);
});

test('an agent has it, and the track list is no news afterwards', async () => {
  const { ask, heard, offered, hangUp } = await together('mcpl', { tracks: ['Drums', 'Bass'] });
  assert.ok((await offered()).includes('logic_do'));
  await ask('logic_session');
  heard();
  assert.match(await ask('logic_do', { command: 'Create Track Stack' }), /Buttons: "Cancel", "Create"/);
  assert.match(await ask('logic_do', { press: 'Create' }), /New in the track list: "Sum 1"\..* Selected now: 1 "Sum 1"\./);
  assert.match(await ask('logic_session'), /Sum 1/);
  await hangUp();
});
