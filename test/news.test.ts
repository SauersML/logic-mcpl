import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Listening } from '../src/events.js';
import { NewsStand } from '../src/news.js';
import type { LogicTag } from '../src/tags.js';
import { eventsTool } from '../src/tools/events.js';

function stand(takes: boolean | Promise<boolean>) {
  let now = 0;
  const pushed: string[] = [];
  const news = new NewsStand(async ({ text }) => { pushed.push(text); return takes; }, { now: () => now, after: () => () => {} });
  const tell = (text: string, level: Listening = 'companion', tag: LogicTag = 'logic:edit') => news.tell({ text, level, tags: [tag] });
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
  for (const [takes, left] of [[true, undefined], [false, 'Since you connected:\n- seen just now: one']] as const) {
    const { news, tell, settled } = stand(takes);
    tell('one');
    await settled();
    assert.equal(news.collect(nothing), left);
    assert.equal(news.collect(nothing), undefined);
  }
});

test('what is still being gathered comes into the answer, and not as an event too', () => {
  const { news, pushed, tell, wait } = stand(true);
  news.collect(nothing);
  tell('played', 'busy', 'logic:transport');
  tell('muted', 'busy');
  wait(130_000);
  assert.equal(news.collect(() => tell('two\nlines')), 'Since you last looked:\n- 2 min 10 s ago: played\n- seen 2 min 10 s ago: muted\n- seen just now: two\n  lines');
  assert.deepEqual(pushed, []);
});

test('a long evening is counted, not kept, and only what nobody was told', async () => {
  for (const takes of [false, true]) {
    const { news, tell, settled } = stand(takes);
    for (let i = 1; i <= 25; i++) tell(`${i}`);
    await settled();
    const lines = news.collect(nothing)?.split('\n');
    if (takes) assert.equal(lines, undefined);
    else assert.deepEqual([lines![1], lines![2], lines!.at(-1), lines!.length], ['- 5 older ones, not kept', '- seen just now: 6', '- seen just now: 25', 22]);
  }
});

test('what is on its way to the host is not in the answer too, unless the host refuses it or stays silent', async () => {
  for (const [answer, later] of [[true, undefined], [false, /: one$/], ['never', /: one$/]] as const) {
    let reply = (_: boolean) => {};
    const { news, tell, settled, wait } = stand(new Promise<boolean>((resolve) => { reply = resolve; }));
    tell('one');
    await settled();
    assert.equal(news.collect(nothing), undefined, 'the event may just be waking the agent');
    if (answer !== 'never') reply(answer);
    await settled();
    wait(5000);
    const next = news.collect(nothing);
    if (later) assert.match(next!, later);
    else assert.equal(next, undefined);
  }
});

test('each level is told as a whole sentence', () => {
  const { news } = stand(true);
  const { run } = eventsTool(news, () => true);
  const said = (level: Listening) => run({ level }, new AbortController().signal);
  assert.equal(said('quiet'), 'Listening: quiet. You get an event when a take ends, and when Logic can\'t be reached any more.');
  assert.equal(said('companion'), 'Listening: companion. You get an event when a take begins or ends, when someone stops what you play, when the output clipped while the person played, '
    + 'when another project opens, when the person changes something (gathered, a few lines at a time), and when Logic can\'t be reached any more.');
  assert.equal(said('busy'), 'Listening: busy. You get an event when a take begins or ends, each time playback stops, when the output clipped while the person played, when another project opens, '
    + 'when another track is selected, when the person changes something (gathered, a few lines at a time), and when Logic can\'t be reached any more.');
});
