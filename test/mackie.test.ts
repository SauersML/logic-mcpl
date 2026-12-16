import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BUTTON, FADER_TOP, LIGHT, MASTER, MackieSurface, STRIP_BUTTON, answerTo, decode, say } from '../src/mackie.js';

const hex = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (byte) => parseInt(byte, 16));
const shown = (message: Uint8Array) => [...message].map((byte) => byte.toString(16).padStart(2, '0')).join(' ');

/** A desk on a wire we hold the other end of, with a clock we turn by hand. */
function desk() {
  const sent: string[] = [];
  const time = { ms: 0 };
  let toDesk = (_: Uint8Array) => {};
  const surface = new MackieSurface(
    { send: (message) => void sent.push(shown(message)), onMessage: (listener) => void (toDesk = listener) },
    () => time.ms,
  );
  return { surface, sent, time, logic: (...messages: string[]) => messages.forEach((message) => toDesk(hex(message))) };
}

const text = (offset: number, letters: string) =>
  `f0 00 00 66 14 12 ${shown(Uint8Array.of(offset))} ${shown(new TextEncoder().encode(letters))} f7`;
const clock = (digits: string) => `f0 00 00 66 14 10 ${digits} f7`;

test("the manual's own examples", () => {
  assert.deepEqual(decode(hex('e0 40 55')), { kind: 'fader', strip: 0, value: (0x55 << 7) + 0x40 });
  assert.deepEqual(decode(hex('90 08 7f')), { kind: 'light', id: 8, light: 'on' });
  assert.deepEqual(decode(hex('90 08 01')), { kind: 'light', id: 8, light: 'blinking' });
  assert.deepEqual(decode(hex('90 08 00')), { kind: 'light', id: 8, light: 'off' });
  assert.deepEqual(decode(hex('b0 31 06')), { kind: 'ring', strip: 1, position: 6, style: 'dot' });
  assert.deepEqual(decode(hex(text(0, 'Hello'))), { kind: 'text', offset: 0, text: 'Hello' });
  assert.equal(shown(say.turn(0, 1)), 'b0 10 01');
  assert.equal(shown(say.turn(7, -7)), 'b0 17 47');
  assert.deepEqual(say.press(0x0f).map(shown), ['90 0f 7f', '90 0f 00']);
});

test('every fader position comes back as it went out', () => {
  for (let strip = 0; strip <= MASTER; strip++) {
    for (let value = 0; value <= FADER_TOP; value++) {
      const heard = decode(say.fader(strip, value));
      if (heard.kind !== 'fader' || heard.strip !== strip || heard.value !== value) assert.fail(`strip ${strip}, ${value}`);
    }
  }
});

test('every knob turn carries its size and direction', () => {
  for (let ticks = 1; ticks <= 63; ticks++) {
    assert.equal(say.turn(3, ticks)[2], ticks);
    assert.equal(say.turn(3, -ticks)[2], ticks + 64);
  }
});

test('every meter level, for every strip', () => {
  for (let strip = 0; strip < 8; strip++) {
    const levels = Array.from({ length: 16 }, (_, level) => {
      const heard = decode(Uint8Array.of(0xd0, (strip << 4) | level));
      assert.ok(heard.kind === 'meter' && heard.strip === strip);
      return heard.level;
    });
    assert.equal(levels[0], 0);
    assert.equal(levels[12], 1);
    assert.deepEqual(levels.slice(14), ['clip', 'clip cleared']);
  }
});

test('nothing Logic could send makes the decoder throw', () => {
  for (let status = 0x80; status <= 0xff; status++) {
    decode(Uint8Array.of(status));
    for (let a = 0; a < 128; a++) for (const b of [0, 1, 0x40, 0x7f]) decode(Uint8Array.of(status, a, b));
  }
  decode(new Uint8Array());
  for (let command = 0; command < 128; command++) {
    decode(hex(`f0 00 00 66 14 ${shown(Uint8Array.of(command))} f7`));
    decode(hex(`f0 00 00 66 14 ${shown(Uint8Array.of(command))}`));
  }
  assert.equal(decode(hex('f0 00 00 66 10 00 f7')).kind, 'other', 'a question to another kind of desk is not ours');
});

test('numbers outside the desk are refused, not wrapped around to another strip', () => {
  for (const wrong of [
    () => say.fader(9, 0), () => say.fader(0, 16384), () => say.fader(0, -1), () => say.fader(0, 1.5), () => say.fader(0, NaN),
    () => say.turn(8, 1), () => say.turn(0, 0), () => say.turn(0, 64), () => say.touch(-1, true),
  ]) assert.throws(wrong, RangeError);
  const { surface, sent } = desk();
  assert.throws(() => surface.pressStrip('mute', 8), RangeError);
  assert.deepEqual(sent, []);
});

