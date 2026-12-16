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

const take = (desk: Desk) => desk.readyToRecord().then(() => desk.record());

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
    ['record', (desk) => take(desk), (logic) => logic.state === 'recording'],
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
  assert.deepEqual(await clock.finish(take(desk)), { before: 'stopped', after: 'recording', confirmed: true });
  assert.equal(logic.state, 'recording');
  await assert.rejects(clock.finish(take(desk)), /A take is running/);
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
    await assert.rejects(clock.finish(take(desk)), /Another track is armed/);
  }
  logic.arm(logic.tracks[2]!, false);
  logic.arm(logic.tracks[0]!, true); // the selected one may be
  await clock.pass(4000);
  assert.equal((await clock.finish(take(desk))).confirmed, true);
  await clock.finish(desk.stop({ endTake: true }));
  await clock.finish(desk.play());
  await assert.rejects(clock.finish(take(desk)), /only from stopped/);
  assert.equal(logic.state, 'playing');
});

test('readyToRecord waits until the desk can tell what is armed, and presses nothing', async () => {
  const meanwhile: [string, RegExp | undefined, (logic: SimLogic) => void][] = [
    ['nothing', undefined, () => {}],
    ['another track is armed', /Another track is armed/, (logic) => logic.arm(logic.tracks[2]!, true)],
    ['somebody plays', /only from stopped/, (logic) => logic.play()],
    ['somebody records', /A take is running/, (logic) => logic.record()],
    ['a dialog opens', /dialog/, (logic) => logic.openDialog('Save?')],
  ];
  for (const [name, refusal, happens] of meanwhile) {
    const { logic, clock, desk } = await studio();
    logic.show();
    await assert.rejects(clock.finish(desk.record()), /can't tell whether another track is armed. Nothing was done/); // it doesn't wait
    const waiting = clock.finish(desk.readyToRecord());
    clock.after(200, () => happens(logic));
    if (refusal) await assert.rejects(waiting, refusal, name);
    else await waiting;
    assert.equal(logic.state, name === 'somebody plays' ? 'playing' : name === 'somebody records' ? 'recording' : 'stopped', name);
  }
});

test('record refuses when something has changed since the desk was ready', async () => {
  const meanwhile: [string, RegExp | undefined, (logic: SimLogic) => void][] = [
    ['nothing', undefined, () => {}],
    ['somebody picks another track', /selected strip isn't the same/, (logic) => logic.select(logic.tracks[2]!)],
    ['somebody picks one in the next bank, under the same fader', /selected strip isn't the same/, (logic) => logic.select(logic.tracks[8]!)],
    ['another track is armed', /Another track is armed/, (logic) => logic.arm(logic.tracks[2]!, true)],
  ];
  for (const [name, refusal, happens] of meanwhile) {
    for (const wait of [200, 5000]) {
      const { logic, clock, desk } = await studio({ tracks: ['Kick', 'Snare', 'Hat', 'Bass', 'Keys', 'Pad', 'Lead', 'Vox', 'Choir'] });
      await clock.finish(desk.readyToRecord());
      happens(logic);
      await clock.pass(wait);
      const taking = clock.finish(desk.record());
      // Logic has just drawn the names anew, and then the arm lights prove nothing for a moment.
      if (refusal) await assert.rejects(taking, wait > 1000 ? refusal : /isn't the same|is armed|can't tell/, `${name}, ${wait} ms`);
      else assert.equal((await taking).confirmed, true);
      assert.equal(logic.state, refusal ? 'stopped' : 'recording', name);
    }
  }
});

test('to the start with one press, from anywhere; with cycle on it stays where it is', async () => {
  for (const from of [0, 8, 20]) {
    const { logic, clock, desk } = await studio();
    if (from) {
      logic.play();
      await clock.pass(from * 500);
      logic.stop();
    }
    await clock.pass(1000);
    const place = logic.position;
    logic.setCycle(true);
    await clock.pass(1000);
    await assert.rejects(clock.finish(desk.toStart()), /Cycle is on.*Nothing was done/);
    assert.equal(logic.position, place);
    logic.setCycle(false);
    await clock.pass(1000);
    const change = await clock.finish(desk.toStart());
    assert.deepEqual([change.after, change.confirmed, logic.position], ['1 1 1 1', true, 0], `from beat ${from}`);
  }
});

test('we end the take we began, and never the one a person began after it', async () => {
  const stories: [string, boolean, (logic: SimLogic, pass: (ms: number) => Promise<void>) => Promise<void>][] = [
    ['nobody else does anything', true, async () => {}],
    ['a dialog comes and goes', true, async (logic, pass) => { logic.openDialog('Hello'); await pass(3000); logic.closeDialog(); await pass(1000); }],
    ['the person starts one of their own', false, async (logic, pass) => { logic.stop(); await pass(300); logic.record(); await pass(1000); }],
    ['and does it at once', false, async (logic, pass) => { logic.stop(); await pass(60); logic.record(); await pass(1000); }],
    ['the person stops it', false, async (logic) => logic.stop()],
  ];
  for (const first of ['display', 'lights'] as const) {
    for (const [name, ours, happens] of stories) {
      const { logic, clock, desk } = await studio();
      logic.drawsFirst = first;
      assert.equal((await clock.finish(take(desk))).confirmed, true);
      await happens(logic, (ms) => clock.pass(ms));
      await clock.pass(200);
      const before = logic.state;
      assert.equal(desk.takeIsOurs, ours, name);
      if (ours) assert.equal((await clock.finish(desk.endOurTake())).confirmed, true, name);
      else await assert.rejects(clock.finish(desk.endOurTake()), /No take of ours is running. Nothing was done/, name);
      assert.equal(logic.state, ours ? 'stopped' : before, name);
    }
  }
  const { logic, clock, desk } = await studio();
  logic.record();
  await clock.pass(1000);
  await assert.rejects(clock.finish(desk.endOurTake()), /No take of ours/);
  assert.equal(logic.state, 'recording');
  logic.stop();
  await clock.pass(2000);
  await clock.finish(take(desk));
  logic.openDialog('Hello');
  await clock.pass(1000);
  await assert.rejects(clock.finish(desk.endOurTake()), /dialog/);
  assert.equal(logic.state, 'recording');
});

test('the time as it runs gives the tempo, count-in included', async () => {
  const { clock, desk } = await studio({ tracks: ['Kick'], tempo: 93 });
  const heard: [number, number][] = [];
  const end = desk.onTime(({ bar, beat, sixteenth, tick }, at) => {
    heard.push([(bar - 1) * 4 + (beat - 1) + (sixteenth - 1) / 4 + (tick - 1) / 960, at]);
  });
  await clock.pass(1000);
  await clock.finish(take(desk));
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
