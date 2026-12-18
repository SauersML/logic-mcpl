import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SimLogic } from '../src/sim/logic.js';
import { diskOf, together } from './together.js';

/**
 * Ten things people ask for, done as an agent would with the tools there are.
 * It fails only when something that worked no longer does. For the rest it
 * keeps the score: see the lines that start with "wish" in the test's output.
 */
interface Wish {
  wish: string;
  /** What an agent calls for it. Nothing, if there is nothing it could call. */
  calls?: [tool: string, args?: object][];
  /** That what the calls promise has really happened. */
  check?(logic: SimLogic, answers: string[]): void;
  /** What keeps it from being all that was asked for. Without any, the wish is granted. */
  missing: string[];
  /** Tools that would change this. When one is offered, the output says that it is time to look again. */
  waitsFor?: string[];
}

const NO_SOUND = 'choosing the sound';
const FOLDER = '/Music/Logic/Bounces';

const WISHES: Wish[] = [
  {
    wish: "Say what's in the open song",
    calls: [['logic_session']],
    check: (_, [answer]) => assert.match(answer!, /"Drums"[^]*"Bass"[^]*"Voice"/),
    missing: ['the parts and sections, and what plays where', 'the sound of each track'],
  },
  {
    wish: 'Make a warm pad play four chords, each swelling and fading',
    calls: [['logic_write_part', { part: '1-4 | {Am7} | {Fmaj7} | {C} | {G} |\n1-4 expression | 30 ~ ~ ~ 110 ~ ~ ~ |' }]],
    check({ tracks }) {
      const { notes, controls } = tracks.find((track) => track.notes.length)!;
      assert.equal(notes.length, 14);
      const loud = controls.filter(({ bytes: [status, number] }) => status === 0xb0 && number === 11).map(({ at, bytes }) => ({ at, value: bytes[2]! }));
      for (const bar of [0, 1, 2, 3]) {
        const values = loud.filter(({ at }) => at >= bar * 3840 - 5 && at < (bar + 1) * 3840 - 5).map(({ value }) => value);
        const top = values.indexOf(110);
        assert.ok(top > 0 && values[0]! < 35 && values.at(-1)! < 35, `bar ${bar + 1} goes ${values[0]}, ${Math.max(...values)}, ${values.at(-1)}`);
        assert.ok(values.every((value, i) => i === 0 || (i <= top ? value >= values[i - 1]! : value <= values[i - 1]!)), `bar ${bar + 1} doesn't rise once and fall once`);
      }
    },
    missing: [NO_SOUND],
  },
  {
    wish: 'Write a bass line with a lazy feel, slightly behind the beat',
    calls: [['logic_write_part', { part: 'late 40\n1-4 | A0 _ . A0 . G0 A0 . |' }]],
    check({ tracks }) {
      const { notes } = tracks.find((track) => track.notes.length)!;
      assert.equal(notes.length, 16);
      for (const { at } of notes) assert.ok(Math.abs((at % 480) - 40) <= 4, `a note at ${at}`);
    },
    missing: [NO_SOUND],
  },
  {
    wish: 'Bend one guitar note up a whole tone, slowly, with vibrato at the end',
    calls: [['logic_write_part', { part: '1 | E3 _ _ _ |\n1 bend | -2 ~ 0 _ |\n1 vibrato | 0 _ ~ 30 |' }]],
    check({ tracks }) {
      const { controls } = tracks.find((track) => track.notes.length)!;
      // In cents, if the sound bends by two semitones, as most do.
      const bend = controls.filter(({ bytes }) => bytes[0] === 0xe0).map(({ at, bytes: [, low, high] }) => ({ at, cents: ((low! + high! * 128 - 8192) * 200) / 8192 }));
      const up = bend.filter(({ at }) => at < 1915).map(({ cents }) => cents);
      assert.ok(up.length > 50 && up[0] === -200 && up.at(-1)! > -5 && up.every((one, i) => i === 0 || one > up[i - 1]!), 'not one slow bend from D to E');
      const end = bend.filter(({ at }) => at > 2850).map(({ cents }) => cents); // from just before the last quarter, where a wave begins
      assert.ok(Math.abs(Math.max(...end) - 30) < 1 && Math.abs(Math.min(...end) + 30) < 1, `the end sways from ${Math.min(...end)} to ${Math.max(...end)} cents`);
      assert.equal(end.filter((one, i) => i > 0 && one > 0 && end[i - 1]! <= 0).length, 3, 'waves in the last quarter');
    },
    missing: [NO_SOUND],
  },
  {
    wish: 'Make the chorus louder, but not louder than the drop',
    calls: [['logic_automate', { track: 1, name: 'Drums', what: 'volume', curve: '1 -8, 17 -3' }], ['logic_bounce', { name: 'Song', bars: '1-34' }]],
    check: (_, [line, file]) => {
      assert.match(line!, /volume/);
      assert.match(file!, /Loudness, and how many dB/);
    },
    missing: ['one call that lifts all tracks there'],
  },
  {
    wish: 'Change the tempo to 92 and slow down over the last two bars',
    calls: [['logic_set_tempo', { tempo: 92 }]],
    check(logic, [answer]) {
      assert.equal(logic.tempo, 92);
      assert.match(answer!, /If anything recorded is in it, that has kept its own speed/);
    },
    missing: ['a tempo that changes on the way'],
  },
  { wish: 'Put an echo on the voice, only on the last word of each line', missing: ['a send, and one that changes over time', 'where the words are'], waitsFor: ['logic_plugin'] },
  {
    wish: 'Find out why the mix sounds muddy',
    calls: [['logic_bounce', { name: 'Song', bars: '1-34' }], ['logic_bounce_tracks', { name: 'Song', tracks: [{ track: 2, name: 'Bass' }] }]],
    check: (_, [answer, each]) => {
      assert.match(answer!, /\nall of it: -16\.5 LUFS; -10, -7, -2, -10, nothing, nothing\n/); // the 200 to 500 Hz are the most of it
      assert.match(each!, /\n"Song 2 Bass\.wav": peak -6\.0 dB, -16\.5 LUFS; -10, -7, -2, /);
    },
    missing: [],
  },
  {
    wish: 'Take back the last thing you did',
    calls: [
      ['logic_set_track', { track: 2, name: 'Bass', volumeDb: -6 }], ['logic_set_track', { track: 2, name: 'Bass', volumeDb: 0 }],
      ['logic_write_part', { part: '1-2 | C3 E3 G3 E3 |' }], ['logic_remove_track', { track: 2, name: 'Inst 3' }],
    ],
    check({ tracks }, [first, , , last]) {
      assert.match(first!, /volume -6\.0 dB \(was about 0\.0\)/); // or nobody would know where to go back to
      assert.ok(Math.abs(tracks[1]!.volumeDb) < 0.15, `the fader is at ${tracks[1]!.volumeDb}`);
      assert.match(last!, /^Took back track 2 "Inst 3", with a part in bars 1-2\./);
    },
    missing: ['one call for it, whatever it was'],
    waitsFor: ['logic_do'],
  },
  {
    wish: 'Deliver the song and each track separately as WAV files',
    calls: [['logic_bounce', { name: 'Song', bars: '1-34' }], ['logic_bounce_tracks', { name: 'Song', bars: '1-34', tracks: [{ track: 1, name: 'Drums' }, { track: 3, name: 'Voice' }] }]],
    check({ bounce: { made } }, [answer]) {
      assert.ok(answer!.startsWith(`Bounced to "${FOLDER}/Song.wav"`));
      assert.deepEqual(made.map(({ name, settings }) => [name, settings['File Type:'], settings['Normalize:']]), ['Song', 'Song 1 Drums', 'Song 3 Voice'].map((name) => [name, 'WAVE', 'Off']));
    },
    missing: [],
  },
];

