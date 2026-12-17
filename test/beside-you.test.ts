/**
 * The tools work beside a person in the same Logic, here the simulated one. What is measured is what the person loses: their
 * selection, their playback, their place in the song, and whatever they do at the same moment. It says nothing about what
 * the real Logic does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { MackieSurface } from '../src/mackie.js';
import { Mixer } from '../src/mixer.js';
import { SimLogic, type SimOptions, type Strip } from '../src/sim/logic.js';
import { placeOf } from '../src/strips.js';
import { setTrackTool } from '../src/tools/set-track.js';

const BAND = ['Kick', 'Snare', 'Hat', 'Bass', 'Keys', 'Pad', 'Lead', 'Choir'];
const MORE = ['Horn', 'Oboe', 'Flute', 'Harp', 'Viola', 'Cello', 'Bell', 'Gong'];
/** Three banks, and the third one looks like the first. */
const LONG = [...BAND, ...MORE, ...BAND, 'Tuba', 'Drone'];

async function studio(tracks: SimOptions['tracks'] = LONG, selected = 1) {
  const logic = new SimLogic({ tracks });
  const { clock } = logic;
  const surface = new MackieSurface(logic.wires.surface, () => clock.now());
  const sent: string[] = [];
  const send = logic.wires.surface.send.bind(logic.wires.surface);
  const desk = new Desk(surface, clock);
  const cancel = new AbortController();
  const mixer = new Mixer(surface, desk, logic.wires.ui, clock);
  const tool = setTrackTool(mixer);
  surface.hello();
  await clock.pass(1000);
  logic.select(logic.tracks[selected - 1]!);
  await clock.pass(3000);
  logic.wires.surface.send = (message, at) => {
    if (message[0] !== 0xf0 && !(message[0] === 0x90 && message[2] === 0)) sent.push(Buffer.from(message).toString('hex'));
    send(message, at);
  };
  const set = (number: number, what: object) => Promise.resolve(tool.run({ track: number, name: logic.tracks[number - 1]!.name, ...what }, cancel.signal)).then(String);
  const many = (what: object) => Promise.resolve(tool.run(what, cancel.signal)).then(String);
  const letters = () => Array.from({ length: 8 }, (_, i) => surface.strip(i).label).join();
  return { logic, clock, surface, desk, mixer, set, many, sent, cancel, letters };
}

const levels = ({ volumeDb, pan, mute, solo, armed, monitor }: Strip) => ({ volumeDb: Math.round(volumeDb * 10) / 10, pan, mute, solo, armed, monitor });
const NEW = { volumeDb: 0, pan: 0, mute: false, solo: false, armed: false, monitor: false };
/** All tracks are new, but for these. */
const only = (logic: SimLogic, changed: Record<number, Partial<typeof NEW>>, why?: string) =>
  assert.deepEqual(logic.tracks.map(levels), logic.tracks.map((_, i) => ({ ...NEW, ...changed[i + 1] })), why);
const [LEFT, RIGHT] = ['902e7f', '902f7f'];

test('the four switches of any track, by its own header: nothing gets selected, and the desk stands still', async () => {
  const { logic, clock, set, sent } = await studio();
  assert.equal(await clock.finish(set(19, { mute: true, arm: true, monitor: true })), 'Track 19 "Hat": muted, armed, input monitoring on.');
  only(logic, { 19: { mute: true, armed: true, monitor: true } }, 'and not its double, track 3');
  assert.equal(await clock.finish(set(19, { mute: false, arm: false, monitor: false, solo: true })), 'Track 19 "Hat": not muted, not armed, input monitoring off, soloed.');
  only(logic, { 19: { solo: true } });
  assert.equal(await clock.finish(set(19, { solo: false, arm: false })), 'Track 19 "Hat": not soloed, not armed already.');
  only(logic, {});
  assert.equal(logic.selected, logic.tracks[0], 'the selection stays the person’s');
  assert.deepEqual(sent, []);
});

