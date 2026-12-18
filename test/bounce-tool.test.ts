import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import type { Sound } from '../src/sound.js';
import { diskOf, together } from './together.js';

const FOLDER = '/Music/Logic/Bounces';
const SOUND: Sound = { seconds: 70, channels: 2, sampleRate: 48000, peakDb: -6.24, lufs: -19.4, picture: '▁▃▅▇▅▃▁' };

/** An agent, a simulated Logic, and a disk that gets what Logic bounces. */
async function studio(old: string[] = [], sound = SOUND) {
  let logic: SimLogic | undefined;
  const disk = diskOf(() => logic, sound, old);
  const all = await together('mcpl', { tracks: ['Keys', 'Bass'], tempo: 120 }, { folder: FOLDER, disk });
  logic = all.logic;
  logic.front.title = 'Porch - Tracks';
  return { ...all, bounce: logic.bounce, old };
}

test('from the menu to the file: every setting is checked, and what was changed is said', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio();
  assert.equal(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), [
    'Bounced to "/Music/Logic/Bounces/Porch Light.wav": 1 min 10 s, stereo, 48 kHz. Peak -6.2 dB, loudness -19.4 LUFS.',
    'The level from beginning to end: ▁▃▅▇▅▃▁',
    '"Mode:" is "Offline", so nothing is played aloud. An instrument outside the Mac would be missing in the file, and aloud: true is for that.',
    'Changed in the Bounce window: Mode "Offline" (it was "Automatic"), File Type "WAVE" (it was "AIFF"), Normalize "Off" (it was "On"), Include Audio Tail on (it was off). Logic may keep that for the next bounce.',
    'It goes from bar 1 to the beginning of bar 35.',
  ].join('\n'));
  const [{ name, where, settings }, ...more] = bounce.made as [typeof bounce.made[0]];
  assert.deepEqual([name, where, more.length], ['Porch Light', 'Bounces', 0]);
  assert.deepEqual([settings['Normalize:'], settings['Include Audio Tail'], settings['File Type:'], settings['Sample Rate:']], ['Off', true, 'WAVE', '48 kHz']);
  assert.equal(logic.front.dialog, null);

  // Logic kept the settings, so the second time there is nothing to change. What may be missing is said all the same.
  const second = await ask('logic_bounce', { name: 'Porch Light 2', bars: '1-34' });
  assert.doesNotMatch(second, /Changed/);
  assert.match(second, /An instrument outside the Mac would be missing in the file, and aloud: true is for that\./);
  assert.deepEqual(heard(), []);
  await hangUp();
});

/** 70 s: a quiet verse with much between 200 and 500 Hz, then from 32 s on a chorus that is 6 dB louder. */
const LIVELY: Sound = { ...SOUND, course: {
  heard: Array.from({ length: 700 }, (_, i) => (i < 320 ? 0.01 : 0.04)),
  ranges: Array.from({ length: 700 }, (_, i) => (i < 320 ? [1, 2, 6, 1, 0, 0] : [1, 2, 1, 4, 1.5, 0.5])),
} };

test('how loud each section is, and how its tones are spread, comes with the file', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio([], LIVELY);
  const song = { tempo: 120, beats: 4, unit: 4, markers: [{ at: 0, name: 'Verse' }, { at: 16 * 3840, name: 'Chorus' }], tracks: 2 };
  logic.songs.put('/Music/Logic/Porch.logicx', { song });
  logic.songs.show(song, '/Music/Logic/Porch.logicx');
  const said = [
    'The level from beginning to end: ▁▃▅▇▅▃▁',
    'Loudness, and how many dB each range of tones is below all of them together (under 60 Hz, 60-200, 200-500, 500-2000, 2000-6000, over 6000 Hz):',
    'all of it: -16.5 LUFS; -10, -7, -5, -6, -11, -16',
    'bars 1-16 "Verse": -20.7 LUFS; -10, -7, -2, -10, nothing, nothing',
    'bars 17-34 "Chorus": -14.7 LUFS; -10, -7, -10, -4, -8, -13',
    '"Mode:" is "Offline", so nothing is played aloud. An instrument outside the Mac would be missing in the file, and aloud: true is for that.',
  ];
  assert.deepEqual((await ask('logic_bounce', { name: 'One', bars: '1-34' })).split('\n').slice(1, 7), said);

  // Also when the file comes as news.
  bounce.takesMs = 90_000;
  assert.match(await ask('logic_bounce', { name: 'Two', bars: '1-34' }), /^Logic is still bouncing "Two"/);
  await logic.clock.pass(120_000);
  const [[, text]] = heard() as [[string[], string]];
  assert.deepEqual(text.split('\n').slice(1, 7), said);
  bounce.takesMs = 8000;

  // At the tempo in its file, 34 bars would take longer than this bounce: somebody has changed it since.
  song.tempo = 90;
  assert.match(await ask('logic_bounce', { name: 'Three', bars: '1-34' }), /\nall of it: -16\.5 LUFS; [-0-9, ]+\nHow loud each section is can't be told, because the song's file has another tempo than this bounce: save the song\.\n"Mode:"/);
  logic.songs.files.delete('/Music/Logic/Porch.logicx');
  assert.match(await ask('logic_bounce', { name: 'Four', bars: '1-34' }), /\nHow loud each section is can't be told, because the song's file doesn't say where its bars are\. In a saved song it does\.\n"Mode:"/);
  await hangUp();
});

