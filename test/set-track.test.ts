/** One track's volume, pan, mute and solo, against the simulated Logic. It says nothing about what the real one does. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desk } from '../src/desk.js';
import { LIGHT, MackieSurface } from '../src/mackie.js';
import { guessDb, guessFader, Mixer } from '../src/mixer.js';
import { SimLogic, type SimOptions, type Strip } from '../src/sim/logic.js';
import { setTrackTool } from '../src/tools/set-track.js';
import type { MidiWire } from '../src/wires.js';
import { together } from './together.js';

const BAND = ['Kick', 'Bass', 'Lead Vocal', 'Strings'];
const TWINS = ['Kick', 'Deluxe Classic', 'Deluxe Classic', 'Deluxe Classic', 'Bass'];

/** Reading the list takes a while, and what comes back can be old by then. */
function slowList(logic: SimLogic, ms: number, onRead = () => {}): void {
  const list = logic.wires.ui!.tracks.bind(logic.wires.ui);
  logic.wires.ui!.tracks = async (seen) => {
    onRead();
    const read = await list(seen);
    await new Promise<void>((resolve) => logic.clock.after(ms, resolve));
    return read;
  };
}

async function studio(tracks: SimOptions['tracks'] = BAND, wire = (surface: MidiWire) => surface, quiet?: (most?: number) => Promise<boolean>) {
  const logic = new SimLogic({ tracks });
  delete logic.wires.ui!.flip; // here the desk has to press mute and solo, too: beside-you.test.ts has the headers
  const { clock } = logic;
  const pushed: string[] = [];
  const inner = wire(logic.wires.surface);
  let says = (_: Uint8Array) => {};
  const surface = new MackieSurface({
    send: (message) => {
      const [status = 0, id = 0, value = 0] = message;
      // Letting go of everything, as on arrival, moves nothing.
      if (status !== 0xf0 && !(status === 0x90 && value === 0)) pushed.push(Buffer.from([status, id, value]).toString('hex'));
      inner.send(message);
    },
    onMessage: (listener) => {
      says = listener;
      inner.onMessage(listener);
    },
  }, () => clock.now());
  const desk = new Desk(surface, clock, quiet);
  const cancel = new AbortController();
  const mixer = new Mixer(surface, desk, logic.wires.ui, clock);
  const tool = setTrackTool(mixer);
  surface.hello();
  await clock.pass(1000);
  const set = (number: number, what: object, name = logic.tracks[number - 1]!.name) => Promise.resolve(tool.run({ track: number, name, ...what }, cancel.signal));
  return { logic, clock, surface, mixer, set, cancel, pushed, says: (...bytes: number[]) => says(Uint8Array.from(bytes)) };
}

/** The headers can't be pressed, so that the desk has to find the track. */
const byDesk = (logic: SimLogic) => { delete logic.wires.ui!.track; };

const looks = ({ name, volumeDb, pan, mute, solo }: Strip) => ({ name, volumeDb, pan, mute, solo });
const NEW = { volumeDb: 0, pan: 0, mute: false, solo: false };

test('volume, pan, mute and solo of one track, and no other track is touched', async () => {
  const { logic, clock, set, pushed } = await studio();
  const said = await clock.finish(set(3, { volumeDb: -12, pan: -20, mute: true, solo: true }));
  assert.equal(said, 'Track 3 "Lead Vocal": volume -12.0 dB (was about 0.0), pan L20 (was C), muted, soloed.');
  assert.deepEqual(logic.tracks.map(looks), BAND.map((name) => (name === 'Lead Vocal' ? { name, volumeDb: -12, pan: -20, mute: true, solo: true } : { name, ...NEW })));
  assert.equal(logic.selected, logic.tracks[0], 'the selection stays the person’s');
  assert.deepEqual(pushed, ['906a7f', 'e20234', 'b01254', '90127f', '900a7f']); // touch, fader, 20 clicks to the left, MUTE, SOLO
});

test('with LOGIC_MCPL_QUIET each button waits, on the way to another bank as well', async () => {
  let room: Awaited<ReturnType<typeof studio>>;
  let touched = -Infinity;
  const at: number[] = [], left = () => touched + 60_000 - room.clock.now();
  const typed = (inner: MidiWire): MidiWire => ({ ...inner, send: (message) => {
    inner.send(message);
    if (message[0] === 0xf0 || !message[2]) return;
    at.push(room.clock.now());
    touched = room.clock.now(); // somebody types right after each press
  } });
  room = await studio(Array.from({ length: 12 }, (_, i) => `Voice ${i + 1}`), typed, async (most) => {
    if (left() <= 0) return false;
    if (most === 0) throw new Error('Somebody types');
    while (left() > 0) await new Promise<void>((resolve) => room.clock.after(1000, resolve));
    return true;
  });
  assert.equal(await room.clock.finish(room.set(11, { solo: true }), 600_000), 'Track 11 "Voice 11": soloed.');
  assert.equal(room.logic.tracks[10]!.solo, true);
  assert.ok(at.length > 1, 'it had to change the bank');
  at.slice(1).forEach((now, i) => assert.ok(now - at[i]! >= 60_000, `${at}`));
  // Back to its bank it goes without a wait, or another time: whoever only wants to look doesn't wait for that.
  const pressed = at.length, began = room.clock.now();
  await room.clock.finish(room.mixer.goHome());
  assert.deepEqual([at.length, room.clock.now() - began < 5000], [pressed, true]);
  await room.clock.pass(61_000);
  await room.clock.finish(room.mixer.goHome());
  assert.equal(at.length, pressed + 1);
});

test('what is so already is not pushed again', async () => {
  const { clock, set, pushed } = await studio();
  assert.equal(await clock.finish(set(2, { pan: 0, mute: false, solo: false })), 'Track 2 "Bass": not soloed already, pan C already, not muted already.');
  assert.match(String(await clock.finish(set(2, { volumeDb: 0 }))), /our own estimate/);
  assert.deepEqual(pushed, []);
});

test('from one end of the pan to the other, in as many turns as it takes', async () => {
  const { logic, clock, set, pushed } = await studio([{ name: 'Kick', pan: -64 }]);
  assert.equal(await clock.finish(set(1, { pan: 63 })), 'Track 1 "Kick": pan R63 (was L64).');
  assert.equal(logic.tracks[0]!.pan, 63);
  assert.equal(pushed.length, 3);
});

