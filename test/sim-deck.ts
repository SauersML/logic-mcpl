import type { OnTime } from '../src/play.js';
import type { SimLogic } from '../src/sim/logic.js';
import type { Transport } from '../src/logic.js';
import type { Deck } from '../src/tools/write-part.js';

/**
 * Just enough of a control surface to test what needs one, read as the manual
 * describes it. Call it before the greeting. The real one is src/desk.ts.
 */
export function simDeck(logic: SimLogic): Deck & { presses: number[] } {
  const { surface } = logic.wires;
  const lights = new Map<number, boolean>();
  const digits = Array<number>(10).fill(0);
  const listeners = new Set<Parameters<OnTime>[0]>();
  const presses: number[] = [];
  let whole = true;
  const text = () => digits.map((digit) => String.fromCharCode(digit)).reverse().join('');

  surface.onMessage(([status = 0, a = 0, b = 0]) => {
    if (status === 0x90) lights.set(a, b > 0);
    if (status !== 0xb0 || a < 0x40 || a > 0x49) return;
    digits[a - 0x40] = b & 0x3f;
    if (!whole) return;
    whole = false; // the digits come one by one
    const at = logic.clock.now();
    logic.clock.after(1, () => {
      whole = true;
      const shown = text();
      const [bar, beat, sixteenth, tick] = [shown.slice(0, 3), shown.slice(3, 5), shown.slice(5, 7), shown.slice(7)].map(Number) as [number, number, number, number];
      if (Number.isNaN(bar + beat + sixteenth + tick)) return; // a dialog's kind, not a time
      for (const listener of listeners) listener({ bar, beat, sixteenth, tick }, at);
    });
  });

  const state = (): Transport['state'] => (lights.get(0x5f) ? 'recording' : lights.get(0x5e) ? 'playing' : lights.get(0x5d) ? 'stopped' : undefined);
  async function press(button: number, done: () => boolean): Promise<{ confirmed: boolean }> {
    if (done()) return { confirmed: true };
    presses.push(button);
    surface.send(Uint8Array.of(0x90, button, 0x7f));
    surface.send(Uint8Array.of(0x90, button, 0));
    for (let i = 0; i < 100 && !done(); i++) await new Promise<void>((resolve) => logic.clock.after(20, resolve));
    return { confirmed: done() };
  }
  return {
    presses,
    get transport() {
      return { state: state(), cycle: lights.get(0x56) };
    },
    onTime: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    toStart: () => press(0x5d, () => state() === 'stopped' && text().trim() === '10101001'),
    record: () => press(0x5f, () => state() === 'recording'),
    stop: () => press(0x5d, () => state() === 'stopped'),
  };
}
