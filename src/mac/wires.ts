/**
 * The way to the real Logic. MIDI ports need macOS, which Node can't call, so
 * helper.py holds them, and we talk to it line by line.
 */
import { spawn } from 'node:child_process';
import { availableParallelism, loadavg } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { thisCall, waiting } from '../doing.js';
import { photograph } from './camera.js';
import type { Flip, Modes, Clock, Condition, Control, EventList, EventPiece, Front, Loaded, MarkerList, MenuBar, MidiWire, Offered, Peak, PlugInKnob, PlugInKnobs, PlugInLook, PlugInSlot, Region, Roll, Send, SendsUi, Strip, StripUi, UiWire, Wires } from '../wires.js';

/** Guess. Even a very busy Mac starts Python within this. */
const START_MS = 15_000;
/** Guess. After this long without an end, the helper hangs. */
const END_MS = 5000;
/** No add-ons, settings or folders of this Mac's own Python: one word from them on stdout would come between the lines. */
export const BARE = ['-E', '-s', '-S', '-B'];
/** setTimeout takes no more. */
const LONGEST_MS = 2 ** 31 - 1;
/** What they are called in Edit > Cut/Insert Time of Logic 13.0.1. The Region menu above the tracks has "Between" for the second one, too. */
const SECTION = { cut: 'Cut Section Between Locators', insert: 'Insert Silence at Locators', repeat: 'Repeat Section Between Locators' };

type FromHelper = { ready: true; windows: boolean } | { failed: string } | { from: 'surface' | 'keys'; bytes: string; at: number }
  | { id: number; result: unknown } | { id: number; error: string };
/** What the caller of front(), menu() and so on waits for. `lost`: the helper went before it answered. */
interface Asked { answer(result: unknown): void; refuse(why: string): void; lost(why: string): void }

/**
 * The real wires, or a sentence about why there are none. `LOGIC_MCPL_HELPER`
 * names a stand-in for the helper. Every test that starts the program must set
 * it: the real one opens ports that Logic sees, in the song someone works on.
 */
