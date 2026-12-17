/** logic_plugin against the simulated Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canBeOne } from '../src/instruments.js';
import { theKnob } from '../src/movers.js';
import { knobsInWindows, type Turnable } from '../src/plug-in.js';
import { together } from './together.js';

const LEAD = { track: 1, name: 'Lead' };
const TRACKS = [{ name: 'Lead', kind: 'instrument' as const, instrument: 'RetroSyn', effects: ['Comp', 'Chroma', 'Comp'] }, { name: 'Voice', kind: 'audio' as const }];

test('what is on a track', async () => {
  const { ask } = await together('mcp', { tracks: TRACKS });
  assert.equal(await ask('logic_plugin', LEAD), 'Track 1 "Lead". Instrument: "RetroSyn". Effects from the top: 1 "Comp", 2 "Chroma", 3 "Comp".');
  assert.equal(await ask('logic_plugin', { track: 2, name: 'Voice' }), 'Track 2 "Voice". It has no instrument slot. Effects from the top: none.');
});

test('every knob by name, in the words of Logic', async () => {
  const { ask } = await together('mcp', { tracks: TRACKS });
  const said = ['"RetroSyn" on track 1 "Lead", 9 knobs.', '"Oscillator 1 Shape (knob 1)": 0.000 (0 % of its range)', '"Oscillator 1 Shape (knob 2)": 0.400 (40 % of its range)', 'Global:', '"Output Volume": -6.5 dB (56 % of its range)', 'Filter:', '"Cutoff": 0.484 (48 % of its range)', '"Filter Type": LP 24dB Lush',
    '"Mono": on', '"Filter State": Active (of Bypass, Active)', '"Width": at 25 % of its range', '"Bend": Logic doesn\'t say (Slider) (greyed out)'].join('\n');
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'instrument' }), said);
  for (const plugin of ['retrosyn', 'RetroSyn > ?', 'RetroSyn >']) assert.equal(await ask('logic_plugin', { ...LEAD, plugin }), said, plugin);
  for (const plugin of ['?', '']) assert.equal(await ask('logic_plugin', { ...LEAD, plugin }), await ask('logic_plugin', LEAD), 'what there is');
});

test('an effect, by name or by its place', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  logic.slots.knobsOf.Comp = { missing: 2, knobs: [{ name: 'Ratio', kind: 'Slider', value: 18, shows: '2.1:1' }] };
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'Comp', slot: 3 }), '"Comp" in slot 3 on track 1 "Lead", 1 knob. 2 more are in Logic\'s list, but can\'t be read or have no name.\n"Ratio": 2.1:1');
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Comp' }), /^"Comp" can be "Comp" in slot 1 or "Comp" in slot 3: say which with `slot`\. Track 1/);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Comp', slot: 2 }), /^Slot 2 has "Chroma", not "Comp"\./);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Echo' }), /^It has no "Echo"\. Track 1 "Lead"\. Instrument/);
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'Chroma' }), 'Which knobs "Chroma" in slot 2 on track 1 "Lead" has, nobody can say here. '
    + `This pretended Logic knows only the knobs of ${Object.keys(logic.slots.knobsOf).join(', ')}. That says nothing about the real Logic. Nothing was read.`);
  logic.slots.knobsOf.Chroma = { missing: 3, knobs: [] };
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Chroma' }), /^Logic lists no knob that can be read for "Chroma" in slot 2 on track 1 "Lead"\. 3 more are in Logic's list/);
});

test('a plug-in is found by its name in the menu and by what its slot says, and if two can be meant, both are named', async () => {
  const { ask } = await together('mcp', { tracks: [{ name: 'Lead', kind: 'instrument', instrument: 'E-Piano', effects: ['Tape Dly', 'ChromaVerb', 'ChromaGlow', 'Distortion'] }] });
  const delay = await ask('logic_plugin', { ...LEAD, plugin: 'Tape Dly' }), room = await ask('logic_plugin', { ...LEAD, plugin: 'ChromaVerb' });
  assert.match(delay, /^"Tape Dly" in slot 1 on track 1 "Lead", 6 knobs\./);
  for (const plugin of ['Tape Delay', 'tape delay', 'TapeDelay']) assert.equal(await ask('logic_plugin', { ...LEAD, plugin }), delay);
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'Tape Delay', slot: 1 }), delay);
  assert.equal(await ask('logic_plugin', { ...LEAD, plugin: 'Chroma', slot: 2 }), room);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Chroma' }), /^"Chroma" can be "ChromaVerb" in slot 2 or "ChromaGlow" in slot 3: say which with `slot`\. Track 1 "Lead"\./);
  assert.match(await ask('logic_plugin', { ...LEAD, plugin: 'Distortion II' }), /^It has no "Distortion II"\. Track 1 "Lead"\./, 'that is another one');
});

test('which names can mean one plug-in', () => {
  for (const [one, other] of [['Tape Delay', 'Tape Dly'], ['Vintage Electric Piano', 'E-Piano'], ['Retro Synth', 'RetroSyn'], ['Compressor', 'Comp'], ['Patina Test', 'Patina Te'], ['Vintage B3 Organ', 'Vintage B3']] as const) {
    assert.ok(canBeOne(one, other) && canBeOne(other, one), `${one}, ${other}`);
  }
  for (const [one, other] of [['Distortion', 'Distortion II'], ['Patina', 'Patina Test'], ['Echo', 'EnVerb'], ['ES1', 'ES2'], ['Pro-Q 3', 'Pro-Q 4'], ['Channel EQ', 'C'], ['音', '声']] as const) {
    assert.ok(!canBeOne(one, other) && !canBeOne(other, one), `${one}, ${other}`);
  }
});

const SYNTH = { ...LEAD, plugin: 'instrument' };
const set = (...wishes: [knob: string, to: string][]) => ({ set: wishes.map(([knob, to]) => ({ knob, to })) });

test('knobs are turned until Logic shows what was asked for, and the window is closed again', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  assert.equal(await ask('logic_plugin', { ...SYNTH, ...set(['output volume', '-11 dB'], ['Oscillator 1 Shape (knob 2)', '0.75'], ['Filter Type', 'HP 12dB'], ['Mono', 'off'], ['Filter State', 'bypass'], ['Cutoff', '0.484']) }),
    '"RetroSyn" on track 1 "Lead": "Output Volume" -11.0 dB (was -6.5 dB), "Oscillator 1 Shape (knob 2)" 0.750 (was 0.400), "Filter Type" HP 12dB (was LP 24dB Lush), "Mono" off (was on), "Filter State" Bypass (was Active), "Cutoff" 0.484 already.');
  const { knobs } = logic.slots.knobsOf.RetroSyn!;
  assert.deepEqual([knobs[0]!.value, knobs[1]!.value, knobs[2]!.value], [0, 750, 38]);
  assert.ok(logic.slots.moves.every((to) => typeof to !== 'number' || Number.isInteger(to)), 'Logic counts in whole steps');
  assert.equal(logic.slots.window, undefined);
});

test('if the plug-in\'s own face does not come back, the answer says how to get it', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS }), strip = logic.wires.ui!.strip!, [shut, knobs] = [strip.shut!.bind(strip), strip.knobs!.bind(strip)];
  strip.shut = async (...what) => ({ ...await shut(...what), listed: true });
  strip.knobs = async (seen, slot, how) => ({ ...await knobs(seen, slot, how), ...!how?.keep && { listed: true } });
  const list = /Its window will show the knobs as a list the next time, too\. View > Editor in its header brings its own face back\.$/;
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Cutoff', '0.1']) }), list);
  assert.match(await ask('logic_plugin', SYNTH), list);
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Cutoff', '7']) }), /"Cutoff" never showed "7".*View > Editor in its header/, 'also if a knob fails');
});

test('what is not clear turns nothing, not even the knobs before it', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  const wrong = (...wishes: [string, string][]) => ask('logic_plugin', { ...SYNTH, ...set(['Cutoff', '0.1'], ...wishes) });
  assert.match(await wrong(['Oscillator 1 Shape', '0.5']), /has 2 knobs of that name: "Oscillator 1 Shape \(knob 1\)" \(0\.000\), "Oscillator 1 Shape \(knob 2\)" \(0\.400\)\. Nothing was changed/);
  assert.match(await wrong(['Volume', '-3 dB']), /has no knob "Volume"\. It has "Output Volume"\. Nothing was changed/);
  assert.match(await ask('logic_plugin', { ...LEAD, ...set(['Cutoff', '0.1']) }), /Say with `plugin` whose knobs these are\. Nothing was changed/);
  assert.deepEqual(logic.slots.moves, []);
  assert.equal(logic.slots.window, undefined);
});

test('a wish that is not granted says where the knob is, and the others are granted all the same', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Output Volume', '-12 dB'], ['Mono', 'Square'], ['Filter Type', 'HP 12dB']) }),
    /"RetroSyn" on track 1 "Lead": "Filter Type" HP 12dB \(was LP 24dB Lush\)\. "Output Volume" never showed "-12 dB"\. It is at -12\.3 dB, the nearest it has \(was -6\.5 dB\)\. "Mono": This is a switch: [^.]*\. Nothing was turned\.$/);
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Cutoff', '7']) }), /"Cutoff" never showed "7"\. It is back at 0\.484\./);
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Mono', 'Square']) }), /This is a switch: "on" or "off", not "Square"\. Nothing was turned/);
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Bend', '1']) }), /Logic doesn't say how far "Bend" goes\. Nothing was turned/);
  logic.slots.stubborn = 'turn';
  assert.match(await ask('logic_plugin', { ...SYNTH, ...set(['Cutoff', '0.1'], ['Mono', 'off']) }), /^Unknown: "Cutoff" was being turned, and Logic hasn't said where it is now\. Before, it was at 0\.484\. Unknown: "Mono" was being turned, [^.]*\. Before, it was at on\. Look with this tool before you try again\.$/);
  assert.equal(logic.slots.window, undefined);
});

test('a knob that shows Off tells its unit only once it is turned, and goes back if the wish has none', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS });
  logic.slots.wordsOf.Release = (value) => (value ? `${value} ms` : 'Off');
  logic.slots.knobsOf.Chroma = { missing: 0, knobs: [{ name: 'Release', kind: 'Slider', value: 0, shows: 'Off', low: 0, high: 100, enabled: true }] };
  const release = (to: string) => ask('logic_plugin', { ...LEAD, plugin: 'Chroma', ...set(['Release', to]) });
  assert.equal(await release('40'), '"Release": "40" could be 40 ms or 40 s, so write the unit, too. That was only to be seen once it was turned, and it is back at Off.');
  assert.equal(logic.slots.moves.at(-1), 0);
  assert.match(await release('40 ms'), /"Release" 40 ms \(was Off\)\.$/);
});

test("a knob in Hz or seconds, which Logic's list shows wrongly until it is turned", async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS }), chroma = { ...LEAD, plugin: 'Chroma' };
  const hertz = (part: number) => { const hz = 20 * 1000 ** part; return `${hz < 999.5 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`} Hz`; };
  const cutoff = logic.slots.wordsOf['Filter Cutoff'] = (value: number) => hertz((value - 20) / 19_980);
  logic.slots.wordsOf['Noise Filter Cutoff'] = (value) => hertz(value / 1000);
  logic.slots.wordsOf.Detune = (value) => `${value.toFixed(1)} ct cent`;
  const slider = { kind: 'Slider', enabled: true } as const;
  logic.slots.knobsOf.Chroma = { missing: 0, knobs: [
    { ...slider, name: 'Filter Cutoff', value: 9000, shows: cutoff(9000), low: 20, high: 20_000 }, { ...slider, name: 'Noise Filter Cutoff', value: 1000, shows: '20.0 kHz Hz', low: 0, high: 1000 },
    { ...slider, name: 'Detune', value: 12, shows: '12.0 ct cent', low: 0, high: 40 }] };
  assert.equal(cutoff(9000), '446 Hz Hz', 'as it was in the real Logic');
  assert.match(await ask('logic_plugin', chroma), /3 knobs\.\n"Filter Cutoff": 446 Hz\?\n"Noise Filter Cutoff": 20\.0 kHz\?\n"Detune": 12\.0 ct \(30 % of its range\)\nA "\?" means that Logic's list may show this wrongly/);

  const untold = (name: string) => `. What "${name}" had before can't be told: Logic's list shows such a knob wrongly until it is turned.`, whose = '"Chroma" in slot 2 on track 1 "Lead": ';
  assert.equal(await ask('logic_plugin', { ...chroma, ...set(['Filter Cutoff', '446 Hz']) }), `${whose}"Filter Cutoff" 446 Hz${untold('Filter Cutoff')}`);
  assert.equal(logic.slots.moves.length, 1, 'it is turned, although it says so already');
  assert.equal(await ask('logic_plugin', { ...chroma, ...set(['Filter Cutoff', '900 Hz']) }), `${whose}"Filter Cutoff" 900 Hz${untold('Filter Cutoff')}`);
  const said = await ask('logic_plugin', { ...chroma, ...set(['Filter Cutoff', '90 kHz'], ['Detune', '1 s'], ['Noise Filter Cutoff', '700 Hz']) });
  assert.match(said, /: "Noise Filter Cutoff" 70[12] Hz, the nearest it has to "700 Hz"\. "Filter Cutoff" never showed "90 kHz"\. It is at 20\.0 kHz now, and can't be put back: /);
  assert.match(said, / "Detune": It shows "12\.0 ct", and "1 s" has another unit\. Nothing was turned\. What "Noise Filter Cutoff" had before can't be told: /);

  const knobs = knobsInWindows(logic.wires.ui as Turnable, () => logic.wires.ui!.front(), () => undefined);
  assert.equal((await knobs.find('Lead', 'Filter Cutoff', 'Chroma')).doubtful, true);
  await assert.rejects(theKnob(knobs, 'Lead', 'Filter Cutoff', 'Chroma'), /this tool draws none yet/);
  assert.equal((await theKnob(knobs, 'Lead', 'Detune', 'Chroma')).lane, 'Detune');
});

test('what is asked for in Hz or seconds is what the plug-in gets, and not only what the list shows', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS }), ui = logic.wires.ui as Turnable, chroma = { ...LEAD, plugin: 'Chroma' };
  // As it was in 13.0.1 with Patina: when the list opens, a slider stands evenly between its ends. What is written to it counts logarithmically,
  // in about a thousand steps. And its words always belong to a logarithmic one.
  const real: Record<string, { low: number; high: number; has: number }> = { 'Filter Cutoff': { low: 20, high: 20_000, has: 9000 }, 'Amp Attack': { low: 0.0001, high: 10, has: 0.005 } };
  const at = (name: string, place: number) => real[name]!.low * (real[name]!.high / real[name]!.low) ** place;
  logic.slots.wordsOf['Filter Cutoff'] = (place) => { const hz = at('Filter Cutoff', place); return `${hz < 999.5 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`} Hz`; };
  logic.slots.wordsOf['Amp Attack'] = (place) => { const s = at('Amp Attack', place); return `${s < 0.00995 ? `${(s * 1000).toFixed(1)} ms` : s < 0.9995 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`} sec`; };
  const rows = Object.keys(real).map((name) => ({ name, kind: 'Slider', value: 0, shows: '', low: 0, high: 1, enabled: true }));
  logic.slots.knobsOf.Chroma = { missing: 0, knobs: rows };
  const open = ui.strip.knobs.bind(ui.strip), turn = ui.strip.turn.bind(ui.strip);
  ui.strip.knobs = async (...what) => {
    for (const row of rows) {
      const { low, high, has } = real[row.name]!;
      row.value = (has - low) / (high - low);
      row.shows = logic.slots.wordsOf[row.name]!(row.value);
    }
    return open(...what);
  };
  ui.strip.turn = async (seen, track, knob, to) => {
    const done = await turn(seen, track, knob, Math.round((to as number) * 1000) / 1000);
    real[knob.name]!.has = at(knob.name, done.knob!.value as number);
    return done;
  };

  assert.match(await ask('logic_plugin', chroma), /"Filter Cutoff": 446 Hz\?\n"Amp Attack": 0\.1 ms\?\n/);
  for (const [knob, to, wanted] of [['Filter Cutoff', '9000 Hz', 9000], ['Amp Attack', '5 ms', 0.005], ['Filter Cutoff', '446 Hz', 446], ['Filter Cutoff', '900 Hz', 900], ['Amp Attack', '300 ms', 0.3], ['Amp Attack', '8 ms', 0.008], ['Filter Cutoff', '16 kHz', 16_000]] as const) {
    logic.slots.moves.length = 0;
    const said = await ask('logic_plugin', { ...chroma, ...set([knob, to]) }), { has } = real[knob]!, turns = logic.slots.moves.length;
    assert.ok(said.startsWith(`"Chroma" in slot 2 on track 1 "Lead": "${knob}" `), `${to}: ${said}`);
    assert.ok(Math.abs(has - wanted) <= wanted / 50, `${to}: the plug-in has ${has}. ${said}`);
    assert.ok(turns >= 1 && turns <= 10, `${to} took ${turns} turns`);
  }
  logic.slots.moves.length = 0;
  assert.equal(await ask('logic_plugin', { ...chroma, ...set(['Amp Attack', '8']) }), '"Amp Attack": "8" could be 8 ms or 8 s, so write the unit, too. Nothing was turned.');
  assert.deepEqual(logic.slots.moves, []);
});

test('when somebody begins to play, the knobs are turned all the same, and they play on', async () => {
  const { ask, logic } = await together('mcp', { tracks: TRACKS }), ui = logic.wires.ui as Turnable, turn = ui.strip.turn.bind(ui.strip);
  ui.strip.turn = async (...what) => {
    const now = await turn(...what);
    if (logic.state === 'stopped') {
      logic.play();
      await new Promise<void>((resolve) => logic.clock.after(500, resolve)); // until the desk has heard it
    }
    return now;
  };
  const said = await ask('logic_plugin', { ...SYNTH, ...set(['Output Volume', '-11 dB'], ['Mono', 'off']) });
  assert.match(said, /"Output Volume" -11\.0 dB \(was -6\.5 dB\)[^]*"Mono" off \(was on\)/);
  assert.doesNotMatch(said, /Not tried/);
  assert.deepEqual([logic.state, logic.slots.window], ['playing', undefined]);
});

test('whoever gives a reason to stop is heard before every turn', async () => {
  const { logic } = await together('mcp', { tracks: TRACKS }), ui = logic.wires.ui as Turnable;
  const knobs = knobsInWindows(ui, () => ui.front(), () => 'Logic is playing');
  const cutoff = await knobs.find('Lead', 'Cutoff', 'RetroSyn');
  assert.equal(cutoff.shows, '0.484', 'reading goes on');
  await assert.rejects(knobs.set(cutoff, '0.9'), /^Error: Logic is playing$/);
  await assert.rejects(knobs.during!(() => knobs.set(cutoff, '0.9')), /^Error: Logic is playing$/, 'in a line, too');
  assert.deepEqual(logic.slots.moves, []);
});

test('for a whole line the window opens once, and closes however the line ends', async () => {
  const { logic } = await together('mcp', { tracks: TRACKS });
  const ui = logic.wires.ui as Turnable, knobs = knobsInWindows(ui, () => ui.front(), () => undefined), look = ui.strip.knobs.bind(ui.strip);
  let opened = 0;
  ui.strip.knobs = (...what) => { opened++; return look(...what); };
  const during = <T>(work: () => Promise<T>) => { opened = 0; return knobs.during!(work); };

  await during(async () => {
    const cutoff = await knobs.find('Lead', 'Cutoff', 'RetroSyn');
    assert.deepEqual(logic.slots.window, { track: 'Lead', holds: 'RetroSyn', effect: undefined });
    assert.deepEqual(await knobs.set(cutoff, '0.9'), { done: true, shows: '0.900' });
    assert.deepEqual(await knobs.set(cutoff, '7'), { done: false, shows: '0.900' }, 'put back');
    assert.equal((await knobs.find('Lead', 'Cutoff', 'RetroSyn')).shows, '0.900');
    assert.equal((await knobs.find('Lead', 'Output Volume', 'RetroSyn')).shows, '-6.5 dB', 'another knob in the same window');
    await assert.rejects(knobs.find('Bass', 'Cutoff', 'RetroSyn'), /inspector shows "Lead", not "Bass"/);
  });
  assert.deepEqual([opened, logic.slots.window], [1, undefined]);

  await assert.rejects(during(async () => {
    await knobs.find('Lead', 'Cutoff', 'RetroSyn');
    throw new Error('cancelled, or anything else');
  }), /anything else/);
  assert.deepEqual([opened, logic.slots.window], [1, undefined]);

  await during(async () => {
    const cutoff = await knobs.find('Lead', 'Cutoff', 'RetroSyn');
    logic.slots.window = undefined; // the person closes it
    await assert.rejects(knobs.find('Lead', 'Cutoff', 'RetroSyn'), /window isn't open any more/);
    await assert.rejects(knobs.set(cutoff, '0.1'), /window isn't open any more/);
    assert.deepEqual([opened, logic.slots.window], [1, undefined], 'theirs to close: it is not opened again');
  });

  await during(async () => {
    assert.equal(await knobs.rest!(), false, 'none is open yet');
    await knobs.find('Lead', 'Cutoff', 'RetroSyn');
    assert.deepEqual([await knobs.rest!(), logic.slots.window], [true, undefined]);
    assert.equal((await knobs.find('Lead', 'Cutoff', 'RetroSyn')).shows, '0.900');
    assert.deepEqual([opened, logic.slots.window?.holds], [2, 'RetroSyn']);
  });
  assert.equal(logic.slots.window, undefined);

  await knobs.find('Lead', 'Cutoff', 'RetroSyn');
  assert.deepEqual([await knobs.rest!(), logic.slots.window], [false, undefined], 'outside of a line none stays open');
});

test('find and set, as logic_automate needs them', async () => {
  const { logic } = await together('mcp', { tracks: TRACKS });
  logic.slots.knobsOf.Comp = { missing: 0, knobs: [{ name: 'Mix', kind: 'Slider', value: 50, shows: '50', low: 0, high: 100 }] };
  const ui = logic.wires.ui as Turnable, looks: (string | undefined)[] = [], knobs = knobsInWindows(ui, () => ui.front(), () => undefined);
  const look = ui.strip.knobs.bind(ui.strip);
  ui.strip.knobs = (seen, slot, how) => { looks.push(`${slot.holds}${how?.only ? ` ${how.only.name}` : ''}`); return look(seen, slot, how); };
  const cutoff = await knobs.find('Lead', 'cutoff', 'RetroSyn');
  assert.deepEqual(cutoff, { track: 'Lead', plugin: 'RetroSyn', name: 'Cutoff', shows: '0.484' });
  assert.deepEqual(await knobs.set(cutoff, '0.9'), { done: true, shows: '0.900' });
  assert.equal((await knobs.find('Lead', 'Cutoff', 'RetroSyn')).shows, '0.900');
  assert.deepEqual(looks, ['RetroSyn', 'RetroSyn Cutoff', 'RetroSyn Cutoff'], 'all of them are read only once');
  await assert.rejects(knobs.find('Lead', 'Mix'), /Several plug-ins have a knob called "Mix": "Comp" in slot 1, "Comp" in slot 3/);
  await assert.rejects(knobs.find('Lead', 'Mix', 'Comp'), /^Error: "Comp" can be "Comp" in slot 1 or "Comp" in slot 3: say which with `slot`$/);
  const mix = await knobs.find('Lead', 'Mix', 'Comp', 3);
  assert.deepEqual([mix.slot, mix.shows], [3, '50']);
  assert.deepEqual(await knobs.set(mix, '20'), { done: true, shows: '20' });
  const volume = await knobs.find('Lead', 'Output Volume');
  assert.deepEqual(await knobs.set(volume, '-37 dB'), { done: false, shows: '-38.0 dB', nearest: true }, 'between two steps');
  assert.deepEqual(await knobs.set(volume, '-6.5 dB'), { done: true, shows: '-6.5 dB' });
  assert.deepEqual(await knobs.set(volume, '40 dB'), { done: false, shows: '-6.5 dB' }, 'out of reach');
  assert.equal((await knobs.find('Lead', 'Oscillator 1 Shape (knob 2)')).shows, '0.400');
  await assert.rejects(knobs.find('Lead', 'Oscillator 1 Shape'), /several knobs called "Oscillator 1 Shape": "Oscillator 1 Shape \(knob 1\)"/);
  await assert.rejects(knobs.find('Lead', 'Wobble'), /Whether a knob is called "Wobble" on this track, nobody can say here\. This pretended Logic knows only the knobs of RetroSyn, .*real Logic$/, 'for Chroma is there, too');
  await assert.rejects(knobs.find('Lead', 'Wobble', 'RetroSyn'), /No knob is called "Wobble" in "RetroSyn"\. logic_plugin lists them/);
  await assert.rejects(knobs.find('Lead', 'Filter Cutoff'), /No knob is called "Filter Cutoff" on this track\. There is "Cutoff", "Filter Type", "Filter State"$/);
  await assert.rejects(knobs.find('Bass', 'Cutoff'), /inspector shows "Lead", not "Bass"/);
  assert.equal(logic.slots.window, undefined);
});
