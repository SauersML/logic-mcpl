import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { BUTTON, MackieSurface, say } from '../src/mackie.js';

type Lamp = 'play' | 'stop' | 'record' | 'cycle' | 'click';
const STOPPED: Partial<Record<Lamp, boolean>> = { play: false, stop: true, record: false, cycle: false, click: true };

type Logic = ReturnType<typeof studio>['logic'];

/** A desk whose other end is played by the test. `press` says what Logic does when a button goes down. */
function studio(lights: Partial<Record<Lamp, boolean>> = STOPPED) {
  const pressed: string[] = [];
  const timers = new Set<{ at: number; run: () => void }>();
  let ms = 0;
  let toDesk = (_: Uint8Array) => {};
  const logic = {
    press: (_: string) => {},
    show: (lamps: Partial<Record<Lamp, boolean>>) => {
      for (const [lamp, on] of Object.entries(lamps)) toDesk(Uint8Array.of(0x90, BUTTON[lamp as Lamp], on ? 0x7f : 0));
    },
    clock: (text: string) =>
      toDesk(Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, 0x10, ...[...text.padEnd(10)].reverse().map((c) => c.charCodeAt(0) & 0x3f), 0xf7)),
  };
  const surface = new MackieSurface({
    send: ([status, id, value]) => {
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
  });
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
  return { desk, logic, pressed, pass, finish, timers };
}

test('play and stop are done when Logic shows it', async () => {
  const { desk, logic, pressed, finish, timers } = studio();
  logic.press = (button) => logic.show(button === 'play' ? { play: true, stop: false } : { play: false, stop: true });
  assert.deepEqual(await finish(desk.play()), { before: 'stopped', after: 'playing', confirmed: true });
  assert.deepEqual(await finish(desk.stop()), { before: 'playing', after: 'stopped', confirmed: true });
  assert.deepEqual(pressed, ['play', 'stop']);
  assert.equal(timers.size, 0);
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
    assert.equal((await finish(off)).confirmed, false);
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
  const [stop, click] = await Promise.allSettled([desk.stop(), desk.setClick(false)]);
  assert.match(String(stop.status === 'rejected' && stop.reason), /A take is running. Nothing was done/);
  assert.match(String(click.status === 'rejected' && click.reason), /A take is running/);
  assert.equal(desk.transport.state, 'recording');
  logic.show({ record: false, play: false, stop: true });
  assert.equal((await desk.stop()).confirmed, true);
});

test('while a dialog is open nothing is known and nothing is pressed', async () => {
  const { desk, logic, pressed } = studio();
  logic.clock('ALERT');
  assert.deepEqual(desk.transport, { state: undefined, position: undefined, cycle: undefined, click: undefined });
  await assert.rejects(desk.play(), /dialog. Nothing was done/);
  assert.deepEqual(pressed, []);
});

test('hello first lets go of whatever an earlier run may have held', () => {
  const sent: string[] = [];
  const surface = new MackieSurface({ send: (message) => void sent.push(Buffer.from(message).toString('hex')), onMessage: () => {} });
  surface.hello();
  assert.deepEqual(sent.slice(0, 4), ['904600', '904700', '904800', '904900']);
  assert.deepEqual(sent.slice(4, 13), Array.from({ length: 9 }, (_, strip) => `90${(0x68 + strip).toString(16)}00`));
  assert.deepEqual(sent.slice(13), [Buffer.from(say.hello()).toString('hex')]);
});
