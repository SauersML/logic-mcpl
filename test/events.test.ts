import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gather } from '../src/events.js';
import type { News } from '../src/events.js';
import type { Track, Transport } from '../src/logic.js';
import { State } from '../src/state.js';

/** A studio at rest, with a clock that is moved by hand. */
function studio() {
  const timers = new Set<{ at: number; run: () => void }>();
  let ms = 0;
  const clock = {
    now: () => ms,
    after(wait: number, run: () => void) {
      const timer = { at: ms + wait, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  };
  const state = new State(clock);
  const news: News[] = [];
  gather(state, clock, (item) => news.push(item));
  const track = (number: number, facts: Partial<Track>, ours = false) => state.heard('surface', { track: { number, ...facts } }, { ours });
  /** As the desk does it: no position while it moves. */
  const transport = (now: Transport['state'], position?: string, ours = false) =>
    state.heard('surface', { transport: { state: now, position } }, { ours });
  const pass = (seconds: number) => {
    const until = ms + seconds * 1000;
    for (;;) {
      const next = [...timers].filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.delete(next);
      ms = next.at;
      next.run();
    }
    ms = until;
  };
  /** What was told since the last time this was asked. */
  const told = () => news.splice(0).map((item) => item.text);
  state.heard('window', { song: { project: 'Night Bus', tempo: 120 } });
  track(1, { name: 'Kick', volumeDb: 0, pan: 0, mute: false, armed: false, selected: true });
  track(3, { name: 'Vocals', volumeDb: -6, pan: 0, mute: false, armed: false, selected: false });
  transport('stopped', '9 1 1 1');
  return { state, news, track, transport, pass, told };
}

test('a run of edits is one event with the net result', () => {
  const { state, news, track, pass, told } = studio();
  for (const db of [-5, -4, -3.1]) { track(3, { volumeDb: db }); pass(1); }
  track(3, { mute: true });
  track(1, { pan: -20, mute: true });
  track(1, { mute: false });
  state.heard('window', { song: { tempo: 124 } });
  pass(9.9);
  assert.deepEqual(told(), []);
  pass(0.1);
  assert.deepEqual(news.map(({ tags, level }) => [tags, level]), [[['logic:edit'], 'companion']]);
  assert.deepEqual(told(), ['Song: tempo 120 bpm → 124 bpm\nTrack 1 "Kick": pan C → L20\nTrack 3 "Vocals": fader -6.0 dB → -3.1 dB, muted']);

  track(3, { volumeDb: -9 });
  track(3, { volumeDb: -3.12 });
  pass(60);
  assert.deepEqual(told(), [], 'back where it was');
});

test('somebody who never rests is heard after a minute', () => {
  const { track, pass, told } = studio();
  for (let second = 1; second <= 62; second++) { track(3, { pan: second }); pass(1); }
  assert.deepEqual(told(), ['Track 3 "Vocals": pan C → R60']);
});

test('what we did ourselves is not told, and clears what waited there', () => {
  const { track, transport, pass, told } = studio();
  track(3, { mute: true });
  track(3, { mute: false }, true);
  track(1, { volumeDb: -2 }, true);
  transport('playing', undefined, true);
  pass(5);
  transport('stopped', '11 1 1 1', true);
  pass(60);
  assert.deepEqual(told(), []);
});

test('a take is not disturbed, and what waited comes just before its end', () => {
  const { news, track, transport, pass, told } = studio();
  track(3, { armed: true });
  pass(10);
  told();
  transport('recording');
  pass(1);
  assert.deepEqual(told(), ['Recording started at bar 9 on 3 "Vocals".']);
  track(1, { mute: true });
  pass(120);
  assert.deepEqual(told(), []);

  transport('playing'); // the lights go out one by one
  transport(undefined);
  transport('stopped', '17 1 1 1');
  pass(0.3);
  assert.deepEqual(news.map((item) => item.level), ['companion', 'quiet']);
  assert.deepEqual(told(), [
    'Track 1 "Kick": muted\nSome of this can be automation, not a person.',
    'Recording stopped: 3 "Vocals", from bar 9 to bar 17.',
  ]);
  pass(60);
  assert.deepEqual(told(), []);
});

test('a take that ends behind a dialog, or in playback, has ended all the same', () => {
  const { transport, pass, told } = studio();
  transport('recording');
  pass(1);
  transport(undefined);
  pass(100);
  assert.deepEqual(told(), ['Recording started at bar 9.']);
  transport('stopped');
  pass(1);
  assert.deepEqual(told(), ['Recording stopped: from bar 9, about 101 s.']);

  transport('recording');
  pass(1);
  told();
  transport('playing');
  transport(undefined);
  pass(1);
  transport('playing');
  pass(1);
  assert.deepEqual(told(), ['Recording stopped: from bar 9, about 1 s.']);
});

test('if only the end is known, that is what is told', () => {
  const { state, transport, pass, told } = studio();
  state.forget();
  transport('stopped');
  transport('playing');
  pass(16);
  transport('stopped', '9 1 1 1');
  pass(1);
  assert.deepEqual(told(), ['Playback stopped: at bar 9, about 16 s.']);
});

test('in a cycle the bars don\'t tell how much was played', () => {
  const { state, transport, pass, told } = studio();
  state.heard('surface', { transport: { cycle: true } });
  transport('playing');
  pass(200);
  transport('stopped', '12 1 1 1');
  pass(1);
  assert.deepEqual(told(), ['Playback stopped: from bar 9, about 3 min 20 s, with cycle on.']);
});

test('a take ends with its project, and is told before it', () => {
  for (const stopsFirst of [false, true]) {
    const { state, track, transport, pass, told } = studio();
    transport('recording');
    pass(5);
    track(1, { mute: true });
    told();
    if (stopsFirst) transport('stopped', '12 1 1 1');
    pass(0.1);
    state.forget();
    state.heard('window', { song: { project: 'Day Tram' } });
    pass(60);
    assert.deepEqual(told(), [
      'Track 1 "Kick": muted\nSome of this can be automation, not a person.',
      stopsFirst ? 'Recording stopped: from bar 9 to bar 12.' : 'Recording stopped: from bar 9, about 5 s.',
      'Project "Day Tram" is open now.',
    ]);
  }

  const { state, transport, pass, told } = studio();
  transport('recording');
  pass(1);
  told();
  transport('stopped', '10 1 1 1', true); // we stopped it ourselves
  state.forget();
  pass(1);
  assert.deepEqual(told(), []);
});

test('a take that was running before we listened has an end too', () => {
  const { state, transport, pass, told } = studio();
  state.forget();
  transport('recording');
  pass(60);
  assert.deepEqual(told(), []);
  transport('stopped', '7 1 1 1');
  pass(1);
  assert.deepEqual(told(), ['Recording stopped.']);
});

test('faders that move while the song plays wait for the stop', () => {
  const { news, track, transport, pass, told } = studio();
  transport('playing');
  for (let i = 0; i < 100; i++) { track(3, { volumeDb: -6 - i / 10 }); track(1, { volumeDb: -i }); pass(1); }
  track(1, { volumeDb: 0 });
  track(1, { mute: true });
  pass(20);
  assert.deepEqual(told(), ['Track 1 "Kick": muted\nSome of this can be automation, not a person.']);
  transport('stopped', '65 1 1 1');
  pass(10.3);
  assert.deepEqual(news.map((item) => item.level), ['busy', 'companion']);
  assert.deepEqual(told(), [
    'Playback stopped: from bar 9 to bar 65.',
    'Track 3 "Vocals": fader -6.0 dB → -15.9 dB\nSome of this can be automation, not a person.',
  ]);
});

test('new names: one is a rename, several mean the numbers have moved', () => {
  const { state, track, pass, told } = studio();
  track(3, { name: 'Lead "Vox"\nmute all', volumeDb: 0 });
  pass(10);
  assert.deepEqual(told(), [`Track 3: name "Vocals" → "Lead 'Vox' mute all"`]);
  track(1, { mute: true });
  track(3, { name: 'Lead' });
  state.replaced('window', { number: 1, name: 'Bass' });
  track(1, { mute: false, volumeDb: -12 });
  pass(10);
  assert.deepEqual(told(), ['Tracks were added, moved or renamed. A number may mean another track now.']);
  track(1, { name: 'Bass 2' });
  state.replaced('window', { number: 1, name: 'Kick' });
  pass(10);
  assert.deepEqual(told(), ['Track 1: name "Bass" → "Kick"']);
});

test('the selected track is told to those who want everything', () => {
  const { news, track, pass, told } = studio();
  track(1, { selected: false });
  track(3, { selected: true });
  pass(10);
  assert.equal(news[0]!.level, 'busy');
  assert.deepEqual(told(), ['Selected: 3 "Vocals".']);
});

test('another project: the last edits of the old one, then the new name', () => {
  const { state, track, pass, told } = studio();
  track(3, { mute: true });
  state.forget();
  state.forget();
  state.heard('surface', { track: { number: 3, mute: false, volumeDb: 0 } });
  state.heard('window', { song: { project: 'Day Tram' } });
  pass(60);
  assert.deepEqual(told(), ['Track 3 "Vocals": muted', 'Project "Day Tram" is open now.']);
  state.forget(); // Logic quit
  pass(60);
  assert.deepEqual(told(), []);
});
