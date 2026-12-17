import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPlayed, readPatina } from '../src/patina-folder.js';
import type { SimLogic, SimOptions } from '../src/sim/logic.js';
import { laneOf } from '../src/sim/automation.js';
import { PARTS } from '../src/sim/import.js';
import { midiAt } from '../src/songs.js';
import type { Sound } from '../src/sound.js';
import { together } from './together.js';

const path = fileURLToPath(new URL('./pad-and-sub', import.meta.url));
/** Read once, because the time in the simulator doesn't wait for a disk. */
const [patina, bytes] = await Promise.all([readPatina(path), midiAt(join(path, 'song.mid'))]);
const midi = async () => bytes;
const HOME = '/Music/Logic/Pad and Sub.logicx';

/** An agent at a Logic that can do all of it, as with --pretend. */
async function visit(options?: SimOptions, prepare?: (logic: SimLogic) => void, pluginWindows = true) {
  let logic!: SimLogic;
  const listen = async (files: string[]) => ({ each: files.map(() => SOUND), peakDb: SOUND.peakDb });
  const visitor = await together('mcp', options, undefined, (one) => {
    logic = one;
    Object.assign(logic.songs, { midi, patina: async (folder: string) => (folder === path ? patina : Promise.reject(new Error("song.json can't be read: there is no such file"))) });
    logic.imports.bars = 4; // its window begins in Logic's own folder, offers no other one, and can't get to the song's
    prepare?.(logic);
  }, { listen, pluginWindows });
  visitor.files.set(join(path, 'song.mid'), bytes);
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
  return { ...visitor, song, open: (more: object = {}) => visitor.ask('logic_open_patina_song', { path, ...more }) };
}

const MIDI = 'File > Import > MIDI File…';
const wires = (logic: SimLogic) => logic.wires.ui!;
/** The person deletes this track, and says so when Logic asks. */
async function deletes(logic: SimLogic, track: SimLogic['selected']): Promise<void> {
  logic.selected = track;
  await wires(logic).menu(['Track', 'Delete Track'], logic.front);
  await logic.clock.pass(1000);
  const asked = (await wires(logic).dialog!.controls())!;
  await wires(logic).dialog!.press(asked, asked.findIndex(({ name }) => name === 'Delete'));
  await logic.clock.pass(1000);
}
const SOUND: Sound = { seconds: 11, channels: 2, sampleRate: 44_100, peakDb: -9, lufs: -20, picture: '▁▃▅▇' };
const WHOLE = [
  { name: 'GM Device 1', volumeDb: 0, pan: 0, notes: 0, lines: [], files: ['Notes, bar 1'] }, // our one silent note, which makes Logic open the file
  { name: 'Pad and Sub pad', volumeDb: -4.2, pan: -8, notes: 12, instrument: 'Patina Test', setting: 'Pad and Sub pad', lines: [{ knob: 'Filter Cutoff', points: [[0, '640 Hz'], [13440, '900 Hz'], [26880, '480 Hz']] }], files: [] },
  { name: 'Pad and Sub sub', volumeDb: -6, pan: 0, notes: 8, instrument: 'Patina Test', setting: 'Pad and Sub sub', lines: [], volume: [[13439, -6], [13440, -6], [20160, -12.5]], files: [] },
  { name: 'Audio 1', volumeDb: -12, pan: 20, notes: 0, lines: [], files: ['Pad and Sub rain, bar 1'] },
];

