import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Panels, decodeTold, say } from '../src/panel.js';
import { SimLogic } from '../src/sim/logic.js';
import { someKnobs, type SimKnob, type SimPlugin } from '../src/sim/panel.js';
import { fits, fulfil, read } from '../src/wishes.js';

const { hertz, percent, decibels, choice } = someKnobs;
const synth = (more: SimKnob[] = []): SimPlugin => ({
  name: 'Rétro | Synth',
  knobs: [hertz('Filter Cutoff'), percent('Resonance', 0.2), decibels('Volume', -60, 0, 0.9), choice('Shape', ['Saw', 'Square', 'Noise']), ...more],
});
const squash = (): SimPlugin => ({ name: 'Compressor', knobs: [decibels('Threshold', -50, 0, 0.6), choice('Circuit Type', ['Platinum', 'Vintage VCA', 'Vintage Opto'])] });

async function studio(tracks: ConstructorParameters<typeof SimLogic>[0] = { tracks: [{ name: 'Bass', instrument: synth(), effects: [squash(), undefined, squash()] }, 'Drums'] }) {
  const logic = new SimLogic(tracks);
  const { clock } = logic;
  const sent: string[] = [];
  const wire = logic.wires.knobs!;
  const { send } = wire;
  wire.send = (message, at) => { sent.push(Buffer.from(message).toString('hex')); send(message, at); };
  const panels = new Panels(wire, clock);
  await clock.pass(1000);
  return { logic, clock, panels, sent, run: <T>(work: Promise<T>) => clock.finish(work, 600_000) };
}

test('bytes and lines, as config.lua has them', () => {
  assert.deepEqual(say.turn(0, 0).map((m) => [...m]), [[0xb0, 0, 0], [0xb0, 32, 0]]);
  assert.deepEqual(say.turn(255, 0x3fff).map((m) => [...m]), [[0xb7, 31, 127], [0xb7, 63, 127]]);
  assert.deepEqual([...say.touch(33, true)], [0xb1, 65, 127]);
  assert.deepEqual([...say.automation('latch')], [0xbf, 6, 3]);
  const line = (text: string) => decodeTold(Uint8Array.from([0xf0, 0x7d, 0x4c, 0x4d, ...Buffer.from(text), 0xf7]));
  assert.deepEqual(line('name|knob 0|K\\xC3\\xA4se \\x7C x  '), { kind: 'name', control: 'knob 0', text: 'Käse | x' });
  assert.deepEqual(line('value|knob 3|0.25|0|1'), { kind: 'value', control: 'knob 3', value: 0.25, low: 0, high: 1 });
  assert.deepEqual(line('hello|1|Logic Pro|CS_AUTO'), { kind: 'hello', missing: 'CS_AUTO' });
  assert.equal(decodeTold(Uint8Array.of(0xf0, 0, 0, 0x66, 0x14, 0, 0xf7)), undefined);
});

test('the strip, the instrument and an effect, by name and with what Logic shows', async () => {
  const { panels, run } = await studio();
  assert.deepEqual(await run(panels.strip()), { track: { number: 1, name: 'Bass' }, instrument: 'Rétro | Synth', effects: ['Compressor', undefined, 'Compressor'], automation: 'read' });
  const { knobs, plugin, slot } = await run(panels.panel());
  assert.deepEqual([plugin, slot], ['Rétro | Synth', undefined]);
  assert.deepEqual(knobs.map(({ name, shows }) => [name, shows]), [
    ['Filter Cutoff', '632 Hz'], ['Resonance', '20 %'], ['Volume', '-6.0 dB'], ['Shape', 'Saw'],
  ]);
  const effect = await run(panels.panel(2));
  assert.deepEqual([effect.plugin, effect.slot, effect.knobs.map(({ name }) => name)], ['Compressor', 2, ['Threshold', 'Circuit Type']]);
});

test('an empty slot and a track without an instrument are refused, and nothing moves', async () => {
  const { logic, panels, run, sent } = await studio();
  await assert.rejects(run(panels.panel(1)), /Track 1 "Bass" has no effect in slot 2\. Nothing was changed/);
  logic.select(logic.tracks[1]!);
  await assert.rejects(run(panels.panel()), /Track 2 "Drums" has no instrument/);
  assert.ok(sent.every((bytes) => bytes.startsWith('bf')), sent.join(' '));
});

test('more knobs than the script watches: 256, and the number of all', async () => {
  const many = { name: 'Alchemy', knobs: Array.from({ length: 300 }, (_, i) => percent(`Knob ${i}`)) };
  const { panels, run } = await studio({ tracks: [{ name: 'Pad', instrument: many }] });
  const panel = await run(panels.panel());
  assert.equal(panel.knobs.length, 256);
  assert.equal(panel.outOf, 300);
  const { after, confirmed } = await run(panels.turn(panel, 255, 1));
  assert.deepEqual([after?.shows, confirmed, many.knobs[255]!.place], ['100 %', true, 1]);
});

