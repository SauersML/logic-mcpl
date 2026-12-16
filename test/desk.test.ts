import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import type { Transport } from '../src/logic.js';
import { BUTTON, LIGHT, MackieSurface, say } from '../src/mackie.js';

type Lamp = 'play' | 'stop' | 'record' | 'cycle' | 'click';
const STOPPED: Partial<Record<Lamp, boolean>> = { play: false, stop: true, record: false, cycle: false, click: true };

type Logic = ReturnType<typeof studio>['logic'];

/** A desk whose other end is played by the test. `press` says what Logic does when a button goes down. */
function studio(lights: Partial<Record<Lamp, boolean>> = STOPPED) {
  const pressed: string[] = [];
  const sent: string[] = [];
  const timers = new Set<{ at: number; run: () => void }>();
  let ms = 0;
  let toDesk = (_: Uint8Array) => {};
  const logic = {
    press: (_: string) => {},
    turn: (_: number) => {},
    say: (...bytes: number[]) => toDesk(Uint8Array.from(bytes)),
    show: (lamps: Partial<Record<Lamp, boolean>>) => {
      for (const [lamp, on] of Object.entries(lamps)) toDesk(Uint8Array.of(0x90, BUTTON[lamp as Lamp], on ? 0x7f : 0));
    },
    clock: (text: string) =>
      toDesk(Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, 0x10, ...[...text.padEnd(10)].reverse().map((c) => c.charCodeAt(0) & 0x3f), 0xf7)),
  };
  const surface = new MackieSurface({
    send: (message) => {
      sent.push(Buffer.from(message).toString('hex'));
      const [status, id, value] = message;
      if (status === 0xb0 && id === 0x3c) logic.turn(value === 1 ? 1 : -1);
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
  const [stop, click] = await Promise.allSettled([desk.stop(), desk.setClick(false)]);
  assert.match(String(stop.status === 'rejected' && stop.reason), /A take is running. To end it, .*Nothing was done/);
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

/** Eight strips on the pan page as in Logic's greeting, every fader at 0x2000, and enough time gone by. */
async function mixer() {
  const room = studio();
  const { desk, surface, logic } = room;
  const labels = (text: string) => logic.say(0xf0, 0, 0, 0x66, 0x14, 0x12, 0, ...Buffer.from(text.padEnd(56)), 0xf7);
  labels('DelCls DelCls Bass');
  logic.say(0xb0, 0x4b, 0x10);
  logic.say(0xb0, 0x4a, 0x0e);
  logic.say(0x90, LIGHT.flip, 0);
  for (let strip = 0; strip < 8; strip++) logic.say(...say.fader(strip, 0x2000));
  await room.pass(1000);
  /** Picks the strip and moves its fader at once. */
  const move = (strip: number, value: number) => desk.moveFader(strip, value, surface.layout);
  return { ...room, labels, move };
}

const TOUCH_MOVE_LET_GO = ['906a7f', 'e20030', '906a00']; // strip 2 to 0x1800

test('a fader move is touch, move and let go in one breath, and done when Logic shows it', async () => {
  const { move, logic, sent, pass, finish } = await mixer();
  const moving = move(2, 0x1800);
  await pass(0);
  assert.deepEqual(sent, TOUCH_MOVE_LET_GO);
  logic.say(...say.fader(1, 0x1800)); // another strip proves nothing
  logic.say(...say.fader(2, 0x17f8)); // Logic rounds
  assert.deepEqual(await finish(moving), { before: 0x2000, after: 0x17f8, confirmed: true });
  assert.deepEqual(await move(2, 0x1800), { before: 0x17f8, after: 0x17f8, confirmed: true });
  assert.equal(sent.length, 3, 'already there: nothing is sent');
});

test('the person wins: we push once and leave the fader where they put it', async () => {
  const { move, logic, sent, pass } = await mixer();
  const moving = move(2, 0x1800);
  await pass(100);
  logic.say(...say.fader(2, 0x2abc));
  await pass(60_000);
  assert.deepEqual(await moving, { before: 0x2000, after: 0x2abc, confirmed: false });
  assert.deepEqual(sent, TOUCH_MOVE_LET_GO);

  logic.say(...say.fader(2, 0x2ac0)); // still at it
  await assert.rejects(move(2, 0x1800), /is moving this fader. Nothing was done/);
  assert.equal(sent.length, 3);
});

test('a fader that somebody takes again at once was not our success', async () => {
  const { move, logic, pass, finish } = await mixer();
  const moving = move(2, 0x1800);
  await pass(10);
  logic.say(...say.fader(2, 0x1800));
  await pass(100);
  logic.say(...say.fader(2, 0x1f00));
  assert.deepEqual(await finish(moving), { before: 0x2000, after: 0x1f00, confirmed: false });
});

test('if the strips move on while we wait, the fader we see is not ours to report', async () => {
  const { move, logic, labels, pass, finish } = await mixer();
  const moving = move(2, 0x1800);
  await pass(10);
  labels('DelCls DelCls Bass'); // eight other tracks with the same letters
  logic.say(...say.fader(2, 0x1800));
  assert.deepEqual(await finish(moving), { before: 0x2000, after: undefined, confirmed: false });
});

test('if the strips move on while a move waits its turn, it is not made', async () => {
  const { move, labels, sent, pass, finish } = await mixer();
  const [first, second] = [move(2, 0x1800), move(3, 0x1800)];
  second.catch(() => {}); // it is looked at below
  await pass(10);
  labels('DelCls DelCls Bass');
  assert.equal((await finish(first)).confirmed, false);
  await assert.rejects(second, /may show other tracks.*Nothing was done/);
  assert.deepEqual(sent, TOUCH_MOVE_LET_GO);
});

test('no fader moves unless it is surely the volume and surely safe', async () => {
  const spoils: [(logic: Logic) => void, RegExp][] = [
    [(logic) => logic.show({ play: true, stop: false }), /automation/],
    [(logic) => logic.show({ record: true }), /take is running/],
    [(logic) => logic.say(0x90, LIGHT.flip, 0x7f), /may not be the volume/],
    [(logic) => logic.say(0xb0, 0x4b, 0x05), /may not be the volume/], // another page
    [(logic) => logic.say(0xb0, 0x4a, 0x4e), /may not be the volume/], // "PN." is one track across all eight knobs
  ];
  for (const [spoil, why] of spoils) {
    const { move, logic, sent } = await mixer();
    spoil(logic);
    await assert.rejects(move(2, 0x1800), why);
    assert.deepEqual(sent, []);
  }
  const { desk, sent } = studio();
  await assert.rejects(desk.moveFader(2, 0x1800, 0), /Nothing was done/);
  await assert.rejects(desk.moveFader(8, 0x1800, 0), RangeError);
  assert.deepEqual(sent, []);
});

test('an error in the middle still lets go of the fader', async () => {
  const { move, sent } = await mixer();
  await assert.rejects(move(2, 0x4000), RangeError);
  assert.deepEqual(sent, ['906a7f', '906a00']);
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
  await pass(200);
  logic.show({ record: false });
  await pass(200);
  logic.show({ record: true });
  await pass(200);
  await assert.rejects(finish(desk.endOurTake()), /No take of ours/);
  assert.deepEqual(pressed, ['record']);
});

test('if what is armed stays unclear, record gives up after a while', async () => {
  const { desk, logic, pressed, pass, finish } = studio();
  logic.say(0x90, LIGHT.replace, 0);
  for (let strip = 0; strip < 8; strip++) logic.say(0x90, 0x18 + strip, strip ? 0 : 0x7f);
  await pass(2000); // no word about the arm lights
  await assert.rejects(finish(desk.record()), /can't tell.*Nothing was done/);
  assert.deepEqual(pressed, []);
});

/** A Logic with a wheel. `click` says where one click of it leads. */
async function wheel(start: string, click = (bar: number, by: number) => `${bar + by}`.padStart(3) + ' 1 1  1') {
  const room = studio();
  const turns: number[] = [];
  let bar = parseInt(start);
  room.logic.say(0x90, LIGHT.beats, 0x7f);
  room.logic.say(0x90, LIGHT.scrub, 0);
  room.logic.clock(start);
  room.logic.press = () => room.logic.clock(`  ${(bar = 1)} 1 1  1`);
  room.logic.turn = (by) => {
    turns.push(by);
    room.logic.clock(click(bar, by));
    bar += by;
  };
  await room.pass(200);
  return { ...room, turns };
}

test('to a bar and back, one click of the wheel for each bar', async () => {
  const { desk, turns, pressed, finish } = await wheel('  1 1 1  1');
  assert.deepEqual(await finish(desk.toBar(40)), { before: '1 1 1 1', after: '40 1 1 1', confirmed: true });
  assert.deepEqual(turns, Array(39).fill(1));
  assert.deepEqual(await finish(desk.toBar(38)), { before: '40 1 1 1', after: '38 1 1 1', confirmed: true });
  assert.deepEqual(turns.slice(39), [-1, -1]);
  await finish(desk.toBar(38));
  assert.equal(turns.length, 41);
  assert.deepEqual(pressed, []);
});

test('from the middle of a bar it starts at bar 1', async () => {
  const { desk, turns, pressed, finish } = await wheel('  9 3 2 17');
  assert.deepEqual(await finish(desk.toBar(3)), { before: '9 3 2 17', after: '3 1 1 1', confirmed: true });
  assert.deepEqual([pressed, turns], [['stop'], [1, 1]]);
});

test('if a click of the wheel is not a bar, one click is all it takes to find out', async () => {
  for (const clock of ['  5 1 2  1', '200 1 1  1', '  5 1 1  1', '  9 1 1  1']) {
    const { desk, turns, finish } = await wheel('  5 1 1  1', () => clock);
    const change = await finish(desk.toBar(30));
    assert.equal(change.confirmed, false, clock);
    assert.equal(change.after, clock.trim().split(/\s+/).join(' '));
    assert.deepEqual(turns, [1]);
  }
});

test('the wheel rests as soon as somebody else has the playhead', async () => {
  for (const somebody of ['plays', 'moves the playhead', 'opens a dialog'] as const) {
    const { desk, logic, turns, pressed, pass } = await wheel('  1 1 1  1');
    const going = desk.toBar(200);
    while (turns.length < 1 + 16) await pass(50);
    if (somebody === 'plays') logic.show({ play: true, stop: false });
    if (somebody === 'moves the playhead') logic.clock(' 77 1 1  1');
    if (somebody === 'opens a dialog') logic.clock('ALERT');
    for (let i = 0; i < 100; i++) await pass(50);
    assert.equal((await going).confirmed, false, somebody);
    assert.equal(turns.length, 17, somebody);
    assert.deepEqual(pressed, []);
  }
});

test('the wheel stays untouched when it could do something else, or the bar is no bar', async () => {
  const { desk, logic, turns, pressed, finish } = await wheel('  9 3 2 17');
  for (const bar of [0, -1, 1.5, NaN, 1000]) await assert.rejects(finish(desk.toBar(bar)), RangeError);
  logic.say(0x90, LIGHT.scrub, 1);
  await assert.rejects(finish(desk.toBar(5)), /SCRUB/);
  logic.say(0x90, LIGHT.scrub, 0);
  logic.show({ stop: false, play: true });
  await assert.rejects(finish(desk.toBar(5)), /playing/);
  assert.deepEqual([turns, pressed], [[], []]);

  logic.show({ stop: true, play: false });
  logic.clock('  9 1 1  1');
  logic.press = () => {};
  assert.equal((await finish(desk.play())).confirmed, false);
  await assert.rejects(finish(desk.toBar(5)), /last press of play/);
  assert.deepEqual([turns, pressed], [[], ['play']]);
});

test('each stop on the way to a bar is told as ours', async () => {
  const { desk, finish, pass } = await wheel('  1 1 1  1');
  const told: [unknown, boolean][] = [];
  desk.onTransport((seen, ours) => 'position' in seen && seen.position && told.push([seen.position, ours]));
  await finish(desk.toBar(30));
  await pass(1000);
  assert.ok(told.length > 0);
  assert.ok(told.every(([, ours]) => ours), JSON.stringify(told));
  assert.equal(told.at(-1)![0], '30 1 1 1');
});