/** A Logic whose faders have another scale than ours: `bend` says where a fader of ours stands on its own. */
const bent = (bend: (value: number) => number, back: (value: number) => number) => (inner: MidiWire): MidiWire => {
  const through = (message: Uint8Array, turn: (value: number) => number) => {
    const [status = 0, low = 0, high = 0] = message;
    if ((status & 0xf0) !== 0xe0) return message;
    const value = Math.max(0, Math.min(16383, Math.round(turn(low | (high << 7)))));
    return Uint8Array.of(status, value & 0x7f, value >> 7);
  };
  return { send: (message) => inner.send(through(message, bend)), onMessage: (listener) => inner.onMessage((message) => listener(through(message, back))) };
};

/** One whose decibels are `by` times ours. Both agree at 0 dB, as measured. */
const steeper = (by: number) => bent((value) => guessFader(guessDb(value) * by), (value) => guessFader(guessDb(value) / by));

test("our scale is a guess, so the volume Logic writes decides, and next time we know it", async () => {
  for (const by of [0.6, 1.6]) {
    const { logic, clock, set, pushed } = await studio(BAND, steeper(by));
    assert.match(String(await clock.finish(set(2, { volumeDb: -12 }))), /volume -1[12]\.\d dB/, `${by}`);
    assert.ok(Math.abs(logic.tracks[1]!.volumeDb + 12) < 0.15, `${by}: ${logic.tracks[1]!.volumeDb}`);
    const before = pushed.length;
    assert.ok(before > 2, 'it took more than one push');
    await clock.finish(set(3, { volumeDb: -12 }));
    assert.ok(Math.abs(logic.tracks[2]!.volumeDb + 12) < 0.15);
    assert.equal(pushed.length - before, 2, 'touch and move, once');
  }
});

test('from -9 to 0 dB our scale is Logic\'s own', () => {
  // Where the faders of a song stood in Logic 13.0.1, and what it wrote for them, in tenths.
  for (const [fader, db] of [[8178, -9], [8739, -8], [8795, -7.9], [9524, -6.6], [9874, -6], [10650, -4.5], [10889, -3.9], [11487, -2.4], [11606, -2.1], [12443, 0]] as const) {
    assert.ok(Math.abs(guessDb(fader) - db) <= 0.05, `${fader}: ${guessDb(fader)}, not ${db}`);
  }
  let below = -Infinity;
  for (let fader = 0; fader <= 16383; fader += 13) {
    assert.ok(guessDb(fader) > below || fader === 0, `${fader}: higher is louder`);
    below = guessDb(fader);
    if (fader) assert.ok(Math.abs(guessFader(below) - fader) < 0.001, `${fader}: there and back`);
  }
  assert.deepEqual([guessDb(0), guessDb(16383), guessFader(-Infinity)], [-Infinity, 6, 0]);
});

test('a volume that nobody has measured is no number, only a side', async () => {
  const at = async (wire?: Parameters<typeof studio>[1]) => {
    const all = await studio([{ name: 'Kick', volumeDb: -6 }, { name: 'Bass', volumeDb: -20 }, { name: 'Strings', volumeDb: 3 }, { name: 'Bell', volumeDb: -30 }, { name: 'Toms', volumeDb: -1 }], wire);
    const levels = async (guess?: true) => {
      await all.clock.pass(3000);
      const compare = all.mixer.levels(guess);
      const list = await all.logic.wires.ui!.tracks(await all.logic.wires.ui!.front());
      return (await all.clock.finish(compare(list))).map(({ volumeDb, volumeAbout, volumeUnder, volumeOver }) =>
        (volumeDb !== undefined ? `${volumeAbout ? 'about ' : ''}${volumeDb.toFixed(1)}` : volumeUnder !== undefined ? `under ${volumeUnder}` : volumeOver !== undefined ? `over ${volumeOver}` : '?'));
    };
    return { ...all, levels };
  };
  const { levels, clock, set } = await at();
  assert.deepEqual(await levels(), ['about -6.0', 'under -9', 'over 0', 'under -9', 'about -1.0']);
  assert.deepEqual(await levels(true), ['-6.0', '-20.0', '3.0', '-30.0', '-1.0'], 'to compare two looks our own scale is good enough');
  assert.equal(await clock.finish(set(2, { volumeDb: -16 })), 'Track 2 "Bass": volume -16.0 dB.', 'and nobody knows what it was before');
  assert.deepEqual(await levels(), ['about -6.0', '-16.0', 'over 0', 'under -16', 'about -1.0'], 'now Logic has written one');
  assert.equal(await clock.finish(set(2, { volumeDb: -12 })), 'Track 2 "Bass": volume -12.0 dB (was about -16.0).');

  // This Logic has another scale, so what was measured elsewhere counts for nothing here.
  const other = await at(steeper(1.6));
  await other.clock.finish(other.set(1, { volumeDb: -8 }));
  assert.deepEqual(await other.levels(), ['-8.0', 'under -12.8', 'over 0', 'under -12.8', 'under 0'], '-12.8 was the first try');
});

test('a Logic that never writes the volume is told apart from one that does', async () => {
  const { logic, clock, set, surface } = await studio();
  logic['say'] = () => logic.show();
  const said = String(await clock.finish(set(2, { volumeDb: -6 })));
  assert.match(said, /the fader is where -6.0 dB should be, but that is our own estimate/);
  assert.equal(surface.strip(1).label, 'Bass');
});

test('the volume is read as Logic 13 writes it, under the first strips and the last', async () => {
  const { mixer, says } = await studio();
  /** Texts at their columns, over a row of pans. */
  const row = (texts: Record<number, string>) => {
    says(0xf0, 0, 0, 0x66, 0x14, 0x12, 56, ...Array.from({ length: 55 }, (_, i) => (i % 7 ? 0x20 : 0x30)), 0xf7);
    for (const [column, text] of Object.entries(texts)) {
      says(0xf0, 0, 0, 0x66, 0x14, 0x12, 56 + Number(column), ...[...text].map((letter) => letter.charCodeAt(0)), 0xf7);
    }
    return Array.from({ length: 8 }, (_, strip) => mixer['written'](strip));
  };
  const none = undefined;
  assert.deepEqual(row({}), Array(8).fill(none));
  assert.deepEqual(row({ 0: '+0.0 dB ', 7: '+0.0 dB ', 48: '+0.0 dB' }), [0, 0, none, none, none, none, none, 0], 'as recorded');
  assert.deepEqual(row({ 14: '-12.0 dB', 47: '-12.0 dB' }), [none, none, -12, none, none, none, none, -12]);
  assert.deepEqual(row({ 42: '-oo dB ' }), [none, none, none, none, none, none, -Infinity, none]);
});