test('nothing is opened while the person plays and nobody has said yes, with a solo on, over an old file, or beside a dialog', async () => {
  const { ask, hangUp, logic, bounce, old } = await studio(['Porch Light.aif']);
  const refused = async (name: string, why: RegExp) => {
    assert.match(await ask('logic_bounce', { name }), why);
    assert.equal(bounce.open, undefined);
  };
  await refused('Porch Light', /^There is a "Porch Light\.aif" already in .*Nothing was done\.$/);
  old.length = 0;
  logic.tracks[1]!.solo = true; logic.show(); await logic.clock.pass(1000);
  await refused('Porch Light', /^A track is soloed, .*Nothing was done\.$/);
  logic.tracks[1]!.solo = false; logic.show(); await logic.clock.pass(1000);
  logic.front.dialog = 'Save the changes?';
  await refused('Porch Light', /^A dialog is open in Logic, and only the person can answer it: "Save the changes\?"\. Nothing was done\.$/);
  logic.front.dialog = null;
  logic.play();
  await logic.clock.pass(1000);
  await refused('Porch Light', /^The person is playing, and nothing can play until the file is written, .*call again with sure: true\. Nothing was done\./);
  await hangUp();
});

test('cycle and the click are off only while Logic bounces', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  logic.cycle.on = true; logic.click = true; logic.show(); await logic.clock.pass(1000);
  const start = bounce.start.bind(bounce), then: boolean[][] = [];
  bounce.start = () => { then.push([logic.cycle.on, logic.click]); start(); };
  const answer = await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
  assert.match(answer, /^Bounced to /);
  assert.doesNotMatch(answer, /Cycle|The click/);
  assert.deepEqual([then, logic.cycle.on, logic.click], [[[false, false]], true, true]);

  // Also if the bounce comes to nothing.
  bounce.settings['Normalize:'] = 'On'; // the first bounce has turned it off, and Logic keeps that
  bounce.stubborn = 'Normalize:';
  const nothing = await ask('logic_bounce', { name: 'Porch Light 2', bars: '1-34' });
  assert.match(nothing, /^"Normalize:" should be "Off"[^]* Nothing was bounced, and the window is closed again\. /);
  assert.doesNotMatch(nothing, /Cycle|The click/);
  assert.deepEqual([then.length, logic.cycle.on, logic.click], [2, true, true]);
  await hangUp();
});

test('if Logic still bounces when the call ends, cycle stays off, and that is said now and with the file', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio();
  logic.cycle.on = true; logic.show(); await logic.clock.pass(1000);
  bounce.takesMs = 90_000;
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }),
    /^Logic is still bouncing "Porch Light"[^]*\nCycle was on before this, and is off now: Logic is still bouncing\. Once that is over, switch it on again with logic_transport\.$/);
  await logic.clock.pass(120_000);
  const [[, text]] = heard() as [[string[], string]];
  assert.match(text, /^Bounced to [^]*\nCycle was on before this, and is off now\. Switch it on again with logic_transport\.$/);
  assert.equal(await ask('logic_transport', { action: 'cycle on' }), 'Cycle on.');
  await hangUp();
});

test('a bounce that is taken back once Logic writes the file switches cycle on again all the same', async () => {
  const { giveUp, hangUp, logic, bounce } = await studio();
  logic.cycle.on = true; logic.show(); await logic.clock.pass(1000);
  let writes = () => {};
  const writing = new Promise<void>((resolve) => { writes = resolve; });
  const press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    if (seen[which]!.name === 'Bounce') logic.clock.after(3000, () => writes());
    return press(seen, which);
  };
  await giveUp('logic_bounce', { name: 'Porch Light', bars: '1-34' }, writing);
  assert.deepEqual([bounce.made.length, logic.cycle.on], [1, true]);
  await hangUp();
});

test('with aloud: true the file comes long after the call, so the agent switches them off, and asks first if they are the person\'s', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const aloud = () => ask('logic_bounce', { name: 'Porch Light', aloud: true });
  const theirs = 'ask the person first if they set it, turn it off with logic_transport, and switch it on again afterwards. Nothing was done.';
  logic.cycle.on = true; logic.show(); await logic.clock.pass(1000);
  assert.equal(await aloud(), `Cycle is on, and then only that part is bounced; ${theirs}`);
  logic.cycle.on = false; logic.click = true; logic.show(); await logic.clock.pass(1000);
  assert.equal(await aloud(), `The click is on, and it could be in the file; ${theirs}`);
  logic.click = false; logic.show(); await logic.clock.pass(1000);
  assert.equal(await ask('logic_transport', { action: 'cycle on' }), 'Cycle on.');
  assert.equal(await aloud(), 'Cycle is on, and then only that part is bounced; turn it off with logic_transport first. Nothing was done.');
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 0]);
  await hangUp();
});

