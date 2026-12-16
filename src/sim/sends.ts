/**
 * The sends of the selected track, and the strips that buses lead to. The free
 * slot's menu, "Bus > Bus 1" and so on, is [measured] in Logic 13.0.1. That a
 * bus without a strip gets one, called "Aux 1", and that a new send gives
 * nothing yet, others have measured. All times are a [guess].
 */
import type { Clock, Front, Send, SendSlot, SendsUi, Strip } from '../wires.js';
import type { Strip as SimStrip } from './logic.js';

/** So many are in the menu, and more in folders below. */
const BUSES = 64;

export class SimSends implements SendsUi {
  /** The strips that buses lead to, each with its bus as `input`. */
  readonly auxes: SimStrip[] = [];
  /** What was chosen in a menu, in order. */
  readonly chosen: string[] = [];
  /** This doesn't happen, although it was done. */
  stubborn?: 'add' | 'turn';

  /** `check` rejects unless what was seen is still in front. `selected`: the strip in the inspector. `select` brings another one there. */
  constructor(private readonly clock: Clock, private readonly check: (seen: Front) => void, private readonly selected: () => SimStrip, private readonly select: (strip: SimStrip) => void, private readonly make: (name: string) => SimStrip) {}

  async look(seen: Front, track: string): Promise<Send[]> {
    return this.of(seen, track, 'Nothing was read').map((send) => ({ ...send }));
  }

  async buses(seen: Front, track: string): Promise<{ bus: string; to?: string }[]> {
    this.of(seen, track, 'Nothing was opened');
    return Array.from({ length: BUSES }, (_, i) => `Bus ${i + 1}`).map((bus) => {
      const aux = this.auxes.find(({ input }) => input === bus);
      return { bus, ...aux && { to: aux.name } };
    });
  }

  async add(seen: Front, { track, sends }: { track: string; sends: string[] }, bus: string): Promise<'pressed'> {
    const there = this.of(seen, track, 'Nothing was chosen');
    if (there.map((send) => send.bus).join() !== sends.join()) throw new Error(`The sends are ${there.map((send) => send.bus).join(', ')}, not ${sends.join(', ')}. Nothing was chosen.`);
    if (!(await this.buses(seen, track)).some((one) => one.bus === bus)) throw new Error(`The send slot's menu offers no '${bus}'. Nothing was chosen.`);
    this.chosen.push(bus);
    const on = this.selected();
    if (this.stubborn !== 'add') {
      this.clock.after(400, () => {
        on.sends = [...on.sends ?? [], { bus, db: null }];
        if (!this.auxes.some(({ input }) => input === bus)) this.auxes.push(Object.assign(this.make(`Aux ${this.free()}`), { input: bus }));
      });
    }
    return 'pressed';
  }

  async turn(seen: Front, slot: SendSlot, db: number): Promise<{ db?: number | null }> {
    const send = this.same(seen, slot, 'Nothing was turned');
    if (this.stubborn !== 'turn') send.db = Math.round(db * 10) / 10;
    return { db: send.db };
  }

  async follow(seen: Front, slot: SendSlot): Promise<Strip> {
    const { bus } = this.same(seen, slot, 'Nothing was selected'), aux = this.auxes.find(({ input }) => input === bus);
    if (!aux) throw new Error(`${bus} leads to no channel strip. Nothing was selected.`);
    this.select(aux);
    return { name: aux.name, effects: [...aux.effects] };
  }

  private free(): number {
    let number = 1;
    while (this.auxes.some(({ name }) => name === `Aux ${number}`)) number++;
    return number;
  }

  private of(seen: Front, track: string, nothing: string): Send[] {
    this.check(seen);
    const { name, sends } = this.selected();
    if (name !== track) throw new Error(`The inspector shows ${name}, not ${track}. ${nothing}.`);
    return sends ?? [];
  }

  private same(seen: Front, { track, at, bus }: SendSlot, nothing: string): Send {
    const there = this.of(seen, track, nothing)[at];
    if (there?.bus !== bus) throw new Error(`Send ${at + 1} goes to ${there?.bus}, not ${bus}. ${nothing}.`);
    return there;
  }
}
