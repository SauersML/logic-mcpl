/** A plug-in's knob as a line, in the simulated Logic. Whatever will turn the real knobs is only a stand-in here. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANY_KNOB, knobScale, lineText, marksOf, parseLine } from '../src/automation.js';
import { Mixer } from '../src/mixer.js';
import { onTheStrip, type Knobs } from '../src/movers.js';
import { Lines } from '../src/lines.js';
import { songName } from '../src/tracklist.js';
import { eyesOn } from '../src/picture.js';
import { fits, likeThese, once, read, unclear } from '../src/readings.js';
import type { SimKnob } from '../src/sim/automation.js';
import { SimLogic } from '../src/sim/logic.js';
import { automateTool, drawLine, HalfALine } from '../src/tools/automate.js';
import { MackieSurface } from '../src/mackie.js';
import { Desk } from '../src/desk.js';
import { together } from './together.js';

const BAR = 3840;
const hertz = (place: number) => { const hz = 20 * 1000 ** place; return hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`; };
const knob = (name: string, place: number, shows: SimKnob['shows'], plugin = 'Retro Synth'): SimKnob => ({ plugin, name, place, shows });
const decibels = (place: number) => `${((Math.round(place * 400) - 200) / 10).toFixed(1)} dB`;
const percent = (place: number) => `${Math.round(place * 100)} %`;

/** `places`: how many a knob has. */
async function studio(change: (logic: SimLogic, knobs: Knobs) => void = () => {}, places = 16384) {
  const logic = new SimLogic({ tracks: ['Drums', { name: 'Bass', knobs: [
    knob('Cutoff', 0.5, hertz), knob('Resonance', 0.2, percent), knob('Mix', 0.5, percent), knob('Mix', 1, percent, 'ChromaVerb'), knob('Wave', 0, (place) => (place < 0.5 ? 'Saw' : 'Square')), knob('Volume', 0.5, percent),
    { ...knob('Gain', 0.5, decibels, 'Compressor'), slot: 2 }, { ...knob('Gain', 0.75, decibels, 'Compressor'), slot: 4 },
    { ...knob('Volume', 0.5, (place) => (place ? decibels(place) : '-∞ dB'), 'Compressor'), slot: 2 },
  ] }] });
  const { clock, wires } = logic;
  const turned: string[] = [];
  const knobs: Knobs = {
    async find(track, name, plugin, slot) {
      if (logic.selected.name !== track) throw new Error(`Track "${logic.selected.name}" is selected now, not "${track}"`);
      const found = (logic.selected.knobs ?? []).filter((one) => one.name === name && (plugin === undefined || one.plugin === plugin) && (slot === undefined || one.slot === slot));
      if (found.length !== 1) throw new Error(found.length ? `Several plug-ins have a knob "${name}": ${found.map((one) => one.plugin).join(', ')}. Say which with plugin` : `No plug-in on this track has a knob "${name}"`);
      const [one] = found;
      return { track, name, plugin: one!.plugin, slot: one!.slot, shows: one!.shows(one!.place) };
    },
    async set({ name, plugin, slot }, wish) {
      const one = logic.selected.knobs!.find((each) => each.name === name && each.plugin === plugin && each.slot === slot)!;
      const goal = read(wish)!.value;
      turned.push(wish);
      const off = (place: number) => Math.abs(read(one.shows(place))!.value - goal);
      const all = Array.from({ length: places + 1 }, (_, i) => i / places);
      if (off(one.place) > 0) one.place = all.reduce((best, place) => (off(place) < off(best) ? place : best));
      const shows = one.shows(one.place);
      return { done: fits(shows, wish), shows };
    },
  };
  const surface = new MackieSurface(wires.surface, () => clock.now());
  const desk = new Desk(surface, clock);
  const mixer = new Mixer(surface, desk, wires.ui, clock);
  surface.hello();
  await clock.pass(1000);
  await wires.ui!.playhead!(logic.front, 3);
  await clock.pass(2000);
  wires.ui!.regions = async () => [{ name: 'Song', start: '1 bar', end: '33 bars', track: 2 }];
  change(logic, knobs);
  const session = () => ({ transport: {}, tracks: [] });
  const lines = new Lines(), told = () => lines.of({ number: 2, name: 'Bass' }, { project: songName(logic.front), tracks: logic.tracks });
  const drawing = { ui: wires.ui as never, desk, mixer, knobs, clock, time: () => undefined, lines };
  const tool = automateTool({ ...drawing, lookAt: eyesOn(wires.ui, session) });
  const cancel = new AbortController();
  const line = (args: object = {}) => clock.finish(Promise.resolve(tool.run({ name: 'Bass', what: 'Cutoff', curve: '9 640 Hz ~ 13 4 kHz, 17 as before', ...args }, cancel.signal)).catch((error: Error) => error.message), 600_000) as Promise<string>;
  const drawn = (name = 'Cutoff', plugin = 'Retro Synth') => logic.automation.line(logic.tracks[1]!, `${plugin} > ${name}`).map(({ at, value }) => [at / BAR + 1, logic.tracks[1]!.knobs!.find((one) => one.name === name && one.plugin === plugin)!.shows(value)]);
  /** As whoever puts a whole song together calls it: what went wrong, or undefined. */
  const failed = (curve: string, what = 'Cutoff', given: object = {}) => clock.finish(drawLine({ name: 'Bass', what, curve }, { ...drawing, ...given }, cancel.signal).then(() => undefined, (error: Error) => error), 600_000) as Promise<Error | undefined>;
  return { logic, tool, cancel, line, failed, drawn, turned, told, bass: logic.tracks[1]!, now: (name = 'Cutoff') => { const one = logic.tracks[1]!.knobs!.find((each) => each.name === name)!; return one.shows(one.place); } };
}
const TICK = 1 / BAR;