test('a turn is confirmed by Logic, and unknown without its answer', async () => {
  const { logic, panels, run } = await studio();
  const panel = await run(panels.panel());
  const moved = await run(panels.turn(panel, 1, 0.75));
  assert.deepEqual([moved.before?.shows, moved.after?.shows, moved.confirmed], ['20 %', '75 %', true]);
  logic.knobs.gremlin = () => false;
  assert.equal((await run(panels.turn(panel, 1, 0.5))).confirmed, false);
});

test('once another track is selected, the old panel moves nothing, also after a return', async () => {
  const { logic, clock, panels, run, sent } = await studio();
  const panel = await run(panels.panel());
  const [bass, drums] = logic.tracks;
  logic.select(drums!);
  await clock.pass(500);
  sent.length = 0;
  await assert.rejects(run(panels.turn(panel, 0, 1)), /aren't as they were.*Nothing was changed/);
  logic.select(bass!);
  await clock.pass(500);
  await assert.rejects(run(panels.turn(panel, 0, 1)), /aren't as they were/);
  assert.deepEqual(sent, []);
});

test('without the script in Logic it says so', async () => {
  const { logic, panels, run } = await studio();
  logic.knobs.installed = false;
  const silent = new Panels(logic.wires.knobs!, logic.clock);
  await assert.rejects(run(silent.strip()), /doesn't answer.*logic_check/);
  assert.equal(silent.isThere, false);
  assert.equal(panels.isThere, true);
});

test('a ride in Touch is written while the song plays, and the finger comes off also after an error', async () => {
  const { logic, clock, panels, run, sent } = await studio();
  const { track } = await run(panels.strip());
  assert.deepEqual(await run(panels.automation(track, 'touch')), { before: 'read', after: 'touch', confirmed: true });
  const panel = await run(panels.panel());
  logic.play();
  await run(panels.holding(panel, 0, async () => {
    for (let i = 0; i <= 4; i++) {
      panels.slide(panel, 0, i / 4);
      await new Promise<void>((resolve) => void clock.after(250, resolve));
    }
  }));
  logic.stop();
  const { written } = logic.tracks[0]!;
  assert.deepEqual(written.map(({ knob, place }) => [knob, Math.round(place * 100)]), [0, 25, 50, 75, 100].map((place) => ['Filter Cutoff', place]));
  assert.ok(written.every(({ at }, i) => i === 0 || at > written[i - 1]!.at));
  await assert.rejects(run(panels.holding(panel, 0, async () => { throw new Error('oh'); })), /oh/);
  assert.deepEqual(sent.filter((bytes) => bytes.startsWith('b040')), ['b0407f', 'b04000', 'b0407f', 'b04000']);
  panels.leave();
  assert.equal(sent.at(-1), 'bf0401');
});

test('what Logic writes, as a number with a unit', () => {
  assert.deepEqual(read('1.20 kHz'), { value: 1200, unit: 'hz', within: 5 });
  assert.equal(read('−6.2 dB')?.value, -6.2);
  assert.equal(read('-∞ dB')?.value, -Infinity);
  for (const words of ['Square', '1/8', '2:1 Soft', '']) assert.equal(read(words), undefined, words);
  assert.ok(fits('1.20 kHz', '1200 Hz') && fits('1.20 kHz', '1.2') && fits('20 %', '20%') && fits('Vintage  VCA', 'vintage vca'));
  assert.ok(!fits('1.20 kHz', '1.3 kHz') && !fits('6.0 dB', '6 Hz') && !fits('Square', 'Saw'));
});

test('a wish is found from the words alone, from where the knob stands and never over the ends', async () => {
  const wishes: [index: number, wish: string, shows: string][] = [
    [0, '1.2 kHz', '1.20 kHz'], [0, '80 Hz', '80 Hz'], [1, '65 %', '65 %'], [2, '-12 dB', '-12.0 dB'], [2, '-3', '-3.0 dB'], [3, 'noise', 'Noise'], [1, '30 % of its range', '30 %'],
  ];
  for (const [index, wish, shows] of wishes) {
    const { logic, panels, run } = await studio();
    const loudest: number[] = [];
    const knob = logic.tracks[0]!.instrument!.knobs[index]!;
    const words = knob.shows;
    knob.shows = (place) => { loudest.push(place); return words(place); };
    const panel = await run(panels.panel());
    const done = await run(fulfil(panels, panel, index, wish));
    assert.deepEqual([done.done, done.after?.shows], [true, shows], wish);
    if (index === 2) assert.ok(Math.max(...loudest) < 0.98, `${wish}: the volume went up to ${Math.max(...loudest)}`);
  }
});

test('a knob that runs backwards, one that cannot go so far, and a word it does not have', async () => {
  const backwards: SimKnob = { name: 'Attack', place: 0.3, shows: (at) => `${((1 - at) * 200).toFixed(1)} ms` };
  const { panels, run } = await studio({ tracks: [{ name: 'Lead', instrument: synth([backwards]) }] });
  const panel = await run(panels.panel());
  assert.equal((await run(fulfil(panels, panel, 4, '25 ms'))).after?.shows, '25.0 ms');
  const now = await run(panels.panel());
  const far = await run(fulfil(panels, now, 4, '5 s'));
  assert.deepEqual([far.done, far.unknown, far.after?.shows], [false, undefined, '25.0 ms']);
  const word = await run(fulfil(panels, now, 3, 'Triangle'));
  assert.deepEqual([word.done, word.back, word.after?.shows, word.saw], [false, true, 'Saw', ['Saw', 'Square', 'Noise']]);
});

test('someone selects another track in the middle of a wish: unknown, and nothing more is sent', async () => {
  const { logic, panels, run, sent } = await studio();
  const panel = await run(panels.panel());
  let turns = 0;
  logic.knobs.gremlin = (line) => {
    if (line.startsWith('value|knob') && ++turns === 3) logic.select(logic.tracks[1]!);
    return true;
  };
  const { done, unknown, after } = await run(fulfil(panels, panel, 0, '4 kHz'));
  assert.deepEqual([done, unknown, after], [false, true, undefined]);
  const moves = sent.filter((bytes) => /^b0[01]/.test(bytes)).length;
  await assert.rejects(run(fulfil(panels, panel, 0, '4 kHz')), /aren't as they were.*Nothing was changed/);
  assert.equal(sent.filter((bytes) => /^b0[01]/.test(bytes)).length, moves);
  assert.ok(logic.tracks[1]!.written.length === 0);
});

test('switches, long lists, and rows of numbers that begin with a word', async () => {
  const hold: SimKnob = { name: 'Hold', place: 0, shows: (at) => (at < 0.004 ? 'Off' : `${Math.round(at * 100)} ms`) };
  const list = choice('Algorithm', Array.from({ length: 60 }, (_, i) => `Room ${String.fromCharCode(65 + (i % 26))}${i}`));
  const { panels, run } = await studio({ tracks: [{ name: 'Lead', instrument: { name: 'Odd', knobs: [choice('Sync', ['Off', 'On'], 1), hold, list] } }] });
  const wish = async (index: number, to: string) => {
    const { done, after } = await run(fulfil(panels, await run(panels.panel()), index, to));
    return [done, after?.shows];
  };
  assert.deepEqual(await wish(0, 'off'), [true, 'Off']);
  assert.deepEqual(await wish(0, 'on'), [true, 'On']);
  assert.deepEqual(await wish(1, '40 ms'), [true, '40 ms']);
  assert.deepEqual(await wish(1, 'Off'), [true, 'Off']);
  assert.deepEqual(await wish(2, 'Room D55'), [true, 'Room D55']);
});

test('if Logic falls silent on the way, the wish is unknown', async () => {
  const { logic, panels, run } = await studio();
  const panel = await run(panels.panel());
  let turns = 0;
  logic.knobs.gremlin = (line) => !line.startsWith('value') || ++turns < 3;
  const { done, unknown } = await run(fulfil(panels, panel, 0, '4 kHz'));
  assert.deepEqual([done, unknown], [false, true]);
});

test('the trial program goes through its steps, and puts each knob back', () => {
  const log = join(mkdtempSync(join(tmpdir(), 'knobs-')), 'log.txt');
  const program = fileURLToPath(new URL('../tools/knobs/try.ts', import.meta.url));
  const input = ['wait 5', 'strip', 'knobs', 'nudge 2', 'wish 1 80 Hz', 'nudge 7', 'dance', 'end'].join('\n');
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', program, log, 'rehearse'], { input, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /The script runs\. Names it misses in this Logic: none\./);
  assert.match(stdout, /ES P on track 1 "Bass": 2 knobs\n {2}1 {2}Cutoff: 632 Hz/);
  assert.match(stdout, /moved .*Resonance: 10 %.*confirmed: true\nback .*Resonance: 0 %.*confirmed: true/);
  assert.match(stdout, /done: .*Cutoff: 80 Hz.*\non the way: .*\nback .*Cutoff: 632 Hz.*confirmed: true/);
  assert.match(stdout, /There is no knob 7/);
  assert.match(stdout, /No such step: dance/);
  assert.match(readFileSync(log, 'utf8'), /name\|knob 0\|Cutoff/);
});