test('buttons that act on the whole project, answer a dialog or type cannot be pressed by name', () => {
  const pressable: number[] = [...Object.values(BUTTON), ...Object.values(STRIP_BUTTON)];
  for (const [name, id] of Object.entries({ pushKnob: 0x20, option: 0x47, write: 0x4b, save: 0x50, cancel: 0x52, enter: 0x53, cursorUp: 0x60, cursorRight: 0x63 })) {
    assert.ok(!pressable.includes(id), name);
  }
});

test('the handshake: who we are, the riddle, the welcome', () => {
  assert.deepEqual(answerTo([1, 2, 3, 4]), [5, 5, 123, 47]); // worked out by hand from the manual's formula
  const { sent, logic } = desk();
  const serial = '4d 43 50 4c 2d 30 31';
  logic('f0 00 00 66 14 00 f7', 'f0 00 00 66 14 13 00 f7');
  assert.deepEqual(sent, [`f0 00 00 66 14 01 ${serial} 01 02 03 04 f7`, 'f0 00 00 66 14 14 56 31 2e 30 30 f7']);
  logic(`f0 00 00 66 14 02 ${serial} 05 05 7b 2f f7`, `f0 00 00 66 14 02 ${serial} 05 05 7b 2e f7`);
  assert.deepEqual(sent.slice(2), [`f0 00 00 66 14 03 ${serial} f7`, `f0 00 00 66 14 04 ${serial} f7`]);
});

test('a real greeting from Logic 12.3, replayed', () => {
  const { surface, logic, time } = desk();
  const recording = readFileSync(new URL('./recordings/logic-12.3-start.txt', import.meta.url), 'utf8');
  logic(...recording.split('\n').filter((line) => line && !line.startsWith('#')));
  assert.equal(surface.strip(0).armed, undefined, 'may be the dark half of a blink');
  time.ms = 1000;

  const strips = Array.from({ length: 8 }, (_, strip) => surface.strip(strip));
  assert.deepEqual(strips.map((strip) => strip.label), [...Array(3).fill('DelCls'), ...Array(5).fill('StdGrn')]);
  assert.deepEqual(strips.map((strip) => strip.value), Array(8).fill('0'));
  assert.deepEqual(strips.map((strip) => strip.fader), [8192, ...Array(7).fill(12443)]);
  assert.equal(surface.master, 12443);
  for (const { armed, solo, muted, selected } of strips) assert.deepEqual([armed, solo, muted, selected], Array(4).fill(false));
  assert.equal(surface.covered, false);
  assert.equal(surface.mode, 'PN');
  assert.equal(surface.isLit('stop'), true);
  assert.equal(surface.isLit('play'), false);
  assert.equal(surface.isLit('save'), false);
  assert.equal(surface.position, undefined, 'the clock was still dark');
  assert.equal(surface.alert, undefined);
});

test('what Logic has not said is unknown', () => {
  const { surface } = desk();
  assert.deepEqual(surface.strip(0), {
    label: '', value: '', fader: undefined, armed: undefined, solo: undefined, muted: undefined, selected: undefined,
  });
  assert.equal(surface.isLit('play'), undefined);
});

test('the clock is a position only while it shows beats', () => {
  const { surface, logic } = desk();
  logic(clock('36 32 31 71 30 72 30 79 30 31')); // the manual's 109.02.01.126
  assert.equal(surface.position, undefined);
  logic('90 72 7f');
  assert.equal(surface.position, '109 2 1 126');
  logic('b0 40 37'); // Logic sends single digits while it plays
  assert.equal(surface.position, '109 2 1 127');
  logic('90 72 00', '90 71 7f');
  assert.equal(surface.position, undefined);
});

test('a dialog makes every light unknown, not off', () => {
  const { surface, logic } = desk();
  logic('90 10 7f', '90 73 00', text(0, 'Delete everything?'.padEnd(56)));
  assert.equal(surface.strip(0).muted, true);
  logic('90 10 00', clock('20 20 20 20 20 14 12 05 0c 01')); // "ALERT"
  assert.equal(surface.alert, 'Delete everything?');
  assert.equal(surface.strip(0).muted, undefined);
  assert.equal(surface.isLit('play'), undefined);
});

test('an armed track blinks, and is still armed while dark', () => {
  const { surface, logic, time } = desk();
  logic('90 00 7f');
  time.ms = 700;
  logic('90 00 00');
  time.ms = 1390;
  assert.equal(surface.strip(0).armed, true);
  time.ms = 1701;
  assert.equal(surface.strip(0).armed, false);
});