test('a filter that opens over four bars, in the words of its plug-in', async () => {
  const { line, drawn, told, now, logic, tool } = await studio();
  const said = await line();
  assert.match(said, /^The knob "Cutoff" \("Retro Synth"\) of track 2 "Bass" moves now, as a line on the track: 9\.1 640 Hz ~ 13\.1 4 kHz, 17\.1 as before \(632 Hz\)\. Logic has shown it so at \d+ places\. Before, it was 632 Hz there\.\n\n/);
  assert.match(said, /\n  lines: "Cutoff" in bars 9-16, 640 Hz to 4 kHz\n/);
  assert.deepEqual(drawn(), [[9 - TICK, '632 Hz'], [9, '640 Hz'], [13, '4.0 kHz'], [17 - TICK, '4.0 kHz'], [17, '632 Hz']]);
  assert.deepEqual([logic.automation.line(logic.tracks[1]!, 'Volume'), logic.position, now(), told()[0]], [[], 2 * BAR, '632 Hz', '"Cutoff"']);
  assert.match(JSON.stringify(tool.args), /name of a knob as its plug-in shows it/);
});

test('in bars, and a number that could be Hz or kHz is asked about', async () => {
  const { line, drawn, turned } = await studio();
  assert.match(await line({ what: 'Resonance', curve: '5-6 | 20 % ~ 60 % _ |' }), /^The knob "Resonance" .* The pattern of one bar comes 2 times in bars 5-6; /);
  assert.deepEqual(drawn('Resonance').slice(0, 5), [[5 - TICK, '20 %'], [5.25, '20 %'], [5.5, '60 %'], [6 - TICK, '60 %'], [6, '20 %']]);
  turned.length = 0;
  assert.equal(await line({ curve: '20 900 ~ 21 1200' }), '"900" could be 900 Hz or 900 kHz, so write the unit, too\n"1200" could be 1200 Hz or 1200 kHz, so write the unit, too. Nothing was drawn.');
  assert.match(await line({ curve: '20-21 | 900 Hz ~ 2 _ |' }), /"2" could be 2 Hz or 2 kHz, so write the unit, too\. Nothing was drawn\.$/);
  assert.deepEqual([turned, drawn()], [[], []]);
});

test('a knob that can not go there is found out before anything is drawn', async () => {
  const { line, drawn, now, turned, logic } = await studio();
  assert.equal(await line({ curve: '9 640 Hz ~ 13 90 kHz' }), 'The knob "Cutoff" ("Retro Synth") doesn\'t go to 90 kHz. The nearest it shows is "20.0 kHz". Nothing was drawn.');
  assert.deepEqual([drawn(), now(), turned, logic.position], [[], '632 Hz', ['640 Hz', '90 kHz', '640 Hz', '632 Hz'], 2 * BAR]);
});