test('all switches change while the person listens, and their playback runs on', async () => {
  const { logic, clock, desk, set, sent } = await studio();
  logic.play();
  await clock.pass(2000);
  const before = desk.transport.position;
  assert.equal(await clock.finish(set(12, { arm: true, monitor: true })), 'Track 12 "Harp": armed, input monitoring on.');
  assert.match(await clock.finish(set(12, { mute: true, solo: true })), /^Track 12 "Harp": muted, soloed\. Logic plays, so this could be heard at once\. Track 12: Logic's window doesn't show what its automation is on, /);
  assert.equal(desk.transport.state, 'playing');
  assert.notEqual(desk.transport.position, before, 'it runs on');
  assert.equal(logic.selected, logic.tracks[0]);
  only(logic, { 12: { armed: true, monitor: true, mute: true, solo: true } });
  assert.deepEqual(sent, []);
});

test('in the middle of a take a track can be armed, and the take goes on; behind a question nothing is', async () => {
  const take = await studio();
  take.logic.record();
  await take.clock.pass(500);
  assert.equal(await take.clock.finish(take.set(12, { arm: true })), 'Track 12 "Harp": armed.');
  assert.equal(take.desk.transport.state, 'recording');
  assert.equal(take.logic.tracks[11]!.armed, true);

  const { logic, clock, set } = await studio();
  logic.openDialog('Save?');
  await clock.pass(500);
  await assert.rejects(clock.finish(set(12, { arm: true })), (error: Error) => /dialog/.test(error.message) && error.message.endsWith('Nothing was done.'));
  only(logic, {});
});

test('no microphone is open any more: one call for all tracks, while the person listens, and Logic is slow to show it', async () => {
  const { logic, clock, desk, many, sent } = await studio();
  const open = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 25, 26, 7];
  for (const number of open) logic.tracks[number - 1]!.monitor = true;
  const presses: number[][] = [];
  const flip = logic.wires.ui!.flip!;
  logic.wires.ui!.flip = async (seen, wanted) => { presses.push(wanted.map(({ track }) => track.number)); return flip(seen, wanted); };
  logic.flipMs = 4000;
  logic.play();
  await clock.pass(1000);
  const began = clock.now();
  const said = await clock.finish(many({ all: true, monitor: false }));
  assert.match(said, /^Input monitoring is off now on 18 tracks: 1 "Kick", 2 "Snare", .*, 26 "Drone"\. It was off already on 8 tracks\.$/);
  only(logic, {});
  assert.deepEqual(presses.map((some) => [...some].sort((a, b) => a - b)), [[...open].sort((a, b) => a - b)], 'one order, and each of them once');
  assert.ok(clock.now() - began < 8000, 'as long as Logic takes for the last one, and not for each');
  assert.equal(desk.transport.state, 'playing');
  assert.deepEqual([logic.selected, sent], [logic.tracks[0], []], 'and nothing else is different for the person');
  assert.equal(await clock.finish(many({ all: true, monitor: false })), 'Input monitoring was off already on all 26 tracks.');
  assert.equal(presses.length, 1);
});

test('several tracks by number and name, and several switches', async () => {
  const { logic, clock, many } = await studio();
  const tracks = [{ track: 3, name: 'Hat' }, { track: 19, name: 'Hat' }, { track: 4, name: 'Bass' }];
  assert.equal(await clock.finish(many({ tracks, arm: true, mute: true })), 'Mute is on now on 3 tracks: 3 "Hat", 19 "Hat", 4 "Bass". Record enable is on now on 3 tracks: 3 "Hat", 19 "Hat", 4 "Bass".');
  only(logic, { 3: { mute: true, armed: true }, 19: { mute: true, armed: true }, 4: { mute: true, armed: true } });
  await assert.rejects(clock.finish(many({ tracks: [...tracks, { track: 5, name: 'Bass' }], mute: false })), /Track 5 is "Keys", not "Bass"\. Nothing was done\.$/);
  only(logic, { 3: { mute: true, armed: true }, 19: { mute: true, armed: true }, 4: { mute: true, armed: true } }, 'one wrong name, and none is touched');
});

