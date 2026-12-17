/** How a wish finds its place on a knob. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fulfil, type Fulfilled, type Stand } from '../src/wishes.js';

type Words = (place: number) => string;
const hertz: Words = (place) => { const hz = 20 * 1000 ** place; return hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(2)} kHz`; };
const row = (...words: string[]): Words => (place) => words[Math.min(words.length - 1, Math.floor(place * words.length))]!;

/** A knob with so many steps, and every place it was turned to. `told`: the steps it seems to have, or none. */
function knob(shows: Words, place: number, steps = 1000, told: number | undefined = steps) {
  const turns: number[] = [], stand = (at: number): Stand => ({ place: at, shows: shows(at) });
  return { turns, wish: (wish: string, turn?: (at: number, turns: number[]) => Stand | undefined, cancelled?: AbortSignal, halt?: () => string | undefined): Promise<Fulfilled<Stand>> => fulfil({
    now: stand(place), ...told && { step: 1 / told },
    async turn(there) {
      const at = Math.round(there * steps) / steps;
      turns.push(at);
      return turn ? turn(at, turns) : stand(at);
    },
    halt,
  }, wish, cancelled) };
}

test('a wish is found from the words alone, from where the knob stands and never over the ends', async () => {
  const level: Words = (place) => (place ? `${(40 * Math.log10(place) + 6).toFixed(1)} dB` : '-∞ dB');
  const wishes: [Words, from: number, wish: string, shows: string][] = [
    [hertz, 0.5, '1.2 kHz', '1.20 kHz'], [hertz, 0.5, '80 Hz', '80 Hz'], [hertz, 0.5, '1200 Hz', '1.20 kHz'], [level, 0.7, '-12 dB', '-12.0 dB'], [level, 0.7, '-3', '-3.0 dB'],
    [(place) => (place * 1000 / 500).toFixed(3), 0.121, '0.484', '0.484'], [(place) => `${((1 - place) * 200).toFixed(1)} ms`, 0.3, '25 ms', '25.0 ms'],
    [(place) => (place < 0.004 ? 'Off' : `${Math.round(place * 100)} ms`), 0, '40 ms', '40 ms'], [(place) => (place < 0.004 ? 'Off' : `${Math.round(place * 100)} ms`), 0.4, 'off', 'Off'],
    [(place) => `${(place < 0.6 ? 7 : 8)} dB`, 0.55, '8 dB', '8 dB'], [(place) => `${(place > 0.2 ? 7 : 6)} dB`, 0.4, '6 dB', '6 dB'], // no change at all in the direction that it tries first
    [row('1/4', '1/8', '1/16', '1/32'), 0, '1/16', '1/16'], [hertz, 0.5, '30 % of its range', '159 Hz'],
  ];
  for (const [words, from, wish, shows] of wishes) {
    const { turns, wish: to } = knob(words, from), { done, after } = await to(wish);
    assert.deepEqual([done, after?.shows], [true, shows], wish);
    if (words === level) assert.ok(Math.max(...turns) < 0.98, `${wish}: the volume went up to ${Math.max(...turns)}`);
    assert.ok(turns.length <= 12, `${wish} took ${turns.length} turns`);
  }
  const still = knob(hertz, 0.5);
  assert.equal((await still.wish('632 Hz')).done, true);
  assert.deepEqual(still.turns, []);
});

test('a unit that Logic writes twice is still a number, and is found on the way there, not by looking everywhere', async () => {
  const time: Words = (place) => { const ms = 0.1 * 100000 ** place; return ms < 10 ? `${ms.toFixed(1)} ms sec` : ms < 1000 ? `${Math.round(ms)} ms sec` : `${(ms / 1000).toFixed(1)} s sec`; };
  const twice: Words = (place) => `${hertz(place)} Hz`, cents: Words = (place) => `${(place * 100).toFixed(1)} ct cent`;
  const wishes: [Words, from: number, wish: string, shows: string][] = [
    [time, 0, '8.0 ms', '8.0 ms sec'], [time, 0.2, '300 ms', '300 ms sec'], [time, 0.5, '35 ms', '35 ms sec'], [time, 0.7, '1.2 s', '1.2 s sec'],
    [twice, 0.5, '900 Hz', '900 Hz Hz'], [twice, 0.5, '1.2 kHz', '1.20 kHz Hz'], [cents, 0, '12 ct', '12.0 ct cent'], [cents, 0, '12.0 ct cent', '12.0 ct cent'],
  ];
  for (const [words, from, wish, shows] of wishes) {
    const { turns, wish: to } = knob(words, from, 10_000, 0), { done, after } = await to(wish);
    assert.deepEqual([done, after?.shows], [true, shows], wish);
    assert.ok(turns.length <= 25, `${wish} took ${turns.length} turns`);
    assert.ok(Math.max(...turns) < 0.98, `${wish}: it went up to ${Math.max(...turns)}`);
  }
});

test('Output Volume as it was measured, with its 84 steps', async () => {
  const known = [[0, -96], [23, -38], [38, -11], [47, -6.5], [84, 12]] as const;
  const volume: Words = (place) => {
    const at = Math.round(place * 84), i = Math.max(1, known.findIndex(([one]) => one >= at)), [from, low] = known[i - 1]!, [until, high] = known[i]!;
    return `${(low + ((at - from) / (until - from)) * (high - low)).toFixed(1)} dB`;
  };
  const down = knob(volume, 47 / 84, 84);
  assert.deepEqual((await down.wish('-11 dB')).after, { place: 38 / 84, shows: '-11.0 dB' });
  const near = await knob(volume, 47 / 84, 84).wish('-12 dB'); // there is -11.0 and -12.8
  assert.deepEqual([near.done, near.back, near.after?.shows], [false, undefined, '-12.8 dB']);
});