test('a Patina song becomes a song in Logic, and the answer says what is on each track', async () => {
  const { logic, open, song, hangUp } = await visit();
  const said = await open();
  assert.deepEqual(await song(), WHOLE);
  assert.equal(logic.songs.edited, false);
  assert.equal(logic.automation.shown, false, 'the lines have shown it only for a moment');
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
  regions: "pad" bars 1-4
  lines: "Filter Cutoff" in bars 1-4, 480 Hz to 900 Hz
  not looked at: notes
  12 notes, with pedal and bend, are on track 2 "Pad and Sub pad", bars 1-4: one region, "pad", which opens in the Piano Roll. They were not played. It asks for a pitch wheel that goes 2 semitones each way. Not every instrument follows that, so listen to a bend.
  left out: "reverb_send 0.3", "stereo 1.5"
Track 3 "Pad and Sub sub": volume -6.0 dB, pan C
  sound: "Patina Test" with "Pad and Sub sub"
  effects: none
  regions: "sub" bars 1-4
  lines: volume in bars 3-4, -12.5 dB to -6.0 dB
  not looked at: notes
  8 notes are on track 3 "Pad and Sub sub", bars 1-4: one region, "sub", which opens in the Piano Roll. They were not played.
Track 4 "Audio 1": volume -12.0 dB, pan R20
  effects: none
  regions: "Pad and Sub rain" bars 1-4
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
    ['Track > New Software Instrument Track', 2], ['insert', 2], ['load', 2], [MIDI, 2], ['Edit > Cut', 2], ['Track > Delete Track', 2], ['Edit > Paste', 2], ['Track > New Audio Track', 1], [IMPORT, 1], ['File > Save', 3],
  ] as const) {
    for (let nth = 1; nth <= times; nth++) for (const late of [false, true]) {
      const what = `${part} ${nth}${late ? ', late' : ''}`;
      const { logic, open, song, hangUp } = await visit(undefined, ({ wires, clock, front }) => {
        const ui = wires.ui!, name = part.includes(' > ') ? 'menu' : part, on = [ui, ui.strip].find((one) => name in one!) as unknown as Record<string, Does>;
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
        if (part === IMPORT || part === MIDI) {
          assert.match(await open(), /A dialog is open in Logic/);
          await logic.imports.press((await logic.imports.controls())!, 1);
          await logic.clock.pass(1000);
        }
      }
      let second = await open();
      // The notes are on the track that Logic has made for them, and only a person deletes something with notes on it.
      if (part === 'Edit > Cut' && !late) {
        assert.match(second, /Track [23] is ready for its notes, and they are on track [34] "GM Device 1", from the try that stopped\. Once the person has deleted track [34], they can be written again/, what);
        await deletes(logic, logic.tracks.at(-1)!);
        second = await open();
      }
      assert.match(second, /^"Pad and Sub" was open already, with [0-3] of these tracks in it\.\nAll 3 tracks/, `${what}: ${second}`);
      // logic_import_audio makes a track of its own each time, and Logic one for each MIDI file. An empty one that is left from before is told.
      const there = await song(), empty = (one: (typeof there)[number]) => one !== there[0] && /^(?:Audio|GM Device) \d$/.test(one.name) && !one.files.length && !one.notes;
      assert.deepEqual(there.filter((one) => !empty(one)).map((one) => ({ ...one, name: one.name.replace('Audio 2', 'Audio 1') })), WHOLE, what);
      assert.equal(/"(?:Audio 1|GM Device 1)" is empty and not from Patina/.test(second), there.some(empty), `${what}: ${second}`);
      assert.equal(logic.songs.edited, false, what);
      await hangUp();
    }
  }
});

