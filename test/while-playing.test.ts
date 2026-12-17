/**
 * Volume, pan, mute and solo while the person listens. What counts is that nothing of it is ever written into their song, that it
 * plays on, and that what can't be done is said before anything is touched. The pretended Logic writes automation as the manual says.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { MackieSurface } from '../src/mackie.js';
import { Mixer } from '../src/mixer.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';
import { setTrackTool } from '../src/tools/set-track.js';

const BAND = ['Kick', 'Snare', 'Hat', 'Bass', 'Keys', 'Pad', 'Lead', 'Choir', 'Horn', 'Oboe', 'Flute', 'Harp'];

/** Logic plays, and the first track is selected. */
async function studio(tracks: SimOptions['tracks'] = BAND) {
  const logic = new SimLogic({ tracks }), { clock } = logic;
  const surface = new MackieSurface(logic.wires.surface, () => clock.now());
  const desk = new Desk(surface, clock), mixer = new Mixer(surface, desk, logic.wires.ui, clock), tool = setTrackTool(mixer);
  surface.hello();
  await clock.pass(1000);
  logic.select(logic.tracks[0]!);
  await clock.pass(3000);
  logic.play();
  await clock.pass(2000);
  const run = (what: object) => clock.finish(Promise.resolve(tool.run(what, new AbortController().signal)).then(String));
  const set = (track: number, what: object) => run({ track, name: logic.tracks[track - 1]!.name, ...what });
  /** What must hold after everything. */
  const unharmed = (what?: string) => assert.deepEqual([logic.taken, desk.transport.state, logic.selected], [[], 'playing', logic.tracks[0]], what);
  return { logic, clock, run, set, unharmed };
}

test('the selected track says by its own strip that nothing is written, and then all four go through', async () => {
  const { logic, set, unharmed } = await studio();
  const said = await set(1, { volumeDb: -6, pan: -10, mute: true, solo: true });
  assert.match(said, /^Track 1 "Kick": volume -6\.\d dB .*pan L10 .*muted, soloed\. Logic plays, so this could be heard at once\.$/);
  const { volumeDb, pan, mute, solo } = logic.tracks[0]!;
  assert.deepEqual([Math.round(volumeDb), pan, mute, solo], [-6, -10, true, true]);
  unharmed();
});

test('any other track needs the Mixer or the automation to be open, and the desk finds it in another bank, too', async () => {
  for (const shows of ['Mixer', 'automation'] as const) {
    const { logic, set, unharmed } = await studio();
    await assert.rejects(set(12, { volumeDb: -6 }), /^Error: While Logic plays, this can't be done on track 12 "Harp": Logic's window doesn't show what its automation is on, .*The person is playing; wait until they have stopped, and don't stop it for this\. Nothing was done\.$/);
    if (shows === 'Mixer') logic.panes.Mixer = true;
    else logic.automation.shown = true;
    assert.match(await set(12, { volumeDb: -6, mute: true }), /^Track 12 "Harp": volume -6\.\d dB .*muted\. Logic plays, /, shows);
    assert.deepEqual([Math.round(logic.tracks[11]!.volumeDb), logic.tracks[11]!.mute], [-6, true]);
    unharmed(shows);
  }
});

