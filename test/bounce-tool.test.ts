import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import type { Sound } from '../src/sound.js';
import { diskOf, together } from './together.js';

const FOLDER = '/Music/Logic/Bounces';
const SOUND: Sound = { seconds: 70, channels: 2, sampleRate: 48000, peakDb: -6.24, lufs: -19.4, picture: '▁▃▅▇▅▃▁' };

/** An agent, a simulated Logic, and a disk that gets what Logic bounces. */
async function studio(old: string[] = []) {
  let logic: SimLogic | undefined;
  const disk = diskOf(() => logic, SOUND, old);
  const all = await together('mcpl', { tracks: ['Keys', 'Bass'], tempo: 120 }, { folder: FOLDER, disk });
  logic = all.logic;
  logic.front.title = 'Porch - Tracks';
  return { ...all, bounce: logic.bounce, old };
}

test('from the menu to the file: every setting is checked, and what was changed is said', async () => {
  const { ask, heard, hangUp, logic, bounce } = await studio();
  assert.equal(await ask('logic_bounce', { name: 'Porch Light', lastBar: 34 }), [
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
  const second = await ask('logic_bounce', { name: 'Porch Light 2', lastBar: 34 });
  assert.doesNotMatch(second, /Changed/);
  assert.match(second, /An instrument outside the Mac would be missing in the file, and aloud: true is for that\./);
  assert.deepEqual(heard(), []);
  await hangUp();
});

test('nothing is opened while Logic runs, with cycle, click or a solo on, over an old file, or beside a dialog', async () => {
  const { ask, hangUp, logic, bounce, old } = await studio(['Porch Light.aif']);
  const refused = async (name: string, why: RegExp) => {
    assert.match(await ask('logic_bounce', { name }), why);
    assert.equal(bounce.open, undefined);
  };
  await refused('Porch Light', /^There is a "Porch Light\.aif" already in .*Nothing was done\.$/);
  old.length = 0;
  logic.cycle.on = true; logic.show(); await logic.clock.pass(1000);
  await refused('Porch Light', /^Cycle is on, .*Nothing was done\.$/);
  logic.cycle.on = false; logic.click = true; logic.show(); await logic.clock.pass(1000);
  await refused('Porch Light', /^The click is on, .*Nothing was done\.$/);
  logic.click = false; logic.tracks[1]!.solo = true; logic.show(); await logic.clock.pass(1000);
  await refused('Porch Light', /^A track is soloed, .*Nothing was done\.$/);
  logic.tracks[1]!.solo = false; logic.show(); await logic.clock.pass(1000);
  logic.front.dialog = 'Save the changes?';
  await refused('Porch Light', /^A dialog is open in Logic, and only the person can answer it: "Save the changes\?"\. Nothing was done\.$/);
  logic.front.dialog = null;
  assert.equal(await ask('logic_transport', { action: 'play' }), 'Playing.');
  await refused('Porch Light', /^Logic is playing; stop it with logic_transport first\. Nothing was done\.$/);
  await hangUp();
});

test('a window that is not as it should be is left to a person, and then we hear of the file', async () => {
  const cases: [string, (all: Awaited<ReturnType<typeof studio>>) => void, RegExp][] = [
    ['the end is too early', ({ bounce }) => { bounce.settings['End:'] = '34 1 1 1'; }, /"End" is at bar 34, so bar 34 would be missing or cut off\. Perhaps something is selected/],
    ['the end is too early, in the middle of a bar', ({ bounce }) => { bounce.settings['End:'] = '34 3 1 1'; }, /"End" is within bar 34, so bar 34 would/],
    ['a selected region begins at bar 5', ({ bounce }) => { bounce.settings['Start:'] = '5 1 1 1'; }, /"Start" is at bar 5, so the beginning would be missing\. Perhaps something is selected/],
    ['a selected region begins within bar 1', ({ bounce }) => { bounce.settings['Start:'] = '1 3 1 1'; }, /"Start" is within bar 1, so the beginning/],
    ['the start is written in another way', ({ bounce }) => { bounce.settings['Start:'] = '01:00:00:00.00'; }, /where the bounce begins can't be read/],
    ['the end is gone', ({ bounce }) => { delete bounce.settings['End:']; }, /where the bounce ends can't be read/],
    ['a setting does not change', ({ bounce }) => { bounce.stubborn = 'Normalize:'; }, /"Normalize:" should be "Off", but it shows "On"/],
    ['another folder, and ours is not offered', ({ bounce }) => { bounce.where = 'Desktop'; bounce.folders = ['Desktop']; }, /the folder can't be set to "Bounces": "where popup" has no "Bounces"/],
    ['another folder, and it stays', ({ bounce }) => { bounce.where = 'Desktop'; bounce.stubborn = 'where popup'; }, /the file would go to "Desktop", and not to "\/Music\/Logic\/Bounces"/],
    ['the name is not taken', ({ bounce }) => { bounce.stubborn = 'saveAsNameTextField'; }, /the name should be "Porch Light", but it shows "Porch"/],
    ['a setting that is for another file is gone', ({ bounce }) => { delete bounce.settings['MP3']; }, /there is no single "MP3" in the Bounce window/],
    ['a setting is gone', ({ bounce }) => { delete bounce.settings['Normalize:']; }, /there is no single "Normalize:" in the Bounce window/],
    ['it is another window', ({ bounce }) => { delete bounce.settings['Add to Project']; }, /the Bounce window can't be seen: another one is in front/],
  ];
  for (const [what, spoil, why] of cases) {
    const all = await studio();
    const { ask, heard, hangUp, logic, bounce } = all;
    spoil(all);
    const answer = await ask('logic_bounce', { name: 'Porch Light', lastBar: 34 });
    assert.match(answer, /^Not bounced yet: .*We leave the window as it is.*Or press Cancel\. We watch that folder, and you will hear when the file is there\.$/s, what);
    assert.match(answer, why, what);
    assert.deepEqual([bounce.made.length, bounce.open !== undefined], [0, true], what);

    // Another edit is refused meanwhile, and a second bounce too.
    assert.match(await ask('logic_bounce', { name: 'Other' }), /Nothing was done\.$/, what);
    await logic.clock.pass(5 * 60_000);
    assert.deepEqual(heard(), [], what);
    bounce.made.push({ name: 'Porch Light', where: 'Bounces', settings: { 'File Type:': 'WAVE' }, at: logic.clock.now() }); // the person has done it
    await logic.clock.pass(20_000);
    const [[tags, text], ...more] = heard() as [[string[], string]];
    assert.deepEqual([tags, more], [['logic:bounce'], []], what);
    assert.match(text, /^Bounced to "\/Music\/Logic\/Bounces\/Porch Light\.wav": 1 min 10 s/, what);
    await hangUp();
  }
});

test('a window for the name that stands in another folder is set to ours first', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.where = 'Desktop';
  const answer = await ask('logic_bounce', { name: 'Porch Light', lastBar: 34 });
  assert.match(answer, /^Bounced to "\/Music\/Logic\/Bounces\/Porch Light\.wav"[^]*The window for the name was at the folder "Desktop", and we chose "Bounces"\. Logic may keep that/);
  assert.deepEqual(bounce.made.map(({ name, where }) => [name, where]), [['Porch Light', 'Bounces']]);
  await hangUp();
});

test('only one file is made, and nothing goes into the song or the music library', async () => {
  const { ask, hangUp, bounce } = await studio();
  Object.assign(bounce.settings, { MP3: true, M4A: true, 'Burn to CD / DVD': true, 'Add to Project': true, 'Add to Apple Music Library': true, 'Mode:': 'Realtime' });
  assert.match(await ask('logic_bounce', { name: 'Porch Light', lastBar: 34 }), /^Bounced to [^]*\n"Mode:" is "Offline", so nothing is played aloud\.[^\n]*\nChanged in the Bounce window: Mode "Offline" \(it was "Realtime"\), MP3 off \(it was on\), M4A off \(it was on\), Burn to CD \/ DVD off/);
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
    const answer = await ask('logic_bounce', { name: 'Porch Light', lastBar: 34 });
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
    assert.match(await ask('logic_bounce', { name: 'Porch Light 2', lastBar: 34 }), /^Bounced to [^]*\n"Mode:" is "Offline", so nothing is played aloud\./);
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
    assert.match(await ask('logic_bounce', { name: 'Porch Light', lastBar: 34, aloud: true }), /^Logic is still bouncing "Porch Light"/);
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
  assert.match(await ask('logic_bounce', { name: 'Quiet', lastBar: 34 }), /Mode "Offline" \(it was "Automatic"\)/);
  assert.equal(bounce.settings['Mode:'], 'Offline'); // Logic keeps it
  assert.match(await ask('logic_bounce', { name: 'Whole', lastBar: 34, aloud: true }),
    /^Bounced to [^]*\n"Mode:" is "Automatic", so the song is played aloud only if it has an instrument outside the Mac\.\nChanged in the Bounce window: Mode "Automatic" \(it was "Offline"\)\./);
  assert.match(await ask('logic_bounce', { name: 'Quiet again', lastBar: 34 }), /Mode "Offline" \(it was "Automatic"\)/);
  assert.deepEqual(bounce.made.map(({ name, settings }) => [name, settings['Mode:']]), [['Quiet', 'Offline'], ['Whole', 'Automatic'], ['Quiet again', 'Offline']]);

  // If it stays on Offline, the file would lack what aloud: true is for.
  bounce.stubborn = 'Mode:';
  assert.match(await ask('logic_bounce', { name: 'Whole 2', lastBar: 34, aloud: true }),
    /^An instrument outside the Mac would be missing in the file: "Mode:" should be "Automatic", but it shows "Offline"\. Nothing was bounced, and the window is closed again\. Someone can choose Automatic at "Mode:" there, in File > Bounce > Project or Section…\.$/);
  assert.deepEqual([bounce.open, bounce.made.length], [undefined, 3]);
  await hangUp();
});

test('if Cancel does not close the window, that is said, and it is pressed only once', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.stubborn = 'Mode:';
  const pressed: (string | undefined)[] = [];
  bounce.press = async (seen, which) => {
    pressed.push(seen[which]!.name);
    return 'unknown';
  };
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Logic might play the song aloud: [^]* Nothing was bounced, and the window may still be open: then nothing else works in Logic until someone presses Cancel there\./);
  assert.deepEqual([pressed, bounce.open, bounce.made.length], [['Cancel'], 'settings', 0]);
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
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Not bounced yet: "Mode:" was "Offline", and now it shows "Realtime"\. We leave the window as it is[^]* Mode on Offline, /);
  assert.deepEqual([bounce.open, bounce.made.length], ['settings', 0]);
  await hangUp();
});

test('a part of the song only if it was asked for, and a song may begin before bar 1', async () => {
  const { ask, hangUp, bounce } = await studio();
  bounce.settings['Start:'] = '5 1 1 1';
  assert.match(await ask('logic_bounce', { name: 'Chorus', firstBar: 5, lastBar: 34 }), /^Bounced to [^]*It goes from bar 5 to the beginning of bar 35\.$/);
  bounce.settings['Start:'] = '-1 1 1 1';
  bounce.settings['End:'] = '35 1 1 120';
  assert.match(await ask('logic_bounce', { name: 'All' }), /^Bounced to [^]*It goes from bar -1 to within bar 35\. You gave no last bar, so make sure that the song has nothing after that\.$/);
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
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Not bounced yet: "OK" in the Bounce window can't be pressed: The window is not what was seen before\./);
  assert.deepEqual([bounce.open, bounce.made.length], ['settings', 0]);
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
  assert.match(await ask('logic_bounce', { name: 'Porch Light' }), /^Not bounced yet: the last button, "Bounce", can't be found\./);
  assert.equal(bounce.made.length, 0);
  await hangUp();
});
