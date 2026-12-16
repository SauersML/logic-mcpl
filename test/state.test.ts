import assert from 'node:assert/strict';
import { test } from 'node:test';
import { State } from '../src/state.js';
import type { Transport } from '../src/logic.js';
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

test('what we no longer know is unknown, and a change behind a dialog is still a change', () => {
  const { state, changes } = listen();
  const show = (now: Transport['state']) => state.heard('surface', { transport: { state: now } });
  show('recording');
  show(undefined);
  assert.equal(state.session.transport.state, undefined);
  show('recording');
  assert.deepEqual(changes, []);
  show(undefined);
  show('stopped');
  assert.deepEqual(changes, [{ place: 'transport', field: 'state', before: 'recording', after: 'stopped', ours: false, gap: true }]);
});

test('a change is ours only if the driver says so', () => {
  const { state, changes } = listen();
  state.heard('surface', { track: { number: 1, volumeDb: 0 } });
  state.heard('surface', { track: { number: 1, volumeDb: -3 } }, { ours: true });
  state.heard('surface', { track: { number: 1, volumeDb: -6 } });
  assert.deepEqual(changes.map((change) => change.ours), [true, false]);
});

test('another track at an old number: only the name has changed, nobody unmuted anything', () => {
  const { state, changes } = listen();
  state.heard('surface', { track: { number: 3, name: 'Vocals', mute: true, volumeDb: -6 } });
  state.replaced('window', { number: 3, name: 'Bass' });
  assert.deepEqual(state.session.tracks, [{ number: 3, name: 'Bass' }]);
  state.heard('surface', { track: { number: 3, mute: false, volumeDb: 0 } });
  assert.deepEqual(changes, [{ place: 3, field: 'name', before: 'Vocals', after: 'Bass', ours: false, replaced: true }]);

  state.replaced('window', { number: 3, name: 'Bass' }); // two tracks can share a name
  assert.deepEqual(state.session.tracks, [{ number: 3, name: 'Bass' }]);
  state.heard('surface', { track: { number: 3, mute: true } });
  state.replaced('surface', { number: 3, mute: false }); // its name isn't known yet
  state.heard('window', { track: { number: 3, name: 'Kick' } });
  assert.equal(changes.length, 1);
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

test('a track that is gone, or a whole project, is forgotten, and listeners get a last look', () => {
  const { state, changes } = listen();
  const last: unknown[] = [];
  state.onForget((track) => last.push([track, state.session.tracks.map((t) => t.name)]));
  state.heard('window', { song: { project: 'Old', tempo: 90 }, transport: { cycle: true }, track: { number: 1, name: 'Kick' } });
  state.heard('window', { track: { number: 11, name: 'Bass' } });
  state.forget(1);
  assert.deepEqual(state.session.tracks, [{ number: 11, name: 'Bass' }]);
  assert.equal(state.source(1, 'name'), undefined);
  assert.equal(state.source(11, 'name')?.from, 'window');

  state.forget();
  assert.deepEqual(state.session, { transport: {}, tracks: [] });
  assert.equal(state.source('song', 'tempo'), undefined);
  assert.deepEqual(last, [[1, ['Kick', 'Bass']], [undefined, ['Bass']]]);
  state.heard('window', { song: { project: 'New' } });
  assert.deepEqual(changes, []);
});
