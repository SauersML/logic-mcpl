import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPlayed, readPatina } from '../src/patina-folder.js';
import type { SimLogic, SimOptions } from '../src/sim/logic.js';
import { laneOf } from '../src/sim/automation.js';
import { understudyIn } from '../src/sim/understudy.js';
import { midiAt } from '../src/songs.js';
import type { Sound } from '../src/sound.js';
import { together } from './together.js';

const path = fileURLToPath(new URL('./pad-and-sub', import.meta.url));
/** Read once, because the time in the simulator doesn't wait for a disk. */
const [patina, bytes] = await Promise.all([readPatina(path), midiAt(join(path, 'song.mid'))]);
const midi = async () => bytes;
const HOME = '/Music/Logic/Pad and Sub.logicx';

/** An agent at a Logic that has the understudy, as with --pretend. */
async function visit(options?: SimOptions, prepare?: (logic: SimLogic) => void) {
  let logic!: SimLogic;
  const listen = async (files: string[]) => ({ each: files.map(() => SOUND), peakDb: SOUND.peakDb });
  const visitor = await together('mcp', options, undefined, (one) => {
    logic = one;
    Object.assign(logic.songs, { midi, patina: async (folder: string) => (folder === path ? patina : Promise.reject(new Error("song.json can't be read: there is no such file"))) });
    logic.wires.ui!.understudy = understudyIn(logic, midi);
    Object.assign(logic.imports, { folder: join(path, 'audio'), bars: 4, disk: { [join(path, 'audio')]: ['rain.wav'] } });
    prepare?.(logic);
  }, { listen });
  const understudy = logic.wires.ui!.understudy!;
  /** All that a person would find in the song. */
  const song = async () => {
    const { selected } = logic, tracks = [];
    for (const track of logic.tracks) {
      logic.selected = track;
      const { name, volumeDb, pan, notes, instrument, setting, knobs = [] } = track;
      const lines = knobs.map((knob) => ({ knob: knob.name, points: logic.automation.line(track, laneOf(knob)).map(({ at, value }) => [at, knob.shows(value)]) })).filter(({ points }) => points.length);
      const volume = logic.automation.line(track, 'Volume').map(({ at, value }) => [at, Math.round(value * 10) / 10]);
      tracks.push({ name, volumeDb, pan, notes: notes.length, lines, ...(volume.length && { volume }), ...(instrument && { instrument, setting }), files: logic.audio.filter(({ on }) => on === track).map((one) => `${one.name}, bar ${one.bar}`) });
    }
    logic.selected = selected;
    return tracks;
  };
  return { ...visitor, understudy, song, open: (more: object = {}) => visitor.ask('logic_open_patina_song', { path, ...more }) };
}

const SOUND: Sound = { seconds: 11, channels: 2, sampleRate: 44_100, peakDb: -9, lufs: -20, picture: '▁▃▅▇' };
const WHOLE = [
  { name: 'GM Device 1', volumeDb: 0, pan: 0, notes: 0, lines: [], files: ['Notes, bar 1'] }, // our one silent note, which makes Logic open the file
  { name: 'Pad and Sub pad', volumeDb: -4.2, pan: -8, notes: 12, instrument: 'Patina Test', setting: 'Pad and Sub pad', lines: [{ knob: 'Filter Cutoff', points: [[0, '640 Hz'], [13440, '900 Hz'], [26880, '480 Hz']] }], files: [] },
  { name: 'Pad and Sub sub', volumeDb: -6, pan: 0, notes: 8, instrument: 'Patina Test', setting: 'Pad and Sub sub', lines: [], volume: [[13439, -6], [13440, -6], [20160, -12.5]], files: [] },
  { name: 'Audio 1', volumeDb: -12, pan: 20, notes: 0, lines: [], files: ['rain, bar 1'] },
];