test('whatever is not as it should be, nothing is bounced, our window goes away by itself, and the next call goes through', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['the end is too early', ({ bounce }) => { bounce.settings['End:'] = '34 1 1 1'; }, /^"End" is at bar 34, so bar 34 would be missing or cut off\. Perhaps something is selected/],
    ['the end is too early, in the middle of a bar', ({ bounce }) => { bounce.settings['End:'] = '34 3 1 1'; }, /^"End" is within bar 34, so bar 34 would/],
    ['a selected region begins at bar 5', ({ bounce }) => { bounce.settings['Start:'] = '5 1 1 1'; }, /^"Start" is at bar 5, so the beginning would be missing\. Perhaps something is selected/],
    ['a selected region begins within bar 1', ({ bounce }) => { bounce.settings['Start:'] = '1 3 1 1'; }, /^"Start" is within bar 1, so the beginning/],
    ['the start is written in another way', ({ bounce }) => { bounce.settings['Start:'] = '01:00:00:00.00'; }, /^Where the bounce begins can't be read/],
    ['the end is gone', ({ bounce }) => { delete bounce.settings['End:']; }, /^Where the bounce ends can't be read/],
    ['a setting does not change', ({ bounce }) => { bounce.stubborn = 'Normalize:'; }, /^"Normalize:" should be "Off", but it shows "On"/],
    ['another folder, and ours is not offered', ({ bounce }) => { bounce.where = 'Desktop'; bounce.folders = ['Desktop']; }, /^The folder can't be set to "Bounces": "where popup" has no "Bounces"\..* Someone can choose the folder "\/Music\/Logic\/Bounces" there, /],
    ['another folder, and it stays', ({ bounce }) => { bounce.where = 'Desktop'; bounce.stubborn = 'where popup'; }, /^The file would go to "Desktop", and not to "\/Music\/Logic\/Bounces"/],
    ['the name is not taken', ({ bounce }) => { bounce.stubborn = 'saveAsNameTextField'; }, /^The name should be "Porch Light", but it shows "Porch"/],
    ['a setting that is for another file is gone', ({ bounce }) => { delete bounce.settings['MP3']; }, /^There is no single "MP3" in the Bounce window/],
    ['a setting is gone', ({ bounce }) => { delete bounce.settings['Normalize:']; }, /^There is no single "Normalize:" in the Bounce window/],
    ['the window can not be recognized for sure', ({ bounce }) => { delete bounce.settings['Add to Project']; }, /^The Bounce window can't be seen: another one is in front/],
  ];
  for (const [what, spoil, why] of cases) {
    const all = await studio();
    const { ask, heard, hangUp, logic, bounce } = all;
    const { settings, where, folders } = bounce;
    bounce.settings = { ...settings };
    spoil(all);
    const answer = await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
    assert.match(answer, why, what);
    assert.match(answer, /\. Nothing was bounced, and the window is closed again\. [A-Z][^]*\.$/, what);
    assert.doesNotMatch(answer, /finish it|press Cancel/, what);
    assert.deepEqual([bounce.made.length, bounce.open, logic.front.dialog], [0, undefined, null], what);

    // Nothing is in the way of the next call, and nobody watches for a file any more.
    Object.assign(bounce, { settings, where, folders, stubborn: undefined });
    assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^Bounced to "\/Music\/Logic\/Bounces\/Porch Light\.wav"/, what);
    await logic.clock.pass(60_000);
    assert.deepEqual([heard(), bounce.made.length], [[], 1], what);
    await hangUp();
  }
});

test('if the song ends sooner, the answer says which bars go through, and it does', async () => {
  for (const end of ['18 1 1 1', '18 3 1 1']) {
    const { ask, hangUp, bounce } = await studio();
    bounce.settings['End:'] = end;
    const answer = await ask('logic_bounce', { name: 'Short Ladder', bars: '1-20' });
    assert.match(answer, / With bars: "1-17" the call would go through, if no note comes after that bar\. Otherwise the person can choose Edit > Select > All in Logic, or you select a track that has notes from bar 1 to bar 20 with logic_set_track\. Then send the call again\.$/);
    assert.match(await ask('logic_bounce', { name: 'Short Ladder', bars: '1-17' }), /^Bounced to /, end);
    await hangUp();
  }
  const { ask, hangUp, bounce } = await studio();
  for (const [start, bars] of [['5 1 1 1', '5-34'], ['5 2 1 1', '6-34']] as const) {
    bounce.settings['Start:'] = start;
    assert.match(await ask('logic_bounce', { name: 'Part', bars: '1-34' }), new RegExp(` With bars: "${bars}" the call would go through, if nothing before it is needed\\.`));
    assert.match(await ask('logic_bounce', { name: `Part ${bars}`, bars }), /^Bounced to /, start);
  }
  assert.match(await ask('logic_bounce', { name: 'Intro', bars: '1-4' }), / Perhaps something is selected in the song\. .* closed again\. The person can choose Edit > Select > All in Logic/, 'no bars go through that end before they begin');
  assert.match(await ask('logic_bounce', { name: 'All' }), / With bars that begin at 6 the call would go through, /);
  assert.match(await ask('logic_bounce', { name: 'Odd', bars: '8-5' }), /^Bars 8 to 5 make no sense; the first bar is -99\. Nothing was done\.$/);
  await hangUp();
});

test('Cancel in the window for the name may lead back to the first one, and that goes away, too', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  bounce.stubborn = 'saveAsNameTextField';
  const press = bounce.press.bind(bounce);
  const pressed: (string | undefined)[] = [];
  bounce.press = async (seen, which) => {
    pressed.push(seen[which]!.name);
    if (seen[which]!.name === 'Cancel' && bounce.open === 'save') logic.clock.after(310, () => bounce.start());
    return press(seen, which);
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^The name should be .* Nothing was bounced, and the window is closed again\./);
  assert.deepEqual([pressed, bounce.open, bounce.made.length], [['OK', 'Cancel', 'Cancel'], undefined, 0]);
  await hangUp();
});

test('a Bounce window that comes too late is put away by the next call', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const start = bounce.start.bind(bounce);
  bounce.start = () => { logic.clock.after(8000, start); };
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^The Bounce window can't be seen: it didn't come\. Nothing was bounced, and no window is open in Logic\. Send the call again/);
  await logic.clock.pass(8000);
  assert.equal(bounce.open, 'settings');
  bounce.start = start;
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^Bounced to /);
  await hangUp();
});

