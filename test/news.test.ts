import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Listening } from '../src/events.js';
import { NewsStand } from '../src/news.js';

function stand(takes: boolean) {
  let now = 0;
  const pushed: string[] = [];
  const news = new NewsStand(async ({ text }) => { pushed.push(text); return takes; }, { now: () => now, after: () => () => {} });
  const tell = (text: string, level: Listening = 'companion') => news.tell({ text, level, tags: ['logic:edit'] });
  const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { news, pushed, tell, settled, wait: (ms: number) => { now += ms; } };
}
const nothing = () => {};

test('each level hears what the ones before it hear', () => {
  const { news, pushed, tell } = stand(true);
  for (const listening of ['quiet', 'companion', 'busy'] as const) {
    news.listening = listening;
    for (const level of ['quiet', 'companion', 'busy'] as const) tell(`${listening} ${level}`, level);
  }
  assert.deepEqual(pushed, ['quiet quiet', 'companion quiet', 'companion companion', 'busy quiet', 'busy companion', 'busy busy']);
});

test('only what the host took is struck off the list', async () => {
  for (const [takes, left] of [[true, undefined], [false, 'Since you last looked:\n- 0 s ago: one']] as const) {
    const { news, tell, settled } = stand(takes);
    tell('one');
    await settled();
    assert.equal(news.collect(nothing), left);
    assert.equal(news.collect(nothing), undefined);
  }
});

test('what is still being gathered comes into the answer, and not as an event too', () => {
  const { news, pushed, tell, wait } = stand(true);
  tell('played', 'busy');
  wait(130_000);
  assert.equal(news.collect(() => tell('two\nlines')), 'Since you last looked:\n- 2 min 10 s ago: played\n- 0 s ago: two\n  lines');
  assert.deepEqual(pushed, []);
});

test('a long evening is counted, not kept', () => {
  const { news, tell } = stand(false);
  for (let i = 1; i <= 25; i++) tell(`${i}`);
  const lines = news.collect(nothing)!.split('\n');
  assert.deepEqual([lines[1], lines[2], lines.at(-1), lines.length], ['- 5 older ones, not kept', '- 0 s ago: 6', '- 0 s ago: 25', 22]);
});