test('two tracks that play one channel: a press on one changes both, and is not taken back by the other', async () => {
  const { logic, clock, many } = await studio();
  const [one, other] = [logic.tracks[2]!, logic.tracks[18]!]; // both are called Hat
  let on = true;
  for (const track of [one, other]) Object.defineProperty(track, 'monitor', { get: () => on, set: (now: boolean) => { on = now; }, enumerable: true, configurable: true });
  logic.flipMs = 3000;
  assert.match(await clock.finish(many({ all: true, monitor: false })), /^Input monitoring is off now on 1 track: 3 "Hat"\. It was off already on 25 tracks\.$/);
  assert.equal(on, false);
});

test('what several tracks can not have at once is said before anything is pressed', async () => {
  const { logic, clock, many } = await studio();
  for (const [args, why] of [
    [{ all: true, monitor: true }, /only switches off\..*microphone could be open/],
    [{ all: true, volumeDb: -6 }, /only mute, solo, arm and monitor/],
    [{ all: true }, /Give at least one of mute, solo, arm and monitor/],
    [{ all: true, track: 1, name: 'Kick', mute: false }, /in one way only/],
    [{ mute: true }, /^Error: Which track\? /],
    [{ all: true, tracks: [{ track: 1, name: 'Kick' }], mute: false }, /in one way only/],
  ] as const) await assert.rejects(clock.finish(many(args)), (error: Error) => why.test(String(error)) && error.message.endsWith('Nothing was done.'), JSON.stringify(args));
  only(logic, {});
});