test('behind other programs only the button on the output opens the window, and never the menu', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const ui = logic.wires.ui!, { menu, bounce: button } = ui, chosen: string[] = [];
  ui.menu = (path, seen) => { chosen.push(path.join(' > ')); return menu(path, seen); };
  logic.behind = true;
  assert.match(await ask('logic_bounce', { name: 'One', bars: '1-34' }), /^Bounced to /);

  // The inspector shows a bus, so the Mixer is opened for its button, and closed again.
  logic.outputInSight = false;
  logic.panes.Editors = true;
  const answer = await ask('logic_bounce', { name: 'Two', bars: '1-34' });
  assert.match(answer, /^Bounced to /);
  assert.doesNotMatch(answer, /Mixer/);
  assert.deepEqual([logic.panes.Mixer, logic.panes.Editors, bounce.made.length], [false, true, 2]);

  // Also if the bounce comes to nothing.
  bounce.settings['Normalize:'] = 'On'; // the first bounce has turned it off, and Logic keeps that
  bounce.stubborn = 'Normalize:';
  assert.match(await ask('logic_bounce', { name: 'Three', bars: '1-34' }), /^"Normalize:" should be "Off"[^]* and the window is closed again\. [^]*\.$/);
  assert.deepEqual([logic.panes.Mixer, logic.panes.Editors, bounce.made.length], [false, true, 2]);
  bounce.stubborn = undefined;

  // Such a song may have no strip of that name.
  ui.bounce = async () => 'none';
  assert.equal(await ask('logic_bounce', { name: 'Four', bars: '1-34' }), 'Behind other programs the Bounce window opens only with the button "bounce" on the channel strip "Stereo Out", '
    + 'and neither the inspector nor the Mixer shows that. File > Bounce > Project or Section… would bring Logic to the front. Nothing was bounced.');
  assert.deepEqual([chosen, bounce.open, logic.panes.Mixer, logic.panes.Editors], [[], undefined, false, true]);

  // Who is in Logic has it in front already, so there the menu does as well.
  logic.behind = false;
  assert.match(await ask('logic_bounce', { name: 'Five', bars: '1-34' }), /^Bounced to /);
  assert.deepEqual(chosen, ['File > Bounce > Project or Section…']);
  ui.bounce = button;
  await hangUp();
});

test('if Logic is still bouncing, the Mixer that was opened for it stays, and that is said', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  Object.assign(logic, { behind: true, outputInSight: false });
  bounce.takesMs = 90_000;
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^Logic is still bouncing "Porch Light"[^]*\nThe Mixer was opened for this, and is still open: A dialog is open in Logic, /);
  await hangUp();
});

test('if macOS doesn\'t show its save window, that is said, nothing is pressed again, and the next call puts away what comes late', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const press = bounce.press.bind(bounce), pressed: (string | undefined)[] = [];
  bounce.press = async (seen, which) => { pressed.push(seen[which]!.name); return press(seen, which); };
  const light = () => ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
  logic.withoutPanels = true;
  assert.match(await light(), /^macOS doesn't show its save window, and Logic waits for it: Logic hasn't answered for 4\d s\. Nothing was bounced, and nothing more was pressed\. The window may still come, .* that closes the window first\.$/);
  assert.match(await ask('logic_session'), /Logic doesn't answer: it is busy, or it waits for a window of macOS, so the list of tracks /);
  assert.equal(await light(), "Logic doesn't answer: it is busy, or it waits for a window of macOS. Nothing was done.");
  assert.deepEqual([pressed, bounce.made.length], [['OK'], 0]);

  logic.withoutPanels = false;
  assert.match(await light(), /^Bounced to /);
  assert.deepEqual([pressed, bounce.made.length], [['OK', 'Cancel', 'OK', 'Bounce'], 1]);

  // One that comes while we still wait is as good as any.
  logic.withoutPanels = true;
  logic.clock.after(15_000, () => { logic.withoutPanels = false; });
  assert.match(await ask('logic_bounce', { name: 'Porch Light 2', bars: '1-34' }), /^Bounced to /);
  await hangUp();
});

test('a window that is not ours is never put away', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  bounce.start = () => { logic.front.dialog = 'Save the changes?'; };
  bounce.controls = async () => [{ kind: 'StaticText', value: 'Save the changes?' }, { kind: 'Button', name: 'Cancel', enabled: true }, { kind: 'Button', name: 'Save', enabled: true }];
  const pressed: (string | undefined)[] = [];
  bounce.press = async (seen, which) => { pressed.push(seen[which]!.name); return 'pressed'; };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^The Bounce window can't be seen: another one is in front\. We bounced nothing, but a window may still be open in Logic, /);
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^A dialog is open in Logic, .*Nothing was done\.$/);

  // By then the person may be saving the song under another name.
  bounce.controls = async () => [{ kind: 'TextField', id: 'saveAsNameTextField', value: 'Porch', enabled: true }, { kind: 'Button', name: 'Cancel', id: 'CancelButton', enabled: true }, { kind: 'Button', name: 'Save', id: 'OKButton', enabled: true }];
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^A dialog is open in Logic, .*Nothing was done\.$/);
  assert.deepEqual(pressed, []);
  await hangUp();
});

