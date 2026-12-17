/** logic_send: several tracks in one room, against the simulated Logic. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Instrument, Setting } from '../src/instruments.js';
import type { SimLogic } from '../src/sim/logic.js';
import { onTheMac } from './on-the-mac.js';
import { together } from './together.js';

const SETTINGS: Record<string, Setting[]> = {
  ChromaVerb: [{ name: 'Small Ambience', place: ['Ambiences'] }, { name: 'Dark Hall', place: ['Halls'] }],
  'Tape Delay': [{ name: '1/8 Note Dotted', place: [] }],
};
const settings = ({ name }: Instrument) => SETTINGS[name] ?? [];
const start = (tracks: NonNullable<Parameters<typeof together>[1]>['tracks'] = ['Guitar', 'Piano', 'Cello', 'Drums'], asThere?: Parameters<typeof together>[3]) => together('mcp', { tracks }, undefined, asThere, { settings, texts: () => ({ commands: [] }) });
const [GUITAR, PIANO, CELLO] = ['Guitar', 'Piano', 'Cello'].map((name, i) => ({ track: i + 1, name })) as [{ track: number; name: string }, { track: number; name: string }, { track: number; name: string }];
const ROOM = 'ChromaVerb > Ambiences > Small Ambience';
/** What each track sends where. */
const sends = (logic: SimLogic) => logic.tracks.map((track) => (track.sends ?? []).map(({ bus, db }) => `${bus} ${db}`).join());
const dry = (logic: SimLogic) => logic.sends.auxes[0]!.knobs!.find(({ name }) => name === 'Dry')!.place;

test('three tracks in the same room, and then the cello a bit further back', async () => {
  const { logic, ask, offered, hangUp } = await start();
  assert.ok((await offered()).includes('logic_send'));
  assert.equal(await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -15 }, { ...PIANO, db: -15 }, { ...CELLO, db: -10 }] }),
    'New: Bus 1 ("Aux 1") has "ChromaVerb" now, its only effect. Its setting is "Small Ambience" (Ambiences). Its Dry is at 0 %, so only the room comes out. '
    + 'Track 1 "Guitar" sends -15.0 dB to Bus 1, track 2 "Piano" -15.0 dB, track 3 "Cello" -10.0 dB. Nobody has listened.');
  assert.deepEqual(sends(logic), ['Bus 1 -15', 'Bus 1 -15', 'Bus 1 -10', '']);
  assert.deepEqual([logic.sends.auxes.map(({ name, input, effects }) => ({ name, input, effects })), dry(logic)], [[{ name: 'Aux 1', input: 'Bus 1', effects: ['ChromaVerb'] }], 0]);
  assert.deepEqual(logic.tracks.map(({ effects, volumeDb }) => [effects, volumeDb]), logic.tracks.map(() => [[], 0]), 'the tracks themselves are as they were');

  // By its bus, or with the same words as before: it is the same room.
  assert.equal(await ask('logic_send', { to: 'Bus 1', tracks: [{ ...CELLO, db: -6 }] }), 'Track 3 "Cello" sends -6.0 dB to Bus 1 (was -10.0 dB). Bus 1 was there already. Nobody has listened.');
  assert.match(await ask('logic_send', { to: 'Small Ambience', tracks: [{ ...CELLO, db: -4 }, { track: 4, name: 'Drums', db: -24 }] }), /^Track 3 "Cello" sends -4\.0 dB to Bus 1 \(was -6\.0 dB\), track 4 "Drums" -24\.0 dB\. Bus 1 was there already\. Nobody has listened\.$/);
  assert.match(await ask('logic_send', { to: 'bus 1', tracks: [{ ...CELLO, db: -4 }] }), /^Track 3 "Cello" sends -4\.0 dB to Bus 1, as before\./);
  assert.deepEqual([sends(logic), logic.sends.auxes.length, logic.slots.chosen.length], [['Bus 1 -15', 'Bus 1 -15', 'Bus 1 -4', 'Bus 1 -24'], 1, 2]);
  await hangUp();
});