test('an armed track that arrives while its light is dark is not taken for unarmed', () => {
  const { surface, logic, time } = desk();
  const armed = () => surface.strip(0).armed;
  logic(text(0, 'DelCls'), '90 00 00');
  time.ms = 5000;
  assert.equal(armed(), false);
  logic(text(0, 'DelCls')); // the next bank, with the same letters
  assert.equal(armed(), undefined);
  time.ms = 5600;
  logic('90 00 7f');
  assert.equal(armed(), true);
});

test('the track that was here before does not make this one armed', () => {
  const { surface, logic, time } = desk();
  const armed = () => surface.strip(0).armed;
  logic('90 00 7f', text(0, 'StdGrn'));
  assert.equal(armed(), undefined);
  logic('90 00 00');
  time.ms = 999;
  assert.equal(armed(), undefined);
  time.ms = 1000;
  assert.equal(armed(), false);

  logic('90 00 7f', text(0, 'StdGrn'));
  time.ms = 2000; // still lit, and Logic saw no need to say so again
  assert.equal(armed(), true);
  logic(text(56, '-6.0'));
  assert.equal(armed(), true, 'the lower row holds values, not tracks');
});

test('after a dialog the arm lights have to prove themselves again', () => {
  const { surface, logic, time } = desk();
  logic('90 00 7f');
  time.ms = 100;
  logic('90 00 00', clock('20 20 20 20 20 14 12 05 0c 01'));
  time.ms = 60_000;
  logic(clock('20 20 20 20 20 20 20 20 20 20'));
  assert.equal(surface.strip(0).armed, undefined);
  logic('90 00 7f');
  assert.equal(surface.strip(0).armed, true);
});

test('with a solo on, a lit mute light proves nothing', () => {
  const { surface, logic } = desk();
  logic(`90 ${LIGHT.anySolo.toString(16)} 7f`, '90 10 7f', '90 11 00');
  assert.equal(surface.strip(0).muted, undefined);
  assert.equal(surface.strip(1).muted, false);
  logic('90 73 00');
  assert.equal(surface.strip(0).muted, true);
});

test('our own fader move is told apart from everyone else’s', () => {
  const { surface, logic, sent, time } = desk();
  const heard: string[] = [];
  surface.onHeard((message, ours) => {
    if (message.kind === 'fader') heard.push(`${message.strip}: ${message.value} ${ours ? 'ours' : 'not ours'}`);
  });
  surface.moveFader(2, 8000);
  assert.deepEqual(sent, ['e2 40 3e']);
  logic('e2 45 3e'); // Logic rounds a little
  logic('e3 40 3e'); // same height, other strip
  logic('e2 00 50'); // a hand takes over...
  logic('e2 40 3e'); // ...and passes our value on its way
  assert.deepEqual(heard, ['2: 8005 ours', '3: 8000 not ours', '2: 10240 not ours', '2: 8000 not ours']);
  surface.moveFader(2, 8000);
  time.ms = 1001;
  logic('e2 40 3e');
  assert.equal(heard.at(-1), '2: 8000 not ours', 'too late to be an echo');
});

test('a word that runs on into the next strip is no name', () => {
  const { surface, logic } = desk();
  const labels = () => [0, 1, 2].map((strip) => surface.strip(strip).label);
  assert.equal(surface.covered, false);
  logic(text(0, 'Lead   Acid   TrckNm '));
  assert.deepEqual([labels(), surface.covered], [['Lead', 'Acid', 'TrckNm'], false]);
  logic(text(0, 'Selected      '));
  assert.deepEqual([labels(), surface.covered], [['Select', 'd', 'TrckNm'], true]);
  logic(text(0, 'Lead   Acid   '));
  assert.equal(surface.covered, false);
  logic(text(42, 'Record Enable '), text(56, 'Deluxe Classic'));
  assert.equal(surface.covered, false, 'not every message can be told, and the lower row says nothing about it');
});

test('a press that can move the strips on to other tracks counts as a new layout, even if Logic stays silent', () => {
  const { surface, time } = desk();
  const presses = [
    ...(['bankLeft', 'bankRight', 'channelLeft', 'channelRight'] as const).map((button) => () => surface.press(button)),
    () => surface.pressStrip('select', 3),
  ];
  for (const press of presses) {
    const before = surface.layout;
    press();
    assert.equal(surface.layout, undefined);
    time.ms += 2000;
    assert.notEqual(surface.layout, before);
  }
  const before = surface.layout;
  surface.press('play');
  assert.equal(surface.layout, before);
});