for (const [i, { wish, calls = [], check, missing, waitsFor = [] }] of WISHES.entries()) {
  test(`wish ${i + 1}: ${wish}`, async (t) => {
    let song: SimLogic | undefined;
    const disk = diskOf(() => song, { seconds: 70, channels: 2, sampleRate: 44100, peakDb: -6, lufs: -19, picture: '▁▃▅▇▅▃▁', course: { heard: Array(700).fill(0.0263), ranges: Array(700).fill([1, 2, 6, 1, 0, 0]) } });
    const { logic, ask, offered, hangUp } = await together('mcp', { tracks: ['Drums', 'Bass', { name: 'Voice', kind: 'audio' }], tempo: 120 }, { folder: FOLDER, disk });
    song = logic;
    const answers: string[] = [];
    for (const [tool, args] of calls) answers.push(await ask(tool, args));
    const tools = await offered();
    await hangUp();
    try {
      check?.(logic, answers);
    } catch (error) {
      throw new Error(`${(error as Error).message}\nThe answers were:\n${answers.join('\n')}`);
    }
    const score = !missing.length ? 'granted' : calls.length ? 'partly' : 'not yet';
    t.diagnostic(`wish ${i + 1}, ${score}, ${calls.length} call${calls.length === 1 ? '' : 's'}: ${wish}${missing.length ? `. Missing: ${missing.join('; ')}` : ''}`);
    for (const tool of waitsFor) if (tools.includes(tool)) t.diagnostic(`wish ${i + 1}: ${tool} is there now, time to look again`);
  });
}
