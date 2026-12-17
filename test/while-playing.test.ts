/**
 * Volume, pan, mute and solo while the person listens. What counts is that each change is made at once, that the song plays on, and
 * that the answer says so if Logic may have written the change down as automation. The pretended Logic writes as the manual says.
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
  /** What must hold after everything. `written`: what Logic has taken down. */
  const unharmed = (what?: string, written: string[] = []) => assert.deepEqual([[...new Set(logic.taken)], desk.transport.state, logic.selected], [written, 'playing', logic.tracks[0]], what);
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

test('any other track needs the Mixer or the automation to be open, or nobody can tell whether it was written down', async () => {
  for (const shows of ['nothing', 'Mixer', 'automation'] as const) {
    const { logic, set, unharmed } = await studio();
    if (shows === 'Mixer') logic.panes.Mixer = true;
    if (shows === 'automation') logic.automation.shown = true;
    const said = await set(12, { volumeDb: -6, mute: true });
    assert.match(said, /^Track 12 "Harp": volume -6\.\d dB .*muted\. Logic plays, so this could be heard at once\./, shows);
    assert.equal(said.endsWith("Track 12: Logic's window doesn't show what its automation is on, so Logic may have written this change into it."), shows === 'nothing', said);
    assert.deepEqual([Math.round(logic.tracks[11]!.volumeDb), logic.tracks[11]!.mute], [-6, true]);
    unharmed(shows);
  }
});

test('on Touch, Latch and Write, and in a group, the change is made, and the answer says that it may be in the automation now', async () => {
  for (const mode of ['Touch', 'Latch', 'Write', 'Trim', 'Something new']) for (const track of [1, 5]) {
    for (const [key, what] of [['volume', { volumeDb: -6 }], ['pan', { pan: 5 }], ['mute', { mute: true }], ['solo', { solo: true }]] as const) {
      const { logic, set, unharmed } = await studio(), one = logic.tracks[track - 1]!;
      logic.panes.Mixer = true;
      one.mode = mode;
      const said = await set(track, what);
      assert.ok(said.endsWith(` Logic plays, so this could be heard at once. Track ${track}: its automation is on ${mode}, so Logic may have written this change into it.`), said);
      assert.deepEqual({ volumeDb: Math.round(one.volumeDb), pan: one.pan, mute: one.mute, solo: one.solo }, Object.assign({ volumeDb: 0, pan: 0, mute: false, solo: false }, what));
      unharmed(said, [`${one.name}: ${key}`]);
    }
  }
  const { logic, set, unharmed } = await studio();
  logic.panes.Mixer = true;
  logic.tracks[4]!.grouped = true;
  assert.match(await set(5, { volumeDb: -6 }), /Track 5: it may belong to a group, .* so Logic may have written this change into it\.$/);
  logic.automation.shown = true; // now all of them say Read, whoever is in that group
  assert.match(await set(5, { volumeDb: -9 }), /^Track 5 "Keys": volume -9\.\d dB .* Logic plays, so this could be heard at once\.$/);
  logic.tracks[8]!.mode = 'Touch';
  assert.match(await set(5, { volumeDb: -12 }), /Track 5: it may belong to a group/);
  unharmed();
});

test('of two tracks with one name the Mixer doesn\'t say which is which, so what one of them is on counts for both', async () => {
  const { logic, set, unharmed } = await studio(['Drums', 'Voice', 'Voice']);
  logic.panes.Mixer = true;
  logic.tracks[2]!.mode = 'Latch';
  assert.match(await set(2, { mute: true }), /^Track 2 "Voice": muted\. .*Track 2: its automation is on Latch, /);
  logic.automation.shown = true; // the headers have numbers, but the strips are still there
  assert.match(await set(2, { mute: false }), /^Track 2 "Voice": not muted\. .*Track 2: its automation is on Latch, /);
  unharmed('only the other one is on Latch');
  logic.panes.Mixer = false;
  assert.match(await set(3, { mute: true }), /^Track 3 "Voice": muted\. .*Track 3: its automation is on Latch, /);
  delete logic.tracks[2]!.mode;
  assert.match(await set(2, { mute: true }), /^Track 2 "Voice": muted\. Logic plays, so this could be heard at once\.$/);
  unharmed(undefined, ['Voice: mute']);
});

test('in one call for all tracks, all are done, and those that could be written are named', async () => {
  const { logic, run, unharmed } = await studio();
  for (const track of [2, 5, 9]) logic.tracks[track - 1]!.mute = true;
  logic.show();
  logic.panes.Mixer = true;
  logic.tracks[4]!.mode = 'Touch';
  assert.equal(await run({ all: true, mute: false }), 'Mute is off now on 3 tracks: 2 "Snare", 5 "Keys", 9 "Horn". It was off already on 9 tracks. Logic plays, so this could be heard at once. '
    + 'Track 5: its automation is on Touch, so Logic may have written this change into it.');
  assert.deepEqual(logic.tracks.filter(({ mute }) => mute), []);
  unharmed(undefined, ['Keys: mute']);
});

test('a line on the track takes the fader back, and the answer says why', async () => {
  const { logic, clock, set, unharmed } = await studio();
  logic.automation.point(logic.tracks[0]!, 0);
  await clock.pass(3000);
  await assert.rejects(set(1, { volumeDb: -12 }), /a line of automation on the track has the last word/);
  assert.equal(Math.round(logic.tracks[0]!.volumeDb), 0);
  unharmed();
});

test('if nobody can read what the automation is on, or if playback begins while we look, the answer says that it can\'t be told', async () => {
  const { logic, clock, set, unharmed } = await studio(), untold = /Logic plays, and it can't be told whether it has written this change into the track's automation\.$/;
  delete logic.wires.ui!.modes;
  for (const what of [{ volumeDb: -6 }, { mute: true }]) assert.match(await set(1, what), untold);
  unharmed();
  logic.stop();
  await clock.pass(3000);
  const { tracks } = logic.wires.ui!;
  let begun = false;
  logic.wires.ui!.tracks = async (seen) => {
    if (!begun) logic.play();
    begun = true;
    return tracks(seen);
  };
  assert.match(await set(1, { mute: false }), untold);
  assert.equal(logic.tracks[0]!.mute, false);
  unharmed();
});