test('a knob without steps, wherever it stands, and one whose steps nobody knew', async () => {
  const cents: Words = (place) => `${(place * 16384).toFixed(3)} ct`;
  for (const from of [5000, 5000.1, 5000.4, 5000.5, 5000.9]) for (const wish of [-2.2, -1.2, -0.8, 0.7, 1.2]) {
    const { turns, wish: to } = knob(cents, from / 16384, 2 ** 40, 0);
    assert.equal((await to(`${(from + wish).toFixed(3)} ct`)).done, true, `${wish} from ${from}`);
    assert.ok(turns.length <= 30, `${wish} from ${from} took ${turns.length} turns`);
  }
  const pitch: Words = (place) => `${(place * 48 - 24).toFixed(1)} st`; // from -24 to 24, and it stands at 0: that looks like 48 whole steps
  assert.equal((await knob(pitch, 0.5, 2 ** 40, 48).wish('3.4 st')).after?.shows, '3.4 st');
  const hidden = knob((place) => `${Math.round(place * 20) * 3} dB`, 0.33, 20, 0), { done, after, back } = await hidden.wish('26 dB');
  assert.deepEqual([done, after?.shows, back], [false, '27 dB', undefined]);
  assert.ok(hidden.turns.length <= 20, `${hidden.turns.length} turns until it was clear that there is nothing between 24 and 27 dB`);
});

test('what a knob does not have', async () => {
  const far = await knob(hertz, 0.5).wish('40 kHz');
  assert.deepEqual([far.done, far.back, far.after?.shows], [false, true, '632 Hz']);
  const word = await knob(row('Saw', 'Square', 'Noise'), 0).wish('Triangle');
  assert.deepEqual([word.done, word.back, word.after?.shows, word.saw], [false, true, 'Saw', ['Saw', 'Square', 'Noise']]);
  const unit = knob(hertz, 0.5);
  await assert.rejects(unit.wish('-6 dB'), /It shows "632 Hz", and "-6 dB" has another unit\. Nothing was turned/);
  assert.deepEqual(unit.turns, []);
});

test('a number that could have two units is refused, and after a word the knob goes back first', async () => {
  const time: Words = (place) => (place < 0.004 ? 'Off' : `${Math.round(place * 100)} ms`), free = row('1/4', '1/8', '50 ms', '80 ms'), wide: Words = (place) => (place < 0.5 ? 'Off' : `${place.toFixed(1)} s`);
  for (const [words, from, wish, why] of [[hertz, 0.5, '20', '"20" could be 20 Hz or 20 kHz'], [hertz, 0.5, '632', '"632" could be 632 Hz or 632 kHz'], [time, 0.4, '40', '"40" could be 40 ms or 40 s']] as const) {
    const one = knob(words, from);
    await assert.rejects(one.wish(wish), { message: `${why}, so write the unit, too. Nothing was turned.` });
    assert.deepEqual(one.turns, []);
  }
  for (const [words, wish] of [[time, '40'], [free, '80'], [wide, '1']] as const) {
    const one = knob(words, 0), { done, back, after, unclear } = await one.wish(wish);
    assert.deepEqual([done, back, after?.shows, unclear], [false, true, words(0), `"${wish}" could be ${wish} ms or ${wish} s, so write the unit, too`]);
    assert.deepEqual([one.turns.at(-1), one.turns.length <= 4], [0, true], `${one.turns}`);
  }
  assert.equal((await knob((place) => `${Math.round(place * 100)} ms`, 0.4).wish('0')).after?.shows, '0 ms', 'that is the same in both');
});

test('if Logic falls silent on the way, the wish is unknown; before the first move, nothing has happened', async () => {
  const silent = await knob(hertz, 0.5).wish('4 kHz', (at, turns) => (turns.length < 3 ? { place: at, shows: hertz(at) } : undefined));
  assert.deepEqual([silent.done, silent.unknown, silent.after], [false, true, undefined]);
  const shut = await knob(hertz, 0.5).wish('4 kHz', (at, turns) => { if (turns.length === 3) throw new Error('shut'); return { place: at, shows: hertz(at) }; });
  assert.equal(shut.unknown, true);
  await assert.rejects(knob(hertz, 0.5).wish('4 kHz', () => { throw new Error('The window is shut'); }), /window is shut/);
});

test('once it may not be moved any more, it stays where it is, also if the call is cancelled then', async () => {
  for (const wish of ['4 kHz', '40 kHz', '30 % of its range']) for (const most of [0, 1, 3]) {
    const one = knob(hertz, 0.5), stop = new AbortController();
    const asked = one.wish(wish, undefined, stop.signal, () => { if (one.turns.length < most) return undefined; stop.abort(); return 'Logic is playing'; });
    if (!most) await assert.rejects(asked, /^Error: Logic is playing$/);
    else if (wish.includes('%')) assert.equal((await asked).done, true, 'one turn is all it needs');
    else {
      const { done, halted, unknown, back, after } = await asked;
      assert.deepEqual([done, halted, unknown, back, after], [false, 'Logic is playing', undefined, undefined, { place: one.turns.at(-1), shows: hertz(one.turns.at(-1)!) }]);
    }
    assert.ok(one.turns.length <= most, `${wish}: ${one.turns.length} turns`);
  }
});

test('cancelled on the way, the knob goes back', async () => {
  const stop = new AbortController(), { wish } = knob(hertz, 0.5);
  const { back, after } = await wish('4 kHz', (at, turns) => { if (turns.length === 2) stop.abort(); return { place: at, shows: hertz(at) }; }, stop.signal);
  assert.deepEqual([back, after?.shows], [true, '632 Hz']);
});