test('it comes back to its track from the strip of the bus, whichever of them Logic calls selected then', async () => {
  for (const takesOver of [false, true]) {
    const { logic, ask, hangUp } = await start(undefined, (one) => { one.auxTakesOver = takesOver; });
    assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...PIANO, db: -15 }] }), /so only the room comes out\. Track 2 "Piano" sends -15\.0 dB to Bus 1\. Nobody has listened\.$/);
    assert.deepEqual([sends(logic), logic.selected.name, logic.inspected], [['', 'Bus 1 -15', '', ''], 'Guitar', undefined], 'and the person has their selection back');
    await hangUp();
  }
});

test('an inspector that follows a moment later is waited for, on the way there and on the way back', async () => {
  const { logic, ask, hangUp } = await start(undefined, (one) => { one.inspectorLate = 700; });
  assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...PIANO, db: -15 }, { ...CELLO, db: -9 }] }), /so only the room comes out\. Track 2 "Piano" sends -15\.0 dB to Bus 1, track 3 "Cello" -9\.0 dB\. Nobody has listened\.$/);
  await logic.clock.pass(1000); // the inspector follows late here, too
  assert.deepEqual([sends(logic), logic.selected.name, logic.inspected], [['', 'Bus 1 -15', 'Bus 1 -9', ''], 'Guitar', undefined]);
  await hangUp();
});

test('nor does it matter what somebody has clicked in the Mixer before', async () => {
  const { logic, ask, hangUp } = await start();
  logic.inspected = logic.stereoOut;
  assert.equal(logic.selected.name, 'Guitar');
  assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -12 }] }), /Track 1 "Guitar" sends -12\.0 dB to Bus 1\. Nobody has listened\.$/);
  assert.deepEqual([sends(logic), logic.stereoOut.sends, logic.stereoOut.effects], [['Bus 1 -12', '', '', ''], undefined, []]);
  await hangUp();
});

test('without another track there is no way back, and that is said', async () => {
  const { logic, ask, hangUp } = await start(['Guitar']);
  const call = { to: ROOM, tracks: [{ ...GUITAR, db: -12 }] };
  assert.match(await ask('logic_send', call), /^Track 1 "Guitar" has a send to Bus 1 now, but nothing goes there yet\. .*The inspector shows "Aux 1", although track 1 "Guitar" is selected, and there is no other track to select in between\. A click on the track in Logic may bring it back\. Not as asked: 1 "Guitar"\. The same call again/);
  assert.deepEqual([sends(logic), logic.sends.auxes[0]!.effects], [['Bus 1 null'], ['ChromaVerb']]);
  logic.inspected = undefined; // the person has clicked it
  assert.match(await ask('logic_send', call), /Track 1 "Guitar" sends -12\.0 dB to Bus 1\. Bus 1 was there already\. Nobody has listened\.$/);
  await hangUp();
});

test('a second room takes the next bus, and one that somebody else uses is left alone', async () => {
  const { logic, ask, hangUp } = await start();
  const seen = { ...logic.front };
  logic.select(logic.tracks[3]!);
  await logic.clock.pass(200);
  await logic.sends.add(seen, { track: 'Drums', sends: [] }, 'Bus 1'); // the person's own
  await logic.clock.pass(500);
  assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -12 }] }), /^New: Bus 2 \("Aux 2"\) has "ChromaVerb" now.*Track 1 "Guitar" sends -12\.0 dB to Bus 2\./);
  assert.match(await ask('logic_send', { to: 'Tape Delay > 1/8 Note Dotted', tracks: [{ ...GUITAR, db: -20 }] }),
    /^Track 1 "Guitar" sends to Bus 2 \("Aux 2"\) already\. If that is the room, ask with to: "Bus 2"\. If it shall be in a second one, too, with another: true\. Nothing was sent\.$/);
  delete logic.slots.knobsOf['Tape Dly']; // as with an effect whose Dry has another name
  const echo = await ask('logic_send', { to: 'Tape Delay > 1/8 Note Dotted', another: true, tracks: [{ ...GUITAR, db: -20 }] });
  assert.match(echo, /^New: Bus 3 \("Aux 3"\) has "Tape Delay" \(its slot says "Tape Dly"\) now, its only effect\. Its setting is "1\/8 Note Dotted"\. Whether the dry sound comes out of it, too, isn't known \(it has no knob called Dry\)\. If so, the tracks get louder, and the person can turn Dry down in its window\. Track 1/);
  assert.deepEqual([sends(logic), logic.sends.auxes.map(({ effects }) => effects)], [['Bus 2 -12,Bus 3 -20', '', '', 'Bus 1 null'], [[], ['ChromaVerb'], ['Tape Dly']]]);
  await hangUp();
});