test("notes that were left on Logic's own track aren't taken for a finished one, also if the sound gave no name", async () => {
  const { open, song, hangUp } = await visit(undefined, (logic) => {
    const ui = logic.wires.ui!, { menu } = ui, load = ui.strip!.load!.bind(ui.strip);
    ui.strip!.load = (...args) => { delete logic.selected.unnamed; return load(...args); };
    ui.menu = async (path, seen) => (path.join(' > ') === 'Edit > Cut' ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
  });
  await open();
  assert.deepEqual((await song()).slice(1).map(({ name, notes }) => [name, notes]), [['Inst 1', 0], ['GM Device 1', 12]]);
  assert.match(await open(), /^Only in part: .* It stopped at "pad": Track 2 is ready for its notes, and they are on track 3 "GM Device 1", from the try that stopped\./);
  await hangUp();
});

test('an older sound of ours that had to make room is named, also if it stops after that', async () => {
  const older = '/Library/older sounds/Pad and Sub pad 0485a6dc.aupreset';
  const line = `The sound "Pad and Sub pad" was put there anew, and the older one of ours is kept as "${older}".`;
  for (const stops of [false, true]) {
    const { open, hangUp } = await visit(undefined, ({ wires }) => {
      const ui = wires.ui!, offer = ui.offer!;
      let first = true;
      ui.offer = async (sound, ...more) => ({ ...await offer(sound, ...more), ...(first && { older }), ...(first = false, {}) });
      if (stops) ui.strip!.insert = async () => { throw new Error('The menu item is greyed out. Nothing was pressed.'); };
    });
    const said = await open();
    if (stops) assert.ok(said.startsWith('Only in part: ') && said.endsWith(`and it goes on from there. ${line}`), said);
    else assert.ok(said.includes(`Nobody has listened to it.\n${line}\n\nTrack 2`), said);
    assert.ok(!(await open()).includes('older'));
    await hangUp();
  }
});

test('where the window is too low for all tracks, Logic is made to keep them in sight, and the answer says so', async () => {
  for (const rows of [1, 2, 3]) {
    const { logic, open, song, hangUp } = await visit(undefined, ({ sight }) => { Object.assign(sight, { height: rows * sight.row + 1, least: 10 }); });
    assert.match(await open(), /^Made "Pad and Sub"[^]*\nAll 3 tracks[^\n]*\nVertical Auto Zoom was turned on, [^\n]*\n\nTrack 2 /, `${rows}`);
    assert.deepEqual([await song(), logic.sight.fills], [WHOLE, true], `${rows}`);
    assert.doesNotMatch(await open(), /Vertical Auto Zoom/, 'it is on already');
    await hangUp();
  }
});

test('a sound file that can\'t be copied to where Logic\'s window gets to stops it, and no track is made for it', async () => {
  const { open, song, hangUp } = await visit(undefined, ({ imports }) => { Object.assign(imports, { near: async () => { throw new Error('There is another file there'); } }); });
  assert.match(await open(), /^Only in part: .* Finished and saved: "pad", "sub"\. It stopped at "rain \(audio\)": There is another file there\. Once nothing is in the way, /);
  assert.deepEqual(await song(), WHOLE.slice(0, 3));
  await hangUp();
});

test('the sound files are there before Logic\'s window looks into our folder for the first time, whatever comes first in the song', async () => {
  for (const tracks of [patina.tracks, [...patina.tracks].reverse()]) {
    const { logic, open, hangUp } = await visit(undefined, ({ imports, songs }) => {
      imports.stale.push('audio');
      Object.assign(songs, { patina: async () => ({ ...patina, tracks }) });
    });
    assert.match(await open(), /^Made "Pad and Sub"[^]*\nAll 3 tracks of Patina's song are in it now/, tracks[0]!.name);
    assert.equal(logic.audio.filter(({ name }) => name === 'Pad and Sub rain').length, 1);
    await hangUp();
  }
});

test('a sound file that Logic\'s window doesn\'t know stops it, and the answer says why and what a person can do; by its path it comes in', async () => {
  /** It has looked into our folder before, since Logic was started. */
  const looked = ({ imports }: SimLogic) => {
    const { folder } = imports;
    imports.stale.push('audio');
    Object.assign(imports, { folder: PARTS, disk: { [PARTS]: ['logic-mcpl part.mid'] } });
    imports.look();
    imports.folder = folder;
  };
  const stale = await visit(undefined, looked);
  assert.match(await stale.open(), /^Only in part: .* Finished and saved: "pad", "sub"\. It stopped at "rain \(audio\)": Stopped at "Pad and Sub rain": .*The window shows no "Pad and Sub rain\.wav"\. It never shows a file that is newer than its first look at a folder, until Logic is started again\. The window is closed again\. .* Someone can drag this file from the Finder to bar 1 of that track instead: "[^"]*Pad and Sub rain\.wav"\. /);
  await stale.hangUp();
  const byPath = await visit(undefined, (logic) => { looked(logic); logic.imports.takesPaths = true; });
  await byPath.open();
  assert.deepEqual(await byPath.song(), WHOLE);
  await byPath.hangUp();
});

test('a sound file that a person has brought in by hand counts', async () => {
  const { logic, open, hangUp } = await visit();
  await open();
  logic.audio.find(({ name }) => name === 'Pad and Sub rain')!.name = 'rain';
  assert.match(await open(), /^"Pad and Sub" was open already, with 3 of these tracks in it\./);
  assert.equal(logic.tracks.length, WHOLE.length);
  await hangUp();
});

test('with many tracks they are kept in sight before one could come out of it, and with a closed stack nothing is pressed for it', async () => {
  const more = Array.from({ length: 6 }, (_, i) => ({ name: `Theirs ${i + 1}` }));
  for (const shut of [false, true]) {
    const { logic, open, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, ...more] }, ({ songs, front, sight, wires }) => {
      songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
      Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
      sight.height = 916;
      const ui = wires.ui!, { tracks } = ui;
      if (shut) ui.tracks = async (seen) => ({ ...await tracks(seen), shut: [7] });
    });
    const said = await open({ goOn: true });
    assert.match(said, shut ? /^Only in part: .* It stopped at "pad": Logic doesn't show all of its tracks, .* goes on from there\.$/ : /\nAll 3 tracks[^\n]*\nVertical Auto Zoom was turned on, /);
    assert.equal(logic.sight.fills, !shut);
    await hangUp();
  }
});

test('if nobody can see whether that button is on, it is pressed once in the whole call, and the answer says that', async () => {
  const more = Array.from({ length: 6 }, (_, i) => ({ name: `Theirs ${i + 1}` }));
  let presses = 0;
  const { open, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, ...more] }, ({ songs, front, wires }) => {
    songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
    Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
    const ui = wires.ui!, { pane } = ui;
    ui.pane = async (seen, which, shown) => {
      if (which !== 'Vertical Auto Zoom') return pane!(seen, which, shown);
      presses++;
      return 'unknown';
    };
  });
  assert.match(await open({ goOn: true }), /\nAll 3 tracks[^\n]*\nVertical Auto Zoom was pressed once, and it can't be seen whether it is on now\. The button of that name above the tracks turns it on and off\.\n/);
  assert.equal(presses, 1);
  await hangUp();
});

