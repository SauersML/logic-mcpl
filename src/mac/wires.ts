/**
 * The way to the real Logic. MIDI ports need macOS, which Node can't call, so
 * helper.py holds them, and we talk to it line by line.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { Clock, MidiWire, Wires } from '../wires.js';

/** Guess. Even a very busy Mac starts Python within this. */
const START_MS = 15_000;
/** Guess. After this long without an end, the helper hangs. */
const END_MS = 5000;
/** No add-ons, settings or folders of this Mac's own Python: one word from them on stdout would come between the lines. */
const BARE = ['-E', '-s', '-S', '-B'];
/** setTimeout takes no more. */
const LONGEST_MS = 2 ** 31 - 1;

type FromHelper = { ready: true } | { failed: string } | { from: 'surface' | 'keys'; bytes: string; at: number };

/**
 * The real wires, or a sentence about why there are none. `LOGIC_MCPL_HELPER`
 * names a stand-in for the helper. Every test that starts the program must set
 * it: the real one opens ports that Logic sees, in the song someone works on.
 */
export async function reachLogic(): Promise<Wires | { problem: string }> {
  const standIn = process.env.LOGIC_MCPL_HELPER;
  if (!standIn && process.env.NODE_TEST_CONTEXT) return { problem: 'This is a test, and tests stay away from the real Logic.' };
  if (!standIn && process.platform !== 'darwin') return { problem: 'Logic Pro runs only on a Mac, and this computer is none.' };
  try {
    return await macWires(standIn ? [standIn] : undefined);
  } catch (error) {
    return { problem: `Logic can't be reached. ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Starts the helper, a Python program, and waits for its ports. Rejects with the reason if there are none. */
export async function macWires(helper: string[] = [fileURLToPath(new URL('./helper.py', import.meta.url))]): Promise<Wires> {
  const program = spawn('python3', [...BARE, ...helper], { stdio: ['pipe', 'pipe', 'inherit'] });
  const { clock, stop } = realClock();
  const heard = { surface: new Inbox(), keys: new Inbox() };
  const listeners: ((why: string) => void)[] = [];
  let failed: string | undefined;
  let gone: string | undefined;
  let closing = false;

  const ended = new Promise<void>((resolve) => {
    program.once('error', (error: NodeJS.ErrnoException) => {
      failed = error.code === 'ENOENT' ? "python3 isn't installed, and logic-mcpl needs it for the MIDI ports." : error.message;
      resolve();
    });
    program.once('close', (code, signal) => {
      failed ??= `The helper program ended (${signal ?? `code ${code}`}).`;
      resolve();
    });
  });
  program.stdin.on('error', () => {}); // it has ended, and `ended` says so

  await new Promise<void>((resolve, reject) => {
    const late = setTimeout(() => {
      failed = `The helper program didn't get ready within ${START_MS / 1000} s.`;
      program.kill('SIGKILL');
    }, START_MS);
    void ended.then(() => {
      clearTimeout(late);
      reject(new Error(failed));
    });
    createInterface(program.stdout).on('line', (line) => {
      let told: FromHelper;
      try {
        told = JSON.parse(line);
      } catch {
        return console.error(`logic-mcpl: the helper program said something strange: ${line.slice(0, 200)}`);
      }
      if ('from' in told) return heard[told.from].take(Buffer.from(told.bytes, 'hex'), told.at);
      if ('failed' in told) failed = told.failed;
      else {
        clearTimeout(late);
        resolve();
      }
    });
  });

  void ended.then(() => {
    if (closing) return;
    gone = `Logic can't be reached any more. ${failed} Nothing can be seen or pressed until logic-mcpl is started again.`;
    for (const listener of listeners) listener(gone);
  });

  const port = (name: 'surface' | 'keys'): MidiWire => ({
    send(message, at) {
      if (gone) throw new Error(gone);
      if (closing) throw new Error('The wires to Logic are closed.');
      program.stdin.write(`${JSON.stringify({ to: name, bytes: Buffer.from(message).toString('hex'), at })}\n`);
    },
    onMessage: (listener) => heard[name].listen(listener),
  });
  return {
    surface: port('surface'),
    keys: port('keys'),
    clock,
    onGone: (listener) => void listeners.push(listener),
    async close() {
      closing = true;
      stop();
      program.stdin.end(); // it lets go of everything, closes its ports and ends
      const late = setTimeout(() => program.kill('SIGKILL'), END_MS);
      await ended;
      clearTimeout(late);
    },
  };
}

/** Logic may speak as soon as it sees the ports, before anybody listens. So the first messages wait. */
class Inbox {
  private readonly listeners: ((message: Uint8Array, at?: number) => void)[] = [];
  private waiting: [message: Uint8Array, at: number][] | undefined = [];

  take(message: Uint8Array, at: number): void {
    if (this.waiting) this.waiting.push([message, at]);
    else for (const listener of this.listeners) listener(message, at);
  }

  listen(listener: (message: Uint8Array, at?: number) => void): void {
    if (this.listeners.push(listener) > 1) return;
    // Not at once: whoever listens is still being built.
    queueMicrotask(() => {
      const { waiting = [] } = this;
      this.waiting = undefined;
      for (const [message, at] of waiting) this.take(message, at);
    });
  }
}

/** Real time, on the clock that the helper reads too. After `stop` nothing runs any more. */
export function realClock(): { clock: Clock; stop: () => void } {
  const running = new Set<() => void>();
  let stopped = false;
  const now = () => Number(process.hrtime.bigint()) / 1e6;
  const after = (ms: number, run: () => void) => {
    if (stopped) return () => {};
    const due = now() + ms;
    let timer: NodeJS.Timeout;
    const cancel = () => {
      clearTimeout(timer);
      running.delete(cancel);
    };
    const wait = () => {
      timer = setTimeout(() => {
        if (now() < due) return wait(); // Node can be early by a fraction, and long waits come in pieces
        running.delete(cancel);
        run();
      }, Math.min(Math.ceil(due - now()), LONGEST_MS));
    };
    running.add(cancel);
    wait();
    return cancel;
  };
  const stop = () => {
    stopped = true;
    for (const cancel of [...running]) cancel();
  };
  return { clock: { now, after }, stop };
}