test('if anything speaks against it, nothing is sent and no room is made', async () => {
  const { logic, ask, hangUp } = await start();
  const no = async (args: object, why: RegExp) => assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -12 }], ...args }), why);
  await no({ to: 'reverb' }, /In it are: ChromaVerb, EnVerb, .*Say which\. Or name the bus of a room that is there, "Bus 1"\. Nothing was sent\.$/);
  await no({ to: 'Test Oscillator' }, /plays a loud tone at once.*Nothing was sent\.$/);
  await no({ to: 'Bus 7' }, /^Bus 7 leads nowhere\. For a new room, name an effect in `to`\. Nothing was sent\.$/);
  await no({ to: 'Bus 1', another: true }, /`to` has to be an effect\. Nothing was sent\.$/);
  await no({ tracks: [{ ...GUITAR, db: -12 }, { ...GUITAR, db: -9 }] }, /Track 1 is in the list twice\. Nothing was sent\.$/);
  // The third is wrong, and the first two are not begun.
  await no({ tracks: [{ ...GUITAR, db: -12 }, { ...PIANO, db: -12 }, { track: 3, name: 'Viola', db: -12 }] }, /Track 3 is "Cello", not "Viola"\. Nothing was sent\.$/);
  await no({ tracks: [{ ...GUITAR, db: -12 }, { track: 9, name: 'Viola', db: -12 }] }, /There is no track 9 in Logic's list\. Nothing was sent\.$/);
  logic.front.typing = true;
  await no({}, /typing in Logic\. Nothing was sent\.$/);
  logic.front.typing = false;
  await ask('logic_transport', { action: 'play' });
  await no({}, /^You started playback; stop it with logic_transport first\. A new send could interrupt it\. Nothing was sent\.$/);
  assert.deepEqual([sends(logic), logic.sends.auxes, logic.sends.chosen, logic.slots.chosen], [['', '', '', ''], [], [], []]);
  await hangUp();
});

test('half a room is told as half, stays silent, and the same call finishes it', async () => {
  const { logic, ask, hangUp } = await start();
  const call = { to: ROOM, tracks: [{ ...GUITAR, db: -12 }, { ...CELLO, db: -9 }] };
  logic.sends.stubborn = 'add';
  assert.match(await ask('logic_send', call), /^Unknown: Bus 1 was chosen once in the send slot of track 1 "Guitar"\. But its strip shows no sends, not Bus 1\. It may still come\. Not as asked: 1 "Guitar", 3 "Cello"\. The same call again looks first, and goes on from there\.$/);
  logic.sends.stubborn = undefined;
  logic.slots.stubborn = 'insert';
  assert.match(await ask('logic_send', call), /^Track 1 "Guitar" has a send to Bus 1 now, but nothing goes there yet\. Unknown: "ChromaVerb" was chosen once for Bus 1 \("Aux 1"\), but .* shows no effects\. It may still come\. The same call again looks first, and goes on from there\. Not as asked: 1 "Guitar", 3 "Cello"\.$/);
  logic.slots.stubborn = 'load';
  assert.match(await ask('logic_send', call), /^Track 1 "Guitar" sends to Bus 1, as before\. Only in part: Bus 1 \("Aux 1"\) has "ChromaVerb" now, its only effect\. Unknown: the setting "Small Ambience" was chosen once.*Not as asked: 1 "Guitar", 3 "Cello"\.$/);
  assert.deepEqual([sends(logic), logic.sends.auxes.length], [['Bus 1 null', '', '', ''], 1], 'nobody hears any of it yet');
  logic.slots.stubborn = undefined;
  assert.match(await ask('logic_send', call), /^Bus 1 was there already\. Bus 1 \("Aux 1"\) has "ChromaVerb"\. Its setting is "Small Ambience" \(Ambiences\)\. Its Dry is at 0 %, so only the room comes out\. Track 1 "Guitar" sends -12\.0 dB to Bus 1, track 3 "Cello" -9\.0 dB\. Nobody has listened\.$/);
  assert.deepEqual([sends(logic), logic.sends.auxes.map(({ effects }) => effects)], [['Bus 1 -12', '', 'Bus 1 -9', ''], [['ChromaVerb']]]);
  await hangUp();
});

