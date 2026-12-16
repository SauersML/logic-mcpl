/**
 * The first look through our script in the real Logic, step by step. One step on each line of the input:
 *
 *   wait 120                 until the script says hello, at most so many seconds
 *   strip                    the selected track's instrument, effects and automation mode
 *   knobs [SLOT]             all knobs of the instrument, or of the effect in this slot, from 1
 *   nudge N [SLOT]           moves knob N by a tenth of its way and back again, and says what Logic showed
 *   wish N TEXT              turns the instrument's knob N until Logic shows TEXT, and back again
 *
 *   node --import tsx tools/knobs/try.ts LOG            real Logic; needs the script in (tools/knobs/script.py)
 *   node --import tsx tools/knobs/try.ts LOG rehearse   the simulated one
 *
 * It selects nothing, plays nothing and never touches automation. LOG gets every line the script says. Use a song of
 * ours, and mute the Mac: a knob can make a sound that hangs louder.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { macWires } from '../../src/mac/wires.js';
import { Panels, type LiveKnob } from '../../src/panel.js';
import { SimLogic } from '../../src/sim/logic.js';
import { someKnobs } from '../../src/sim/panel.js';
import type { Wires } from '../../src/wires.js';
import { fulfil } from '../../src/wishes.js';

const [log, rehearse] = process.argv.slice(2);
if (!log || (rehearse && rehearse !== 'rehearse')) {
  console.error('Usage: try.ts LOG [rehearse]');
  process.exit(2);
}
const sim = rehearse ? new SimLogic({ tracks: [{ name: 'Bass', instrument: { name: 'ES P', knobs: [someKnobs.hertz('Cutoff'), someKnobs.percent('Resonance')] } }] }) : undefined;
const wires: Wires = sim?.wires ?? await macWires();
const { clock, knobs: wire } = wires;
const finish = <T>(work: Promise<T>): Promise<T> => (sim ? sim.clock.finish(work, 600_000) : work);
if (!wire) {
  await wires.close();
  console.error('There is no port for the knobs: our script is not in Logic\'s folder. tools/knobs/script.py puts it in.');
  process.exit(1);
}
writeFileSync(log, '', { flag: 'wx' });
wire.onMessage((message) => appendFileSync(log, `${Math.round(clock.now())} ${Buffer.from(message.subarray(4, -1)).toString('latin1')}\n`));
const panels = new Panels(wire, clock);
const line = ({ index, name, shows, place, steps }: LiveKnob) => `${String(index + 1).padStart(3)}  ${name}: ${shows || '(no words)'}  [${place.toFixed(3)}${steps ? `, ${steps} steps` : ''}]`;

const steps: Record<string, (rest: string[]) => Promise<string>> = {
  async wait([seconds = '60']) {
    const until = clock.now() + Number(seconds) * 1000;
    while (!panels.isThere && clock.now() < until) await new Promise<void>((resolve) => void clock.after(250, resolve));
    return panels.isThere ? `The script runs. Names it misses in this Logic: ${panels.unknownHere || 'none'}.` : 'Nothing from the script.';
  },
  async strip() {
    return JSON.stringify(await panels.strip());
  },
  async knobs([slot]) {
    const { track, plugin, knobs, outOf } = await panels.panel(slot ? Number(slot) - 1 : undefined);
    return [`${plugin} on track ${track.number} "${track.name}": ${knobs.length} knobs${outOf ? ` of ${outOf}` : ''}`, ...knobs.map(line)].join('\n');
  },
  async nudge([number, slot]) {
    const panel = await panels.panel(slot ? Number(slot) - 1 : undefined);
    const knob = panel.knobs.find(({ index }) => index === Number(number) - 1);
    if (!knob) throw new Error(`There is no knob ${number}.`);
    const away = await panels.turn(panel, knob.index, knob.place > 0.5 ? knob.place - 0.1 : knob.place + 0.1);
    const back = await panels.turn(panel, knob.index, knob.place);
    return [`before ${line(knob)}`, `moved  ${away.after ? line(away.after) : '?'}  confirmed: ${away.confirmed}`, `back   ${back.after ? line(back.after) : '?'}  confirmed: ${back.confirmed}`].join('\n');
  },
  async wish([number, ...words]) {
    const panel = await panels.panel();
    const knob = panel.knobs.find(({ index }) => index === Number(number) - 1);
    if (!knob) throw new Error(`There is no knob ${number}.`);
    const { done, unknown, after, saw } = await fulfil(panels, panel, knob.index, words.join(' '));
    const back = await panels.turn(panel, knob.index, knob.place);
    return `${unknown ? 'unknown' : done ? 'done' : 'not reached'}: ${after ? line(after) : '?'}\non the way: ${saw.join(' | ')}\nback   ${back.after ? line(back.after) : '?'}  confirmed: ${back.confirmed}`;
  },
};

try {
  for await (const text of createInterface(process.stdin)) {
    const [step = '', ...rest] = text.trim().split(/\s+/);
    if (!step) continue;
    if (step === 'end') break;
    console.log(`> ${text.trim()}`);
    const run = steps[step];
    try {
      console.log(run ? await finish(run(rest)) : `No such step: ${step}`);
    } catch (error) {
      console.log(`Not done: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
} finally {
  panels.leave();
  await wires.close();
}
process.exit(0);
