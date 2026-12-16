import assert from 'node:assert/strict';
import { test } from 'node:test';
import { State } from '../src/state.js';
import type { Change } from '../src/state.js';

function listen() {
  let now = 0;
  const state = new State({ now: () => now, after: () => () => {} });
  const changes: Change[] = [];
  state.onChange((change) => changes.push(change));
  return { state, changes, wait: (ms: number) => { now += ms; } };
}

test('learning something is not a change, and a change says from what to what', () => {
  const { state, changes } = listen();
  state.heard('surface', { track: { number: 3, mute: false, volumeDb: -6 }, transport: { state: 'stopped' } });
  state.heard('window', { song: { project: 'Night Bus' }, track: { number: 1, name: 'Kick' } });
  assert.deepEqual(changes, []);
  assert.deepEqual(state.session, {
    project: 'Night Bus',
    transport: { state: 'stopped' },
    tracks: [{ number: 1, name: 'Kick' }, { number: 3, mute: false, volumeDb: -6 }],
  });

  state.heard('surface', { track: { number: 3, mute: true, volumeDb: -6 } });
  state.heard('surface', { transport: { state: 'playing' } });
  assert.deepEqual(changes, [
    { place: 3, field: 'mute', before: false, after: true, ours: false },
    { place: 'transport', field: 'state', before: 'stopped', after: 'playing', ours: false },
  ]);
});

test('what we no longer know is unknown, not changed', () => {
  const { state, changes } = listen();
  state.heard('surface', { track: { number: 1, mute: true } });
  state.heard('surface', { track: { number: 1, mute: undefined } });
  assert.equal(state.session.tracks[0]!.mute, undefined);
  state.heard('surface', { track: { number: 1, mute: false } });
  assert.deepEqual(changes, []);
});

test('a change is ours if we announced it: that value, once, and not for long', () => {
  const { state, changes, wait } = listen();
  const mute = (on: boolean) => state.heard('surface', { track: { number: 1, mute: on } });
  const ours = () => changes.map((change) => change.ours);
  mute(false);

  state.expect({ track: { number: 1, mute: true } });
  mute(true); // ours
  mute(false); // someone took it back
  mute(true); // and muted it again
  assert.deepEqual(ours(), [true, false, false]);

  state.expect({ track: { number: 1, mute: false } });
  wait(5001);
  mute(false);
  assert.equal(ours().at(-1), false);

  const never = state.expect({ track: { number: 1, mute: true } });
  never();
  mute(true);
  assert.equal(ours().at(-1), false);

  state.expect({ track: { number: 2, mute: false } });
  mute(false);
  assert.equal(ours().at(-1), false);

  state.heard('surface', { track: { number: 1, mute: true } }, { ours: true });
  assert.equal(ours().at(-1), true);
});

test('every fact remembers who told us and when', () => {
  const { state, wait } = listen();
  state.heard('window', { track: { number: 1, name: 'Kick' } });
  wait(60_000);
  state.heard('surface', { track: { number: 1, volumeDb: 0 } });
  wait(500);
  assert.deepEqual(state.source(1, 'name'), { from: 'window', age: 60_500 });
  assert.deepEqual(state.source(1, 'volumeDb'), { from: 'surface', age: 500 });
  assert.equal(state.source(1, 'pan'), undefined);
});

test('a track that is gone, or a whole project, is forgotten without a word', () => {
  const { state, changes } = listen();
  state.heard('window', { song: { project: 'Old', tempo: 90 }, transport: { cycle: true }, track: { number: 1, name: 'Kick' } });
  state.heard('window', { track: { number: 11, name: 'Bass' } });
  state.forget(1);
  assert.deepEqual(state.session.tracks, [{ number: 11, name: 'Bass' }]);
  assert.equal(state.source(1, 'name'), undefined);
  assert.equal(state.source(11, 'name')?.from, 'window');

  state.forget();
  assert.deepEqual(state.session, { transport: {}, tracks: [] });
  assert.equal(state.source('song', 'tempo'), undefined);
  state.heard('window', { song: { project: 'New' } });
  assert.deepEqual(changes, []);
});