test('one track alone, if it is soloed and that is asked for', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  assert.match(await ask('logic_bounce', { name: 'Bass', bars: '1-34', soloed: true }), /^No track is soloed, so the whole song would be in the file; .*Nothing was done\.$/);
  assert.equal(bounce.open, undefined);
  await ask('logic_set_track', { track: 2, name: 'Bass', solo: true });
  assert.match(await ask('logic_bounce', { name: 'Bass', bars: '1-34' }), /^A track is soloed, .* or send soloed: true if you want just that\. Nothing was done\.$/);
  assert.match(await ask('logic_bounce', { name: 'Bass', bars: '1-34', soloed: true }), /^Bounced to "\/Music\/Logic\/Bounces\/Bass\.wav"[^]*\nOnly what is soloed is in the file: 2 "Bass"\. The solo is still on\. Once the file is there, end it with logic_set_track\./);

  // Without a name that can be read, the number has to do.
  const ui = logic.wires.ui!, tracks = ui.tracks.bind(ui);
  ui.tracks = async () => { throw new Error('Someone is typing in Logic.'); };
  assert.match(await ask('logic_bounce', { name: 'Bass 2', bars: '1-34', soloed: true }), /^Bounced to [^]*\nOnly what is soloed is in the file: track 2\. The solo is still on\./);
  ui.tracks = tracks;

  await ask('logic_set_track', { track: 2, name: 'Bass', solo: false });
  const whole = await ask('logic_bounce', { name: 'All', bars: '1-34' });
  assert.match(whole, /^Bounced to /);
  assert.doesNotMatch(whole, /solo/);
  await hangUp();
});

test("Logic's own folder for bounces is made if it isn't there, and that is said", async () => {
  const home = join(homedir(), 'Music/Logic/Bounces');
  /** A Mac on which nobody has bounced yet. */
  const fresh = async (chosen?: string) => {
    let logic: SimLogic | undefined;
    const disk = diskOf(() => logic, SOUND), { list } = disk;
    const made: string[] = [];
    disk.list = async (folder) => (made.includes(folder) ? list(folder) : Promise.reject(Object.assign(new Error('no such folder'), { code: 'ENOENT' })));
    disk.make = async (folder) => { made.push(folder); };
    const all = await together('mcpl', { tracks: ['Keys', 'Bass'], tempo: 120 }, { folder: chosen, disk });
    logic = all.logic;
    logic.front.title = 'Porch - Tracks';
    return { ...all, bounce: logic.bounce, disk, made };
  };
  const { ask, hangUp, logic, bounce, made } = await fresh();
  logic.tracks[1]!.solo = true; logic.show(); await logic.clock.pass(1000);
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^A track is soloed, .*Nothing was done\.$/);
  assert.deepEqual(made, []); // so that was true
  logic.tracks[1]!.solo = false; logic.show(); await logic.clock.pass(1000);
  const first = await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
  assert.ok(first.startsWith(`Bounced to "${home}/Porch Light.wav"`) && first.split('\n').includes(`The folder "${home}" wasn't there, so we made it.`), first);
  assert.doesNotMatch(await ask('logic_bounce', { name: 'Porch Light 2', bars: '1-34' }), /made it/);
  assert.deepEqual([made, bounce.made.length], [[home], 2]);
  await hangUp();

  // It is said, too, if something fails after that.
  const fails = await fresh();
  fails.bounce.stubborn = 'Normalize:';
  assert.ok((await fails.ask('logic_bounce', { name: 'Porch Light' })).endsWith(`The folder "${home}" wasn't there, so we made it.`));
  await fails.hangUp();

  const grey = await fresh();
  grey.logic.wires.ui!.bounce = async () => { throw new Error('That is greyed out. Nothing was done.'); };
  assert.equal(await grey.ask('logic_bounce', { name: 'Porch Light' }), `That is greyed out. Nothing was bounced. The folder "${home}" wasn't there, so we made it.`);
  await grey.hangUp();

  const locked = await fresh();
  locked.disk.make = async () => { throw new Error('EACCES: permission denied'); };
  assert.match(await locked.ask('logic_bounce', { name: 'Porch Light' }), /^The folder ".*" isn't there, and it can't be made: EACCES: permission denied\. Nothing was done\.$/);
  assert.deepEqual([locked.bounce.open, locked.bounce.made.length], [undefined, 0]);
  await locked.hangUp();

  // A folder that somebody chose may be misspelt, or on a disk that isn't connected.
  const chosen = await fresh('/Volumes/Tapes/Bounces');
  assert.match(await chosen.ask('logic_bounce', { name: 'Porch Light' }), /^"\/Volumes\/Tapes\/Bounces" isn't there, .*Nothing was done\.$/);
  assert.deepEqual([chosen.made, chosen.bounce.open], [[], undefined]);
  await chosen.hangUp();
});

test('a window for the name that stands in another folder is set to ours first', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.where = 'Desktop';
  const answer = await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
  assert.match(answer, /^Bounced to "\/Music\/Logic\/Bounces\/Porch Light\.wav"[^]*The window for the name was at the folder "Desktop", and we chose "Bounces"\. Logic may keep that/);
  assert.deepEqual(bounce.made.map(({ name, where }) => [name, where]), [['Porch Light', 'Bounces']]);
  await hangUp();
});

test('only one file is made, and nothing goes into the song or the music library', async () => {
  const { ask, hangUp, bounce } = await studio();
  Object.assign(bounce.settings, { MP3: true, M4A: true, 'Burn to CD / DVD': true, 'Add to Project': true, 'Add to Apple Music Library': true, 'Mode:': 'Realtime' });
  assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' }), /^Bounced to [^]*\n"Mode:" is "Offline", so nothing is played aloud\.[^\n]*\nChanged in the Bounce window: Mode "Offline" \(it was "Realtime"\), MP3 off \(it was on\), M4A off \(it was on\), Burn to CD \/ DVD off/);
  const { settings } = bounce.made[0]!;
  assert.deepEqual(['Uncompressed', 'MP3', 'M4A', 'Burn to CD / DVD', 'Add to Project', 'Add to Apple Music Library', 'Mode:'].map((name) => settings[name]), [true, false, false, false, false, false, 'Offline']);
  await hangUp();
});