test('a knob with few places stands at the nearest, and that is said', async () => {
  const { line, drawn } = await studio(undefined, 1000);
  assert.match(await line({ curve: '9 2 kHz, 10 1240 Hz, 11 as before' }), /10\.1 1\.24 kHz, 11\.1 as before \(632 Hz\)\. Logic has shown it so/, '1.2 kHz is all that its words can tell');
  assert.deepEqual(drawn()[3], [10, '1.2 kHz']);
  assert.match(await line({ curve: '13 700 Hz, 14 as before' }), /It stands at the nearest places it has: 70[12] Hz for 700 Hz\./);
  const coarse = await studio(undefined, 20);
  assert.match(await coarse.line({ curve: '9 700 Hz' }), /didn't get to 700 Hz: it shows "632 Hz", as before\. Nothing was drawn/);
});

test('what is wrong is said in the words of the knob, and nothing moves', async () => {
  const { line, drawn, turned, logic } = await studio();
  assert.match(await line({ curve: '9 open ~ 13 640 Hz' }), /^"open" is not a number\. Write what the knob would show there, like 900 Hz or 45 %/);
  assert.equal(logic.selected, logic.tracks[0], 'that was seen without Logic');
  assert.match(await line({ curve: '9 45 %' }), /^"45 %" has another unit\. Write a value of "Cutoff" as it shows them itself: now it shows "632 Hz"\. Nothing was drawn/);
  assert.match(await line({ what: 'Wave', curve: '9 1' }), /^"Wave" shows "Saw", and only a knob that shows a number can move with this tool yet\. Nothing was drawn/);
  assert.match(await line({ what: 'Warmth' }), /^No plug-in on this track has a knob "Warmth"\. Nothing was drawn/);
  assert.match(await line({ what: 'Mix', curve: '9 20' }), /^Several plug-ins have a knob "Mix": Retro Synth, ChromaVerb\. Say which with plugin\. Nothing was drawn/);
  assert.match(await line({ what: 'Mix', plugin: 'ChromaVerb', curve: '9 0 ~ 13 0.5, 14 1, 15 20' }), /^"Mix" shows percent, "100 %" now, so write the % too: 0\.5 could be half a percent or 50 %\. Nothing was drawn/);
  assert.deepEqual([turned, drawn(), drawn('Mix', 'ChromaVerb')], [[], [], []]);
  assert.match(await line({ what: 'Mix', plugin: 'ChromaVerb', curve: '9 20' }), /^The knob "Mix" \("ChromaVerb"\) of track 2 "Bass" moves now/);
  assert.deepEqual([drawn('Mix'), drawn('Mix', 'ChromaVerb')], [[], [[9 - TICK, '100 %'], [9, '20 %']]]);
});

test('a plug-in can have a knob called Volume, and the track has a fader', async () => {
  const { line, drawn, logic } = await studio();
  assert.match(await line({ what: 'Volume', plugin: 'Retro Synth', curve: '9 20 %' }), /^The knob "Volume" \("Retro Synth"\) of track 2 "Bass" moves now/);
  assert.match(await line({ what: 'volume', curve: '9 -6' }), /^The volume of track 2 "Bass" moves now/);
  assert.deepEqual([drawn('Volume').at(-1), logic.automation.line(logic.tracks[1]!, 'Volume').at(-1)], [[9, '20 %'], { at: 8 * BAR, value: -6 }]);
});

test('two plug-ins of one name are told apart by their slot', async () => {
  const { line, logic, bass, told } = await studio();
  const gains = () => [2, 4].map((slot) => logic.automation.line(bass, `Compressor ${slot} > Gain`).map(({ at, value }) => [at / BAR + 1, decibels(value)]));
  assert.match(await line({ what: 'Gain', plugin: 'Compressor', curve: '9 5' }), /^Several plug-ins have a knob "Gain"/);
  assert.match(await line({ what: 'Gain', plugin: 'Compressor', slot: 4, curve: '9 5' }), /^The knob "Gain" \("Compressor", slot 4\) of track 2 "Bass" moves now, [^]*\n  lines: "Gain" \(slot 4\) in /);
  assert.deepEqual([gains(), told()[0]], [[[], [[9 - TICK, '10.0 dB'], [9, '5.0 dB']]], '"Gain" (slot 4)']);
  assert.match(await line({ what: 'Gain', slot: 2, curve: '9 -5' }), /^The knob "Gain" \("Compressor", slot 2\)/);
  assert.deepEqual(gains()[0], [[9 - TICK, '0.0 dB'], [9, '-5.0 dB']]);
});

test('how near is near enough depends on how far the line goes, but not for Hz', async () => {
  const { line } = await studio(({ tracks }) => { tracks[1]!.knobs!.find(({ slot }) => slot === 4)!.place = 151 / 301; }, 301); // no place shows 0.0 dB: 0.1 is the nearest
  assert.match(await line({ what: 'Gain', slot: 2, curve: '9 -12 ~ 13 0' }), /It stands at the nearest places it has: [^.]*-?0\.1 dB for 0 dB/);
  assert.match(await line({ what: 'Gain', slot: 4, curve: '9 0 ~ 13 0.5' }), /doesn't go to 0 dB\. The nearest it shows is "-?0\.1 dB"\. Nothing was drawn/);
  assert.match(await line({ what: 'Volume', slot: 2, curve: '9 -inf ~ 13 40' }), /^The knob "Volume" \("Compressor", slot 2\) doesn't go to 40 dB\. The nearest it shows is "20\.0 dB"/, 'from silence, the way has no length');
  const coarse = await studio(undefined, 20);
  assert.match(await coarse.line({ curve: '9 25 Hz ~ 13 20 kHz' }), /doesn't go to 25 Hz\. The nearest it shows is "28 Hz"\. Nothing was drawn/);
});

test('what someone else has turned meanwhile is theirs', async () => {
  const { line, drawn, now, bass } = await studio((logic) => {
    logic.wires.ui!.lane = async () => { logic.tracks[1]!.knobs![0]!.place = 0.9; return 'Volume'; };
  });
  assert.match(await line(), /^The track's automation should show "Cutoff", and shows "Volume"\. Nothing was drawn\. The knob "Cutoff" \("Retro Synth"\) is at 10 kHz, and was at 632 Hz before\.$/);
  assert.deepEqual([drawn(), now(), bass.knobs![0]!.place], [[], '10.0 kHz', 0.9]);
});

test('someone selects another track before a knob is turned', async () => {
  let asked = 0;
  const { line, drawn, turned } = await studio((logic, knobs) => {
    const { find } = knobs;
    knobs.find = async (...what) => { if (++asked === 3) logic.select(logic.tracks[0]!); return find(...what); };
  });
  assert.match(await line(), /^Track "Drums" is selected now, not "Bass"\. Nothing was drawn/);
  assert.deepEqual([drawn(), turned], [[], []]);
});

test('cancelled while a knob is turned', async () => {
  const { line, drawn, cancel, logic } = await studio((_, knobs) => { knobs.set = async ({ shows }) => { cancel.abort(); return { done: false, shows }; }; });
  assert.equal(await line(), 'Cancelled. Nothing was drawn.');
  assert.deepEqual([drawn(), logic.position], [[], 2 * BAR]);
});

test('no answer from the knob: where it stands is unknown', async () => {
  const { line, drawn } = await studio((_, knobs) => { knobs.set = async () => ({ done: false }); });
  assert.match(await line(), /^Logic didn't answer when the knob "Cutoff" \("Retro Synth"\) was turned to 640 Hz, so where it stands is unknown\. Nothing was drawn/);
  assert.deepEqual(drawn(), []);
});

test('a song can go on without a line that was not drawn, and hears of one that was half drawn', async () => {
  const curve = lineText({ knob: 'Cutoff', unit: 'Hz', points: [[0, 632], [4 * BAR, 900]] }, '4/4');
  const whole = await studio();
  assert.equal(await whole.failed(curve), undefined);
  assert.deepEqual(whole.drawn(), [[1, '632 Hz'], [5, '900 Hz']]);

  const stuck = await studio((_, knobs) => { knobs.set = async ({ shows }) => ({ done: false, shows }); });
  const error = await stuck.failed(curve);
  assert.match(error!.message, /^The knob "Cutoff" \("Retro Synth"\) didn't get to 900 Hz: it shows "632 Hz", as before\. Nothing was drawn\.$/);
  assert.deepEqual([error instanceof HalfALine, stuck.drawn(), stuck.now(), stuck.logic.position], [false, [], '632 Hz', 2 * BAR]);

  const refused = await studio((_, knobs) => { knobs.set = async () => { throw new Error('Knobs can be read here, but not turned yet'); }; });
  assert.equal((await refused.failed(curve))!.message, 'Knobs can be read here, but not turned yet. Nothing was drawn.');

  let turns = 0;
  const half = await studio((_, knobs) => { const { set } = knobs; knobs.set = async (...what) => (++turns > 3 ? { done: false } : set(...what)); });
  const some = await half.failed(curve);
  assert.match(some!.message, /1 of 2 points were asked for/);
  assert.deepEqual([some instanceof HalfALine, half.drawn().length], [true, 1]);

  const most = await studio();
  assert.equal(await most.failed(lineText({ knob: 'Cutoff', unit: 'Hz', points: Array.from({ length: 48 }, (_, i) => [BAR + i * 960, 500 + 300 * (i % 2)] as const) }, '4/4')), undefined, '48 places, and the one before them');
  assert.equal(most.drawn().length, 49);
});

test('points from elsewhere, in the words of this tool', () => {
  const text = lineText({ knob: 'Filter Cutoff', unit: 'Hz', points: [[0, 640], [6720, 640], [6721, 900.25], [13440, 900.25], [16001, 0.12345], [16002, -3]] }, '7/4');
  assert.equal(text, 'time 7/4\n1.1 640 Hz, 2.1.1.2 900.25 Hz ~ 3.1 900.25 Hz ~ 3.3.3.162 0.1235 Hz ~ 3.3.3.163 -3 Hz');
  const lines: [number, number][][] = [[[0, 5]], [[0, 1], [959, 1], [960, 7], [961, 7], [962, 2]], [[0, 3], [100, 9], [101, 9], [3839, 9], [3840, 1], [9000, 4]], [[0, 0], [1, 1], [2, 0]]];
  for (const points of lines) {
    const [stretch] = parseLine(ANY_KNOB, lineText({ knob: 'Mix', points }, '3/4')).stretches;
    const heightAt = (all: readonly (readonly [number, number])[], at: number) => {
      const next = all.findIndex(([place]) => place > at);
      if (next < 0) return all.at(-1)![1];
      const [[a, from], [b, to]] = [all[next - 1]!, all[next]!];
      return from + (to - from) * (at - a) / (b - a);
    };
    const drawn = marksOf(stretch!, () => NaN).map(({ at, value }) => [at, value] as const);
    for (const at of points.flatMap(([place]) => [place, place + 1, place + 50])) assert.equal(heightAt(drawn, at).toFixed(6), heightAt(points, at).toFixed(6), `${JSON.stringify(points)} at ${at}`);
  }
});

test('a lane on the track\'s own fader and pan, where no knob can be turned yet', async () => {
  const { failed, logic, bass, drawn } = await studio();
  const fader = lineText({ on: 'strip', knob: 'volume', unit: 'dB', points: [[0, -4.2], [8 * BAR, -10.2], [12 * BAR, -75.5]] }, '4/4');
  const pan = lineText({ on: 'strip', knob: 'pan', points: [[0, -12.4], [4 * BAR, 20.6]] }, '4/4');
  assert.deepEqual([fader, pan], ['time 4/4\n1.1 -4.2 dB ~ 9.1 -10.2 dB ~ 13.1 -∞ dB', 'time 4/4\n1.1 L12 ~ 5.1 R21']);
  const real = { knobs: undefined };
  assert.deepEqual([await failed(fader, 'volume', real), await failed(pan, 'pan', real)], [undefined, undefined]);
  const line = (lane: string) => logic.automation.line(bass, lane).map(({ at, value }) => [at / BAR + 1, value]);
  assert.deepEqual([line('Volume'), line('Pan')], [[[1, -4.2], [9, -10.2], [13, -Infinity]], [[1, -12], [5, 21]]]);
  assert.match((await failed(lineText({ knob: 'Cutoff', unit: 'Hz', points: [[0, 420]] }, '4/4'), 'Cutoff', real))!.message, /^Only volume and pan can move with this tool yet, not "Cutoff"\. Nothing was done/);
  assert.deepEqual(drawn(), []);
  assert.throws(() => lineText({ on: 'strip', knob: 'send', points: [[0, 1]] }, '4/4'), /On a track's strip volume and pan can move, not "send"/);
});

test('a plug-in\'s words and our numbers', () => {
  assert.deepEqual(['1.2 kHz', '-6,5 dB', '45%', '-∞ dB', '300 ms'].map((text) => read(text)?.value), [1200, -6.5, 45, -Infinity, 0.3]);
  for (const text of ['Square', '1/8', '2:1 Soft', '', '3 Hz ms', 'LP 24dB Lush']) assert.equal(read(text), undefined, text);
  assert.deepEqual(['1.0 ms sec', '1.8 kHz Hz', '12.0 ct cent', '-0.5 oct oct', '2 s sec'].map((text) => read(text)?.value), [0.001, 1800, 12, -0.5, 2]);
  assert.deepEqual(['1.0 ms sec', '16 Hz Hz', '3 Hz ms', 'LP 24dB Lush', '0.0 st'].map(once), ['1.0 ms', '16 Hz', '3 Hz ms', 'LP 24dB Lush', '0.0 st']);
  assert.deepEqual([likeThese('1.0 ms sec')(0.008), fits('8.0 ms sec', '8'), fits('8.0 ms sec', '8.0 ms'), fits('16 Hz Hz', '16 ms')], ['8 ms', false, true, false]);
  assert.deepEqual([likeThese('1.2 kHz')(900), likeThese('640 Hz')(1200.5), likeThese('45%')(7), likeThese('-6.0 dB')(-Infinity), likeThese('12')(3)], ['900 Hz', '1.2005 kHz', '7%', '-∞ dB', '3']);
  assert.deepEqual(['5 ms', '2.0 s', '1.5sec'].map((text) => [likeThese(text)(0.3), likeThese(text)(2)]), [['300 ms', '2 s'], ['300 ms', '2 s'], ['300ms', '2s']]);
  assert.deepEqual([['1.2 kHz', '1200 Hz'], ['1.2 kHz', '1.24 kHz'], ['1.2 kHz', '1.2'], ['2.0 s', '2'], ['0.0 ms', '0'], ['45 %', '45'], ['45 %', '46 %'], ['Square', 'square'], ['640 Hz', '640 %']].map(([shows, wish]) => fits(shows!, wish!)), [true, true, false, false, true, true, false, true, false]);
  assert.deepEqual([unclear('5 ms', '20'), unclear('Off', '20'), unclear('5 ms', '20 ms'), unclear('5 ms', '0'), unclear('-6.0 dB', '20')], ['"20" could be 20 ms or 20 s, so write the unit, too', undefined, undefined, undefined, undefined]);
  const scale = knobScale('Attack', '12 ms');
  assert.deepEqual(['12 ms', '0.5 s', '0'].map((text) => scale.read(text)), [0.012, 0.5, 0]);
  assert.throws(() => scale.read('30'), /^Error: "30" could be 30 ms or 30 s, so write the unit, too$/);
  assert.equal(parseLine(scale, '9 | 12 ms ~ 0.5 s _ |').stretches[0]!.points.length, 3);
  assert.equal(scale.say(0.5), '500 ms');
});

test('an agent puts an instrument in and draws a line for its knob, where knobs can be turned', async () => {
  for (const turns of [true, false]) {
    const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', { name: 'Pad', instrument: null }] }, undefined, ({ slots }) => { if (!turns) Object.assign(slots, { turn: undefined }); });
    assert.match(await ask('logic_sound', { track: 2, name: 'Pad', sound: 'AU Instruments > Sauers > Patina Test' }), /Patina Test/);
    const said = await ask('logic_automate', { name: 'Pad', what: 'Filter Cutoff', curve: '1 420 Hz ~ 3 2 kHz' }), line = logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff');
    if (turns) {
      assert.match(said, /^The knob "Filter Cutoff" \("Patina Test"\) of track 2 "Pad" moves now, .*: 1\.1 420 Hz ~ 3\.1 2 kHz, .* Before, it was 9 kHz there\./);
      assert.deepEqual(line.map(({ at, value }) => [at, logic.tracks[1]!.knobs![0]!.shows(value)]), [[0, '420 Hz'], [2 * BAR, '2.0 kHz']]);
    } else {
      assert.equal(said, 'Only volume and pan can move with this tool yet, not "Filter Cutoff". Nothing was done.');
      assert.deepEqual(line, []);
    }
    await hangUp();
  }
});

/** A pad with a synth, and how often the synth's window opens. `where` says which steps Logic refuses while it is open. */
async function pad(where: { menu?: true; playhead?: true } = {}) {
  const logged: string[] = [];
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', { name: 'Pad', instrument: null }] }, undefined, undefined, { log: (line) => { logged.push(line); } });
  await ask('logic_sound', { track: 2, name: 'Pad', sound: 'AU Instruments > Sauers > Patina Test' });
  const ui = logic.wires.ui!, { menu, playhead } = ui, look = ui.strip!.knobs!.bind(ui.strip), count = { opened: 0, refused: 0 };
  ui.strip!.knobs = (...what) => { count.opened++; return look(...what); };
  const refuse = () => { count.refused++; throw new Error("It is greyed out while a plug-in's window is open. Nothing was pressed."); };
  if (where.menu) ui.menu = async (...what) => (logic.slots.window ? refuse() : menu(...what));
  if (where.playhead) ui.playhead = async (...what) => (logic.slots.window ? refuse() : playhead!(...what));
  const line = () => logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff').map(({ at, value }) => [at / BAR + 1, logic.tracks[1]!.knobs![0]!.shows(value)]);
  return { logic, ui, ask, hangUp, count, line, logged, draw: (curve: string, more: object = {}) => ask('logic_automate', { name: 'Pad', what: 'Filter Cutoff', curve, ...more }) };
}
const FOUR = '1 420 Hz ~ 2 2 kHz ~ 3 420 Hz ~ 4 2 kHz', DRAWN = [[1, '420 Hz'], [2, '2.0 kHz'], [3, '420 Hz'], [4, '2.0 kHz']];

test("the plug-in's window opens once for a whole line", async () => {
  const { logic, count, line, logged, draw, hangUp } = await pad();
  assert.match(await draw(FOUR), /^The knob "Filter Cutoff" .* moves now/);
  assert.deepEqual([line(), logic.slots.window, count.opened], [DRAWN, undefined, 1]);
  assert.match(logged.join('\n'), /^a line: \d+ places looked at in \d+\.\d s; 4 points drawn in \d+\.\d s; 7 places checked in \d+\.\d s$/);
  assert.match(await draw('9 420 Hz ~ 10 1 kHz'), /moves now/);
  assert.deepEqual([logic.slots.window, count.opened], [undefined, 2]);
  await hangUp();
});

test('a line is told in the same words wherever the playhead stands, although its knob shows another unit there', async () => {
  const { logic, draw, hangUp } = await pad(), said: string[] = [], shown: string[] = [];
  await draw(FOUR);
  for (const bar of [1, 4]) {
    logic.locate((bar - 1) * BAR);
    await logic.clock.pass(1000);
    const [knob] = logic.tracks[1]!.knobs!;
    shown.push(knob!.shows(knob!.place));
    said.push(await draw('1 420 Hz ~ 4 900 Hz', { keep: true }));
  }
  assert.deepEqual(shown, ['420 Hz', '2.0 kHz']);
  assert.match(said[0]!, /moves already where you want to draw: 420 Hz at 1\.1, /);
  assert.equal(said[1], said[0]);
  await hangUp();
});

test('a number without a unit is refused wherever the playhead stands, and nothing moves', async () => {
  const { logic, draw, line, hangUp } = await pad();
  await draw(FOUR);
  const [knob] = logic.tracks[1]!.knobs!, moves = logic.slots.moves.length;
  for (const [bar, shows] of [[1, '420 Hz'], [4, '2.0 kHz']] as const) {
    logic.locate((bar - 1) * BAR);
    await logic.clock.pass(1000);
    assert.equal(await draw('9 20 ~ 10 900 Hz'), '"20" could be 20 Hz or 20 kHz, so write the unit, too. Nothing was drawn.');
    assert.deepEqual([knob!.shows(knob!.place), logic.slots.moves.length, line()], [shows, moves, DRAWN]);
  }
  await hangUp();
});

test('a knob may follow its line late, and an old point is seen all the same', async () => {
  const { logic, ui, line, draw, hangUp } = await pad();
  await draw('1 420 Hz ~ 3 420 Hz, 4 2 kHz');
  const old = line(), { playhead } = ui, still = ui.strip!.still!.bind(ui.strip);
  let jumped = -Infinity, last: Awaited<ReturnType<typeof still>> | undefined;
  ui.playhead = (...what) => { jumped = logic.clock.now(); return playhead!(...what); };
  ui.strip!.still = async (...what) => {
    const now = await still(...what);
    return last = last && logic.clock.now() - jumped < 1000 ? last : now;
  };
  assert.match(await draw('1 420 Hz ~ 4 900 Hz', { keep: true }), /moves already where you want to draw: 420 Hz at 1\.1, 2 kHz at 4\.1\. .* Nothing was drawn/);
  assert.deepEqual(line(), old);
  await hangUp();
});

test("where Logic refuses a step while a plug-in's window is open, that one makes room for it", async () => {
  for (const where of [{ menu: true }, { playhead: true }] as const) {
    const { logic, count, line, logged, draw, hangUp } = await pad(where);
    assert.match(await draw(FOUR), /^The knob "Filter Cutoff" .* moves now/);
    assert.match(logged.join('\n'), 'menu' in where ? /; only with the plug-in's window closed: point$/ : /; only with the plug-in's window closed: playhead$/);
    assert.deepEqual([line(), logic.slots.window, count.refused], [DRAWN, undefined, 1], 'asked once, and remembered');
    await hangUp();
  }
});

test("the person closes the plug-in's window in the middle of a line", async () => {
  const { logic, ui, count, line, logged, draw, hangUp } = await pad(), { menu } = ui;
  ui.menu = async (path, seen) => { if (line().length === 1) logic.slots.window = undefined; return menu(path, seen); };
  assert.match(await draw(FOUR), /window isn't open any more\. 2 of 4 points were asked for, .*Edit > Undo in Logic takes them back/);
  assert.deepEqual([line().length, logic.slots.window, count.opened], [2, undefined, 1]);
  assert.match(logged.join('\n'), /; 2 points drawn, then it stopped in \d+\.\d s$/);
  await hangUp();
});

test('somebody begins to play after the playhead has jumped, and nothing is moved any more', async () => {
  for (const [what, curve] of [['Filter Cutoff', FOUR], ['volume', '1 -20 ~ 2 -10 ~ 3 -20 ~ 4 -10'], ['pan', '1 L30 ~ 2 R30 ~ 3 L30 ~ 4 R30']] as const) {
    const { logic, ui, ask, line, hangUp } = await pad(), { menu, playhead } = ui, moved: number[] = [];
    const moves = () => (what === 'Filter Cutoff' ? logic.slots.moves.length : moved.length);
    logic.gremlin = ([status = 0], to) => { if (to === 'logic' && (status === 0xb0 || (status >= 0xe0 && status <= 0xe8))) moved.push(status); return 'arrives'; }; // a knob or a fader of the desk
    let drawn = 0, then: number | undefined;
    ui.menu = async (...asked) => { drawn++; return menu(...asked); };
    ui.playhead = async (...to) => {
      const took = await playhead!(...to);
      if (drawn === 2 && then === undefined) {
        then = moves();
        logic.clock.after(400, () => logic.play()); // it has arrived, and is given a moment more
      }
      return took;
    };
    assert.match(await ask('logic_automate', { name: 'Pad', what, curve }), /^The person is playing; wait until they have stopped, and don't stop it for this\. 2 of 4 points were asked for, up to 2\.1, /, what);
    assert.ok(then! > 0, what);
    assert.deepEqual([moves(), drawn], [then, 2], what);
    if (what === 'Filter Cutoff') assert.equal(line().length, 2);
    await logic.clock.finish(hangUp());
  }
});

test('somebody begins to play while a knob is on its way, before anything is drawn', async () => {
  const { logic, ui, line, draw, hangUp } = await pad(), turn = ui.strip!.turn!.bind(ui.strip);
  let stands = '', turns = 0;
  ui.strip!.turn = async (...what) => {
    const now = await turn(...what);
    if (++turns !== 2) return now;
    logic.play();
    await new Promise<void>((resolve) => logic.clock.after(500, resolve));
    stands = now.knob!.shows!;
    return now;
  };
  const said = await draw(FOUR);
  assert.match(said, /^The person is playing; wait until they have stopped, and don't stop it for this\. The knob "Filter Cutoff" \("Patina Test"\) was on its way to 420 Hz then, and stands at "[^"]+"\. Nothing was drawn\. .*The knob "Filter Cutoff" \("Patina Test"\) may not be back at 9 kHz\./);
  assert.ok(said.includes(`stands at "${stands}"`), stands);
  assert.deepEqual([turns, line(), logic.slots.window], [2, [], undefined]);
  await logic.clock.finish(hangUp());
});

test("Retro Synth's volume goes in the whole steps it has, and nothing else moves with it", async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: [{ name: 'Lead', instrument: null, effects: ['Comp'] }] });
  logic.slots.knobsOf.Comp = { missing: 0, knobs: [{ name: 'Output Volume', kind: 'Slider', value: 10, shows: '10', low: 0, high: 84 }] };
  await ask('logic_sound', { track: 1, name: 'Lead', sound: 'Synthesizer > Retro Synth' });
  const line = { name: 'Lead', what: 'Output Volume', curve: '1 -37.5 dB ~ 3 -11 dB' };
  assert.match(await ask('logic_automate', line), /^Several plug-ins have a knob called "Output Volume": "RetroSyn", "Comp"\. Nothing was drawn/);
  assert.match(await ask('logic_automate', { ...line, plugin: 'RetroSyn' }), /^The knob "Output Volume" \("RetroSyn"\) of track 1 "Lead" moves now, .*: 1\.1 -38 dB ~ 3\.1 -11 dB, .* It stands at the nearest places it has: -38 dB for -37\.5 dB\. .* Before, it was -6\.5 dB there\.[^]*\n  lines: "Output Volume" in bars 1-3, -38 dB to -11 dB\n/);
  assert.match(await ask('logic_automate', { ...line, plugin: 'RetroSyn', curve: '9 -20 dB ~ 11 40 dB' }), /^The knob "Output Volume" \("RetroSyn"\) didn't get to 40 dB: it shows "-20\.0 dB", as before\. Nothing was drawn/);
  const lead = logic.tracks[0]!, volume = lead.knobs!.find(({ name }) => name === 'Output Volume')!;
  assert.deepEqual(logic.automation.line(lead, 'RetroSyn > Output Volume').map(({ at, value }) => [at, volume.shows(value)]), [[0, '-38.0 dB'], [2 * BAR, '-11.0 dB']]);
  // Halves are looks between two steps, for -37.5 dB. It comes to rest on whole ones.
  const rests = volume.place * 84; // 23 / 84 * 84 isn't quite 23
  assert.ok(logic.slots.moves.every((to) => Number.isInteger(Number(to) * 2)) && Math.abs(rests - Math.round(rests)) < 1e-9, `${rests}: ${logic.slots.moves}`);
  const said = await ask('logic_plugin', { track: 1, name: 'Lead', plugin: 'RetroSyn' });
  assert.match(said, /"Oscillator 1 Shape \(knob 1\)": 0\.000 \(0 % of its range\)\n"Oscillator 1 Shape \(knob 2\)": 0\.400 \(40 % of its range\)\n/);
  assert.match(await ask('logic_plugin', { track: 1, name: 'Lead', plugin: 'Comp' }), /"Output Volume": 10 \(12 % of its range\)$/m);
  await hangUp();
});

test("a knob's line is drawn anew with one window, and its old corners lie on the new way", async () => {
  const { count, line, draw, hangUp } = await pad();
  await draw(FOUR);
  const said = await draw('1 420 Hz ~ 4 3.36 kHz');
  assert.match(said, /Before, the line there was: 1\.1 420 Hz ~ 2\.1 2 kHz ~ 3\.1 420 Hz ~ 4\.1 2 kHz, and stays there to the end of the song\. To have it back, draw that again\./);
  assert.doesNotMatch(said, /nearest places/, 'nobody has asked for the values between');
  assert.deepEqual([line(), count.opened], [[[1, '420 Hz'], [2, '840 Hz'], [3, '1.7 kHz'], [4, '3.4 kHz']], 2]);
  await hangUp();
});

test('of a new point for an old corner nobody hears which place is nearest', async () => {
  const { line, drawn } = await studio(undefined, 1000);
  await line({ curve: '9 100 Hz ~ 11 640 Hz ~ 13 100 Hz' });
  const said = await line({ curve: '9 100 Hz ~ 13 640 Hz' });
  assert.deepEqual(drawn().filter(([bar]) => bar === 11), [[11, '252 Hz']], 'halfway in pitch, that is 253 Hz');
  assert.doesNotMatch(said, /252/);
});

test('a straight line goes evenly in the lane, not in numbers', () => {
  const between = (what: 'volume' | 'pan') => onTheStrip(what, undefined as never, undefined as never).between;
  assert.deepEqual([between('pan')(-30, 31, 0.5), between('volume')(-12, -12, 0.3), between('volume')(-Infinity, -Infinity, 0.5)], [1, -12, -Infinity]);
  const half = between('volume')(-20, 0, 0.5);
  assert.ok(half > -9.5 && half < -8.5, `${half} dB: higher than halfway in dB`);
  assert.equal(between('volume')(-9, 0, 0.5), -5.2, 'halfway between the faders 8178 and 12443, where the scale is measured');
  assert.equal(between('volume')(0, -Infinity, 0.999), -Infinity);
});
