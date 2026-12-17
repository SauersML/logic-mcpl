import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SimLogic } from '../src/sim/logic.js';
import type { SimOptions } from '../src/sim/logic.js';
import { canPlayThrough, playThroughTool } from '../src/tools/play-through.js';
import { atTheDesk } from './at-the-desk.js';
import { together } from './together.js';
import { tones } from '../src/sim/pretend.js';

const every = (db: number) => [1, 2, 3, 4, 5].map((bar) => ({ bar, db }));
const BAND: SimOptions['tracks'] = [
  { name: 'Drums', sounds: every(-1.1) },
  { name: 'Deluxe Classic', sounds: [...every(-20), { bar: 3, db: 0.4 }] },
  { name: 'Deluxe Classic' },
  { name: 'Voice', kind: 'audio', mute: true, sounds: every(-6) },
];

/** At 120 bpm a bar takes two seconds. `during` happens so many ms after the call. */
async function setUp({ tracks = BAND, during = [] }: { tracks?: SimOptions['tracks']; during?: [ms: number, what: (logic: SimLogic) => void][] } = {}) {
  const song = await together('mcpl', { tracks, tempo: 120 });
  const { logic, ask, heard } = song;
  logic.panes.Mixer = true;
  logic.stereoOut.sounds.push(...every(1.24));
  await logic.clock.pass(1000);
  let stops = 0;
  const { stop } = logic;
  logic.stop = () => {
    if (logic.state !== 'stopped') stops++; // otherwise it only leads to bar 1
    stop.call(logic);
  };
  /** Somebody's hand on Logic itself, not through the desk. */
  const hand = (what: (logic: SimLogic) => void) => () => { const before = stops; what(logic); stops = before; };
  heard();
  return {
    ...song,
    /** How often we have ended what was playing. */
    stops: () => stops,
    play: (lastBar: number, firstBar?: number) => {
      for (const [ms, what] of during) logic.clock.after(ms, hand(what));
      return ask('logic_play_through', { lastBar, firstBar });
    },
  };
}

test('it plays to the end of the bar, stops, and says what clipped and what was silent', async () => {
  const { logic, play, heard, hangUp } = await setUp();
  const began = logic.clock.now();
  const answer = await play(4);
  assert.match(answer, /^Played bars 1-4 and stopped\. It stopped at "5 1 1 \d+", so the beginning of bar 5 counts too\. /);
  assert.equal(answer.replace(/ It stopped at "[\d ]+", so the beginning of bar 5 counts too\./, ''), [
    'Played bars 1-4 and stopped. Clipped: 2 "Deluxe Classic" +0.4, "Stereo Out" +1.2. Silent: 3 "Deluxe Classic", 4 "Voice" (muted).',
    '',
    'Peaks in dB, as they stand in the Mixer:',
    '  1  "Drums"           -1.1',
    '  2  "Deluxe Classic"  +0.4',
    '  3  "Deluxe Classic"  silent',
    '  4  "Voice"           silent',
    '     "Stereo Out"      +1.2',
  ].join('\n'));
  assert.equal(logic.state, 'stopped');
  assert.ok(logic.clock.now() - began < 10_000, 'four bars take eight seconds');
  await logic.clock.pass(3000);
  assert.deepEqual(heard(), []); // our own playing and stopping is no news
  assert.match(await play(1), /^Played bar 1 and stopped\..* Clipped: "Stereo Out" \+1\.2\. /); // the levels begin anew
  await hangUp();
});

