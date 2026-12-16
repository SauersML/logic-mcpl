import { Desk } from '../src/desk.js';
import { MackieSurface } from '../src/mackie.js';
import type { SimLogic } from '../src/sim/logic.js';

/** Our hands on the desk of a simulated Logic, and the transport buttons they press. */
export function atTheDesk(logic: SimLogic): { surface: MackieSurface; desk: Desk; presses: number[] } {
  const { clock, wires: { surface: wire } } = logic;
  const presses: number[] = [];
  const { send } = wire;
  wire.send = (message) => {
    const [status, button = 0, velocity = 0] = message;
    if (status === 0x90 && velocity > 0 && button >= 0x5b && button <= 0x5f) presses.push(button);
    send(message);
  };
  const surface = new MackieSurface(wire, () => clock.now());
  const desk = new Desk(surface, clock);
  surface.hello();
  return { surface, desk, presses };
}