test('on Touch, Latch and Write, and in a group, nothing is touched', async () => {
  for (const mode of ['Touch', 'Latch', 'Write', 'Trim', 'Something new']) {
    const { logic, set, unharmed } = await studio();
    Object.assign(logic.panes, { Mixer: true });
    for (const track of [1, 5]) logic.tracks[track - 1]!.mode = mode;
    for (const track of [1, 5]) for (const what of [{ volumeDb: -6 }, { pan: 5 }, { mute: true }, { solo: true }]) {
      await assert.rejects(set(track, what), (error: Error) => error.message.includes(`its automation is on ${mode}, and what is changed now would be written into it. The person is playing; wait until they have stopped`)
        && error.message.endsWith('Nothing was done.'), `${mode}, ${JSON.stringify(what)}`);
    }
    assert.deepEqual(logic.tracks.map(({ volumeDb, pan, mute, solo }) => [volumeDb, pan, mute, solo]), BAND.map(() => [0, 0, false, false]));
    unharmed(mode);
  }
  const { logic, set, unharmed } = await studio();
  logic.panes.Mixer = true;
  logic.tracks[4]!.grouped = true;
  await assert.rejects(set(5, { volumeDb: -6 }), /it may belong to a group/);
  logic.automation.shown = true; // now all of them say Read, whoever is in that group
  assert.match(await set(5, { volumeDb: -6 }), /^Track 5 "Keys": volume -6/);
  logic.tracks[8]!.mode = 'Touch';
  await assert.rejects(set(5, { volumeDb: -9 }), /it may belong to a group/);
  unharmed();
});

test('of two tracks with one name the Mixer doesn\'t say which is which, so both have to be on Read', async () => {
  const { logic, set, unharmed } = await studio(['Drums', 'Voice', 'Voice']);
  logic.panes.Mixer = true;
  logic.tracks[2]!.mode = 'Latch';
  await assert.rejects(set(2, { mute: true }), /its automation is on Latch/);
  logic.automation.shown = true; // the headers have numbers, but the strips are still there
  await assert.rejects(set(2, { mute: true }), /its automation is on Latch/);
  logic.panes.Mixer = false;
  await assert.rejects(set(3, { mute: true }), /its automation is on Latch/);
  delete logic.tracks[2]!.mode;
  assert.match(await set(2, { mute: true }), /^Track 2 "Voice": muted\./);
  unharmed();
});

test('in one call for all tracks, those that could be written are kept back and named first', async () => {
  const { logic, run, unharmed } = await studio();
  for (const track of [2, 5, 9]) logic.tracks[track - 1]!.mute = true;
  logic.show();
  logic.panes.Mixer = true;
  logic.tracks[4]!.mode = 'Touch';
  await assert.rejects(run({ all: true, mute: false }), /^Error: Only in part: Mute was not pressed on 1 track: 5 "Keys"\. While Logic plays: its automation is on Touch, .*The person is playing; wait until they have stopped, and don't stop it for this\. Mute is off now on 2 tracks: 2 "Snare", 9 "Horn"\. It was off already on 9 tracks\. Logic plays, so this could be heard at once\./);
  assert.deepEqual(logic.tracks.filter(({ mute }) => mute).map(({ name }) => name), ['Keys']);
  unharmed();
});

test('a line on the track takes the fader back, and the answer says why', async () => {
  const { logic, clock, set, unharmed } = await studio();
  logic.automation.point(logic.tracks[0]!, 0);
  await clock.pass(3000);
  await assert.rejects(set(1, { volumeDb: -12 }), /a line of automation on the track has the last word/);
  assert.equal(Math.round(logic.tracks[0]!.volumeDb), 0);
  unharmed();
});

test('nothing goes if playback begins while we look, or if nobody can read what the automation is on', async () => {
  const { logic, clock, set, unharmed } = await studio();
  delete logic.wires.ui!.modes;
  for (const what of [{ volumeDb: -6 }, { mute: true }]) await assert.rejects(set(1, what), /^Error: While Logic plays, this can write over the track's automation, .*Nothing was done\.$/);
  unharmed();
  logic.stop();
  await clock.pass(3000);
  const { tracks } = logic.wires.ui!;
  logic.wires.ui!.tracks = async (seen) => {
    logic.play();
    await new Promise<void>((resolve) => clock.after(500, resolve)); // the desk hears of it a moment later
    return tracks(seen);
  };
  await assert.rejects(set(1, { mute: true }), /While Logic plays/);
  assert.deepEqual([logic.taken, logic.tracks[0]!.mute], [[], false]);
});