export async function reachLogic(): Promise<Wires | { problem: string }> {
  const standIn = process.env.LOGIC_MCPL_HELPER, quiet = process.env.LOGIC_MCPL_QUIET;
  if (quiet && !(/^\d+$/.test(quiet) && Number(quiet) >= 3)) {
    return { problem: `LOGIC_MCPL_QUIET has to be a whole number of seconds, 3 or more, and not "${quiet}". Until that is put right, nothing in Logic is touched.` };
  }
  if (!standIn && process.env.NODE_TEST_CONTEXT) return { problem: 'This is a test, and tests stay away from the real Logic.' };
  if (!standIn && process.platform !== 'darwin') return { problem: 'Logic Pro runs only on a Mac, and this computer is none.' };
  try {
    return await macWires(standIn ? [standIn] : undefined);
  } catch (error) {
    return { problem: `Logic can't be reached. ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** What LOGIC_MCPL_WITHOUT can take away. */
export const ABILITIES = ['do', 'drag', 'effects', 'flip', 'focus', 'import', 'lane', 'locators', 'markers', 'move', 'out', 'output', 'path', 'patina', 'playing', 'read', 'remove', 'rename', 'repick', 'section', 'sends', 'tempo'] as const;
type Ability = (typeof ABILITIES)[number];

/** Starts the helper, a Python program, and waits for its ports. Rejects with the reason if there are none. */
export async function macWires(helper: string[] = [fileURLToPath(new URL('./helper.py', import.meta.url))]): Promise<Wires> {
  const program = spawn('python3', [...BARE, ...helper], { stdio: ['pipe', 'pipe', 'inherit'] });
  const { clock, stop } = realClock();
  const heard = { surface: new Inbox(), keys: new Inbox() };
  const listeners: ((why: string) => void)[] = [];
  let failed: string | undefined;
  let gone: string | undefined;
  let closing = false;
  const asked = new Map<number, Asked>();
  let asks = 0;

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

  const canLook = await new Promise<boolean>((resolve, reject) => {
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
      if ('id' in told) {
        const waiting = asked.get(told.id);
        asked.delete(told.id);
        if ('error' in told) waiting?.refuse(told.error);
        else waiting?.answer(told.result);
        return;
      }
      if ('failed' in told) failed = told.failed;
      else {
        clearTimeout(late);
        resolve(told.windows);
      }
    });
  });

  void ended.then(() => {
    for (const waiting of asked.values()) waiting.lost(failed ?? '');
    asked.clear();
    if (closing) return;
    gone = `Logic can't be reached any more. ${failed} Nothing can be seen or pressed until logic-mcpl is started again.`;
    for (const listener of listeners) listener(gone);
  });

  const check = () => {
    if (gone) throw new Error(gone);
    if (closing) throw new Error('The wires to Logic are closed.');
  };
  const tell = (what: object) => program.stdin.write(`${JSON.stringify(what)}\n`);
  const port = (name: 'surface' | 'keys'): MidiWire => ({
    send(message, at) {
      check();
      tell({ to: name, bytes: Buffer.from(message).toString('hex'), at });
    },
    onMessage: (listener) => heard[name].listen(listener),
  });
  /** helper.py reads it, too. */
  const quiet = process.env.LOGIC_MCPL_QUIET;
  const press = <T>(order: () => Promise<T>) => waiting(`pressing something, once nobody has touched this Mac for ${quiet} s`, order);
  /** There is no time limit here: the helper has its own, and a press that we gave up on could still happen. */
  const ask = async <T>(order: object, ifLost?: T): Promise<T> => {
    check();
    const id = ++asks, cancelled = quiet ? thisCall()?.cancelled : undefined;
    /** Then it doesn't wait for a quiet minute any more. */
    const callOff = () => tell({ callOff: id });
    const answer = () => new Promise<T>((resolve, reject) => {
      const refuse = (why: string) => reject(new Error(why));
      asked.set(id, {
        answer: (result) => resolve(result as T),
        refuse,
        lost: (why) => (ifLost === undefined ? refuse(why) : resolve(ifLost)),
      });
      if (cancelled?.aborted) callOff();
      tell({ id, ...order });
    });
    cancelled?.addEventListener('abort', callOff);
    try {
      return await (quiet && ifLost !== undefined ? press(answer) : answer());
    } finally {
      cancelled?.removeEventListener('abort', callOff);
    }
  };
  /** Everything is there. LOGIC_MCPL_WITHOUT=effects,read takes single abilities away again; the words are those in has() below. Some have never run in the real Logic: each looks before its press and after it. */
  const without = new Set<string>((process.env.LOGIC_MCPL_WITHOUT ?? '').split(',').map((one) => one.trim())), has = (ability: Ability) => !without.has(ability);
  const pick = (seen: Control[], path: string) => ask<'pressed' | 'unknown'>({ do: 'pick', seen, path }, 'unknown');
  const ui: UiWire = {
    front: () => ask<Front>({ do: 'front' }),
    menu: (path, seen) => ask<'pressed' | 'unknown'>({ do: 'menu', path, seen }, 'unknown'),
    // A script has pressed this button in the real Logic, and the window opened. This code itself hasn't been run there yet.
    bounce: (seen) => ask<'pressed' | 'unknown' | 'none'>({ do: 'bounce', seen }, 'unknown'),
    back: async () => (await ask<string | null>({ do: 'back' })) ?? undefined,
    person: (within) => ask<boolean>({ do: 'person', within }),
    tracks: (seen) => ask<Awaited<ReturnType<UiWire['tracks']>>>({ do: 'tracks', seen }),
    // Tried by hand in the real Logic, there also for one of two tracks with the same name [measured].
    track: (seen, track, before) => ask<'pressed' | 'unknown'>({ do: 'track', seen, track, before }, 'unknown'),
    calm: (seen, before) => ask<void>({ do: 'calm', seen, before }),
    // logic_set_track's arm and monitor, and its mute and solo without the desk. A script has switched input monitoring off at 18 tracks of the real Logic this way: the same tracks were selected before and after, and Logic stayed behind [measured]. This code itself hasn't been run there yet.
    ...(has('flip') && { flip: (seen: Front, wanted: Flip[]) => ask<Awaited<ReturnType<NonNullable<UiWire['flip']>>>>({ do: 'flip', seen, wanted }, { did: wanted.map(() => 'unknown' as const) }) }),
    // Volume, pan, mute and solo while Logic plays. This only reads, but what follows from it could write automation into somebody's song:
    // somebody has to have seen first, in a song of ours, that on "Read" nothing is written.
    ...(has('playing') && { modes: (seen: Front) => ask<Modes>({ do: 'modes', seen }) }),
    tempo: (seen) => ask<number>({ do: 'tempo', seen }),
    // tempo.py, for logic_set_tempo. The number has been read in the real Logic, and the numbers beside it have been turned. This one nobody has turned yet.
    ...(has('tempo') && { setTempo: (seen: Front, bpm: number) => ask<'pressed' | 'unknown'>({ do: 'faster', seen, to: bpm }, 'unknown') }),
    regions: (seen, track) => ask<Region[]>({ do: 'regions', seen, track }),
    open: (path, seen) => ask<'pressed' | 'unknown'>({ do: 'open', path, seen }, 'unknown'),
    peaks: (seen) => ask<Peak[]>({ do: 'peaks', seen }),
    // The event for an output that clipped. It looks by itself after each stop, so somebody has to have read that strip in the real Logic first.
    ...(has('output') && { output: (seen: Front) => ask<Peak>({ do: 'output', seen }) }),
    roll: (seen) => ask<Roll | null>({ do: 'roll', seen }),
    // logic_remove_track.
    ...(has('remove') && { tracksBehind: (seen: Front) => ask<Awaited<ReturnType<UiWire['tracks']>>>({ do: 'tracks', seen, behind: true }) }),
    // logic_set_track's newName, and the name of a new part's track. A script has given seven names in the real Logic this way. This code itself hasn't been run there yet.
    ...(has('rename') && { rename: (seen: Front, track: { number: number; name: string }, to: string) => ask<'pressed' | 'unknown'>({ do: 'rename', seen, track, to }, 'unknown') }),
    // logic_read_part.
    ...(has('read') && {
      events: (seen: Front, piece?: EventPiece) => ask<EventList | null>({ do: 'events', seen, piece }),
      tab: (seen: Front, name: string) => ask<'pressed' | 'unknown'>({ do: 'tab', seen, name }, 'unknown'),
      choose: (seen: Front, region: Region) => ask<'pressed' | 'unknown'>({ do: 'choose', seen, region }, 'unknown'),
    }),
    // After any tool that has selected another track. That Logic lets a region go this way is a guess. Without it, the answer says what is selected now.
    ...(has('repick') && { repick: (seen: Front, regions: Region[]) => ask<'pressed' | 'unknown'>({ do: 'repick', seen, regions }, 'unknown') }),
    // logic_write_part, instead of Cut and Paste; it needs `repick` too. The item is in the real Edit menu. Nobody has pressed it, nor seen whether the track stays selected when a region is selected this way.
    ...(has('focus') && { toFocused: (seen: Front) => ask<'pressed' | 'unknown'>({ do: 'menu', path: ['Edit', 'Move', 'To Focused Track'], seen }, 'unknown') }),
    // logic_region in the open song; it needs `repick` too, and `focus` for another track. The item is in the real Edit menu [measured]. Nobody has pressed it from here.
    ...(has('move') && { toPlayhead: (seen: Front) => ask<'pressed' | 'unknown'>({ do: 'menu', path: ['Edit', 'Move', 'To Playhead'], seen }, 'unknown') }),
    // logic_markers, which needs `read` for the list's tab and `playhead` too. Nobody has seen the rows of the Marker List yet, nor what Rename Marker opens.
    ...(has('markers') && {
      markers: (seen: Front) => ask<MarkerList | null>({ do: 'markers', seen }),
      nameMarker: (seen: Front, from: string, to: string) => ask<'pressed' | 'unknown'>({ do: 'name_marker', seen, from, to }, 'unknown'),
    }),
    panes: (seen) => ask<Awaited<ReturnType<NonNullable<UiWire['panes']>>>>({ do: 'panes', seen }),
    views: (seen) => ask<Awaited<ReturnType<NonNullable<UiWire['views']>>>>({ do: 'views', seen }),
    // For replace and onTop. Whoever believes a wrong "Overlap" could lose a region, so this opens only once somebody has compared it with the screen in two modes.
    ...(has('drag') && { drag: async (seen: Front) => (await ask<string | null>({ do: 'drag', seen })) ?? undefined }),
    // playhead.py: for a part or a line that begins later than bar 1, and for playing from there. The numbers in the control bar have been turned by hand in the real Logic, with a script; this way through the server hasn't been tried.
    // It isn't locked: without it nobody gets their playhead back.
    playhead: (seen: Front, bar: number, beat = 1, sixteenth = 1, tick = 1) => ask<'pressed' | 'unknown'>({ do: 'playhead', seen, place: [bar, beat, sixteenth, tick] }, 'unknown'),
    // logic_locators, which needs `playhead` too. "Left Locator" has worked by hand. Nobody has seen yet whether the desk sets them.
    ...(has('locators') && { locator: (seen: Front, end: 'left' | 'right') => ask<'pressed' | 'unknown'>({ do: 'menu', path: ['Navigate', 'Go To', end === 'left' ? 'Left Locator' : 'Right Locator'], seen }, 'unknown') }),
    // logic_section, which needs `playhead` and `locators` too. The three names are from the real Edit menu. Nobody has seen yet what they do.
    ...(has('section') && { section: (seen: Front, what: keyof typeof SECTION) => ask<'pressed' | 'unknown'>({ do: 'menu', path: ['Edit', 'Cut/Insert Time', SECTION[what]], seen }, 'unknown') }),
    pane: (seen, name, shown) => ask<'pressed' | 'unknown'>({ do: 'pane', seen, name, shown }, 'unknown'),
    // lanes.py, for logic_automate, which needs `playhead` too.
    ...(has('lane') && { lane: async (seen: Front, parameter: string, plugin?: string, slot?: number) => (await ask<string | null>({ do: 'lane', seen, parameter, plugin, slot })) ?? undefined }),
    photo: async (seen) => photograph(await ask<number>({ do: 'photo', seen })),
    // slots.py and logic_sound.
    strip: {
      look: (seen) => ask<Strip>({ do: 'strip', seen }),
      insert: (seen, slot, item) => ask<'pressed' | 'unknown'>({ do: 'insert', seen, slot, item }, 'unknown'),
      load: (seen, slot, item) => ask<Loaded>({ do: 'load', seen, slot, item }, { took: 'unknown' }),
      // logic_effect.
      ...(has('effects') && { add: (seen: Front, slot: { track: string; effects: string[] }, item: string[]) => ask<'pressed' | 'unknown'>({ do: 'add', seen, slot, item }, 'unknown') }),
      // Its remove: true, which needs `effects` as well. The word `remove` is logic_remove_track's.
      ...(has('out') && { remove: (seen: Front, slot: { track: string; effects: string[]; at: number }) => ask<'pressed' | 'unknown'>({ do: 'remove', seen, slot }, 'unknown') }),
      // plug_in.py and logic_plugin.
      knobs: (seen, slot, how) => ask<PlugInKnobs>({ do: 'knobs', seen, slot, ...how }),
      turn: (seen, track, knob, to) => ask<{ knob?: PlugInKnob }>({ do: 'turn', seen, track, knob, to }, {}),
      still: (seen, track, knob) => ask<{ knob: PlugInKnob }>({ do: 'still', seen, track, knob }),
      shut: (seen, track, drawn) => ask<Pick<PlugInKnobs, 'listed'>>({ do: 'shut', seen, track, drawn }),
    } satisfies StripUi,
    // sends.py and logic_send, which needs `effects` too. runs/slots/try_send.py asks the real Logic what a send looks like.
    ...(has('sends') && { sends: {
      look: (seen, track) => ask<Send[]>({ do: 'sends', seen, track }),
      buses: (seen, track) => ask<{ bus: string; to?: string }[]>({ do: 'buses', seen, track }),
      add: (seen, slot, bus) => ask<'pressed' | 'unknown'>({ do: 'send', seen, slot, bus }, 'unknown'),
      turn: (seen, slot, db) => ask<{ db?: number | null }>({ do: 'level', seen, slot, db }, {}),
      follow: (seen, slot) => ask<Strip>({ do: 'follow', seen, slot }),
    } satisfies SendsUi }),
    dialog: {
      controls: async () => (await ask<Control[] | null>({ do: 'controls' })) ?? undefined,
      set: (seen, which, to) => ask<'pressed' | 'unknown'>({ do: 'change', seen, which, to }, 'unknown'),
      press: (seen, which) => ask<'pressed' | 'unknown'>({ do: 'push', seen, which }, 'unknown'),
      // It worked by hand with eight stems. Until logic_import_audio itself has been tried in the real Logic, it is only offered with --pretend.
      ...(has('import') && { file: pick }),
      // logic_write_part. It brings the notes in without playing them.
      midiFile: pick,
      // by_path.py: the same by the whole path, for both. It presses keys, and what they open nobody has read in the real Logic yet.
      ...(has('path') && { byPath: (seen: Control[], path: string) => ask<'pressed' | 'unknown' | 'no'>({ do: 'path', seen, path }, 'unknown') }),
    },
    // presets.py, for logic_open_patina_song.
    ...(has('patina') && { offer: (sound: string, plugIn: { name: string }, song: string) => ask<Offered>({ do: 'offer', sound, plug_in: plugIn.name, inside: ['logic-mcpl', song] }) }),
    // logic_do.
    ...(has('do') && { more: { menus: (seen: Front, only?: string[]) => ask<MenuBar>({ do: 'menus', seen, only }) } }),
  };
  return {
    surface: port('surface'),
    keys: port('keys'),
    ...(canLook && { ui }),
    clock,
    ...(quiet && { quiet: (most?: number) => press(() => ask<boolean>({ do: 'quiet', most })) }),
    check: async () => ({ ...await ask<Condition>({ do: 'check' }), crowd: loadavg()[0]! / availableParallelism() }),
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
