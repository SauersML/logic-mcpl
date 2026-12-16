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
  const change = await clock.finish(desk.moveFader(1, 8000, surface.layout));
  assert.deepEqual([change.after, change.confirmed], [undefined, false]);
  assert.ok(logic.tracks[1]!.volumeDb < -1);
  assert.deepEqual([logic.tracks[0]!.volumeDb, logic.tracks[2]!.volumeDb], [before[0], before[2]]);
});