test('somebody begins to play before the room is finished: its Dry is left alone, and the same call does it later', async () => {
  const { logic, ask, hangUp } = await start(), strip = logic.wires.ui!.strip!, { knobs } = strip, call = { to: ROOM, tracks: [{ ...GUITAR, db: -12 }] };
  strip.knobs = async (...what) => {
    const found = await knobs!.call(strip, ...what);
    logic.play();
    await new Promise<void>((resolve) => logic.clock.after(500, resolve)); // until the desk has heard it
    return found;
  };
  assert.equal(await ask('logic_send', call), 'Track 1 "Guitar" has a send to Bus 1 now, but nothing goes there yet. Only in part: Bus 1 ("Aux 1") has "ChromaVerb" now, its only effect. Its setting is "Small Ambience" (Ambiences). '
    + `Its Dry may not be turned down yet. The person is playing; wait until they have stopped, and don't stop it for this. Not as asked: 1 "Guitar". The same call again looks first, and goes on from there.`);
  assert.deepEqual([logic.slots.moves, dry(logic) > 0], [[], true]);
  strip.knobs = knobs!;
  logic.stop();
  await logic.clock.pass(1000);
  assert.match(await ask('logic_send', call), /Its Dry is at 0 %, so only the room comes out\. Track 1 "Guitar" sends -12\.0 dB to Bus 1\./);
  assert.equal(dry(logic), 0);
  await hangUp();
});

test('a level that does not come is told, with what is right already', async () => {
  const { logic, ask, raw, hangUp } = await start();
  await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -12 }, { ...PIANO, db: -12 }] });
  logic.sends.stubborn = 'turn';
  const part = await raw('logic_send', { to: 'Bus 1', tracks: [{ ...GUITAR, db: -12 }, { ...PIANO, db: -6 }, { ...CELLO, db: -9 }] });
  assert.equal((part as { isError?: true }).isError, true, 'half of it is an error');
  assert.match(part.content[0]!.text!,
    /^Only in part: Track 1 "Guitar" sends -12\.0 dB to Bus 1, as before\. Bus 1 was there already\. Track 2 "Piano" has a send to Bus 1\. It was turned, but it stands at -12\.0 dB, not -6\.0 dB\. Not as asked: 2 "Piano", 3 "Cello"\. The same call again/);
  assert.deepEqual(sends(logic), ['Bus 1 -12', 'Bus 1 -12', '', '']);
  await hangUp();
});

test('it finds every track again in a long song, and the strip of the bus confuses no other tool', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `Part ${i + 1}`);
  const { logic, ask, hangUp } = await start(names);
  const tracks = [2, 11, 5].map((track) => ({ track, name: `Part ${track}`, db: -12 }));
  assert.match(await ask('logic_send', { to: ROOM, tracks }), /Track 2 "Part 2" sends -12\.0 dB to Bus 1, track 11 "Part 11" -12\.0 dB, track 5 "Part 5" -12\.0 dB\. Nobody has listened\.$/);
  assert.deepEqual(sends(logic).flatMap((one, i) => (one ? [i + 1] : [])), [2, 5, 11]);
  assert.match(await ask('logic_set_track', { track: 12, name: 'Part 12', select: true, volumeDb: -8 }), /selected, volume -8\.0 dB/);
  assert.deepEqual([logic.tracks[11]!.volumeDb, logic.sends.auxes[0]!.volumeDb], [-8, 0]);
  assert.doesNotMatch(await ask('logic_session'), /Aux 1/, 'the list is of tracks');
  await hangUp();
});

test('on a Mac it is there once its locks are open, and does the same', async () => {
  const locked = await start(['Guitar'], await onTheMac('effects'));
  assert.ok(!(await locked.offered()).includes('logic_send'));
  await locked.hangUp();
  const { logic, ask, offered, hangUp } = await start(['Guitar', 'Piano'], await onTheMac('sends,effects'));
  assert.ok((await offered()).includes('logic_send'));
  assert.match(await ask('logic_send', { to: ROOM, tracks: [{ ...GUITAR, db: -15 }] }), /Its Dry is at 0 %, so only the room comes out\. Track 1 "Guitar" sends -15\.0 dB to Bus 1\. Nobody has listened\.$/);
  assert.deepEqual(sends(logic), ['Bus 1 -15', '']);
  await hangUp();
});