test('if the mode cannot be set to Offline, nothing is bounced, and our window goes away again', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['it stays', ({ bounce }) => { bounce.stubborn = 'Mode:'; }, /^Logic might play the song aloud: "Mode:" should be "Offline", but it shows "Automatic"\./],
    ['it is gone', ({ bounce }) => { delete bounce.settings['Mode:']; }, /^Logic might play the song aloud: "Mode:" can't be found in its Bounce window\./],
    ['Logic does not take it', ({ bounce }) => { bounce.set = async () => { throw new Error('That is greyed out. Nothing was changed.'); }; }, /^Logic might play the song aloud: "Mode:" can't be set to "Offline": That is greyed out\./],
  ];
  for (const [mode, spoil, why] of cases) {
    const all = await studio();
    const { ask, heard, hangUp, logic, bounce } = all;
    const set = bounce.set.bind(bounce);
    spoil(all);
    const before = { ...bounce.settings };
    const answer = await ask('logic_bounce', { name: 'Porch Light', bars: '1-34' });
    assert.match(answer, why);
    assert.match(answer, / Nothing was bounced, and the window is closed again\. Someone can choose Offline at "Mode:" there, in File > Bounce > Project or Section…, or you send aloud: true if the person wants to hear the song\.$/);
    assert.deepEqual([bounce.open, logic.front.dialog, bounce.made.length], [undefined, null, 0], mode);
    assert.deepEqual(bounce.settings, before, mode);

    // Nobody watches the folder, and nothing is in the way of the next call.
    bounce.made.push({ name: 'Porch Light', where: 'Bounces', settings: { 'File Type:': 'WAVE' }, at: logic.clock.now() });
    await logic.clock.pass(60_000);
    assert.deepEqual(heard(), [], mode);
    bounce.settings['Mode:'] = 'Offline';
    bounce.set = set;
    assert.match(await ask('logic_bounce', { name: 'Porch Light 2', bars: '1-34' }), /^Bounced to [^]*\n"Mode:" is "Offline", so nothing is played aloud\./);
    await hangUp();
  }
});

test('if the person wants to hear it, it is bounced in real time too, and waited for', async () => {
  for (const [mode, said] of [
    ['Automatic', '"Mode:" is "Automatic", so the song is played aloud only if it has an instrument outside the Mac.'],
    ['Realtime', '"Mode:" is "Realtime", so Logic plays the song aloud, and it takes as long as the song.'],
    ['Turbo', '"Mode:" shows "Turbo", so Logic may play the song aloud.'],
  ] as const) {
    const { ask, heard, hangUp, logic, bounce } = await studio();
    bounce.settings['Mode:'] = mode;
    bounce.takesMs = 4 * 60_000;
    const press = bounce.press.bind(bounce);
    bounce.press = async (seen, which) => {
      const answer = await press(seen, which);
      if (seen[which]!.name === 'Bounce') { // no file is there before the song is over
        logic.clock.after(300, () => { bounce.made.at(-1)!.where = 'not there yet'; });
        logic.clock.after(bounce.takesMs, () => { bounce.made.at(-1)!.where = 'Bounces'; });
      }
      return answer;
    };
    assert.match(await ask('logic_bounce', { name: 'Porch Light', bars: '1-34', aloud: true }), /^Logic is still bouncing "Porch Light"/);
    assert.deepEqual(bounce.made.map(({ settings }) => settings['Mode:']), [mode]);
    await logic.clock.pass(6 * 60_000);
    const [[, text], ...more] = heard() as [[string[], string]];
    assert.ok(text.startsWith('Bounced to "/Music/Logic/Bounces/Porch Light.wav"') && text.split('\n').includes(said), text);
    assert.deepEqual(more, []);
    await hangUp();
  }
});

test('our own Offline from the last time is not in the way of aloud: true', async () => {
  const { ask, hangUp, bounce } = await studio();
  assert.match(await ask('logic_bounce', { name: 'Quiet', bars: '1-34' }), /Mode "Offline" \(it was "Automatic"\)/);
  assert.equal(bounce.settings['Mode:'], 'Offline'); // Logic keeps it
  assert.match(await ask('logic_bounce', { name: 'Whole', bars: '1-34', aloud: true }),
    /^Bounced to [^]*\n"Mode:" is "Automatic", so the song is played aloud only if it has an instrument outside the Mac\.\nChanged in the Bounce window: Mode "Automatic" \(it was "Offline"\)\./);
  assert.match(await ask('logic_bounce', { name: 'Quiet again', bars: '1-34' }), /Mode "Offline" \(it was "Automatic"\)/);
  assert.deepEqual(bounce.made.map(({ name, settings }) => [name, settings['Mode:']]), [['Quiet', 'Offline'], ['Whole', 'Automatic'], ['Quiet again', 'Offline']]);

  // If it stays on Offline, the file would lack what aloud: true is for.
  bounce.stubborn = 'Mode:';
  assert.match(await ask('logic_bounce', { name: 'Whole 2', bars: '1-34', aloud: true }),
    /^An instrument outside the Mac would be missing in the file: "Mode:" should be "Automatic", but it shows "Offline"\. Nothing was bounced, and the window is closed again\. Someone can choose Automatic at "Mode:" there, in File > Bounce > Project or Section…\.$/);
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 3]);
  await hangUp();
});

