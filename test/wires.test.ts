import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '../src/logic.js';

test('a session Logic has told us nothing about is still a session', () => {
  const session: Session = { transport: {}, tracks: [] };
  assert.equal(session.transport.state, undefined);
});