test('a Patina song becomes a song in Logic, and the answer says what is on each track', async () => {
  const { logic, open, song, hangUp } = await visit();
  const said = await open();
  assert.deepEqual(await song(), WHOLE);
  assert.equal(logic.songs.edited, false);
  assert.equal(logic.automation.shown, true, 'the person sees the lines');
  const saved = logic.songs.files.get(HOME)!.song!;
  assert.deepEqual([saved.beats, saved.unit, saved.markers.map(({ name }) => name), saved.tempos!.length], [7, 4, ['ROOM', 'SMALL'], 3]);
  // What the wheel and the pedal do goes along with the notes.
  assert.deepEqual(logic.tracks[1]!.controls.filter(({ bytes: [kind] }) => kind === 0xe0).length, 4);

  const [head, tracks] = [said.slice(0, said.indexOf('\n\n')), said.slice(said.indexOf('\n\n') + 2)];
  assert.doesNotMatch(head, /stay out/);
  assert.match(head, /^Made "Pad and Sub": an empty song at 156 bpm in 7\/4, .*\nAll 3 tracks of Patina's song are in it now, and it is saved\. Nobody has listened to it\.$/s);
  assert.equal(tracks, `Track 2 "Pad and Sub pad": volume -4.2 dB, pan L8
  sound: "Patina Test" with "Pad and Sub pad"
  effects: none
  regions: "Pad and Sub pad" bars 1-4
  notes: 12 in bars 1-4, A1 to G3
  lines: "Filter Cutoff" in bars 1-4, 480 Hz to 900 Hz
  left out: "reverb_send 0.3", "stereo 1.5"
Track 3 "Pad and Sub sub": volume -6.0 dB, pan C
  sound: "Patina Test" with "Pad and Sub sub"
  effects: none
  regions: "Pad and Sub sub" bars 1-4
  notes: 8 in bars 1-4, C0 to B0
  lines: volume in bars 3-4, -12.5 dB to -6.0 dB
Track 4 "Audio 1": volume -12.0 dB, pan R20
  effects: none
  regions: "rain" bars 1-4
  notes: none
  lines: none
  not looked at: sound
  in Patina it is called "rain (audio)"
  a sound file, because: "no plug-in plays rain"

Left out of the whole song: "reverb", "tape", "the song's room".`);
  await hangUp();
});

test('wherever it stops, a second call goes on from there and doubles nothing', async () => {
  type Does = (...args: unknown[]) => Promise<unknown>;
  const IMPORT = 'File > Import > Audio File…';
  for (const [part, times] of [
    ['Track > New Software Instrument Track', 2], ['insert', 2], ['load', 2], ['notes', 2], ['Track > New Audio Track', 1], [IMPORT, 1], ['File > Save', 3],
  ] as const) {
    for (let nth = 1; nth <= times; nth++) for (const late of [false, true]) {
      const what = `${part} ${nth}${late ? ', late' : ''}`;
      const { logic, open, song, hangUp } = await visit(undefined, ({ wires, clock, front }) => {
        const ui = wires.ui!, name = part.includes(' > ') ? 'menu' : part, on = [ui, ui.understudy, ui.strip].find((one) => name in one!) as unknown as Record<string, Does>;
        const does = on[name]!.bind(on);
        let count = 0;
        // The nth time, nothing is done. Or it is done, and Logic shows it only after we have given up.
        on[name] = async (...args) => {
          if (name === 'menu' && (args[0] as string[]).join(' > ') !== part || ++count !== nth) return does(...args);
          if (!late) throw new Error('The menu item is greyed out. Nothing was pressed.');
          clock.after(40_000, () => void does(...name === 'menu' ? [args[0], { ...front }] : args).catch(() => {}));
          return name === 'load' ? { took: 'unknown' } : 'pressed';
        };
      });
      const first = await open();
      assert.match(first, /^Only in part: "Pad and Sub" is open in Logic\. .*It stopped at "(?:pad|sub|rain \(audio\))": .* it goes on from there\.$/s, what);
      if (late) {
        await logic.clock.pass(41_000);
        // Its window has come by now, and only a person closes it.
        if (part === IMPORT) {
          assert.match(await open(), /A dialog is open in Logic/);
          await logic.imports.press((await logic.imports.controls())!, 1);
          await logic.clock.pass(1000);
        }
      }
      const second = await open();
      assert.match(second, /^"Pad and Sub" was open already, with [0-3] of these tracks in it\.\nAll 3 tracks/, `${what}: ${second}`);
      // logic_import_audio makes a track of its own each time. An empty one that is left from before is told.
      const empty = (one: { name: string; files: string[] }) => /^Audio/.test(one.name) && !one.files.length;
      const there = await song();
      assert.deepEqual(there.filter((one) => !empty(one)).map((one) => ({ ...one, name: one.name.replace('Audio 2', 'Audio 1') })), WHOLE, what);
      assert.equal(second.includes('"Audio 1" is empty and not from Patina'), there.some(empty), `${what}: ${second}`);
      assert.equal(logic.songs.edited, false, what);
      await hangUp();
    }
  }
});

test('it says which tracks are ready, where it stopped and what is left', async () => {
  const { understudy, open, hangUp } = await visit();
  const { notes } = understudy;
  understudy.notes = async (seen, file, part) => (part === 'sub' ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : notes(seen, file, part));
  assert.equal(await open(), 'Only in part: "Pad and Sub" is open in Logic. Finished and saved: "pad". It stopped at "sub": The menu item is greyed out. Not begun: "rain (audio)". '
    + 'Once nothing is in the way, call this again with the same path, and it goes on from there.');
  await hangUp();
});

const POINT = 'Create 1 Automation Point for Visible Parameter';
/** Logic makes no point the nth time. The pad's line has three. */
const refuses = (nth: number) => ({ wires }: SimLogic) => {
  const ui = wires.ui!, { menu } = ui;
  let points = 0;
  ui.menu = async (path, seen) => (path.at(-1) === POINT && ++points === nth ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
};
/** The call that an answer offers for a line, as an agent would make it. */
const offered = (said: string): object => JSON.parse(/logic_automate (\{.*?\})(?:\.|\n)/.exec(said)![1]!) as object;

test('wherever it stops, the lines are to be seen again, or the answer says how', async () => {
  for (const comesBack of [true, false]) {
    // The pad has its line then, and for the next track the lines had to go away.
    const { logic, understudy, open, hangUp } = await visit(undefined, ({ wires }) => {
      const ui = wires.ui!, { pane } = ui;
      ui.pane = async (seen, which, shown) => (shown && !comesBack ? 'unknown' : pane!(seen, which, shown));
    });
    const { notes } = understudy;
    understudy.notes = async (seen, file, part) => (part === 'sub' ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : notes(seen, file, part));
    const said = await open();
    assert.match(said, /^Only in part: .*Finished and saved: "pad"\. It stopped at "sub"/s);
    assert.equal(logic.automation.shown, comesBack);
    assert.equal(/Automation is hidden now; logic_show shows it\.$/.test(said), !comesBack, said);
    understudy.notes = notes;
    const whole = await open();
    assert.match(whole, comesBack ? /it is saved\. Nobody has listened to it\.\n/ : /it is saved\. Nobody has listened to it\. Automation is hidden now; logic_show shows it\.\n/);
    logic.automation.shown = false; // by the person
    await open();
    assert.equal(logic.automation.shown, false, 'no line is new, so nobody shows them again');
    await hangUp();
  }
});

test('if nobody can tell whether automation is shown, nothing is pressed, and Logic says what is in the way', async () => {
  const pressed: string[] = [];
  const { open, hangUp } = await visit(undefined, ({ wires }) => Object.assign(wires.ui!, { views: async () => ({}), pane: async (_: unknown, which: string) => { pressed.push(which); return 'pressed'; } }));
  assert.match(await open(), /Finished and saved: "pad"\. It stopped at "sub": Logic doesn't say which regions there are while it shows automation in the tracks area; hide that first\. /);
  assert.deepEqual(pressed, []);
  await hangUp();
});

test("a knob's line that was not begun costs only the line, and the answer has all that logic_automate needs", async () => {
  const { ask, open, song, hangUp } = await visit(undefined, refuses(1));
  const said = await open();
  assert.match(said, /All 3 tracks[^]*Track 2 "Pad and Sub pad"[^]*  lines: none\n  left out: [^\n]*"how 'Filter Cutoff' moves \(The menu item is greyed out\. Nothing was drawn\.[^"]*\)"\n  to draw it once that is mended: logic_automate [^\n]*\nTrack 3/);
  assert.deepEqual((await song())[1]!.lines, []);
  assert.deepEqual(offered(said), { track: 2, name: 'Pad and Sub pad', what: 'Filter Cutoff', plugin: 'Patina Test', curve: 'time 7/4\n1.1 640 Hz ~ 3.1 900 Hz ~ 5.1 480 Hz' });
  assert.match(await ask('logic_automate', offered(said)), /^The knob "Filter Cutoff" \("Patina Test"\) of track 2 "Pad and Sub pad" moves now/);
  assert.deepEqual(await song(), WHOLE);
  const again = await open();
  assert.match(again, /  not looked at: lines\n  was there already, and what was on it was left as it is\n  "Filter Cutoff" moved already\. That line was left as it is, and nobody has compared it with Patina's\n/);
  assert.deepEqual(await song(), WHOLE);
  await hangUp();
});

test("a knob's line that stopped halfway stops the song, and the answer has the whole line", async () => {
  const { logic, open, song, hangUp } = await visit(undefined, refuses(2));
  const said = await open();
  assert.match(said, /^Only in part: .* It stopped at "pad": The menu item is greyed out\. 1 of 3 points were asked for, .* Edit > Undo in Logic takes them back one by one\. To draw the whole line again after that: logic_automate \{.*\}\. Not begun: "sub", "rain \(audio\)"\./s);
  assert.equal((offered(said) as { curve: string }).curve, 'time 7/4\n1.1 640 Hz ~ 3.1 900 Hz ~ 5.1 480 Hz');
  logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff').splice(0); // someone has taken it back
  assert.match(await open(), /^"Pad and Sub" was open already, with 0 of these tracks in it\.\nAll 3 tracks/);
  assert.deepEqual(await song(), WHOLE);
  await hangUp();
});

test('a knob that the plug-in does not have, or that nothing can turn, costs only its line', async () => {
  const [pad, ...others] = patina.tracks;
  assert.ok(isPlayed(pad!));
  const warm = { ...patina, tracks: [{ ...pad, lanes: [{ knob: 'Volume', id: 'warm', points: [[0, 0.2], [6720, 0.7]] as [number, number][] }, ...pad.lanes] }, ...others] };
  for (const [turns, why, lines] of [[true, "how 'Volume' moves \\(No knob is called 'Volume' in 'Patina Test'\\.", 1], [false, "how 'Volume' moves \\(nothing here can turn a plug-in's knob yet\\)\", \"how 'Filter Cutoff' moves \\(nothing", 0]] as const) {
    const { open, song, hangUp } = await visit(undefined, (logic) => {
      Object.assign(logic.songs, { patina: async () => warm });
      if (!turns) Object.assign(logic.slots, { turn: undefined });
    });
    assert.match(await open(), new RegExp(`All 3 tracks[^]*  left out: [^\\n]*"${why}`));
    assert.deepEqual((await song()).map(({ notes, lines }) => [notes, lines.length]), [[0, 0], [12, lines], [8, 0], [0, 0]]);
    await hangUp();
  }
});

test('a line for the fader that stopped halfway is left to the person, and said', async () => {
  const { logic, open, song, hangUp } = await visit(undefined, refuses(3 + 3));
  assert.match(await open(), /^Only in part: .* Finished and saved: "pad"\. It stopped at "sub": The menu item is greyed out\. 2 of 3 points were asked for, .* Edit > Undo in Logic takes them back one by one.*Not begun: "rain \(audio\)"\./);
  // Someone lets the line slope a little, and nobody has taken it back.
  logic.automation.line(logic.tracks[2]!, 'Volume').push({ at: 20160, value: -9 });
  const said = await open();
  assert.match(said, /^"Pad and Sub" was open already, with 1 of these tracks in it\.\nAll 3 tracks/);
  assert.match(said, /Track 3 "Pad and Sub sub"(?:(?!Track 4).)*  its volume moved already\. That line was left as it is, and nobody has compared it with Patina's\n/s);
  assert.deepEqual((await song())[2]!.volume, [[13439, -6], [13440, -6], [20160, -9]]);
  await hangUp();
});

test('a line for the fader that was not begun costs only the line, and the next call draws it', async () => {
  const { open, song, hangUp } = await visit(undefined, refuses(3 + 1));
  const said = await open();
  assert.match(said, /All 3 tracks[^]*Track 3 "Pad and Sub sub": volume -6\.0 dB(?:(?!Track 4)[^])*  left out: [^\n]*"how its volume moves \(The menu item is greyed out\. Nothing was drawn\.[^"]*\)"\n/);
  assert.deepEqual((await song())[2]!.volume, undefined);
  assert.doesNotMatch(await open(), /how its volume moves/);
  assert.deepEqual((await song())[2]!.volume!.length, 3);
  await hangUp();
});

test('where Logic has no room for a volume line, it is cut there, and said', async () => {
  const [pad, sub] = patina.tracks;
  assert.ok(isPlayed(sub!));
  const loud = { ...patina, tracks: [pad!, { ...sub, lanes: [{ on: 'strip' as const, knob: 'volume', id: 'vol', points: [[0, -90], [6720, 9.5]] as [number, number][] }] }] };
  const { open, song, hangUp } = await visit(undefined, (logic) => Object.assign(logic.songs, { patina: async () => loud }));
  assert.match(await open(), /Track 3 "Pad and Sub sub": volume -∞ dB, pan C\n(?:.*\n){4}  lines: volume in bars 1-2, -∞ dB to \+6\.0 dB\n  left out: "its volume above 6 dB, because Logic's fader ends there"/);
  assert.deepEqual((await song())[2]!.volume!.map(([at]) => at), [0, 6720]);
  await hangUp();
});

test('a third call changes nothing, and leaves what the person has changed', async () => {
  const { logic, open, song, hangUp } = await visit();
  await open();
  logic.tracks[1]!.volumeDb = -9;
  logic.tracks[1]!.notes.pop();
  logic.show();
  const said = await open();
  assert.deepEqual((await song()).map(({ name, volumeDb, notes }) => [name, volumeDb, notes]), [['GM Device 1', 0, 0], ['Pad and Sub pad', -9, 11], ['Pad and Sub sub', -6, 8], ['Audio 1', -12, 0]]);
  assert.match(said, /  was there already, and what was on it was left as it is\n  not as in Patina: it has 12 notes there; it is at -4\.2 dB there/);
  await hangUp();
});

test('a song that was begun before this server started needs a word for it', async () => {
  const notes = Array.from({ length: 12 }, () => ({ at: 0, length: 960, pitch: 50, velocity: 70 }));
  const { logic, open, song, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, { name: 'pad', notes, volumeDb: -4.2, pan: -8 }] }, ({ songs, front }) => {
    songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
    Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
  });
  assert.match(await open(), /^"Pad and Sub" is open in Logic, and it wasn't made since this server started\. .* call again with goOn: true\..*Nothing was done\.$/);
  assert.equal(logic.tracks.length, 2);
  assert.match(await open({ goOn: true }), /not as in Patina: it has "Patina Test" there\n  left out: [^\n]*"how 'Filter Cutoff' moves \(It has no 'Patina Test'\./);
  assert.deepEqual((await song()).map(({ name, notes, lines }) => [name, notes, lines.length]), [['GM Device 1', 0, 0], ['pad', 12, 0], ['Pad and Sub sub', 8, 0], ['Audio 1', 0, 0]]);
  await hangUp();
});

test('nothing is begun with a folder that is not whole, or over a song that is there', async () => {
  const { logic, ask, open, offered, hangUp } = await visit();
  assert.match(await ask('logic_open_patina_song', { path: join(path, 'sounds') }), /can't be laid out: song\.json can't be read: .* Nothing was done\.$/);
  logic.songs.put(HOME, {});
  assert.match(await open(), /^There is a song "Pad and Sub" already in "\/Music\/Logic"\. .* Nothing was done\.$/);
  assert.equal(logic.front.title, 'Untitled - Tracks');
  assert.ok((await offered()).includes('logic_open_patina_song'));
  await hangUp();
  const real = await together('mcp');
  assert.ok(!(await real.offered()).includes('logic_open_patina_song'), 'only with an understudy');
  await real.hangUp();
});

test("somebody else's instrument stays, also on a track with one of our names", async () => {
  const { logic, open, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, { name: 'pad', instrument: 'Sculpture' }] }, ({ songs, front }) => {
    songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
    Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
  });
  assert.match(await open({ goOn: true }), /^Only in part: .* It stopped at "pad": Track 2 "pad" has "Sculpture" in its instrument slot, and it didn't get that from you\./);
  assert.deepEqual([logic.tracks.length, logic.tracks[1]!.instrument, logic.tracks[1]!.notes.length], [2, 'Sculpture', 0]);
  await hangUp();
});