test('if Cancel does not close the window, that is said, it is pressed only once, and the next call begins with it', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.stubborn = 'Mode:';
  const pressed: (string | undefined)[] = [];
  const press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    pressed.push(seen[which]!.name);
    return 'unknown';
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Logic might play the song aloud: [^]* We bounced nothing, but a window may still be open in Logic, and then nothing else works there\. Send the call again: if it is still our window, that closes it first\./);
  assert.deepEqual([pressed, bounce.open, bounce.made.length], [['Cancel'], 'settings', 0]);
  bounce.press = async (seen, which) => { pressed.push(seen[which]!.name); return press(seen, which); };
  bounce.stubborn = undefined;
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Bounced to /);
  assert.deepEqual(pressed, ['Cancel', 'Cancel', 'OK', 'Bounce']);
  await hangUp();
});

test('a mode that a person changes while we work in the window is not confirmed', async () => {
  const { ask, hangUp, bounce } = await studio();
  const set = bounce.set.bind(bounce);
  bounce.set = async (...change) => {
    const answer = await set(...change);
    bounce.settings['Mode:'] = 'Realtime';
    return answer;
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^"Mode:" was "Offline", and now it shows "Realtime"\. Nothing was bounced, and the window is closed again\./);
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 0]);
  await hangUp();
});

test('a part of the song only if it was asked for, and a song may begin before bar 1', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.settings['Start:'] = '5 1 1 1';
  assert.match(await ask('logic_bounce', { name: 'Chorus', bars: '5-34' }), /^Bounced to [^]*It goes from bar 5 to the beginning of bar 35\.$/);
  for (const [name, bars] of [['Later', '9-34'], ['Sooner', '5-8']] as const) assert.match(await ask('logic_bounce', { name, bars }), /It goes from bar 5 to the beginning of bar 35, so there is more in it than the bars you gave\.$/);
  bounce.settings['Start:'] = '-1 1 1 1';
  bounce.settings['End:'] = '35 1 1 120';
  assert.match(await ask('logic_bounce', { name: 'From the pickup', bars: '-1-34' }), /^Bounced to [^]*It goes from bar -1 to within bar 35\.$/);
  bounce.settings['Start:'] = '1 1 1 1';
  assert.match(await ask('logic_bounce', { name: 'Without the pickup', bars: '0-34' }), /^"Start" is at bar 1, so the beginning would be missing\. /);
  bounce.settings['Start:'] = '-1 1 1 1';
  assert.match(await ask('logic_bounce', { name: 'All' }), /^Bounced to [^]*It goes from bar -1 to within bar 35\. You gave no bars, so make sure that the song has nothing after that\.$/);
  await hangUp();
});

test('in 32-bit float only if that was asked for, and the next one is 24-bit again', async () => {
  const { ask, hangUp, bounce } = await studio();
  assert.match(await ask('logic_bounce', { name: 'To measure', bars: '1-34', float: true }), /^Bounced to [^]*Changed in the Bounce window: .*Bit Depth "32-bit float" \(it was "24-bit"\)/);
  assert.match(await ask('logic_bounce', { name: 'To give away', bars: '1-34' }), /^Bounced to [^]*Changed in the Bounce window: Bit Depth "24-bit" \(it was "32-bit float"\)\./);
  assert.deepEqual(bounce.made.map(({ settings }) => settings['Bit Depth:']), ['32-bit float', '24-bit']);
  bounce.stubborn = 'Bit Depth:';
  assert.match(await ask('logic_bounce', { name: 'Not so', bars: '1-34', float: true }), /^"Bit Depth:" should be "32-bit float", but it shows "24-bit"\. Nothing was bounced, and the window is closed again\./);
  await hangUp();
});

test('a long bounce comes as news, and nobody is told of it twice', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio();
  bounce.takesMs = 90_000;
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Logic is still bouncing "Porch Light".*Don't bounce it again\./s);
  await logic.clock.pass(120_000);
  const [[tags, text], ...more] = heard() as [[string[], string]];
  assert.deepEqual([tags, more], [['logic:bounce'], []]);
  assert.match(text, /^Bounced to "\/Music\/Logic\/Bounces\/Porch Light\.wav"/);
  assert.equal(bounce.made.length, 1);
  await hangUp();
});

test('the time in the windows counts too, so that a call ends before the client gives up', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  bounce.takesMs = 90_000;
  const controls = bounce.controls.bind(bounce);
  bounce.controls = async () => {
    await new Promise<void>((resolve) => logic.clock.after(2000, resolve)); // a busy Mac
    return controls();
  };
  const began = logic.clock.now();
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Logic is still bouncing "Porch Light"/);
  const took = logic.clock.now() - began;
  assert.ok(took > 39_000 && took < 41_000, `${took}`);
  await hangUp();
});

test('a window that changes under our hands is not confirmed', async () => {
  const { ask, hangUp, bounce } = await studio();
  const press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    bounce.settings['Normalize:'] = 'On'; // a person, in the last moment
    return press(seen, which);
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^"OK" in the Bounce window can't be pressed: The window is not what was seen before\. Nothing was bounced, and the window is closed again\./);
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 0]);
  await hangUp();
});

test('without an answer to a press nothing is pressed twice', async () => {
  const { ask, hangUp, bounce } = await studio();
  const press = bounce.press.bind(bounce);
  const pressed: (string | undefined)[] = [];
  bounce.press = async (seen, which) => {
    pressed.push(seen[which]!.name);
    await press(seen, which);
    return 'unknown';
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Bounced to /);
  assert.deepEqual(pressed, ['OK', 'Bounce']);
  await hangUp();
});