test('where nobody can tell which button keeps the tracks in sight, it stops at the first that is cut off, and goes on once the window is higher', async () => {
  for (const [rows, stops] of [[1, 'pad'], [2, 'sub'], [3, 'rain (audio)']] as const) {
    const { logic, open, song, hangUp } = await visit(undefined, ({ sight }) => { Object.assign(sight, { height: rows * sight.row + 1, fills: undefined }); });
    const first = await open();
    assert.ok(first.includes(`It stopped at "${stops}": Logic doesn't show all of its tracks, so nobody can tell what is there already. The person can open closed stacks, and turn on Vertical Auto Zoom above the tracks or make the window higher.`), `${rows}: ${first}`);
    logic.sight.height = Infinity;
    assert.match(await open(), /^"Pad and Sub" was open already, with [0-3] of these tracks in it\.\nAll 3 tracks/, `${rows}`);
    assert.deepEqual(await song(), WHOLE, `${rows}`);
    await hangUp();
  }
});

test('it says which tracks are ready, where it stopped and what is left', async () => {
  const { open, hangUp } = await visit(undefined, ({ wires }) => {
    const ui = wires.ui!, { menu } = ui;
    let files = 0;
    ui.menu = async (path, seen) => (path.join(' > ') === MIDI && ++files === 2 ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
  });
  assert.equal(await open(), 'Only in part: "Pad and Sub" is open in Logic. Finished and saved: "pad". It stopped at "sub": The menu item is greyed out. Nothing has changed in the song. Not begun: "rain (audio)". '
    + 'Once nothing is in the way, call this again with the same path, and it goes on from there.');
  await hangUp();
});

test('a track that is saved is told as finished, also if it stops before it has looked at it again', async () => {
  const names = ['"pad"', '"sub"', '"rain (audio)"'];
  for (const nth of [1, 3]) {
    let saves = 0;
    const { open, song, hangUp } = await visit(undefined, ({ wires }) => {
      const ui = wires.ui!, { menu } = ui, strip = ui.strip!, look = strip.look.bind(strip);
      ui.menu = async (path, seen) => { if (path.join(' > ') === 'File > Save') saves++; return menu(path, seen); };
      strip.look = async (seen) => (saves === nth ? Promise.reject(new Error("The inspector can't be read")) : look(seen));
    });
    const left = names.slice(nth);
    assert.equal(await open(), `Only in part: "Pad and Sub" is open in Logic. Finished and saved: ${names.slice(0, nth).join(', ')}. It stopped before it could look at ${names[nth - 1]} again: The inspector can't be read. `
      + `${left.length ? `Not begun: ${left.join(', ')}. ` : ''}Once nothing is in the way, call this again with the same path, and it goes on from there.`);
    saves = 10; // it can be read again
    assert.match(await open(), new RegExp(`^"Pad and Sub" was open already, with ${nth} of these tracks in it\\.\nAll 3 tracks`));
    assert.deepEqual(await song(), WHOLE);
    await hangUp();
  }
});

test('while something is left to do, a finished track is told as it was then, and not looked at again', async () => {
  for (const renamed of [false, true]) {
    const looked: string[] = [];
    const { logic, open, hangUp } = await visit(undefined, (one) => {
      const ui = one.wires.ui!, { menu } = ui, strip = ui.strip!, look = strip.look.bind(strip);
      let files = 0;
      ui.menu = async (path, seen) => (path.join(' > ') === MIDI && ++files === 2 ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
      strip.look = async (seen) => { looked.push(one.selected.name); return look(seen); };
    });
    assert.match(await open(), /Finished and saved: "pad"\. It stopped at "sub"/);
    looked.length = 0;
    if (renamed) logic.tracks[1]!.name = 'Cloud'; // then somebody has been at it, and it is looked at
    logic.show();
    const said = await open();
    assert.match(said, renamed ? /\nTrack 2 "Cloud"(?:(?!\nTrack 3)[^])*\n  was there already, /
      : /\nTrack 2 "Pad and Sub pad"(?:(?!\nTrack 3)[^])*\n  left out: "reverb_send 0\.3", "stereo 1\.5"\n  as it was [\dmins ]+ ago, when it was finished; not looked at since\nTrack 3/);
    assert.equal(looked.includes(logic.tracks[1]!.name), renamed);
    await hangUp();
  }
});

/** What a comparison must leave as it is. */
const asItIs = async (logic: SimLogic, song: () => Promise<unknown>) => [await song(), logic.songs.edited, logic.automation.shown, [...logic.songs.files.keys()]];

test('with compare it lays nothing, and says of each track whether it is as Patina meant it', async () => {
  const { logic, open, song, hangUp } = await visit();
  await open();
  const before = await asItIs(logic, song);
  const said = await open({ compare: true });
  assert.match(said, /^"Pad and Sub" in Logic, compared with what Patina meant: 3 of 3 tracks as meant\.\n/);
  assert.match(said, /\n"pad": notes the same \(12, [^\n]*\n"sub": notes the same \(8, /);
  assert.match(said, /\n"rain \(audio\)": its sound file begins at bar 1 and ends at bar 5, as Patina's song does\.\n/);
  assert.deepEqual(await asItIs(logic, song), before);

  logic.tracks[2]!.notes[1]!.pitch += 1;
  logic.show();
  assert.match(await open({ compare: true }), /^[^\n]*2 of 3 tracks as meant; different: "sub"\.\n[^]*\n"sub": notes different \(1 difference in 8 notes: /);
  logic.tracks[2]!.notes[1]!.pitch -= 1;
  assert.deepEqual(await asItIs(logic, song), before, 'not even something that is different is mended');
  await hangUp();
});

test('only a finished song is compared, and only the one in front', async () => {
  const { logic, open, song, hangUp } = await visit(undefined, ({ wires }) => {
    const ui = wires.ui!, { menu } = ui;
    let files = 0;
    ui.menu = async (path, seen) => (path.join(' > ') === MIDI && ++files === 2 ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
  });
  assert.match(await open({ compare: true }), /^"Pad and Sub" isn't the song in front in Logic, and compare opens none\. .* call this without compare\. Nothing was done\.$/);
  assert.equal(logic.songs.files.has(HOME), false);

  assert.match(await open(), /It stopped at "sub"/);
  const before = await asItIs(logic, song);
  assert.equal(await open({ compare: true }), '"Pad and Sub" can only be compared once all of its tracks are there. "sub" isn\'t finished; "rain (audio)" isn\'t in it. Call this without compare, and it goes on from there. Nothing was done.');
  assert.deepEqual(await asItIs(logic, song), before);

  await open();
  assert.match(await open({ compare: true }), /^[^\n]*3 of 3 tracks as meant\./);
  logic.tracks[0]!.name = 'pad';
  logic.show();
  assert.match(await open({ compare: true }), /all of its tracks are there\. "pad": Logic has it 2 times, on tracks 1 and 2, .* Nothing was done\.$/);
  await hangUp();
});

test('to compare, all tracks may have to come into sight first, and that is said, also if nothing can be compared then', async () => {
  const { logic, open, hangUp } = await visit();
  await open();
  Object.assign(logic.sight, { height: 2 * logic.sight.row + 1, least: 10 });
  assert.match(await open({ compare: true }), /^[^\n]*3 of 3 tracks as meant\.[^]*\nVertical Auto Zoom was turned on, [^\n]*$/);
  assert.doesNotMatch(await open({ compare: true }), /Vertical Auto Zoom/, 'it is on already');
  logic.sight.fills = false;
  logic.tracks[0]!.name = 'pad';
  logic.show();
  assert.match(await open({ compare: true }), /"pad": Logic has it 2 times, .* Nothing else was done\. Vertical Auto Zoom was turned on, [^\n]*$/);
  await hangUp();
});

test('a track that was laid anew is compared anew', async () => {
  for (const anew of [false, true]) {
    let atPad!: () => void, compares = false;
    const reads = new Promise<void>((resolve) => { atPad = resolve; });
    const { logic, open, giveUp, hangUp } = await visit(undefined, ({ wires }) => {
      const ui = wires.ui!, choose = ui.choose!;
      ui.choose = async (seen, region) => {
        if (compares && region.name === 'pad') atPad();
        return choose(seen, region);
      };
    });
    await open();
    compares = true;
    await giveUp('logic_open_patina_song', { path, compare: true }, reads); // the sub has fewer events, so it was first
    if (anew) {
      await deletes(logic, logic.tracks[2]!);
      assert.match(await open(), /All 3 tracks/);
    }
    const said = await open({ compare: true });
    assert.match(said, /^[^\n]*3 of 3 tracks as meant\./);
    assert.equal(/\nFrom an earlier call: "sub" \(/.test(said), !anew, said);
    await hangUp();
  }
});

test('where no sound file can be brought in, the rest is compared, and it says which one is missing', async () => {
  const { open, hangUp } = await visit(undefined, ({ wires }) => { delete wires.ui!.dialog!.file; });
  await open();
  assert.match(await open({ compare: true }), /^[^\n]*2 of 2 tracks as meant\.\n[^]*\nNot in it, because nothing here can bring in a sound file: "rain \(audio\)"\.$/);
  await hangUp();
});

test("where Logic's Event List can't be read, nobody is offered to compare, and asking for it lays nothing", async () => {
  const { logic, about, open, hangUp } = await visit(undefined, ({ wires }) => { delete wires.ui!.events; });
  assert.doesNotMatch(await about('logic_open_patina_song'), /compare/);
  assert.match(await open({ compare: true }), /compare/);
  assert.deepEqual([logic.songs.files.has(HOME), logic.front.title], [false, 'Untitled - Tracks']);
  await hangUp();
});

const POINT = 'Create 1 Automation Point for Visible Parameter';
/** Logic makes no point the nth time. The pad's line has three. `tries`: a knob's is asked for once more, without the plug-in's window, and is refused then too. */
const refuses = (nth: number, tries = 1) => ({ wires }: SimLogic) => {
  const ui = wires.ui!, { menu } = ui;
  let points = 0;
  ui.menu = async (path, seen) => (path.at(-1) === POINT && ++points >= nth && points < nth + tries ? Promise.reject(new Error('The menu item is greyed out. Nothing was pressed.')) : menu(path, seen));
};
/** The call that an answer offers for a line, as an agent would make it. */
const offered = (said: string): object => JSON.parse(/logic_automate (\{.*?\})(?:\.|\n)/.exec(said)![1]!) as object;

test("a knob's line that was not begun costs only the line, and the answer has all that logic_automate needs", async () => {
  const { ask, open, song, hangUp } = await visit(undefined, refuses(1, 2));
  const said = await open();
  assert.match(said, /All 3 tracks[^]*Track 2 "Pad and Sub pad"[^]*  lines: none\n  not looked at: notes\n  12 notes[^\n]*\n  left out: [^\n]*"how 'Filter Cutoff' moves \(The menu item is greyed out\. Nothing was drawn\)"\n  to draw it once that is mended: logic_automate [^\n]*\nTrack 3/);
  assert.deepEqual((await song())[1]!.lines, []);
  assert.deepEqual(offered(said), { track: 2, name: 'Pad and Sub pad', what: 'Filter Cutoff', plugin: 'Patina Test', curve: 'time 7/4\n1.1 640 Hz ~ 3.1 900 Hz ~ 5.1 480 Hz' });
  assert.match(await ask('logic_automate', offered(said)), /^The knob "Filter Cutoff" \("Patina Test"\) of track 2 "Pad and Sub pad" moves now/);
  assert.deepEqual(await song(), WHOLE);
  const again = await open();
  assert.match(again, /  not looked at: notes, lines\n  was there already, and what was on it was left as it is\n  "Filter Cutoff" moved already, and that line was left as it is\. It is as in Patina at all 3 corners\n/);
  assert.match(again, /All 3 tracks of Patina's song are in it now, and it is saved\. /);
  assert.deepEqual(await song(), WHOLE);
  await hangUp();
});

test("a knob's line that stopped halfway stops the song, and the answer has the whole line", async () => {
  const { logic, open, song, hangUp } = await visit(undefined, refuses(2, 2));
  const said = await open();
  assert.match(said, /^Only in part: .* It stopped at "pad": The menu item is greyed out\. 1 of 3 points were asked for, .* Edit > Undo in Logic takes them back one by one\. To draw the whole line again after that: logic_automate \{.*\}\. Not begun: "sub", "rain \(audio\)"\./s);
  assert.equal((offered(said) as { curve: string }).curve, 'time 7/4\n1.1 640 Hz ~ 3.1 900 Hz ~ 5.1 480 Hz');
  logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff').splice(0); // someone has taken it back
  assert.match(await open(), /^"Pad and Sub" was open already, with 0 of these tracks in it\.\nAll 3 tracks/);
  assert.deepEqual(await song(), WHOLE);
  await hangUp();
});

test('half a line stops the song, also if automation can not be shown again after it', async () => {
  const [pad, ...rest] = patina.tracks;
  assert.ok(pad && isPlayed(pad));
  const lanes = [...pad.lanes, { knob: 'Filter Resonance', id: 'res', points: [[0, 1], [13440, 2], [26880, 1]] as [number, number][] }, { on: 'strip' as const, knob: 'volume', id: 'vol', unit: 'dB', points: [[0, -6], [13440, -3]] as [number, number][] }];
  const { logic, open, song, hangUp } = await visit(undefined, (one) => {
    Object.assign(one.songs, { patina: async () => ({ ...patina, tracks: [{ ...pad, lanes }, ...rest] }) });
    const ui = wires(one), { menu } = ui;
    let points = 0;
    ui.menu = async (path, seen) => {
      if (path.at(-1) === POINT && ++points === 3 + 2) { // the second one of the second line, for which the first one was hidden
        one.front.dialog = 'The disk is too slow.';
        one.clock.after(100, () => { one.front.dialog = null; }); // somebody presses OK, and nothing is in the way of the next step
      }
      return menu(path, seen);
    };
  });
  assert.match(await open(), /^Only in part: .* It stopped at "pad": .*\. 1 of 3 points were asked for, .* Automation was hidden for this, and may still be: A dialog is open in Logic, .*"The disk is too slow\."\. logic_show can show it again\. To draw the whole line again after that: logic_automate \{.*\}\. Not begun: "sub", "rain \(audio\)"\./s);
  const { lines, volume } = (await song())[1]!;
  assert.deepEqual([lines.map(({ knob, points }) => [knob, points.length]), volume, logic.songs.edited], [[['Filter Cutoff', 3], ['Filter Resonance', 1]], undefined, true], 'no other line was begun, and nothing was saved');
  await hangUp();
});

test('half a line that nobody here remembers is left alone, and it says from where on it is another than in Patina', async () => {
  const { logic, open, hangUp } = await visit();
  await open();
  const points = logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff');
  points.pop(); // as if the server before had been stopped after two of three
  const half = structuredClone(points), said = await open();
  assert.match(said, /All 3 tracks of Patina's song are in it now, and it is saved, but 1 isn't as in Patina: track 2 "Pad and Sub pad"\. Below it says what is different\./);
  assert.match(said, /  "Filter Cutoff" moved already, and that line was left as it is\. It is as in Patina at 2 of the 3 corners\. The first that isn't is at 5\.1: 900 Hz, not 480 Hz\. The person can take its points out, [^\n]* To draw Patina's whole after that: logic_automate \{"track":2,[^\n]*\}\n  left out: [^\n]*\nTrack 3/);
  assert.deepEqual(logic.automation.line(logic.tracks[1]!, 'Patina Test > Filter Cutoff'), half);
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
  assert.match(said, /Track 3 "Pad and Sub sub"(?:(?!Track 4).)*  its volume is not all as in Patina, because an earlier try stopped there\. It is as in Patina at \d of the \d corners\. .* To draw Patina's whole after that: logic_automate \{"track":3,.*\}\n/s);
  assert.deepEqual((await song())[2]!.volume, [[13439, -6], [13440, -6], [20160, -9]]);
  await hangUp();
});

test('a line that was cut off halfway is told to the next one who asks, before anything else is done', async () => {
  let second!: () => void;
  const drawn = new Promise<void>((resolve) => { second = resolve; });
  const { open, giveUp, song, hangUp } = await visit(undefined, ({ wires }) => {
    const ui = wires.ui!, { menu } = ui;
    let points = 0;
    ui.menu = async (path, seen) => {
      const pressed = await menu(path, seen);
      if (path.at(-1) === POINT && ++points === 2) second();
      return pressed;
    };
  });
  await giveUp('logic_open_patina_song', { path }, drawn);
  assert.match(await open(), /^Only in part: .* It stopped at "pad": From the try that was cut off, and Undo only fits if nobody has changed the song since: Cancelled\. 2 of 3 points were asked for, .* Edit > Undo in Logic takes them back one by one\. To draw the whole line again after that: logic_automate \{.*\}\. Not begun: "sub"/s);
  assert.deepEqual((await song()).map(({ name }) => name), ['GM Device 1', 'Pad and Sub pad']);
  assert.match(await open(), /All 3 tracks[^]*Track 2 "Pad and Sub pad"(?:(?!Track 3)[^])*  "Filter Cutoff" is not all as in Patina, because an earlier try stopped there\. .* To draw Patina's whole after that: logic_automate \{"track":2,.*\}\n/);
  await hangUp();
});

test('a song that takes long is only begun if the agent can wait, and can be stopped then', async () => {
  const [pad, ...rest] = patina.tracks;
  assert.ok(pad && isPlayed(pad));
  const lanes = [{ ...pad.lanes[0]!, points: Array.from({ length: 150 }, (_, i): [number, number] => [i * 120, i % 2 ? 640 : 900]) }];
  let second!: () => void;
  const drawn = new Promise<void>((resolve) => { second = resolve; });
  const { logic, open, giveUp, hangUp } = await visit(undefined, ({ wires, songs }) => {
    Object.assign(songs, { patina: async () => ({ ...patina, tracks: [{ ...pad, lanes }, ...rest] }) });
    const ui = wires.ui!, { menu } = ui;
    let points = 0;
    ui.menu = async (path, seen) => {
      const pressed = await menu(path, seen);
      if (path.at(-1) === POINT && ++points === 2) second();
      return pressed;
    };
  });
  assert.match(await open(), /^This song takes about 13 minutes, and nobody can use Logic all that time\. .* call again with canWait: true\. Nothing was done\.$/);
  assert.equal(logic.songs.files.has(HOME), false);
  await giveUp('logic_open_patina_song', { path, canWait: true }, drawn);
  assert.match(await open(), /^Only in part: .* It stopped at "pad": From the try that was cut off, .*: Cancelled\. 2 of 15\d points were asked for, .* logic_automate \{.*"canWait":true\}\. Not begun: "sub"/s);
  await hangUp();
});

test('a line for the fader that was not begun costs only the line, and the next call draws it', async () => {
  const { open, song, hangUp } = await visit(undefined, refuses(3 + 1));
  const said = await open();
  assert.match(said, /All 3 tracks[^]*Track 3 "Pad and Sub sub": volume -6\.0 dB(?:(?!Track 4)[^])*  left out: [^\n]*"how its volume moves \(The menu item is greyed out\. Nothing was drawn\)"\n/);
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
  assert.match(await open(), /Track 3 "Pad and Sub sub": volume -∞ dB, pan C\n(?:.*\n){3}  lines: volume in bars 1-2, -∞ dB to \+6\.0 dB\n  not looked at: notes\n  8 notes.*\n  left out: "its volume above 6 dB, because Logic's fader ends there"/);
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
  assert.match(said, /  was there already, and what was on it was left as it is\n  not as in Patina: it is at -4\.2 dB there\n/);
  assert.match(said, /\nAll 3 tracks of Patina's song are in it now, and it is saved, but 1 isn't as in Patina: track 2 "Pad and Sub pad"\. Below it says what is different\. Nobody has listened to it\.\n/);
  await hangUp();
});

test('a song that was begun before this server started needs a word for it', async () => {
  const notes = Array.from({ length: 12 }, () => ({ at: 0, length: 960, pitch: 50, velocity: 70 }));
  const { logic, open, song, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, { name: 'pad', notes, volumeDb: -4.2, pan: -8 }] }, ({ songs, front }) => {
    songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
    Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
  });
  assert.match(await open(), /^"Pad and Sub" is open in Logic, and it wasn't made since this server started\. .* call again with goOn: true\..*Nothing was done\.$/);
  assert.match(await open({ compare: true }), /\. "sub" isn't in it; "rain \(audio\)" isn't in it\. Call this without compare/, 'to compare it needs none');
  assert.equal(logic.tracks.length, 2);
  // Logic is still at something that an earlier call has begun. Whether that call has finished "pad", nobody has looked yet.
  logic.front.dialog = 'Importing…';
  assert.equal(await open({ goOn: true }), 'Only in part: "Pad and Sub" is open in Logic. None of its tracks was finished in this call; some may have been before. It stopped at "pad": A dialog is open in Logic, and only the person can answer it: "Importing…". '
    + 'Not looked at in this call: "sub", "rain (audio)". Once nothing is in the way, call this again with the same path, and it goes on from there.');
  assert.equal(logic.tracks.length, 2);
  logic.front.dialog = null;
  assert.match(await open({ goOn: true }), /, but 1 isn't as in Patina: track 2 "pad"\. [^]*not as in Patina: it has "Patina Test" there\n  left out: [^\n]*"how 'Filter Cutoff' moves \(It has no 'Patina Test'\./);
  assert.deepEqual((await song()).map(({ name, notes, lines }) => [name, notes, lines.length]), [['GM Device 1', 0, 0], ['pad', 12, 0], ['Pad and Sub sub', 8, 0], ['Audio 1', 0, 0]]);
  await hangUp();
});

test('where no sound file can be brought in, the rest is laid out, and it says where the file is', async () => {
  const { logic, open, song, hangUp } = await visit(undefined, ({ wires }) => { delete wires.ui!.dialog!.file; });
  const said = await open();
  assert.match(said, /\n2 of the 3 tracks of Patina's song are in it now, and it is saved\. Nobody has listened to it\.\n"rain \(audio\)" isn't in it: it comes as a sound file, and nothing here can bring one in yet\. The person can drag it to the beginning of bar 1, below the last track: "\/.*\/pad-and-sub\/audio\/rain\.wav"\n\nTrack 2 /);
  assert.deepEqual([await song(), logic.songs.edited], [WHOLE.slice(0, 3), false]);
  await hangUp();
});

test('without plug-in windows, a song that was begun is not gone on with where a sound is missing, and it can still be compared', async () => {
  const { logic, open, hangUp } = await visit({ tempo: 156, beatsPerBar: 7, tracks: [{ name: 'GM Device 1', kind: 'external' }, { name: 'pad' }] }, ({ songs, front }) => {
    songs.put(HOME, { song: { tempo: 156, beats: 7, unit: 4, markers: [], tracks: 1 } });
    Object.assign(front, { project: `${HOME}/`, title: 'Pad and Sub.logicx - Tracks' });
  }, false);
  const selected = logic.selected.name;
  assert.match(await open({ goOn: true }), /^Only in part: "Pad and Sub" is open in Logic\. .* It stopped at "pad": Choosing its sound needs the plug-in's own window, .*LOGIC_MCPL_PLUGIN_WINDOWS=1\. Not looked at in this call: "sub", "rain \(audio\)"\./);
  assert.deepEqual([logic.tracks.length, logic.selected.name, logic.slots.chosen], [2, selected, []]);
  assert.match(await open({ compare: true }), /"pad" isn't finished; "sub" isn't in it; "rain \(audio\)" isn't in it\. Call this without compare/);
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
  assert.ok(!(await real.offered()).includes('logic_open_patina_song'), 'only where sounds can be offered');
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
