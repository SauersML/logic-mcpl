import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { macWires } from '../src/mac/wires.js';
import type { SimLogic } from '../src/sim/logic.js';

/**
 * Takes from a pretended Logic whatever the Mac doesn't offer with these locks
 * open. The Mac's own wires are asked for that, so there is no list here that
 * could grow old: what one of us adds to them is in the tests the same day.
 * The Mac behind them is of cardboard.
 */
export async function onTheMac(untried: string): Promise<(logic: SimLogic) => void> {
  const before = process.env.LOGIC_MCPL_UNTRIED;
  process.env.LOGIC_MCPL_UNTRIED = untried;
  const mac = await macWires([fileURLToPath(new URL('./cardboard.py', import.meta.url))]);
  if (before === undefined) delete process.env.LOGIC_MCPL_UNTRIED;
  else process.env.LOGIC_MCPL_UNTRIED = before;
  await mac.close();
  assert.ok(mac.ui, 'the cardboard Mac shows its windows');
  const { ui } = mac;
  return ({ wires }) => { wires.ui = both(ui, wires.ui!); };
}

/** What both have, as the pretended one does it. */
function both<T extends object>(mac: T, pretended: T): T {
  const has = pretended as Record<string, unknown>, left: Record<string, unknown> = {};
  for (const [name, real] of Object.entries(mac)) {
    const ours = has[name];
    if (real === undefined || ours === undefined) continue;
    left[name] = typeof ours === 'function' ? ours.bind(pretended) : both(real as object, ours as object);
  }
  return left as T;
}
