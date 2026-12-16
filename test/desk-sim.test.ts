/**
 * Our desk against the cardboard Logic. The two were written apart, from the
 * same documents. What passes here says only that they agree, not that the
 * real Logic does the same.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import type { Change, Transport } from '../src/logic.js';
import { MackieSurface } from '../src/mackie.js';
import { SimLogic, type SimOptions } from '../src/sim/logic.js';

async function studio(options: SimOptions = { tracks: ['Kick', 'Deluxe Classic', 'Deluxe Classic'] }) {
  const logic = new SimLogic(options);
  const { clock } = logic;
  const surface = new MackieSurface(logic.wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const told: [Partial<Transport>, boolean][] = [];
  desk.onTransport((seen, ours) => told.push([seen, ours]));
  surface.hello();
  await clock.pass(1000);
  return { logic, clock, surface, desk, told };
}

test('the greeting tells the desk what it needs', async () => {
  const { surface, desk, told } = await studio();
  assert.deepEqual(desk.transport, { state: 'stopped', position: undefined, cycle: false, click: false });
  assert.deepEqual(Object.assign({}, ...told.map(([seen]) => seen)), { state: 'stopped', cycle: false, click: false });
  assert.equal(told.length, 3);
  assert.equal(surface.mode, 'PN');
  assert.equal(surface.isLit('flip'), false);
  assert.deepEqual([0, 1, 2, 3].map((n) => surface.strip(n).label), ['Kick', 'DelCls', 'DelCls', 'St Out']);
});

test('play, stop, cycle and click do in Logic what they say', async () => {
  const { logic, clock, desk } = await studio();
  assert.deepEqual(await clock.finish(desk.play()), { before: 'stopped', after: 'playing', confirmed: true });
  assert.equal(logic.state, 'playing');
  await clock.pass(5000);
  const there = logic.position;
  assert.equal((await clock.finish(desk.play())).confirmed, true);
  assert.ok(logic.position >= there, 'it did not start again');

  assert.equal((await clock.finish(desk.setCycle(true))).confirmed, true);
  assert.equal((await clock.finish(desk.setClick(true))).confirmed, true);
  assert.deepEqual([logic.cycle.on, logic.click], [true, true]);

  assert.deepEqual(await clock.finish(desk.stop()), { before: 'playing', after: 'stopped', confirmed: true });
  const place = logic.position;
  assert.equal((await clock.finish(desk.stop())).confirmed, true);
  assert.equal(logic.position, place, 'it did not go back to the beginning');
});

test('whenever a dialog opens, in whatever order Logic draws it, "confirmed" is true in Logic', async () => {
  const wishes: [string, (desk: Desk) => Promise<Change<unknown>>, (logic: SimLogic) => boolean][] = [
    ['play', (desk) => desk.play(), (logic) => logic.state === 'playing'],
    ['stop', (desk) => desk.stop(), (logic) => logic.state === 'stopped'],
    ['record', (desk) => desk.record(), (logic) => logic.state === 'recording'],
    ['cycle on', (desk) => desk.setCycle(true), (logic) => logic.cycle.on],
    ['cycle off', (desk) => desk.setCycle(false), (logic) => !logic.cycle.on],
    ['click off', (desk) => desk.setClick(false), (logic) => !logic.click],
  ];
  const seen = { confirmed: 0, open: 0, refused: 0 };
  for (const [name, wish, isSo] of wishes) {
    for (const drawsFirst of ['display', 'lights'] as const) {
      for (const running of [false, true]) {
        for (let at = 0; at <= 400; at += 20) {
          const { logic, clock, desk } = await studio();
          logic.drawsFirst = drawsFirst;
          if (running) logic.play();
          logic.setCycle(name === 'cycle off');
          logic.click = name === 'click off';
          logic.show();
          await clock.pass(1000);
          clock.after(at, () => logic.openDialog('Save the changes?', ['Save', 'Cancel']));
          clock.after(at + 700, () => logic.closeDialog());
          await clock.pass(at < 200 ? 0 : 200); // sometimes the dialog is there before the wish
          const said = `${name}, ${drawsFirst} first, ${running ? 'running' : 'still'}, dialog at ${at}`;
          try {
            const { confirmed } = await clock.finish(wish(desk));
            if (confirmed) assert.ok(isSo(logic), said);
            seen[confirmed ? 'confirmed' : 'open']++;
          } catch (error) {
            assert.match(String(error), /Nothing was done/, said);
            seen.refused++;
          }
        }
      }
    }
  }
  assert.ok(seen.confirmed > 0 && seen.open > 0, JSON.stringify(seen));
});

test('what the person does is told once and not called ours; what we do is ours', async () => {
  const { logic, clock, desk, told } = await studio();
  told.length = 0;
  await clock.finish(desk.play());
  await clock.pass(3000);
  logic.stop();
  await clock.pass(1000);
  assert.deepEqual(told.filter(([seen]) => 'state' in seen), [[{ state: 'playing' }, true], [{ state: 'stopped' }, false]]);
  const places = told.filter(([seen]) => 'position' in seen);
  assert.deepEqual(places.at(-1), [{ position: desk.transport.position }, false]);
  assert.ok(places.length <= 3, `the position is not told all the time: ${JSON.stringify(places)}`);
});

test('a fader arrives, and nobody else moves; the message over the names keeps us from saying "confirmed"', async () => {
  const { logic, clock, surface, desk } = await studio();
  const before = logic.tracks.map((track) => track.volumeDb);
  const change = await clock.finish(desk.moveFader(0, 8000, surface.layout));
  assert.deepEqual([change.after, change.confirmed], [undefined, false]);
  assert.ok(logic.tracks[0]!.volumeDb < -1);
  assert.deepEqual(logic.tracks.slice(1).map((track) => track.volumeDb), before.slice(1));
});

test('among tracks with the same letters the desk never moves a fader it cannot be sure of', async () => {
  const twins = Array<string>(9).fill('Deluxe Classic');
  const ways: [string, (surface: MackieSurface, logic: SimLogic) => void][] = [
    ['we step to the right', (surface) => surface.press('channelRight')],
    ['the person moves a track', (_, logic) => { logic.tracks.unshift(logic.tracks.splice(3, 1)[0]!); logic.show(); }],
    ['the person deletes a track', (_, logic) => { logic.tracks.splice(3, 1); logic.show(); }],
  ];
  for (const [name, happens] of ways) {
    for (const wait of [0, 20, 100, 1000, 5000]) {
      const { logic, clock, surface, desk } = await studio({ tracks: ['Kick', 'Bass', ...twins] });
      const picked = surface.layout;
      happens(surface, logic);
      await clock.pass(wait);
      await assert.rejects(clock.finish(desk.moveFader(3, 8192, picked)), /Nothing was done/, `${name}, ${wait} ms`);
      assert.ok(logic.tracks.every((track) => track.volumeDb === 0), `${name}, ${wait} ms`);
    }
  }
});

test('after a step of ours no strip can be picked for a moment, whatever Logic writes meanwhile', async () => {
  const { logic, clock, surface, desk } = await studio({ tracks: ['Kick', ...Array<string>(12).fill('Deluxe Classic')] });
  const before = surface.layout;
  surface.press('channelRight'); // the kick leaves the desk, so Logic writes
  await clock.pass(1000);
  surface.press('channelRight'); // all names are the same, so it writes nothing
  await clock.pass(1500);
  assert.equal(surface.layout, undefined);
  await assert.rejects(clock.finish(desk.moveFader(0, 8192, surface.layout)), /other tracks/);
  await clock.pass(1000);
  assert.ok(surface.layout! > before!);
  await assert.rejects(clock.finish(desk.moveFader(0, 8192, surface.layout)), /same letters/);
  assert.ok(logic.tracks.every((track) => track.volumeDb === 0));
});

test('a take: from stopped, with its count-in, and ended only when asked by that word', async () => {
  const { logic, clock, desk, told } = await studio();
  await assert.rejects(clock.finish(desk.record()), /can't tell yet/); // a light just drawn dark may be a blink
  await clock.pass(1000);
  assert.deepEqual(await clock.finish(desk.record()), { before: 'stopped', after: 'recording', confirmed: true });
  assert.equal(logic.state, 'recording');
  await assert.rejects(clock.finish(desk.record()), /A take is running/);
  await assert.rejects(clock.finish(desk.stop()), /endTake: true. Nothing was done/);
  await assert.rejects(clock.finish(desk.play()), /A take is running/);
  assert.equal(logic.state, 'recording');
  assert.deepEqual(await clock.finish(desk.stop({ endTake: true })), { before: 'recording', after: 'stopped', confirmed: true });
  assert.equal(logic.state, 'stopped');
  await clock.pass(1000);
  assert.deepEqual(told.filter(([seen]) => 'state' in seen).slice(1), [[{ state: 'recording' }, true], [{ state: 'stopped' }, true]]);
});

test('no take while another track in view is armed, and none out of playback', async () => {
  const { logic, clock, desk } = await studio();
  logic.arm(logic.tracks[2]!, true);
  for (let at = 0; at < 3000; at += 100) { // lit or dark, at any point of the blink
    await clock.pass(100);
    await assert.rejects(clock.finish(desk.record()), /Another track is armed|can't tell yet/);
  }
  logic.arm(logic.tracks[2]!, false);
  logic.arm(logic.tracks[0]!, true); // the selected one may be
  await clock.pass(4000);
  assert.equal((await clock.finish(desk.record())).confirmed, true);
  await clock.finish(desk.stop({ endTake: true }));
  await clock.finish(desk.play());
  await assert.rejects(clock.finish(desk.record()), /only from stopped/);
  assert.equal(logic.state, 'playing');
});

test('to the start, from anywhere, with cycle on or off', async () => {
  for (const [cycle, from] of [[false, 0], [false, 20], [true, 0], [true, 20], [true, 8]] as const) {
    const { logic, clock, desk } = await studio();
    Object.assign(logic.cycle, { on: cycle, from: 8 * 960, to: 16 * 960 });
    logic.show();
    if (from) {
      logic.play();
      await clock.pass(from * 500);
      logic.stop();
    }
    await clock.pass(1000);
    const said = `cycle ${cycle}, from beat ${from}`;
    const change = await clock.finish(desk.toStart());
    assert.deepEqual([change.after, change.confirmed, logic.position], ['1 1 1 1', true, 0], said);
  }
});

test('the time as it runs gives the tempo, count-in included', async () => {
  const { clock, desk } = await studio({ tracks: ['Kick'], tempo: 93 });
  const heard: [number, number][] = [];
  const end = desk.onTime(({ bar, beat, sixteenth, tick }, at) => {
    heard.push([(bar - 1) * 4 + (beat - 1) + (sixteenth - 1) / 4 + (tick - 1) / 960, at]);
  });
  await clock.pass(1000);
  await clock.finish(desk.record());
  await clock.pass(8000);
  end();
  const count = heard.length;
  await clock.pass(1000);
  assert.equal(heard.length, count);
  assert.ok(heard[0]![0] < 0, 'the count-in comes before bar 1');
  for (let i = 1; i < heard.length; i++) {
    assert.ok(heard[i]![0] > heard[i - 1]![0] && heard[i]![1] > heard[i - 1]![1], 'only whole places, each once');
  }
  const [[beat0, at0], [beat1, at1]] = [heard[0]!, heard.at(-1)!];
  assert.ok(Math.abs(((beat1 - beat0) * 60_000) / (at1 - at0) - 93) < 0.5);
});