test('what Logic does not show in time, and what somebody has come in between, is told first', async () => {
  const { logic, clock, many } = await studio();
  for (const number of [4, 5, 6]) logic.tracks[number - 1]!.monitor = true;
  const flip = logic.wires.ui!.flip!;
  logic.wires.ui!.flip = async (seen, wanted) => ({ ...await flip(seen, wanted.slice(0, 1)), why: 'Someone is typing in Logic' });
  await assert.rejects(clock.finish(many({ all: true, monitor: false })),
    /^Error: Only in part: Input monitoring was not pressed on 2 tracks: 5 "Keys", 6 "Pad": Someone is typing in Logic\. Input monitoring is off now on 1 track: 4 "Bass"\. It was off already on 23 tracks\. The same call again looks first, /);
  logic.wires.ui!.flip = flip;
  logic.deaf.add('flip');
  await assert.rejects(clock.finish(many({ all: true, monitor: false })), /^Error: Unknown: Input monitoring was pressed once on 2 tracks: 5 "Keys", 6 "Pad", and Logic doesn't show it as off\. /);
  logic.deaf.delete('flip');
  await clock.pass(11_000);
  assert.match(await clock.finish(many({ all: true, monitor: false })), /^Input monitoring is off now on 2 tracks: /);
  only(logic, {});
});

test('tracks that Logic does not show come first, because a microphone may still be open there', async () => {
  const { logic, clock, many } = await studio(['Kick', { name: 'Voice', noHeader: true }, 'Bass']);
  for (const track of logic.tracks) Object.assign(track, { monitor: true, mute: true });
  await assert.rejects(clock.finish(many({ all: true, monitor: false })),
    /^Error: Only in part: Logic's window doesn't show these tracks: 2\. Nothing was pressed there, and a microphone may still be open\. They may be hidden or in a closed stack\. Input monitoring is off now on 2 tracks: 1 "Kick", 3 "Bass"\. The same call again looks first, /);
  await assert.rejects(clock.finish(many({ all: true, mute: false })), /^Error: Only in part: Logic's window doesn't show these tracks: 2\. Nothing was pressed there\. They may be/);
  assert.deepEqual(logic.tracks.map(({ monitor, mute }) => [monitor, mute]), [[false, false], [true, true], [false, false]]);
  logic.tracks[1]!.noHeader = false;
  assert.equal(await clock.finish(many({ all: true, monitor: false })), 'Input monitoring is off now on 1 track: 2 "Voice". It was off already on 2 tracks.');

  const { tracks } = logic.wires.ui!;
  logic.wires.ui!.tracks = async (seen) => ({ ...await tracks(seen), more: true });
  await assert.rejects(clock.finish(many({ all: true, monitor: false })), /^Error: Only in part: There may be tracks below the last one that Logic's window shows\. Nothing was pressed there, and a microphone may still be open\. Someone can scroll down\. /);
  assert.equal(await clock.finish(many({ tracks: [{ track: 3, name: 'Bass' }], monitor: false })), 'Input monitoring was off already on 1 track: 3 "Bass".', 'who names the tracks has asked for no others');
});

test('a switch that Logic does not show is no reason to press something else', async () => {
  const { logic, clock, set, sent } = await studio();
  logic.wires.ui!.flip = async (_, wanted) => ({ did: wanted.map(() => 'none' as const) });
  await assert.rejects(clock.finish(set(3, { monitor: true })), /Logic shows no switch for input monitoring in this track's header now\..*Nothing was done\.$/);
  assert.deepEqual(sent, []);
  assert.equal(await clock.finish(set(3, { mute: true })), 'Track 3 "Hat": muted.', 'the desk can do that one');
  only(logic, { 3: { mute: true } });
});

test('a press that came to nothing is not made again', async () => {
  const { logic, clock, set } = await studio();
  let presses = 0;
  const flip = logic.wires.ui!.flip!;
  logic.wires.ui!.flip = async (...what) => { presses++; return flip(...what); };
  logic.deaf.add('flip');
  await assert.rejects(clock.finish(set(5, { arm: true })), /^Error: Unknown: record enable was sent to Logic, and it hasn't shown the result\. /);
  await assert.rejects(clock.finish(set(5, { arm: true })), /hasn't answered our last push on record enable.*Nothing was done\.$/);
  assert.equal(presses, 1);
  only(logic, {});
});

test('the person wins: a switch that they press at the same moment is not pressed after them', async () => {
  for (let wait = 0; wait <= 400; wait += 20) {
    const { logic, clock, set } = await studio();
    clock.after(wait, () => { logic.tracks[4]!.mute = !logic.tracks[4]!.mute; logic.show(); });
    const done = await clock.finish(set(5, { mute: true })).then(() => true, () => false);
    await clock.pass(500); // until they have pressed, too
    const now = logic.tracks[4]!.mute;
    await clock.pass(5000);
    assert.equal(logic.tracks[4]!.mute, now, 'nothing comes afterwards');
    if (done && wait < 100) assert.equal(now, true, `after ${wait} ms`);
    only(logic, { 5: { mute: now } });
  }
});

test('volume and pan of a track in another bank: the desk goes there and back, and the selection stays', async () => {
  for (const [selected, wanted] of [[1, 12], [1, 19], [1, 26], [20, 2], [26, 9], [10, 1]] as const) {
    const what = `${wanted}, with ${selected} selected`;
    const { logic, clock, set, sent, letters } = await studio(LONG, selected);
    const home = letters();
    assert.match(await clock.finish(set(wanted, { volumeDb: -12, pan: 20 })), /: volume -12\.0 dB \(was about 0\.0\), pan R20 \(was C\)\.$/, what);
    only(logic, { [wanted]: { volumeDb: -12, pan: 20 } }, what);
    assert.equal(logic.selected, logic.tracks[selected - 1], what);
    await clock.pass(3000);
    assert.equal(letters(), home, `${what}: the desk is back`);
    assert.equal(sent.filter((one) => one === LEFT).length, sent.filter((one) => one === RIGHT).length, what);
  }
});

test('a message that lies over the letters of the next bank, too, is waited for', async () => {
  const { logic, clock, set } = await studio();
  await clock.finish(set(12, { arm: true })); // now "Record Enable" lies over two strips, wherever the desk goes
  assert.match(await clock.finish(set(12, { volumeDb: -12 })), /^Track 12 "Harp": volume -12\.0 dB /);
  only(logic, { 12: { armed: true, volumeDb: -12 } });
});

test('where the letters could be those of several banks, nothing is moved, and the desk goes back', async () => {
  const { logic, clock, set, sent, letters } = await studio([...Array<string>(24).fill('Strings'), 'Flute']);
  const home = letters();
  await assert.rejects(clock.finish(set(20, { volumeDb: -12 })), /can't tell for certain which of its strips.*Nothing was done\.$/);
  only(logic, {});
  await clock.pass(3000);
  assert.equal(letters(), home);
  assert.ok(sent.length > 0 && sent.every((one) => [LEFT, RIGHT].includes(one)));
  assert.match(await clock.finish(set(1, { volumeDb: -12 })), /volume -12\.0 dB/, 'and here it still knows its way');
});

test('two tracks on one strip shift the banks: then nobody counts', async () => {
  const { logic, clock, set } = await studio([...BAND, ...MORE, 'Tuba']);
  logic.tracks.splice(3, 0, { ...logic.tracks[0]!, name: 'Kick', shares: logic.tracks[0] });
  logic.show();
  await clock.pass(3000);
  const wanted = logic.tracks.findIndex(({ name }) => name === 'Viola') + 1;
  await clock.finish(set(wanted, { volumeDb: -12 })).catch(() => {});
  for (const track of logic.tracks) assert.ok(track.name === 'Viola' || track.volumeDb === 0, `${track.name} was moved`);
});

test('whatever the person selects, and whenever: it stays selected, and no other track than the one we name is moved', async () => {
  let sure = 0;
  const alone = await studio(), began = alone.clock.now();
  await alone.clock.finish(alone.set(19, { volumeDb: -12 }));
  const takes = alone.clock.now() - began;
  for (const to of [2, 12, 20, 26]) {
    for (let wait = 0; wait <= takes + 1000; wait += 75) { // on its way there, on its way back, and just when it has ended
      const { logic, clock, set } = await studio();
      clock.after(wait, () => logic.select(logic.tracks[to - 1]!));
      const done = await clock.finish(set(19, { volumeDb: -12 })).then(() => true, () => false);
      await clock.pass(5000);
      const when = `${to} selected after ${wait} ms`;
      assert.equal(logic.selected, logic.tracks[to - 1], when);
      const moved = logic.tracks.flatMap(({ volumeDb }, i) => (volumeDb ? [i + 1] : []));
      assert.deepEqual(moved.filter((number) => number !== 19), [], when);
      if (done) {
        sure++;
        assert.deepEqual(moved, [19], when);
      }
      // The next one works again, wherever the desk was left.
      assert.match(await clock.finish(set(to, { pan: 5 })), /pan R5/, when);
    }
  }
  assert.ok(sure > 40, `${sure} times sure`);
});

test('if the person starts to play while the desk is away, it stays quiet, and is back once they have stopped', async () => {
  for (let wait = 0; wait <= 4000; wait += 200) {
    const { logic, clock, mixer, set, sent, letters } = await studio();
    const home = letters();
    clock.after(wait, () => logic.play());
    await clock.finish(set(19, { volumeDb: -12 })).catch(() => {});
    await clock.pass(1000);
    assert.ok(!sent.includes('905d7f'), 'nobody has pressed stop');
    logic.stop();
    await clock.pass(3000);
    await clock.finish(mixer.goHome());
    await clock.pass(1000);
    assert.equal(letters(), home, `after ${wait} ms`);
    assert.equal(logic.selected, logic.tracks[0]);
  }
});

test('where the desk stands is only said if all strips fit one place', () => {
  const song = (...names: string[]) => names.map((name, i) => ({ number: i + 1, name, selected: i === 0 }));
  const strips = (...labels: string[]) => labels.map((label) => ({ label, selected: false }));
  const tracks = song(...LONG);
  assert.equal(placeOf(strips(...MORE), tracks, 2, 16), 9);
  assert.equal(placeOf(strips(...BAND), tracks, 10, 24), 17, 'its double at 1 has the light, and is no whole bank away');
  assert.equal(placeOf(strips(...BAND.slice(4), 'Tuba', 'Drone', 'St Out', 'Master'), tracks, 18, 32), 21, 'the last bank, with the outputs behind it');
  assert.equal(placeOf(strips(...MORE), tracks, 10, 24), undefined, 'not there');
  assert.equal(placeOf(strips(...Array<string>(8).fill('Pad')), song(...Array<string>(30).fill('Pad')), 2, 16), undefined, 'anywhere');
});