test('it can begin at any bar, and then tells only what was in those', async () => {
  const { logic, play, hangUp } = await setUp();
  const began = logic.clock.now();
  const answer = await play(5, 4);
  assert.match(answer, /^Played bars 4-5 and stopped\. It stopped at "6 1 1 \d+", so the beginning of bar 6 counts too\. Clipped: "Stereo Out" \+1\.2\. .*\n {2}2 {2}"Deluxe Classic" {2}-20\.0\n/s);
  assert.ok(logic.clock.now() - began < 6000, 'two bars take four seconds');
  assert.match(await play(4, 4), /^Played bar 4 and stopped\./);
  assert.match(await play(3, 4), /^lastBar 3 comes before firstBar 4\. Nothing was played\.$/);
  logic.wires.ui!.playhead = async () => 'unknown';
  assert.match(await play(5, 3), /^Logic didn't show that it went to bar 3\. Perhaps the song ends before that\. Nothing was played\.$/);
  assert.equal(logic.state, 'stopped');
  await hangUp();
});

test('in the simulated Logic written notes can be heard, too', async () => {
  const { logic, play, hangUp } = await setUp({ tracks: [{ name: 'Bass', volumeDb: -6, notes: [{ at: 3840 + 960, length: 60, pitch: 40, velocity: 127 }] }, 'Keys'] });
  logic.stereoOut.sounds = [];
  assert.match(await play(1), /Silent: 1 "Bass", 2 "Keys", "Stereo Out"\./);
  assert.match(await play(2), /Silent: 2 "Keys"\.\n\n.*\n {2}1 {2}"Bass" +-24\.4\n.*\n {5}"Stereo Out" +-24\.4$/);
  await hangUp();
});

test('a closed Mixer is opened for this, and what it pushed away comes back', async () => {
  const { logic, play, hangUp } = await setUp();
  logic.pane('Editors', true);
  assert.match(await play(1), /^Played bar 1 and stopped\.[^]*"Stereo Out" .*\+1\.2\n\nThe Mixer was opened for this, and the window is as it was before\.$/);
  assert.deepEqual(logic.panes, { Mixer: false, Editors: true, 'List Editors': false, 'Smart Controls': false });
  await hangUp();
});

test('somebody who touches the window or plays on meanwhile keeps it as it is', async () => {
  const cases: [what: string, during: (logic: SimLogic) => void, why: RegExp, panes: string[]][] = [
    ['closed by them', (logic) => logic.pane('Mixer', false), /^Played bars 1-3 and stopped\. .* The levels can't be read: the Mixer isn't open any more\. Of the output alone: "Stereo Out" got to \+1\.2 dB and clipped\. The Mixer was opened for this, and somebody has closed it since\.$/, []],
    ['another part opened', (logic) => logic.pane('Smart Controls', true), /somebody has closed it since\.$/, ['Smart Controls']],
    ['played on elsewhere', (logic) => logic.locate(40 * 3840), /^Only in part: .* The Mixer was opened for this, and is still open: Logic isn't stopped\.$/, ['Mixer']],
    ['stopped by them', (logic) => logic.stop(), /^Only in part: it was stopped in bar 2[^]*\n\nThe Mixer was opened for this, and the window is as it was before\.$/, []],
  ];
  for (const [what, during, why, panes] of cases) {
    const { logic, play, hangUp } = await setUp({ during: [[4000, during]] });
    logic.pane('Mixer', false);
    assert.match(await play(3), why, what);
    assert.deepEqual(Object.entries(logic.panes).flatMap(([pane, open]) => (open ? [pane] : [])), panes, what);
    await hangUp();
  }
});

test('without the Mixer, a light that was on before is not taken for a clip of the output', async () => {
  const { logic, play, hangUp } = await setUp({ during: [[4000, (logic) => logic.pane('Mixer', false)]] });
  logic.stereoOut.sounds = every(-9);
  logic.stillLit.add(logic.stereoOut);
  assert.match(await play(3), /the Mixer isn't open any more\. Of the output alone: "Stereo Out" got to -9\.0 dB\./);
  await hangUp();
});

test('a Mixer that doesn\'t come or doesn\'t go is told', async () => {
  const { logic, play, hangUp } = await setUp();
  logic.panes.Mixer = false;
  const { pane } = logic.wires.ui!;
  logic.wires.ui!.pane = async () => 'unknown';
  assert.match(await play(1), /^The levels can't be read: Logic was asked once to open its Mixer, and it can't be seen that it did\. Nothing was played\.$/);
  logic.wires.ui!.pane = async (seen, which, shown) => (shown ? pane!(seen, which, shown) : Promise.reject(new Error('macOS would not press it. Nothing was pressed.')));
  assert.match(await play(1), /\n\nThe Mixer was opened for this, and is still open: macOS would not press it\. Nothing was pressed\.$/);
  await hangUp();
});

test('strips that are scrolled away are not passed over', async () => {
  const { logic, play, hangUp } = await setUp();
  const { peaks } = logic.wires.ui!;
  logic.wires.ui!.peaks = async (seen) => (await peaks!(seen)).slice(0, 2);
  assert.match(await play(1), /\nOnly 2 strips are in sight in the Mixer\. The others couldn't be read\.$/);
  await hangUp();
});

test('a solo is told, and a click that somebody switches on meanwhile, because they change what the levels mean', async () => {
  const tracks: SimOptions['tracks'] = [{ name: 'Drums', sounds: every(-3) }, { name: 'Bass', solo: true, sounds: every(-9) }];
  const { logic, play, hangUp } = await setUp({ tracks, during: [[2500, (now) => { now.click = true; now.show(); }]] });
  logic.stereoOut.sounds = every(-9);
  assert.match(await play(2), /Nothing clipped\. Silent: 1 "Drums" \(another track is soloed\)\. Somebody switched the click on meanwhile, so it may be part of the output's level\./);
  assert.equal(logic.click, true);
  await hangUp();
});

test('who stops it is right, and the levels go as far as it was heard', async () => {
  const { logic, play, stops, hangUp } = await setUp({ during: [[3000, (logic) => logic.stop()]] });
  assert.match(await play(4), /^Only in part: it was stopped in bar 2, not by this call\. .*Up to there: Clipped: "Stereo Out" \+1\.2\. .*\n\n.*\n {2}1 {2}"Drums" .*-1\.1\n {2}2 {2}"Deluxe Classic" {2}-20\.0\n/);
  assert.deepEqual([stops(), logic.state], [0, 'stopped']);
  await hangUp();
});

test('who moves it or records is right, and it is left alone', async () => {
  const cases: [what: string, during: (logic: SimLogic) => void, why: RegExp, state: string][] = [
    ['back to bar 1, as after the end of the song', (logic) => logic.locate(0), /^Only in part: after bar 3 it went on in bar 1\. Somebody moved it, or Logic did so by itself\. It was left alone and plays on; logic_transport with stop ends it\./, 'playing'],
    ['far ahead', (logic) => logic.locate(40 * 3840), /^Only in part: after bar 3 it went on in bar 41\./, 'playing'],
    ['a take', (logic) => logic.record(), /^Only in part: somebody began to record in bar 3, and that was left alone\./, 'recording'],
  ];
  for (const [what, during, why, state] of cases) {
    const { logic, play, stops, hangUp } = await setUp({ during: [[5000, during]] });
    assert.match(await play(4), why, what);
    await logic.clock.pass(5000);
    assert.deepEqual([stops(), logic.state], [0, state], what);
    await hangUp();
  }
});

test('cycle and the click are off only while it plays', async () => {
  const cases: [what: string, during: (logic: SimLogic) => void, answer: RegExp, after: boolean][] = [
    ['to the end', () => {}, /^Played bars 1-2 and stopped\.(?![^]*(?:Cycle|click))/, true],
    ['stopped by them', (logic) => logic.stop(), /^Only in part: it was stopped in bar 2, not by this call\.(?![^]*(?:Cycle|click))/, true],
    ['played on elsewhere', (logic) => logic.locate(40 * 3840), /^Only in part: .* Cycle and the click were on before this, and are off now: You started playback; stop it with logic_transport first\. Once that is over, switch them on again with logic_transport\.$/, false],
  ];
  for (const [what, during, answer, after] of cases) {
    const then: boolean[][] = [];
    const { logic, play, hangUp } = await setUp({ during: [[3500, (now) => { then.push([now.cycle.on, now.click]); during(now); }]] });
    logic.click = true;
    logic.setCycle(true);
    await logic.clock.pass(500);
    assert.match(await play(2), answer, what);
    assert.deepEqual([then, logic.cycle.on, logic.click], [[[false, false]], after, after], what);
    await hangUp();
  }
});

test('nothing is played if it can\'t work', async () => {
  const cases: [what: string, before: (logic: SimLogic) => void, why: RegExp, state?: string][] = [
    ['the Mixer is closed, and nothing here can open it', (logic) => { logic.panes.Mixer = false; delete logic.wires.ui!.panes; }, /^The levels can't be read: Logic's window shows no Mixer\. The person can open it with View > Show Mixer\. Nothing was played\.$/],
    ['playing', (logic) => logic.play(), /^The person is playing, and this plays bars 1-2 instead\. .*call again with sure: true\. Nothing was done\./, 'playing'],
    ['typing', (logic) => { logic.front.typing = true; }, /^Someone is typing in Logic\. Nothing was played\.$/],
    ['a dialog', (logic) => { logic.front.dialog = 'Save?'; }, /^A dialog is open in Logic, and only the person can answer it: "Save\?"\. Nothing was played\.$/],
  ];
  for (const [what, before, why, state = 'stopped'] of cases) {
    const { logic, play, hangUp } = await setUp();
    before(logic);
    await logic.clock.pass(500);
    assert.match(await play(2), why, what);
    assert.equal(logic.state, state, what);
    await hangUp();
  }
});

test('when the client goes, the music stops', async () => {
  const { logic, play, hangUp } = await setUp();
  void play(4).catch(() => {});
  await logic.clock.pass(3000);
  assert.equal(logic.state, 'playing');
  const left = logic.clock.now();
  await logic.clock.finish(hangUp());
  assert.equal(logic.state, 'stopped');
  assert.ok(logic.clock.now() - left < 1500, `${logic.clock.now() - left} ms later`);
});

test('what was heard only in part is an error, not an answer', async () => {
  const logic = new SimLogic({ tracks: BAND });
  const { desk } = atTheDesk(logic);
  await logic.clock.pass(1000);
  const { ui } = logic.wires;
  if (!canPlayThrough(ui)) return assert.fail('the simulator shows its levels');
  logic.clock.after(3000, () => logic.stop());
  await assert.rejects(logic.clock.finish(Promise.resolve(playThroughTool(ui, logic.clock, desk).run({ lastBar: 4 }, new AbortController().signal))), /^Error: Only in part: it was stopped in bar 2/);
});

test('levels that have begun anew are not told as those of the song', async () => {
  const { logic, play, hangUp } = await setUp();
  const { stop } = logic;
  logic.stop = () => {
    const ended = logic.state === 'playing';
    stop.call(logic);
    if (ended) logic.clock.after(400, () => logic.play()); // somebody wants to hear more
  };
  assert.match(await play(2), /^Played bars 1-2 and stopped\. .*The levels can't be read: somebody plays it again, and then they begin anew\.$/);
  assert.equal(logic.state, 'playing');
  await hangUp();
});

test('if it may still be playing, the answer says so', async () => {
  const other = await setUp({ during: [[3000, (logic) => { logic.front.project = '/Songs/Other.logicx'; }]] });
  assert.match(await other.play(2), /^Unknown: it got to bar 3, and another project is in front now, so stop was not pressed\. It may still be playing\./);
  assert.deepEqual([other.stops(), other.logic.state], [0, 'playing']);
  await other.hangUp();

  const covered = await setUp({ during: [[3000, (logic) => logic.openDialog('The disk is too slow.')]] });
  assert.match(await covered.play(4), /^Unknown: it got to bar 2, and it can't be stopped: Logic is showing a dialog\. It may still be playing\./);
  assert.equal(covered.logic.state, 'playing');
  await covered.hangUp();
});

test('with a locked screen it is stopped all the same', async () => {
  const locked = await setUp({ during: [[3000, ({ wires }) => { wires.ui!.front = async () => { throw new Error('The screen is locked'); }; }]] });
  assert.match(await locked.play(2), /^Played bars 1-2 and stopped\. .* The levels can't be read: The screen is locked\. The playhead was at 1 1 1 1 before this, and it couldn't be put back: The screen is locked\.$/);
  assert.equal(locked.logic.state, 'stopped');
  await locked.hangUp();
});

test('someone who types at the end is waited for, and a strip gets a number only if it is certain', async () => {
  const { logic, play, hangUp } = await setUp({ during: [[4000, (logic) => { logic.front.typing = true; }], [6000, (logic) => { logic.front.typing = false; }]] });
  const { peaks } = logic.wires.ui!;
  logic.wires.ui!.peaks = async (seen) => (await peaks!(seen)).reverse(); // the Mixer in another order than the list
  const answer = await play(2);
  assert.match(answer, /Silent: 4 "Voice" \(muted\), "Deluxe Classic"\./);
  assert.match(answer, /\n {2}1 {2}"Drums" .*-1\.1$/);
  await hangUp();
});

test('it is only offered where the levels can be seen', async () => {
  const { logic, offered, hangUp } = await setUp();
  assert.ok((await offered()).includes('logic_play_through'));
  assert.equal(canPlayThrough({ ...logic.wires.ui!, peaks: undefined }), false);
  assert.equal(canPlayThrough(undefined), false);
  await hangUp();
});

test('the output is shown about as loud as the bounce has it', async () => {
  const { ask, hangUp, logic } = await together('mcp', {});
  const compare = async (parts: string[]) => {
    for (const part of parts) assert.doesNotMatch(await ask('logic_write_part', { part }), /not complete|Nothing was done/);
    const shown = Number(/"Stereo Out" +(-?[\d.]+)/.exec(await ask('logic_play_through', { firstBar: 1, lastBar: 2 }))?.[1]);
    const wave = tones(logic, 1, 3);
    let peak = 0;
    for (let i = 44; i < wave.length; i += 3) peak = Math.max(peak, Math.abs(wave.readIntLE(i, 3)) / 2 ** 23);
    const bounced = 20 * Math.log10(peak);
    // It adds up the heights, and real waves don't all peak at the same moment.
    assert.ok(shown > bounced - 1 && shown < bounced + 3, `the Mixer ${shown}, the bounce ${bounced.toFixed(1)}`);
    return shown;
  };
  const alone = await compare(['1-2 | C3 _ _ _ |']);
  const all = await compare(['1-2 | {Cmaj7} _ {F} _ |', 'vel 120\n1-2 | C1 . C1 . |']);
  assert.ok(all > alone + 6, `${alone} alone, ${all} together`);
  await hangUp();
});