test('if the agent leaves in the middle, nothing is bounced and our window goes away again', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const set = bounce.set.bind(bounce);
  let gone: Promise<void> | undefined;
  bounce.set = async (...change) => {
    gone ??= hangUp();
    return set(...change);
  };
  void ask('logic_bounce', { name: 'Porch Light' }).catch(() => {});
  await logic.clock.pass(60_000).catch(() => {});
  await gone;
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 0]);
});

test('if no file comes, we name the other folder that Logic may have meant', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio();
  logic.front.project = '/Music/Logic/Porch/Porch.logicx/';
  const press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    const answer = await press(seen, which);
    if (seen[which]!.name === 'Bounce') logic.clock.after(300, () => { bounce.made.at(-1)!.where = 'the other Bounces'; });
    return answer;
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Logic is still bouncing/);
  await logic.clock.pass(60_000);
  const [[tags, text], ...more] = heard() as [[string[], string]];
  assert.deepEqual([tags, more], [['logic:bounce'], []]);
  assert.match(text, /^The bounce "Porch Light": Unknown: no file called "Porch Light" has come .*it may also have gone to "\/Music\/Logic\/Porch\/Bounces"\. Look there first\. Nobody watches any more\.$/);
  await hangUp();
});

test('a save window that is not the one for the bounce is not confirmed', async () => {
  const { ask, hangUp, bounce } = await studio();
  const controls = bounce.controls.bind(bounce);
  bounce.controls = async () => (await controls())?.map((one) => (one.id === 'OKButton' ? { ...one, name: 'Save' } : one));
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^The last button, "Bounce", can't be found\. Nothing was bounced, and the window is closed again\./);
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 0]);
  await hangUp();
});

test('every track gets a file of its own: one solo after the other, and all are off again', async () => {
  const { ask, hangUp, logic, bounce } = await studio([], LIVELY);
  const [keys, bass] = logic.tracks;
  Object.assign(keys!, { notes: [{ at: 0, length: 960, pitch: 60, velocity: 80 }] });
  logic.wires.ui!.regions = async () => [keys, bass].map((_, i) => ({ name: 'Take', start: '1 bar', end: '5 bars', track: i + 1 }));
  const alone: string[] = [], press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    if (seen[which]!.name === 'Bounce') alone.push(logic.tracks.filter(({ solo }) => solo).map(({ name }) => name).join());
    return press(seen, which);
  };
  assert.equal(await ask('logic_bounce_tracks', { name: 'Porch', bars: '1-34' }), [
    '2 tracks are in files of their own now, in "/Music/Logic/Bounces":',
    '"Porch 1 Keys.wav": peak -6.2 dB, -16.5 LUFS; -10, -7, -5, -6, -11, -16',
    '"Porch 2 Bass.wav": peak -6.2 dB, -16.5 LUFS; -10, -7, -5, -6, -11, -16',
    'Behind the loudness stands how many dB each range of tones is below all of them together (under 60 Hz, 60-200, 200-500, 500-2000, 2000-6000, over 6000 Hz).',
    'What a track sends to a reverb is in its file, and so is what the effects on the output do to it alone. All files together sound like the mix only if none of those is a compressor or limiter.',
    '"Mode:" is "Offline", so nothing is played aloud. An instrument outside the Mac would be missing in the file, and aloud: true is for that.',
    'Changed in the Bounce window: Mode "Offline" (it was "Automatic"), File Type "WAVE" (it was "AIFF"), Normalize "Off" (it was "On"), Include Audio Tail on (it was off). Logic may keep that for the next bounce.',
    'It goes from bar 1 to the beginning of bar 35.',
  ].join('\n'));
  assert.deepEqual([alone, bounce.made.map(({ name }) => name), logic.tracks.map(({ solo }) => solo)], [['Keys', 'Bass'], ['Porch 1 Keys', 'Porch 2 Bass'], [false, false]]);

  // A name that is taken stops it before anything is pressed, also if it is the last one.
  assert.match(await ask('logic_bounce_tracks', { name: 'Porch', tracks: [{ track: 2, name: 'Bass' }] }), /^There is a "Porch 2 Bass\.wav" already in .* Nothing was done\.$/);
  // What is muted or empty is left out, and named.
  bass!.mute = true; logic.show(); await logic.clock.pass(1000);
  assert.match(await ask('logic_bounce_tracks', { name: 'Again' }), /^1 track is in a file of its own now, [^]*\nWithout a file: 2 "Bass", muted\.\n/);
  await hangUp();
});

test('if one track can\'t be bounced, it stops there, ends the solo, and says what is there', async () => {
  const { ask, hangUp, logic, bounce } = await studio();
  const press = bounce.press.bind(bounce);
  bounce.press = async (seen, which) => {
    const pressed = await press(seen, which);
    if (seen[which]!.name === 'Bounce') bounce.stubborn = 'saveAsNameTextField';
    return pressed;
  };
  const said = await ask('logic_bounce_tracks', { name: 'Porch', bars: '1-34', tracks: [{ track: 1, name: 'Keys' }, { track: 2, name: 'Bass' }] });
  assert.match(said, /^Stopped at track 2 "Bass", 2 of 2: The name should be "Porch 2 Bass", but it shows [^]* This file is there: "Porch 1 Keys\.wav": peak -6\.2 dB, .*\.$/);
  assert.deepEqual([bounce.made.length, bounce.open, logic.tracks.map(({ solo }) => solo)], [1, undefined, [false, false]]);

  logic.tracks[0]!.solo = true; logic.show(); await logic.clock.pass(1000);
  assert.match(await ask('logic_bounce_tracks', { name: 'Mine' }), /^A track is soloed, .* Nothing was done\.$/);
  assert.equal(logic.tracks[0]!.solo, true, 'the person\'s own solo stays');
  await hangUp();
});