test('if Logic writes only the old volume, as it does on a touch, that is no answer', async () => {
  const { logic, clock, set, pushed } = await studio();
  const say = logic['say'].bind(logic);
  logic['say'] = (about, upper, lower) => say(about, upper, upper === 'Volume' ? '+0.0 dB' : lower);
  assert.match(String(await clock.finish(set(2, { volumeDb: -12 }))), /our own estimate/);
  assert.equal(pushed.length, 2, 'one push');
  assert.equal(logic.tracks[1]!.volumeDb, -12);
});

test('the person wins: a fader they move while we do stays where they put it', async () => {
  for (const wait of [0, 20, 60, 90, 160, 200, 500, 2300, 2400]) { // not 100 to 150: then it is still on its way when we push
    const { logic, clock, set } = await studio();
    const setting = set(2, { volumeDb: -12, pan: 10 });
    await clock.pass(wait);
    logic.tracks[1]!.volumeDb = -3;
    logic.show();
    const said = await clock.finish(setting).then(String, (error: Error) => `refused: ${error.message}`);
    await clock.pass(20_000);
    assert.equal(logic.tracks[1]!.volumeDb, -3, `${wait} ms: ${said}`);
    if (wait < 150) assert.match(said, /refused: Somebody or something has just moved this fader. Nothing was done/, `${wait} ms`);
    else if (wait < 2100) assert.match(said, /refused: .*Unknown: volume was sent.*Not tried: pan/s, `${wait} ms`);
  }
});

test('and one they move between two pushes of ours stays too', async () => {
  const { logic, clock, set, pushed } = await studio(BAND, steeper(1.6));
  const list = logic.wires.ui!.tracks.bind(logic.wires.ui);
  let reads = 0;
  logic.wires.ui!.tracks = async (seen) => {
    if (++reads === 2) {
      logic.tracks[1]!.volumeDb = -3;
      logic.show();
      await new Promise<void>((resolve) => clock.after(100, resolve));
    }
    return list(seen);
  };
  await assert.rejects(clock.finish(set(2, { volumeDb: -12, mute: true })), /^Error: The volume went to -\d+\.\d dB, not to -12.0. Somebody or something else has moved it since. Not tried: mute\.$/);
  assert.equal(logic.tracks[1]!.volumeDb, -3);
  assert.equal(pushed.length, 2);
});

test('tracks with the same letters are told apart by their order', async () => {
  const { logic, clock, set } = await studio(TWINS);
  await clock.finish(set(3, { volumeDb: -20, mute: true }));
  assert.deepEqual(logic.tracks.map((track) => track.volumeDb), [0, 0, -20, 0, 0]);
  assert.deepEqual(logic.tracks.map((track) => track.mute), [false, false, true, false, false]);
});

test('whenever a person drags a track, "done" is only said about the one that had this number when we looked', async () => {
  let [sure, wrong] = [0, 0];
  for (const [tracks, clicksBack] of [[BAND, false], [TWINS, false], [TWINS, true]] as const) {
    for (const [from, to] of [[3, 1], [1, 3], [2, 1], [0, 4]] as const) {
      for (let wait = 0; wait <= 400; wait += 10) {
        const { logic, clock, set } = await studio(tracks);
        let wanted: Strip | undefined;
        slowList(logic, 250, () => { wanted = logic.tracks[2]; });
        const setting = set(3, { mute: true });
        const drag = () => {
          const [track] = logic.tracks.splice(from, 1);
          logic.tracks.splice(to, 0, track!);
          const selected = logic.selected;
          logic.select(track!); // [guess]
          logic.show();
          // Then the lights end up as they were. Within 50 ms Logic would draw both as one, and nobody could see it; no hand is that fast.
          if (clicksBack) clock.after(100, () => logic.select(selected));
        };
        clock.after(wait, drag);
        const done = await clock.finish(setting).then(() => true, () => false);
        const muted = logic.tracks.filter((track) => track.mute);
        assert.ok(muted.length <= 1);
        if (done) {
          sure++;
          assert.ok(muted.length === 1 && muted[0] === wanted, `${from} to ${to} after ${wait} ms${clicksBack ? ', and a click back' : ''}`);
        } else if (muted.length && muted[0] !== wanted) wrong++;
      }
    }
  }
  // What is left: the drag comes just before our press, and Logic hasn't drawn it yet. Then we say that another track may have changed.
  assert.ok(sure > 60 && wrong > 0 && wrong < 80, `${sure} times sure, ${wrong} times another track`);
});

test('if anything stirs while we read the list, we look again, even if all looks as before', async () => {
  const letters = [...'Kick   '].map((letter) => letter.charCodeAt(0));
  const stirs: [string, number[][], number][] = [
    ['nothing', [], 1],
    ['another selection, and back', [[0x90, 0x19, 0x7f], [0x90, 0x19, 0]], 2],
    ['a fader, and back', [[0xe3, 0, 0x20], [0xe3, 0x1b, 0x61]], 2],
    ['the same letters again', [[0xf0, 0, 0, 0x66, 0x14, 0x12, 0, ...letters, 0xf7]], 2],
  ];
  for (const [what, messages, looks] of stirs) {
    const { logic, clock, set, says } = await studio();
    let reads = 0;
    slowList(logic, 100, () => {
      if (++reads === 1) clock.after(50, () => messages.forEach((message) => says(...message)));
    });
    assert.equal(await clock.finish(set(2, { mute: true })), 'Track 2 "Bass": muted.');
    assert.equal(reads, looks, what);
  }
});

test('a click on another track, just before or while we read, never leads to that track', async () => {
  for (const reading of [0, 100]) {
    for (let wait = 0; wait <= 300; wait += 5) {
      const { logic, clock, set } = await studio(['Keys', 'Keys', 'Bass']);
      const [first, second] = logic.tracks;
      slowList(logic, reading);
      logic.select(second!); // the list knows at once, the desk only when Logic has drawn it
      await clock.pass(wait);
      await clock.finish(set(2, { mute: true })).catch(() => {});
      assert.equal(first!.mute, false, `reading for ${reading} ms, ${wait} ms after the click`);
    }
  }
});

