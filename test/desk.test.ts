import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import type { Transport } from '../src/logic.js';
import { BUTTON, LIGHT, MackieSurface, say } from '../src/mackie.js';

type Lamp = 'play' | 'stop' | 'record' | 'cycle' | 'click';
const STOPPED: Partial<Record<Lamp, boolean>> = { play: false, stop: true, record: false, cycle: false, click: true };

type Logic = ReturnType<typeof studio>['logic'];

/** A desk whose other end is played by the test. `press` says what Logic does when a button goes down. */
function studio(lights: Partial<Record<Lamp, boolean>> = STOPPED, quiet?: () => Promise<boolean>) {
  const pressed: string[] = [];
  const sent: string[] = [];
  const timers = new Set<{ at: number; run: () => void }>();
  let ms = 0;
  let toDesk = (_: Uint8Array, _at?: number) => {};
  const logic = {
    press: (_: string) => {},
    say: (...bytes: number[]) => toDesk(Uint8Array.from(bytes)),
    show: (lamps: Partial<Record<Lamp, boolean>>) => {
      for (const [lamp, on] of Object.entries(lamps)) toDesk(Uint8Array.of(0x90, BUTTON[lamp as Lamp], on ? 0x7f : 0));
    },
    /** `at`: when Logic sent it, if that isn't now. */
    clock: (text: string, at?: number) =>
      toDesk(Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, 0x10, ...[...text.padEnd(10)].reverse().map((c) => c.charCodeAt(0) & 0x3f), 0xf7), at),
  };
  const surface = new MackieSurface({
    send: (message) => {
      sent.push(Buffer.from(message).toString('hex'));
      const [status, id, value] = message;
      const button = Object.entries(BUTTON).find(([, number]) => number === id)?.[0];
      if (status !== 0x90 || value !== 0x7f || !button) return;
      pressed.push(button);
      logic.press(button);
    },
    onMessage: (listener) => void (toDesk = listener),
  }, () => ms);
  const desk = new Desk(surface, {
    now: () => ms,
    after: (wait, run) => {
      const timer = { at: ms + wait, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  }, quiet);
  logic.show(lights);
  const settled = () => new Promise<void>((done) => setImmediate(done));
  /** Lets waiting code run, then moves the clock. */
  const pass = async (wait: number) => {
    await settled();
    ms += wait;
    for (const timer of [...timers]) if (timer.at <= ms) { timers.delete(timer); timer.run(); }
    await settled();
  };
  /** Moves the clock until the job is done. */
  const finish = async <T>(job: Promise<T>): Promise<T> => {
    let open = true;
    const close = () => void (open = false);
    job.then(close, close);
    while (open) await pass(50);
    return job;
  };
  return { desk, surface, logic, pressed, sent, pass, finish, timers };
}

test('play and stop are done when Logic shows it', async () => {
  const { desk, logic, pressed, finish, timers } = studio();
  logic.press = (button) => logic.show(button === 'play' ? { play: true, stop: false } : { play: false, stop: true });
  assert.deepEqual(await finish(desk.play()), { before: 'stopped', after: 'playing', confirmed: true });
  assert.deepEqual(await finish(desk.stop()), { before: 'playing', after: 'stopped', confirmed: true });
  assert.deepEqual(pressed, ['play', 'stop']);
  assert.equal(timers.size, 0);
});

test('while somebody types, a press waits, and then it looks again', async () => {
  let waits: (() => void) | undefined;
  const typing = [true, false, false];
  const { desk, logic, pressed, pass, finish } = studio(STOPPED, () => (typing.shift() ? new Promise((resolve) => { waits = () => resolve(true); }) : Promise.resolve(false)));
  logic.press = (button) => logic.show(button === 'cycle' ? { cycle: true } : { play: false, stop: true });
  const cycle = desk.setCycle(true);
  await pass(60_000);
  assert.deepEqual(pressed, []);
  waits!();
  assert.deepEqual(await finish(cycle), { before: false, after: true, confirmed: true });
  assert.deepEqual(pressed, ['cycle']);
  // What came by itself meanwhile isn't undone by a press.
  typing.unshift(true);
  const again = desk.setClick(false);
  await pass(1000);
  logic.show({ click: false });
  waits!();
  assert.deepEqual(await finish(again), { before: false, after: false, confirmed: true });
  assert.deepEqual(pressed, ['cycle']);
});

test('while a person has Logic, the desk presses nothing. What has to end in time does not even begin', async () => {
  const { desk, logic, pressed } = studio(STOPPED, () => Promise.reject(new Error('Logic is in front now, and somebody may be at work in it')));
  logic.clock('  5 1 1  1');
  for (const press of [() => desk.setCycle(true), () => desk.toStart(), () => desk.setLocator('left'), () => desk.play(false)]) {
    await assert.rejects(press(), /^Error: Logic is in front now, and somebody may be at work in it\. Nothing was done\.$/);
  }
  for (const begins of [() => desk.play(), () => desk.readyToRecord()]) {
    await assert.rejects(begins(), /^Error: Each press waits until nobody has touched this Mac for a while, and so playback or a take couldn't be stopped in time\. Nothing was done\.$/);
  }
  assert.deepEqual(await desk.stop(), { before: 'stopped', after: 'stopped', confirmed: true }); // nothing to press
  assert.deepEqual(pressed, []);
});

test('already so: nothing is pressed', async () => {
  const { desk, logic, pressed } = studio();
  assert.deepEqual(await desk.stop(), { before: 'stopped', after: 'stopped', confirmed: true });
  assert.deepEqual(await desk.setCycle(false), { before: false, after: false, confirmed: true });
  logic.show({ play: true, stop: false });
  assert.equal((await desk.play()).confirmed, true);
  assert.deepEqual(pressed, []);
});

test('no answer is unknown, and a late one is never helped along by a second press', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  assert.deepEqual(await finish(desk.play()), { before: 'stopped', after: 'stopped', confirmed: false });
  await assert.rejects(desk.play(), /hasn't answered the last press of play.*Nothing was done/);
  assert.deepEqual(pressed, ['play']);

  logic.show({ play: true, stop: false }); // there it is
  await pass(200);
  assert.equal((await desk.play()).confirmed, true);
  logic.show({ play: false, stop: true }); // somebody stopped it
  logic.press = () => logic.show({ play: true, stop: false });
  assert.equal((await finish(desk.play())).confirmed, true);
  assert.deepEqual(pressed, ['play', 'play']);
});

test('stop never says "already stopped" while a press of play may still start the music', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  await finish(desk.play());
  await assert.rejects(desk.stop(), /last press of play.*Nothing was done/);
  assert.equal((await desk.setCycle(false)).confirmed, true, 'cycle has nothing to do with it');

  logic.show({ stop: false, play: true }); // here it comes
  await pass(200);
  logic.press = () => logic.show({ play: false, stop: true });
  assert.deepEqual(await finish(desk.stop()), { before: 'playing', after: 'stopped', confirmed: true });
  assert.deepEqual(pressed, ['play', 'stop']);
});

test('the same light sent again is not an answer, and neither is a dialog putting it out', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  await finish(desk.setCycle(true));
  logic.show({ cycle: false });
  await pass(200);
  await assert.rejects(desk.setCycle(true), /hasn't answered/);
  assert.deepEqual(pressed, ['cycle']);

  const other = studio({ ...STOPPED, cycle: true });
  await other.finish(other.desk.setCycle(false));
  other.logic.show({ cycle: false, stop: false, click: false });
  await other.pass(100);
  other.logic.clock('ALERT');
  await other.pass(5000);
  other.logic.clock('');
  other.logic.show({ cycle: true, stop: true, click: true });
  await other.pass(200);
  await assert.rejects(other.desk.setCycle(false), /hasn't answered/);
  assert.deepEqual(other.pressed, ['cycle']);
});

test('lights going out for a dialog are never taken for "off, as asked"', async () => {
  const out = { cycle: false, stop: false, click: false };
  for (const [first, then] of [
    [(logic: Logic) => logic.show(out), (logic: Logic) => logic.clock('ALERT')],
    // One by one, and no word of a dialog.
    [(logic: Logic) => logic.show({ cycle: false }), (logic: Logic) => logic.show(out)],
    [(logic: Logic) => logic.clock('ALERT'), (logic: Logic) => logic.show(out)],
  ] as const) {
    const { desk, logic, pass, finish } = studio({ ...STOPPED, cycle: true });
    const off = desk.setCycle(false);
    await pass(100);
    first(logic);
    await pass(100);
    then(logic);
    assert.deepEqual(await finish(off), { before: true, after: undefined, confirmed: false });
  }
});

test('overlapping calls take turns, and each looks for itself', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  const calls = [desk.setCycle(true), desk.setCycle(true), desk.setCycle(false)];
  await pass(10);
  assert.deepEqual(pressed, ['cycle']);
  logic.press = () => logic.show({ cycle: false });
  logic.show({ cycle: true });
  assert.deepEqual((await finish(Promise.all(calls))).map(({ before, after }) => [before, after]), [[false, true], [true, true], [true, false]]);
  assert.deepEqual(pressed, ['cycle', 'cycle']);
});

test('a refusal does not hold up the next call', async () => {
  const { desk, logic } = studio();
  const { desk: silent } = studio({});
  await assert.rejects(silent.play(), /hasn't said.*Nothing was done/);
  logic.show({ record: true, play: true, stop: false });
  const [stop, play] = await Promise.allSettled([desk.stop(), desk.play()]);
  assert.match(String(stop.status === 'rejected' && stop.reason), /A take is running. If it is yours, .*Nothing was done/);
  assert.match(String(play.status === 'rejected' && play.reason), /A take is running/);
  assert.equal(desk.transport.state, 'recording');
  logic.show({ record: false, play: false, stop: true });
  assert.equal((await desk.stop()).confirmed, true);
});

test('the first word is waited for, but not longer than three seconds from the start', async () => {
  const { desk, logic, pass } = studio({});
  let over = false;
  const first = desk.speaks().then(() => { over = true; });
  await pass(400);
  assert.equal(over, false);
  logic.show(STOPPED);
  await first;
  assert.equal(desk.transport.state, 'stopped');

  const dark = studio({});
  let given = false;
  void dark.desk.speaks().then(() => { given = true; });
  await dark.pass(2900);
  assert.equal(given, false);
  await dark.pass(200);
  assert.equal(given, true);
  await dark.desk.speaks(); // at once: no clock runs here
});

test('while a dialog is open nothing is known and nothing is pressed', async () => {
  const { desk, logic, pressed } = studio();
  logic.clock('ALERT');
  assert.deepEqual(desk.transport, { state: undefined, position: undefined, cycle: undefined, click: undefined });
  await assert.rejects(desk.play(), /dialog. Nothing was done/);
  assert.deepEqual(pressed, []);
});

test('coming and leaving touches nothing: we let go only of what we hold', () => {
  const sent: string[] = [];
  const surface = new MackieSurface({ send: (message) => void sent.push(Buffer.from(message).toString('hex')), onMessage: () => {} });
  surface.hello();
  surface.letGo();
  assert.deepEqual(sent.splice(0), [Buffer.from(say.hello()).toString('hex')]);
  surface.touch(3, true);
  surface.touch(5, true);
  surface.touch(5, false);
  surface.letGo();
  surface.letGo();
  assert.deepEqual(sent, ['906b7f', '906d7f', '906d00', '906b00']);
});

/** Everything the desk tells about the transport, from after the greeting. */
async function reporter() {
  const room = studio();
  await room.pass(1000);
  const told: [Partial<Transport>, 'ours' | 'not ours'][] = [];
  room.desk.onTransport((seen, ours) => told.push([seen, ours ? 'ours' : 'not ours']));
  return { ...room, told };
}

test('the transport is told once its lights are still, not light by light', async () => {
  const { logic, told, pass } = await reporter();
  logic.show({ stop: false });
  await pass(100);
  logic.show({ play: true });
  await pass(100);
  assert.deepEqual(told, []);
  await pass(100);
  assert.deepEqual(told, [[{ state: 'playing' }, 'not ours']]);
  logic.show({ play: false });
  logic.show({ stop: true, cycle: true });
  logic.show({ cycle: false }); // on and off again before anyone could care
  await pass(200);
  assert.deepEqual(told.slice(1), [[{ state: 'stopped' }, 'not ours']]);
});

test('what we pressed for is ours, once, even if the answer is a little late', async () => {
  const { desk, logic, told, pass, finish } = await reporter();
  logic.press = (button) => logic.show(button === 'play' ? { play: true, stop: false } : { cycle: true });
  await finish(desk.play());
  await finish(desk.setCycle(true));
  logic.show({ play: false, stop: true, cycle: false });
  await pass(200);
  assert.deepEqual(told, [
    [{ state: 'playing' }, 'ours'], [{ cycle: true }, 'ours'],
    [{ state: 'stopped' }, 'not ours'], [{ cycle: false }, 'not ours'],
  ]);

  logic.press = () => {};
  await finish(desk.play()); // 2 s without an answer
  logic.show({ play: true, stop: false });
  await pass(200);
  assert.deepEqual(told.at(-1), [{ state: 'playing' }, 'ours']);
});

test('long after an unanswered press, the change is no longer called ours', async () => {
  const { desk, logic, told, pass, finish } = await reporter();
  await finish(desk.play());
  await pass(5000);
  logic.show({ play: true, stop: false });
  await pass(200);
  assert.deepEqual(told, [[{ state: 'playing' }, 'not ours']]);
});

test('during a dialog the transport is unknown, and after it nothing else has changed', async () => {
  const { logic, told, pass } = await reporter();
  logic.clock('ALERT');
  await pass(200);
  assert.deepEqual(told.map(([seen]) => seen), [{ state: undefined }, { cycle: undefined }, { click: undefined }]);
  logic.clock('');
  await pass(200);
  assert.deepEqual(told.slice(3).map(([seen]) => seen), [{ state: 'stopped' }, { cycle: false }, { click: true }]);
});

test('the position is told when it stands still, and unknown while it runs', async () => {
  const { desk, logic, told, pass } = await reporter();
  logic.say(0x90, LIGHT.beats, 0x7f);
  logic.clock('  9 1 1  1');
  await pass(200);
  for (const beat of [2, 3, 4]) {
    logic.clock(`  9 ${beat} 1  1`);
    await pass(100);
  }
  assert.equal(desk.transport.position, '9 4 1 1');
  assert.deepEqual(told.map(([seen]) => seen), [{ position: '9 1 1 1' }, { position: undefined }]);
  await pass(100);
  assert.deepEqual(told.at(-1), [{ position: '9 4 1 1' }, 'not ours']);
});

test('a place that reaches us late still has the moment when Logic showed it', async () => {
  const { desk, logic, pass } = studio();
  const heard: number[] = [];
  desk.onTime((_, at) => heard.push(at));
  logic.say(0x90, LIGHT.beats, 0x7f);
  await pass(1000);
  logic.clock('  9 1 1  1', 700);
  await pass(100);
  assert.deepEqual(heard, [700]);
});

test('digits that come one by one make one place, with the moment of the last', async () => {
  const { desk, surface, logic, pass } = studio();
  const heard: [string, number][] = [];
  desk.onTime(({ bar, beat, sixteenth, tick }, at) => heard.push([[bar, beat, sixteenth, tick].join(' '), at]));
  logic.say(0x90, LIGHT.beats, 0x7f);
  logic.clock('  9 4 4240');
  await pass(100);
  assert.equal(surface.position, '9 4 4 240');
  assert.deepEqual(heard, [['9 4 4 240', 0]]);

  // On to 10 1 1 1, from the right, a digit each 2 ms.
  const digits: [number, string][] = [[0, '1'], [1, ' '], [2, ' '], [3, '1'], [5, '1'], [7, '0'], [8, '1']];
  for (const [place, digit] of digits) {
    await pass(2);
    logic.say(0xb0, 0x40 + place, digit.charCodeAt(0) & 0x3f);
  }
  await pass(5);
  logic.clock(' 10 1 1  1'); // the same place again
  await pass(100);
  assert.deepEqual(heard.slice(1), [['10 1 1 1', 114]]);
});

test('a take of ours that ends by way of "playing" is still ended by us', async () => {
  const { desk, logic, pass, finish } = studio({ ...STOPPED, stop: false, play: true, record: true });
  await pass(200);
  const told: [Partial<Transport>, boolean][] = [];
  desk.onTransport((seen, ours) => told.push([seen, ours]));
  logic.press = () => logic.show({ record: false });
  const stopping = desk.stop({ endTake: true });
  await pass(0);
  await pass(300);
  logic.show({ play: false, stop: true });
  assert.deepEqual(await finish(stopping), { before: 'recording', after: 'stopped', confirmed: true });
  assert.deepEqual(told, [[{ state: 'playing' }, true], [{ state: 'stopped' }, true]]);
});

test('a take punched out and in again by a person is not ours', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  logic.say(0x90, LIGHT.replace, 0);
  for (let strip = 0; strip < 8; strip++) logic.say(0x90, 0x18 + strip, strip ? 0 : 0x7f);
  for (let strip = 0; strip < 8; strip++) logic.say(0x90, strip, 0);
  await pass(2000);
  logic.press = () => logic.show({ record: true, play: true, stop: false });
  assert.equal((await finish(desk.record())).confirmed, true);
  assert.equal(desk.takeIsOurs, true);
  await pass(200);
  logic.show({ record: false });
  await pass(200);
  logic.show({ record: true });
  await pass(200);
  assert.equal(desk.takeIsOurs, false);
  await assert.rejects(finish(desk.endOurTake()), /No take of ours/);
  assert.deepEqual(pressed, ['record']);
});

test('if what is armed stays unclear, readyToRecord gives up after a while', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  logic.say(0x90, LIGHT.replace, 0);
  for (let strip = 0; strip < 8; strip++) logic.say(0x90, 0x18 + strip, strip ? 0 : 0x7f);
  await pass(2000); // no word about the arm lights
  await assert.rejects(finish(desk.readyToRecord()), /can't tell.*Nothing was done/);
  await assert.rejects(finish(desk.record()), /can't tell.*Nothing was done/);
  assert.deepEqual(pressed, []);
});

test('a stop on the way to bar 1 that Logic answers late bars play until the clock is there', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  logic.say(0x90, LIGHT.beats, 0x7f);
  logic.clock('  9 1 1  1');
  assert.equal((await finish(desk.toStart())).confirmed, false);
  logic.clock(' 12 1 1  1'); // the person has moved the playhead: no answer
  await pass(200);
  for (const press of [() => desk.play(), () => desk.toStart(), () => desk.readyToRecord()]) {
    await assert.rejects(finish<unknown>(press()), /last press of stop yet/);
  }
  logic.clock('  1 1 1  1');
  await pass(200);
  logic.press = () => logic.show({ play: true, stop: false });
  assert.equal((await finish(desk.play())).confirmed, true);
  assert.deepEqual(pressed, ['stop', 'play']);
});

test('a person who plays as soon as we are at bar 1 can still be stopped', async () => {
  const { desk, logic, pass, finish } = studio();
  logic.say(0x90, LIGHT.beats, 0x7f);
  logic.clock('  9 1 1  1');
  const going = desk.toStart();
  await pass(0);
  logic.clock('  1 1 1  1');
  await pass(50);
  logic.show({ play: true, stop: false });
  logic.clock('  1 1 1 40');
  assert.equal((await finish(going)).confirmed, false);
  logic.press = () => logic.show({ play: false, stop: true });
  assert.equal((await finish(desk.stop())).confirmed, true);
});

test('it does not set off for bar 1 when the clock shows time', async () => {
  const { desk, logic, pressed, finish } = studio();
  logic.say(0x90, LIGHT.beats, 0);
  logic.say(0x90, LIGHT.smpte, 0x7f);
  await assert.rejects(finish(desk.toStart()), /shows time, not bars.*Nothing was done/);
  assert.deepEqual(pressed, []);
});

test('a real greeting from Logic 13 with no project open: nothing is known, and nothing is pressed', async () => {
  const { desk, surface, logic, pressed } = studio({});
  const recording = readFileSync(new URL('./recordings/logic-13.0.1-no-project.txt', import.meta.url), 'utf8');
  for (const line of recording.split('\n')) if (line && !line.startsWith('#')) logic.say(...line.split(' ').map((byte) => parseInt(byte, 16)));
  assert.deepEqual([surface.mode, surface.isLit('stop'), surface.isLit('cycle')], ['PN', false, false]);
  assert.deepEqual(desk.transport, { state: undefined, position: undefined, cycle: undefined, click: undefined });
  for (const press of [desk.play(), desk.stop(), desk.setCycle(true), desk.setClick(true), desk.toStart()]) {
    await assert.rejects(press, /hasn't said what the transport is doing. Nothing was done/);
  }
  assert.deepEqual(pressed, []);
});
