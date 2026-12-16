import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { BUTTON, MackieSurface, say } from '../src/mackie.js';

type Lamp = 'play' | 'stop' | 'record' | 'cycle' | 'click';
const STOPPED: Partial<Record<Lamp, boolean>> = { play: false, stop: true, record: false, cycle: false, click: true };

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
  return { desk, logic, pressed, pass, timers };
}

test('play and stop are done when Logic shows it', async () => {
  const { desk, logic, pressed, timers } = studio();
  logic.press = (button) => logic.show(button === 'play' ? { play: true, stop: false } : { play: false, stop: true });
  assert.deepEqual(await desk.play(), { before: 'stopped', after: 'playing', confirmed: true });
  assert.deepEqual(await desk.stop(), { before: 'playing', after: 'stopped', confirmed: true });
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
  const { desk, logic, pressed, pass } = studio();
  const playing = desk.play();
  await pass(60_000);
  assert.deepEqual(await playing, { before: 'stopped', after: 'stopped', confirmed: false });
  await assert.rejects(desk.play(), /hasn't answered the last press of play.*Nothing was done/);
  assert.deepEqual(pressed, ['play']);

  logic.show({ play: true, stop: false }); // there it is
  assert.equal((await desk.play()).confirmed, true);
  logic.show({ play: false, stop: true }); // somebody stopped it
  logic.press = () => logic.show({ play: true, stop: false });
  assert.equal((await desk.play()).confirmed, true);
  assert.deepEqual(pressed, ['play', 'play']);
});

test('overlapping calls take turns, and each looks for itself', async () => {
  const { desk, logic, pressed, pass } = studio();
  const calls = [desk.setCycle(true), desk.setCycle(true), desk.setCycle(false)];
  await pass(10);
  assert.deepEqual(pressed, ['cycle']);
  logic.press = () => logic.show({ cycle: false });
  logic.show({ cycle: true });
  assert.deepEqual((await Promise.all(calls)).map(({ before, after }) => [before, after]), [[false, true], [true, true], [true, false]]);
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