test('nothing is sent unless it is surely this track, surely its volume and surely safe', async () => {
  type Room = Awaited<ReturnType<typeof studio>>;
  const spoils: [string, (room: Room) => void, RegExp][] = [
    ['a dialog', ({ logic }) => logic.openDialog('Save?'), /dialog/],
    ['typing', ({ logic }) => {
      logic.front.typing = true;
      logic.wires.ui!.tracks = async () => { throw new Error('The window was read while someone types'); };
    }, /Someone is typing/],
    ['half a list', ({ logic }) => void (logic.typingAfter = 2), /couldn't be read to its end/],
    ['FLIP', ({ says }) => says(0x90, LIGHT.flip, 0x7f), /may not be volume and pan/],
    ['another page', ({ says }) => says(0xb0, 0x4b, 0x05), /may not be volume and pan/],
    ['one track across all knobs', ({ says }) => says(0xb0, 0x4a, 0x4e), /may not be volume and pan/],
    ['another name', ({ logic }) => void (logic.tracks[1]!.name = 'Tuba'), /is "Tuba", not "Bass"/],
    ['a hand on the fader', ({ says }) => says(0xe1, 0, 0x10), /just moved this fader/],
  ];
  for (const [what, spoil, why] of spoils) {
    const room = await studio();
    spoil(room);
    await room.clock.pass(what === 'a hand on the fader' ? 0 : 100);
    await assert.rejects(room.clock.finish(room.set(2, { volumeDb: -12, mute: true }, 'Bass')), (error: Error) => why.test(error.message) && /Nothing was done\.$/.test(error.message), what);
    assert.deepEqual(room.pushed, [], what);
  }
  const { clock, set, pushed, cancel } = await studio();
  await assert.rejects(clock.finish(set(2, {})), /Give at least one/);
  cancel.abort();
  await assert.rejects(clock.finish(set(2, { mute: true })), /^Error: Cancelled. Nothing was done\.$/);
  assert.deepEqual(pushed, []);
});

test('while the person plays or records, and if they begin while we read the list, it is done at once, and theirs goes on', async () => {
  for (const start of ['play', 'record'] as const) for (const first of [true, false]) {
    const { logic, clock, surface, set } = await studio();
    slowList(logic, 100);
    if (first) logic[start]();
    await clock.pass(first ? 2000 : 0);
    const setting = set(2, { volumeDb: -12, mute: true });
    if (!first) clock.after(20, () => logic[start]());
    assert.match(String(await clock.finish(setting)), /^Track 2 "Bass": volume -12\.0 dB .*muted\. Logic plays, so this could be heard at once\./);
    assert.deepEqual(logic.tracks.map(looks), BAND.map((name) => ({ name, ...NEW, ...name === 'Bass' && { volumeDb: -12, mute: true } })));
    assert.deepEqual([surface.isLit(start), logic.selected], [true, logic.tracks[0]], `${start}, ${first ? 'before' : 'meanwhile'}`);
  }
});

const PORCH = ['Deluxe Classic', 'Nylon Plucked Bass', 'Realistic Vibraphones', 'Plucked Nylon Guitar', 'Smooth and Gentle', 'Delicate Bells', 'Deluxe Classic', 'Drum Synth Kit'];
const PIECES = ['Kick', 'Snare', 'Clap', 'Hi-Hat', 'Tom', 'Crash', 'Ride', 'Cowbell'];

test('a drum kit brings a stack of tracks, and the eight before them can still be set, whether it is open or closed', async () => {
  for (const closed of [false, true]) {
    for (const number of [8, 7, 5, 1]) { // the last strip, a twin, a name of its own, the first strip
      const { logic, clock, set } = await studio([...PORCH, ...PIECES.map((name) => ({ name, noHeader: closed }))]);
      if (closed) {
        const list = logic.wires.ui!.tracks.bind(logic.wires.ui);
        logic.wires.ui!.tracks = async (seen) => ({ ...await list(seen), shut: [8] });
      }
      logic.select(logic.tracks[7]!); // the kit went to the selected track
      await clock.pass(3000);
      assert.match(String(await clock.finish(set(number, { volumeDb: -16 }))), /volume -16\.0 dB/, `track ${number}`);
      assert.deepEqual([...logic.tracks, logic.stereoOut, logic.master].flatMap(({ volumeDb }, i) => (volumeDb ? [i + 1] : [])), [number]);
    }
  }
});

test('in a long song the desk goes where the selection goes, and to other banks and back for what is set there', async () => {
  const { logic, clock, set, pushed } = await studio([...PORCH, ...PIECES, ...PORCH]);
  assert.equal(await clock.finish(set(18, { mute: true })), 'Track 18 "Nylon Plucked Bass": muted.');
  assert.deepEqual(pushed.splice(0), [RIGHT, RIGHT, '90117f', LEFT, LEFT]);
  assert.equal(logic.selected, logic.tracks[0]);
  logic.select(logic.tracks[17]!);
  await clock.pass(3000);
  assert.equal(await clock.finish(set(2, { mute: true })), 'Track 2 "Nylon Plucked Bass": muted.', 'its double is in view');
  assert.deepEqual(pushed, [LEFT, LEFT, '90117f', RIGHT, RIGHT]);
  assert.deepEqual(logic.tracks.flatMap((track, i) => (track.mute ? [i + 1] : [])), [2, 18]);
});

test('tracks that the list does not have are never taken for those of the same name that it has', async () => {
  const hidden = (names: string[]) => names.map((name) => ({ name, noHeader: true }));
  const songs: [string, Parameters<typeof studio>[0], { shut?: number[]; more?: boolean }, number, number][] = [ // what the list says of those, selected, wanted
    ['the selected one is among them', [...PORCH, ...hidden(PORCH)], {}, 10, 4],
    ['they are in a closed stack at the end, and the person has moved the desk there', [...PORCH, ...hidden(PORCH)], { shut: [8] }, 8, 4],
    ['they are below the window, and the person has moved the desk there', [...PORCH, ...hidden(PORCH)], { more: true }, 8, 4],
    ['they are in a closed stack further up', ['Kick', 'Bass', 'Choir', ...hidden(['Piano', 'Organ', 'Flute']), 'Vocals', 'Snare', 'Piano', 'Organ', 'Flute'], { shut: [3] }, 1, 10],
  ];
  for (const [what, song, unseen, selected, wanted] of songs) {
    const { logic, clock, set, pushed } = await studio(song);
    const list = logic.wires.ui!.tracks.bind(logic.wires.ui);
    logic.wires.ui!.tracks = async (seen) => ({ ...await list(seen), ...unseen });
    logic.select(logic.tracks[selected - 1]!);
    await clock.pass(3000);
    if (selected === 8) {
      logic['first'] = 8;
      logic.show();
      await clock.pass(1000);
    }
    await assert.rejects(clock.finish(set(wanted, { mute: true })), /Ask again with select: true in logic_set_track\. If that doesn't settle it, the person can select the track in Logic\. Nothing was done/, what);
    assert.deepEqual(pushed, [], what);
  }
});

/** `shut`: the closed stacks, as the real helper names them. */
function closedStacks(logic: SimLogic, shut: number[]): void {
  const list = logic.wires.ui!.tracks.bind(logic.wires.ui);
  logic.wires.ui!.tracks = async (seen) => ({ ...await list(seen), shut });
}
const mutedOf = (logic: SimLogic) => logic.tracks.flatMap((track, i) => (track.mute ? [i + 1] : []));
const [LEFT, RIGHT] = ['902e7f', '902f7f'];

test('if the kit takes the selection to a drum of its own, the desk is at another bank, and select brings track 8 back', async () => {
  for (const closed of [false, true]) {
    const { logic, clock, set, pushed } = await studio([...PORCH, ...PIECES.map((name) => ({ name, noHeader: closed }))]);
    byDesk(logic);
    if (closed) closedStacks(logic, [8]);
    logic.select(logic.tracks[9]!);
    await clock.pass(3000);
    if (closed) await assert.rejects(clock.finish(set(8, { volumeDb: -16 })), /Nothing was done/);
    else assert.match(String(await clock.finish(set(8, { volumeDb: -5 }))), /^Track 8 "Drum Synth Kit": volume -5\.0 dB/); // then the list has them all, and the desk can count
    assert.equal(logic.selected, logic.tracks[9]);
    assert.equal(pushed.splice(0).length, closed ? 0 : 4); // there, touch, move, and back
    const said = String(await clock.finish(set(8, { volumeDb: -16, select: true })));
    assert.match(said, /^Track 8 "Drum Synth Kit": selected, volume -16\.0 dB/);
    assert.equal(logic.selected, logic.tracks[7]);
    assert.deepEqual([...logic.tracks, logic.stereoOut, logic.master].flatMap(({ volumeDb }, i) => (volumeDb ? [i + 1] : [])), [8]);
    assert.deepEqual(pushed.slice(0, 2), [LEFT, '901f7f']);
  }
});

test('select goes by the number in the header: twins, a second bank and a shared strip are no trouble, and the desk stays still', async () => {
  // As in the song that had seven tracks "Deluxe Classic": Logic gives both tracks "GM Device 1" one strip [measured].
  const { logic, clock, set, pushed } = await studio([{ name: 'GM Device 1', kind: 'external' }, ...Array<string>(7).fill('Deluxe Classic'), 'Flute', 'Flute']);
  logic.tracks.push({ ...logic.tracks[0]!, shares: logic.tracks[0] });
  for (const number of [3, 8, 2, 10, 9, 11, 1]) {
    const { name } = logic.tracks[number - 1]!;
    assert.equal(await clock.finish(set(number, { select: true })), `Track ${number} "${name}": selected.`);
    assert.equal(logic.selected, logic.tracks[number - 1]);
  }
  assert.equal(await clock.finish(set(1, { select: true })), 'Track 1 "GM Device 1": selected already.');
  assert.deepEqual(pushed, []);
  assert.match(String(await clock.finish(set(5, { select: true, volumeDb: -9 }))), /^Track 5 "Deluxe Classic": selected, volume -9\.0 dB/);
  assert.deepEqual(logic.tracks.map(({ volumeDb }) => volumeDb), [0, 0, 0, 0, -9, 0, 0, 0, 0, 0, 0]);
});

test('a header that was pressed for nothing is not pressed again: the desk selects the track', async () => {
  const { logic, clock, set } = await studio(TWINS);
  let presses = 0;
  logic.wires.ui!.track = async () => { presses++; return 'unknown'; };
  assert.equal(await clock.finish(set(3, { select: true })), 'Track 3 "Deluxe Classic": selected.');
  assert.deepEqual([presses, logic.selected], [1, logic.tracks[2]]);
});

test('if neither the header nor the desk selects the track, nothing is pressed a second time', async () => {
  const { logic, clock, set, pushed } = await studio(TWINS);
  let presses = 0;
  logic.wires.ui!.track = async () => { presses++; return 'unknown'; };
  logic.select = () => {};
  await assert.rejects(clock.finish(set(3, { select: true, mute: true })), /^Error: Track 1 "Kick" is the selected one now, not this one\..* Not tried: mute\.$/);
  await assert.rejects(clock.finish(set(3, { select: true })), /hasn't answered our last push on select.*Nothing was done/);
  assert.deepEqual([presses, pushed, mutedOf(logic)], [1, ['901a7f'], []]);
});

test('select finds a track three banks away, and does nothing if it is selected already', async () => {
  const song = [...PORCH, ...PIECES, ...PORCH, 'Violin', 'Cello', 'Harp', 'Flute', 'Oboe', 'Horn'];
  const { logic, clock, set, pushed } = await studio(song);
  byDesk(logic);
  assert.equal(await clock.finish(set(28, { select: true })), 'Track 28 "Flute": selected.');
  assert.equal(logic.selected, logic.tracks[27]);
  assert.deepEqual(pushed.filter((message) => message === RIGHT).length, 3);
  const before = pushed.length;
  assert.equal(await clock.finish(set(28, { select: true })), 'Track 28 "Flute": selected already.');
  assert.equal(pushed.length, before);
  // Two banks that look the same: then nobody can tell whether there is another one.
  const wall = await studio([...Array<string>(24).fill('Deluxe Classic'), 'Flute']);
  byDesk(wall.logic);
  await assert.rejects(wall.clock.finish(wall.set(25, { select: true })), /Select it in Logic by hand. Nothing was done/);
});

test('without the headers, of twins none is tried, and the desk goes back to where it was', async () => {
  for (const selected of [1, 12]) {
    const { logic, clock, surface, set, pushed } = await studio([...PORCH, ...PIECES, ...PORCH]);
    byDesk(logic);
    logic.select(logic.tracks[selected - 1]!);
    await clock.pass(3000);
    const labels = () => Array.from({ length: 8 }, (_, i) => surface.strip(i).label);
    const before = labels();
    await assert.rejects(clock.finish(set(18, { select: true, mute: true })), /Select it in Logic by hand. Nothing was done\.$/);
    assert.deepEqual(labels(), before, `from track ${selected}`);
    assert.ok(pushed.length > 0 && pushed.every((message) => [LEFT, RIGHT].includes(message)));
    assert.equal(logic.selected, logic.tracks[selected - 1]);
  }
});

test('if select hits a double that the list does not have, it says so, and nothing else is done', async () => {
  const { logic, clock, set } = await studio([...PORCH, ...PORCH.map((name) => ({ name, noHeader: true }))]);
  byDesk(logic);
  closedStacks(logic, [8]);
  logic.select(logic.tracks[9]!);
  await clock.pass(3000);
  await assert.rejects(clock.finish(set(4, { select: true, mute: true })), /^Error: Unknown: select was pressed once.*Look with logic_session before you try again\. Not tried: mute\.$/);
  assert.deepEqual(mutedOf(logic), []);
});

test('the person wins: a track they select during our search or after our press stays selected', async () => {
  const counts = { before: 0, after: 0, sure: 0, crossed: 0 };
  for (const clicked of [1, 3, 12]) {
    for (let wait = 40 * clicked; wait <= 6500; wait += 230) {
      const { logic, clock, set, pushed } = await studio([...PORCH, ...PIECES]);
      byDesk(logic);
      logic.select(logic.tracks[9]!);
      await clock.pass(3000);
      let pressed: boolean | undefined;
      clock.after(wait, () => {
        pressed = pushed.includes('901f7f');
        logic.select(logic.tracks[clicked - 1]!);
      });
      const said = await clock.finish(set(8, { select: true })).then(String, (error: Error) => error.message);
      const click = `${clicked} after ${wait} ms, ${pressed === undefined ? 'later than all' : pressed ? 'after our press' : 'before'}: ${said}`;
      if (pressed === false && /Nothing was done/.test(said)) counts.before++;
      else if (pressed === false && wait > 100) { // the desk went to their bank just before our press arrived, or we hadn't seen it yet
        counts.crossed++;
        assert.match(said, /is the selected one now, not this one|: selected\.$/, click);
      }
      else if (pressed) counts.after++;
      if (said.endsWith('selected.')) counts.sure++;
      await clock.pass(10_000);
      if (pressed !== false || /Nothing was done/.test(said)) assert.equal(logic.selected, logic.tracks[clicked - 1], click);
    }
  }
  assert.ok(counts.before > 20 && counts.after > 1 && counts.sure > 1 && counts.crossed < 4, JSON.stringify(counts));
});

test('what a passing message leaves of a name is not taken for a name', async () => {
  const eight = ['Kick', 'Bass', 'Choir', 'Piano', 'Organ', 'Flute', 'Snare', 'Acid'];
  for (const wait of [40, 500, 1900, 2100]) { // the last strip shows the "d" of "Selected" for two seconds
    const { logic, clock, surface, set, pushed } = await studio(eight);
    logic.select(logic.tracks[7]!);
    await clock.pass(wait);
    assert.equal(surface.strip(7).label, wait < 2000 ? 'd' : 'Acid');
    assert.equal(await clock.finish(set(8, { volumeDb: -6, pan: 5 })), 'Track 8 "Acid": volume -6.0 dB (was about 0.0), pan R5 (was C).', `${wait} ms`);
    assert.equal(pushed.length, 3, 'touch, fader and knob, once each');
  }
  // "Acid" is in the next bank. The "d" is on Harp's strip, and no other name has one.
  const { logic, clock, set, pushed } = await studio([...eight.slice(0, 7), 'Harp', 'Violin', 'Acid']);
  byDesk(logic);
  logic.select(logic.tracks[6]!);
  await clock.pass(100);
  assert.equal(await clock.finish(set(10, { select: true })), 'Track 10 "Acid": selected.');
  assert.deepEqual(pushed, [LEFT, RIGHT, '901d7f']);
});

test('a letter that never leaves the gap keeps nothing from being set', async () => {
  const { clock, set, says } = await studio();
  says(0xf0, 0, 0, 0x66, 0x14, 0x12, 55, 0x21, 0xf7);
  assert.equal(await clock.finish(set(2, { mute: true })), 'Track 2 "Bass": muted.');
});

test('if the person selects the very track we are looking for, nothing is pressed', async () => {
  for (const wait of [100, 1500, 3000, 4100, 5500]) { // the click covers the letters for a while
    const { logic, clock, set, pushed } = await studio([...PORCH, ...PIECES]);
    byDesk(logic);
    logic.select(logic.tracks[9]!);
    await clock.pass(3000);
    clock.after(wait, () => logic.select(logic.tracks[7]!));
    assert.equal(await clock.finish(set(8, { select: true })), 'Track 8 "Drum Synth Kit": selected.', `after ${wait} ms`);
    assert.ok(!pushed.includes('901f7f'));
  }
});

test('what is selected in the end is what the list says once the light has come, not what we pressed for', async () => {
  // A person clicks another track just after our press.
  const { logic, clock, set } = await studio(BAND);
  const press = logic.select.bind(logic);
  logic.select = (target) => {
    press(target);
    if (target === logic.tracks[1]) clock.after(40, () => press(logic.tracks[2]!));
  };
  await assert.rejects(clock.finish(set(2, { select: true, mute: true })), /^Error: Track 3 "Lead Vocal" is the selected one now, not this one\..* Not tried: mute\.$/);
  assert.deepEqual(mutedOf(logic), []);

  // The list is slower than the desk.
  const slow = await studio(BAND);
  const list = slow.logic.wires.ui!.tracks.bind(slow.logic.wires.ui);
  const [first] = slow.logic.tracks;
  let known = first;
  const select = slow.logic.select.bind(slow.logic);
  slow.logic.select = (target) => {
    select(target);
    slow.clock.after(60, () => { known = target; });
  };
  slow.logic.wires.ui!.tracks = async (seen) => {
    const { tracks, all } = await list(seen);
    return { tracks: tracks.map((track) => ({ ...track, selected: slow.logic.tracks[track.number - 1] === known })), all };
  };
  assert.equal(await slow.clock.finish(slow.set(2, { select: true })), 'Track 2 "Bass": selected.');

  // Two are selected all the time.
  const both = await studio(BAND);
  const { ui } = both.logic.wires, one = ui!.tracks.bind(ui), track = ui!.track!.bind(ui);
  ui!.track = (seen, which) => track(seen, which); // the pretended Logic doesn't know of the second one, and would take it for a click
  ui!.calm = async () => {};
  ui!.tracks = async (seen) => {
    const { tracks, all } = await one(seen);
    return { tracks: tracks.map((track) => ({ ...track, selected: track.selected || track.number === 4 })), all };
  };
  await assert.rejects(both.clock.finish(both.set(2, { select: true })), /^Error: Unknown: select was pressed once/);
});

test('select goes through during playback and in a take, and both go on; behind a dialog it does not', async () => {
  for (const start of ['play', 'record'] as const) {
    const { logic, clock, surface, set } = await studio([...PORCH, ...PIECES]);
    logic[start]();
    await clock.pass(2000);
    assert.equal(await clock.finish(set(3, { select: true })), 'Track 3 "Realistic Vibraphones": selected.');
    assert.deepEqual([logic.selected, surface.isLit(start)], [logic.tracks[2], true], start);
  }
  const { logic, clock, set, pushed } = await studio([...PORCH, ...PIECES]);
  logic.openDialog('Save?');
  await clock.pass(100);
  await assert.rejects(clock.finish(set(3, { select: true })), (error: Error) => /dialog/.test(error.message) && error.message.endsWith('Nothing was done.'));
  assert.deepEqual(pushed, []);
});

test('whichever track a person selects in a long song, and whenever: no other track is set and called done', async () => {
  let sure = 0;
  for (const to of [1, 6, 8, 12, 17, 22]) {
    for (let wait = 0; wait <= 400; wait += 10) {
      const { logic, clock, set } = await studio([...PORCH, ...PIECES, ...PORCH]);
      slowList(logic, 100);
      clock.after(wait, () => logic.select(logic.tracks[to]!));
      const done = await clock.finish(set(2, { mute: true })).then(() => true, () => false);
      const muted = logic.tracks.flatMap((track, i) => (track.mute ? [i + 1] : []));
      if (done) {
        sure++;
        assert.deepEqual(muted, [2], `${to + 1} selected after ${wait} ms`);
      }
    }
  }
  assert.ok(sure > 60, `${sure} times sure`);
});

test('an order that proves nothing: it says so and leaves all as it is', async () => {
  // Seven tracks, but the desk shows a strip too few for that, as if two of them shared one.
  const { logic, clock, set, pushed } = await studio(Array<string>(6).fill('Deluxe Classic'));
  const read = logic.wires.ui!.tracks.bind(logic.wires.ui);
  logic.wires.ui!.tracks = async (seen) => {
    const { tracks, all } = await read(seen);
    return { tracks: [...tracks, { ...tracks[0]!, number: 7, selected: false }], all };
  };
  await assert.rejects(clock.finish(set(5, { mute: true })), /Ask again with select: true in logic_set_track\. If that doesn't settle it, the person can select the track in Logic\. Nothing was done/);
  assert.deepEqual(pushed, []);
  logic.select(logic.tracks[4]!);
  await clock.pass(3000);
  assert.equal(await clock.finish(set(5, { mute: true })), 'Track 5 "Deluxe Classic": muted.');
  assert.deepEqual(logic.tracks.map((track) => track.mute), [false, false, false, false, true, false]);
});

test('the Master is never moved instead of a track with a similar name', async () => {
  for (const selected of [0, 2, 4]) {
    const { logic, clock, set } = await studio(['Keys 2', 'Keys 2', 'Keys 2', 'Stereo Outro', 'Master Keys']);
    logic.select(logic.tracks[selected]!);
    await clock.pass(3000);
    assert.match(String(await clock.finish(set(5, { volumeDb: -14 }))), /^Track 5 "Master Keys": volume -14\.0 dB/);
    assert.deepEqual([...logic.tracks, logic.stereoOut, logic.master].map(({ volumeDb }) => Math.round(volumeDb)), [0, 0, 0, 0, -14, 0, 0]);
  }
});

test('of eight tracks with one name, each can be set, whichever is selected', async () => {
  for (const [wanted, selected] of [[8, 1], [5, 1], [1, 8], [8, 8]] as const) {
    const { logic, clock, set } = await studio(Array<string>(8).fill('Deluxe Classic')); // no output in view behind them
    logic.select(logic.tracks[selected - 1]!);
    await clock.pass(3000);
    assert.equal(await clock.finish(set(wanted, { mute: true })), `Track ${wanted} "Deluxe Classic": muted.`);
    assert.deepEqual(logic.tracks.flatMap((track, i) => (track.mute ? [i + 1] : [])), [wanted]);
  }
});

test('with another track soloed nobody can see what is muted, and with a dialog nothing at all', async () => {
  const { logic, clock, set } = await studio();
  await clock.finish(set(1, { solo: true }));
  await assert.rejects(clock.finish(set(2, { volumeDb: -6, mute: true })), /^Error: Track 2 "Bass": volume -6.0 dB \(was about 0.0\). While any track is soloed.*End the solo first. Not set: mute\.$/);
  assert.equal(logic.tracks[1]!.mute, false);
  assert.equal(await clock.finish(set(1, { solo: false, mute: true })), 'Track 1 "Kick": not soloed, muted.');
});

test('a press that Logic has not answered is not made a second time', async () => {
  const { logic, clock, set, pushed } = await studio();
  const show = logic.show.bind(logic);
  logic.show = () => {}; // it has heard us, but draws nothing
  await assert.rejects(clock.finish(set(2, { mute: true, pan: 5 })), /Unknown: pan was sent.*another track may have changed instead.*Not tried: mute/s);
  await assert.rejects(clock.finish(set(2, { pan: 5 })), /hasn't answered our last push on pan.*Nothing was done/);
  assert.equal(pushed.length, 1);
  logic.show = show;
  logic.show();
  await clock.pass(10_000);
  assert.equal(await clock.finish(set(2, { pan: 5 })), 'Track 2 "Bass": pan R5 already.');
});

test('cancelled between two values, it stops there and says what is done', async () => {
  const { logic, clock, set, cancel } = await studio();
  const setting = set(2, { volumeDb: -12, pan: 10, mute: true });
  await clock.pass(1000);
  cancel.abort();
  await assert.rejects(clock.finish(setting), /^Error: Track 2 "Bass": volume -12.0 dB \(was about 0.0\). Cancelled. Not set: pan, mute\.$/);
  assert.deepEqual(looks(logic.tracks[1]!), { name: 'Bass', ...NEW, volumeDb: -12 });
});

test('a fader that may only have its first value is not known', async () => {
  const { logic, clock, mixer, says } = await studio([{ name: 'Kick' }, { name: 'Bass', volumeDb: -Infinity }, { name: 'Strings', volumeDb: -6 }]);
  const levels = async () => {
    await clock.pass(1000);
    const compare = mixer.levels();
    const list = await logic.wires.ui!.tracks(await logic.wires.ui!.front());
    return (await clock.finish(compare(list))).map(({ volumeDb }) => (volumeDb === undefined ? '?' : volumeDb.toFixed(1)));
  };
  assert.deepEqual(await levels(), ['0.0', '?', '-6.0']); // all the way down, or never said
  logic.tracks[1]!.volumeDb = -3;
  logic.show();
  assert.deepEqual(await levels(), ['0.0', '-3.0', '-6.0']);
  logic.tracks[1]!.volumeDb = -Infinity;
  logic.show();
  assert.deepEqual(await levels(), ['0.0', '-Infinity', '-6.0']); // now Logic has moved it there
  says(0xe0, 0x00, 0x40); // the last message of the recorded greeting
  assert.deepEqual(await levels(), ['?', '-Infinity', '-6.0']);
});

test('a first value on the desk is no volume the track had, and nothing is "so already" because of it', async () => {
  for (const [volumeDb, wanted] of [[-4, -12], [-4, -9], [-9, -9], [-20, -7]] as const) {
    const { logic, clock, set, says } = await studio([{ name: 'Kick', volumeDb }, { name: 'Bass' }]);
    says(0xe0, 0x00, 0x40); // the last message of the recorded greeting: about -9.0 dB
    await clock.pass(1000);
    assert.equal(await clock.finish(set(1, { volumeDb: wanted })), `Track 1 "Kick": volume ${wanted.toFixed(1)} dB.`);
    assert.equal(logic.tracks[0]!.volumeDb.toFixed(1), wanted.toFixed(1));
    // Now it is known.
    assert.equal(await clock.finish(set(1, { volumeDb: -30 })), `Track 1 "Kick": volume -30.0 dB (was about ${wanted.toFixed(1)}).`);
  }
  const { clock, set } = await studio([{ name: 'Kick' }, { name: 'Bass', volumeDb: -Infinity }]); // the fader is at the bottom, or was never said
  assert.equal(await clock.finish(set(2, { volumeDb: -12 })), 'Track 2 "Bass": volume -12.0 dB.');
});

test('a first value on the desk, and Logic has another scale, writes only the old volume, or hears nothing', async () => {
  const start = async (wanted: number, wire?: Parameters<typeof studio>[1], change: (logic: SimLogic) => void = () => {}) => {
    const { logic, clock, set, says } = await studio([{ name: 'Kick', volumeDb: -4 }, { name: 'Bass' }], wire);
    says(0xe0, 0x00, 0x40);
    change(logic);
    await clock.pass(1000);
    return { logic, said: await clock.finish(set(1, { volumeDb: wanted })).then(String, (error: Error) => error.message) };
  };
  const scale = steeper(1.6);
  const other = await start(-12, scale);
  assert.equal(other.said, 'Track 1 "Kick": volume -12.0 dB.');
  assert.ok(Math.abs(other.logic.tracks[0]!.volumeDb + 12) < 0.15);

  const onlyOld = (logic: SimLogic) => {
    const say = logic['say'].bind(logic);
    let had = '-4.0 dB';
    logic['say'] = (about, upper, lower) => {
      say(about, upper, upper === 'Volume' ? had : lower);
      if (upper === 'Volume') logic.clock.after(100, () => { had = lower; });
    };
  };
  const old = await start(-12, undefined, onlyOld);
  assert.equal(old.said, 'Track 1 "Kick": volume -12.0 dB.');
  assert.equal(old.logic.tracks[0]!.volumeDb.toFixed(1), '-12.0');
  const both = await start(-12, scale, onlyOld);
  assert.equal(both.said, `Track 1 "Kick": the fader is where -12.0 dB should be, but that is our own estimate: Logic hasn't written the volume.`);
  assert.ok(Math.abs(both.logic.tracks[0]!.volumeDb + 12) < 0.15);

  const deaf = await start(-9, undefined, (logic) => { logic.gremlin = (_, where) => (where === 'logic' ? 'lost' : 'arrives'); });
  assert.match(deaf.said, /^Unknown: volume was sent/);
});

test('a track gets a name, and what was ours on it stays ours', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums'] });
  assert.match(await ask('logic_add_track'), /^Track 2 "Inst 2" is new/);
  assert.equal(await ask('logic_set_track', { track: 2, name: 'Inst 2', newName: ' Melody ' }), 'Track 2 "Inst 2": called "Melody" now.');
  assert.deepEqual(logic.tracks.map(({ name }) => name), ['Drums', 'Melody']);
  assert.match(await ask('logic_session'), /"Melody"/);
  assert.match(await ask('logic_sound', { track: 2, name: 'Melody', sound: 'ES2' }), /^Track 2 "Melody" has "ES2" now, in place of "E-Piano"\./, 'nobody has to say what it replaces');
  assert.match(await ask('logic_sound', { track: 2, name: 'Melody', sound: 'Sculpture > Solo Cello' }), /Its setting is "Solo Cello"/);
  assert.equal(logic.tracks[1]!.name, 'Melody', 'the name stays when a setting comes');
  assert.match(await ask('logic_set_track', { track: 2, name: 'Inst 2', newName: 'Bass' }), /Nothing was done\.$/, 'the old name is no check any more');
  await hangUp();
});

test('a name comes last, and it is said if two are the same, or if nobody can tell', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums', 'Inst 2'] });
  assert.match(await ask('logic_set_track', { track: 2, name: 'Inst 2', newName: 'Drums', mute: true }), /^Track 2 "Inst 2": muted, called "Drums" now, as another track is, too\.$/);
  assert.equal(logic.selected, logic.tracks[0], 'only the name needed the selection');
  assert.equal(await ask('logic_set_track', { track: 2, name: 'Drums', newName: 'Drums' }), 'Track 2 "Drums": called that already.');
  for (const newName of ['  ', 'two\nlines']) assert.match(await ask('logic_set_track', { track: 2, name: 'Drums', newName }), /newName has to be one line with something in it\. Nothing was done\.$/);
  logic.deaf.add('rename');
  assert.match(await ask('logic_set_track', { track: 2, name: 'Drums', newName: 'Bass' }), /^Unknown: the name "Bass" was given once, and the track list says "Drums"\. It may still come\./);
  await hangUp();
});

test('for a name Logic is never brought to the front', async () => {
  const { logic, ask, hangUp } = await together('mcp', { tracks: ['Drums'] });
  await ask('logic_add_track');
  logic.behind = true;
  assert.match(await ask('logic_set_track', { track: 2, name: 'Inst 2', newName: 'Melody' }), /A track's name can't be written while Logic is in the background, and it isn't brought to the front for that/);
  assert.deepEqual([logic.tracks[1]!.name, logic.behind], ['Inst 2', true]);
  logic.behind = false;
  assert.equal(await ask('logic_set_track', { track: 2, name: 'Inst 2', newName: 'Melody' }), 'Track 2 "Inst 2": called "Melody" now.');
  assert.equal(logic.tracks[1]!.name, 'Melody');
  await hangUp();
});

test('where no name can be given, nobody is told that it can', async () => {
  const { set, clock } = await studio();
  assert.ok(!('newName' in setTrackTool({} as Mixer).args!));
  await assert.rejects(clock.finish(set(2, { newName: 'Low End' })), /can't get another name from here yet\. Nothing was done\.$/);
  for (const what of [{ monitor: true }, { mute: true, monitor: false }, { arm: true }]) await assert.rejects(clock.finish(set(2, what)), /can't be switched in the open song from here yet\. Nothing was done\.$/);
});
