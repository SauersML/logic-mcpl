/** What an agent gets to know about how a mix sounds, section by section. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ranges, courseText, stretchesOf } from '../src/course.js';
import type { Course } from '../src/course.js';

const BAR = 3840;
const FOUR = [{ at: 0, time: '4/4' }];
const FLAT = { tempos: [{ at: 0, bpm: 120 }], times: FOUR };

/** Samples of a file, channel after channel, through the meter: how many dB each range lies below all of them. */
function ranges(sound: (seconds: number, channel: number) => number, { seconds = 1, rate = 48_000, channels = 2 } = {}): number[] {
  const meter = new Ranges(channels, rate);
  for (let i = 0; i < seconds * rate * channels; i++) meter.add(sound(Math.floor(i / channels) / rate, i % channels));
  const sums = meter.each.reduce((all, powers) => all.map((sum, i) => sum + powers[i]!), [0, 0, 0, 0, 0, 0]);
  const whole = sums.reduce((a, b) => a + b);
  return sums.map((sum) => 10 * Math.log10(sum / whole));
}
const tone = (hertz: number, height = 1) => (t: number) => height * Math.sin(2 * Math.PI * hertz * t);
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} should be ${b}`);

test('each tone is in its own range, at any sample rate, in mono and on one side alone', () => {
  for (const [i, hertz] of [40, 110, 300, 1000, 4000, 9000].entries()) {
    for (const [rate, channels, side] of [[44_100, 2, undefined], [48_000, 1, undefined], [96_000, 2, 1]] as const) {
      const all = ranges((t, channel) => (side === undefined || side === channel ? tone(hertz)(t) : 0), { rate, channels });
      near(all[i]!, 0, 0.1, `${hertz} Hz at ${rate}`);
      for (const [k, db] of all.entries()) if (k !== i) assert.ok(db < -20, `${hertz} Hz at ${rate} is ${db} dB in range ${k}`);
    }
  }
  const [, bass, , mids] = ranges((t) => tone(110)(t) + tone(1000, 0.5)(t));
  near(mids! - bass!, -6.02, 0.1, 'half as high');
});

test('a short hit counts the same wherever it falls', () => {
  const highs = [0.5, 0.51, 0.523, 0.55, 0.571, 0.6].map((at) => ranges((t) => tone(110, 0.1)(t) + (t >= at && t < at + 0.01 ? tone(9000)(t) : 0))[5]!);
  for (const db of highs) near(db, highs[0]!, 0.2, highs.join());
});

test('the song is cut at its markers, wherever its tempo and its time go', () => {
  const line = {
    tempos: [{ at: 0, bpm: 120 }, { at: 4 * BAR, bpm: 60 }],
    times: [...FOUR, { at: 6 * BAR, time: '3/4' }],
    markers: [{ at: 0, name: 'Intro' }, { at: 4 * BAR, name: 'Verse' }, { at: 6 * BAR }, { at: 6 * BAR + 2 * 2880 + 960, name: 'Stop' }, { at: 20 * BAR, name: 'Later' }],
  };
  assert.deepEqual(stretchesOf(line, 0, 6 * BAR + 3 * 2880), [
    { called: 'bars 1-4 "Intro"', from: 0, to: 8 },
    { called: 'bars 5-6 "Verse"', from: 8, to: 16 },
    { called: 'from 7 to 9 2', from: 16, to: 23 },
    { called: 'from 9 2 to 10 "Stop"', from: 23, to: 25 },
  ]);
  // A bounce that begins with the pickup, and one that begins in the middle.
  assert.deepEqual(stretchesOf({ ...FLAT, markers: [{ at: 0, name: 'Intro' }] }, -BAR, BAR), [{ called: 'bar 0', from: 0, to: 2 }, { called: 'bar 1 "Intro"', from: 2, to: 4 }]);
  assert.deepEqual(stretchesOf(line, 4 * BAR, 6 * BAR), [{ called: 'bars 5-6', from: 0, to: 8 }]);
});

test('without markers it is told every eight bars, and a long one in fewer, longer steps', () => {
  const called = (bars: number, from = 0) => stretchesOf(FLAT, from * BAR, bars * BAR)!.map((one) => one.called);
  assert.deepEqual(called(20), ['bars 1-8', 'bars 9-16', 'bars 17-20']);
  assert.deepEqual(called(20, 4), ['bars 5-12', 'bars 13-20']);
  assert.deepEqual([called(128).length, called(129).slice(0, 2), called(129).at(-1)], [16, ['bars 1-16', 'bars 17-32'], 'bar 129']);
  const notes = Array.from({ length: 50 }, (_, i) => ({ at: i * 960 * 2, name: `word ${i}` }));
  assert.equal(stretchesOf({ ...FLAT, markers: notes }, 0, 25 * BAR)![0]!.called, 'bars 1-8', 'so many are no sections');
  assert.equal(stretchesOf({ times: FOUR }, 0, BAR), undefined);
  assert.equal(stretchesOf({ tempos: FLAT.tempos }, 0, BAR), undefined);
});

test('each section gets its loudness and its balance in one line', () => {
  const tenths = (count: number, power: number, ranges: number[]): Course => ({ heard: Array(count).fill(power), ranges: Array(count).fill(ranges) });
  const [verse, chorus, end] = [tenths(80, 0.01, [0, 5, 5, 0, 0, 0]), tenths(80, 0.04, [0, 10, 0, 80, 9.9, 0.1]), tenths(20, 0, [0, 0, 0, 0, 0, 0])];
  const course = { heard: [verse, chorus, end].flatMap((one) => one.heard), ranges: [verse, chorus, end].flatMap((one) => one.ranges) };
  const text = courseText(course, [{ called: 'bars 1-4 "Verse"', from: 0, to: 8 }, { called: 'bars 5-8 "Chorus"', from: 8, to: 16 }, { called: 'bar 9', from: 16, to: 18 }]);
  assert.equal(text, [
    'Loudness, and how many dB each range of tones is below all of them together (under 60 Hz, 60-200, 200-500, 500-2000, 2000-6000, over 6000 Hz):',
    'all of it: -16.7 LUFS; nothing, -9, -13, -1, -10, -30',
    'bars 1-4 "Verse": -20.7 LUFS; nothing, -3, -3, nothing, nothing, nothing',
    'bars 5-8 "Chorus": -14.7 LUFS; nothing, -10, nothing, -1, -10, -30',
    'bar 9: silent',
  ].join('\n'));
  assert.equal(courseText(end), undefined);
  assert.equal(courseText(tenths(3, 0.01, [1, 1, 1, 1, 1, 1]))!.split('\n')[1], 'all of it: too short or too quiet for LUFS; -8, -8, -8, -8, -8, -8');
  assert.equal(courseText(course, [{ called: 'bars 1-9', from: 0, to: 18 }])!.split('\n').length, 2, 'one section is all of it');
});
