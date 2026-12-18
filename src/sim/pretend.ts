/**
 * The simulated Logic for somebody who wants to try the tools: an empty song,
 * time that goes about ten times as fast, and bounces that are real little files. A
 * file holds each note as a plain tone, so its length and levels follow from
 * the song, also where a volume or a pan moves. How the song would sound in
 * Logic, it can't tell. A tempo that
 * changes is heard only there: what is played goes on at the first one.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { disk } from '../bounce.js';
import type { Disk } from '../bounce.js';
import { readSettings } from '../mac/settings.js';
import { meter } from '../notes.js';
import { readPatina } from '../patina-folder.js';
import { midiAt } from '../songs.js';
import { measureAll } from '../sound.js';
import type { Listen } from '../tools/import-audio.js';
import type { Shelf } from '../tools/new-song.js';
import type { Near } from '../nearby.js';
import type { Keep } from '../tools/place-part.js';
import type { Wires } from '../wires.js';
import { SimLogic } from './logic.js';
import type { SimNote } from './logic.js';
import { secondsAt } from '../tempos.js';

/** So many ms pass there at once, and then so many here. Not by the real clock: on a busy Mac time there would run ahead of the disk. */
const [THERE_MS, HERE_MS] = [200, 20];
const RATE = 44_100;
/** So many ticks from one look at a track's fader to the next: 5 ms at 120 bpm. */
const LOOK = 10;
/** An eighth. */
const HANGS = 480;
/** How loud one note at full velocity is. Eight of them fit. */
const TONE = 0.12;
/** The song that is open at the beginning. It is on the disk, so that it can be saved: nobody is there to give it a name. */
const FIRST = '/Music/Logic/Pretended song.logicx';

export const PRETENDED = 'This Logic is only pretended: nobody\'s song is here, so try whatever you like. Time goes about ten times as fast, and a bounce holds plain tones in place of the instruments. A song that you make is kept only until this program ends. '
  + 'Don\'t tell anybody that something is in their Logic now. ';

/** `folder` gets a folder "Bounces". `settings`: which ones an instrument has; those of the Logic on this Mac, as for the tools. */
export function pretendLogic(folder: string, settings = readSettings): { logic: SimLogic; wires: Wires; bounces: { folder: string; disk: Disk; about: string }; songs: { folder: string; shelf: Shelf }; parts: { keep: Keep; near: Near }; listen: Listen } {
  const logic = new SimLogic({ newInstrument: 'Deluxe Classic' });
  logic.slots.settings = (instrument) => settings(instrument);
  const first = { tempo: 120, beats: 4, unit: 4, markers: [], tracks: 0 };
  logic.songs.put(FIRST, { song: first });
  logic.songs.show(first, FIRST);
  logic.imports.folder = '/Music/Logic';
  const { clock, wires, bounce } = logic;
  const bounces = join(folder, 'Bounces');
  mkdirSync(bounces, { recursive: true });

  let open = true;
  const run = async () => {
    while (open) {
      await clock.pass(THERE_MS);
      await new Promise((resolve) => setTimeout(resolve, HERE_MS));
    }
  };
  void run();

  const laid = async (path: string) => {
    const song = await readPatina(path);
    logic.imports.bars = song.bars;
    return song;
  };

  /** The files that copies were made of. There are no real copies here, so whoever wants to hear one gets the file itself. */
  const originals = new Map<string, string>();
  const near: Near = async (file, name) => {
    const path = await logic.imports.near(file, name);
    originals.set(path, file);
    return path;
  };

  let written = 0;
  const ui = wires.ui!;
  /** What its window says when it opens: as far as the regions go [guess]. */
  const whole = () => { bounce.settings['End:'] = `${lastBar(logic) + 1} 1 1 1`; };
  return {
    logic,
    songs: { folder: '/Music/Logic', shelf: Object.assign(logic.songs, { midi: midiAt, patina: laid }) },
    parts: { keep: logic.imports.keep, near }, // nothing of this goes to the person's disk
    listen: (files) => measureAll(files.map((file) => originals.get(file) ?? file)),
    wires: {
      ...wires,
      ui: {
        ...ui,
        menu: (path, seen) => {
          if (path[0] === 'File' && path[1] === 'Bounce') whole();
          return ui.menu(path, seen);
        },
        bounce: (seen) => {
          whole();
          return ui.bounce(seen);
        },
      },
      close: async () => {
        open = false;
        await wires.close();
      },
    },
    bounces: {
      folder: bounces,
      about: 'These are plain, quiet tones and not the instruments. Compare this loudness with that of another bounce here, and never with real music. The pretended Mixer adds up the heights of all notes, so with several at once its Stereo Out usually reads one to three dB above this peak.',
      disk: {
        ...disk,
        list: (path) => {
          for (const made of bounce.made.slice(written)) {
            if (clock.now() < made.at + bounce.takesMs) break;
            const bar = (setting: string) => Number.parseInt(String(made.settings[setting]), 10);
            writeFileSync(join(bounces, `${made.name}.wav`), tones(logic, bar('Start:'), bar('End:')), { flag: 'wx' });
            written++;
          }
          return disk.list(path);
        },
      },
    },
  };
}

/** The last bar with a note in it, of any track. 1 in an empty song. One that only hangs over the bar line, as with swing, brings no bar of its own. */
function lastBar(logic: SimLogic): number {
  const { bar } = timesOf(logic);
  return Math.max(1, ...logic.tracks.flatMap(({ notes }) => notes.map(({ at, length }) => Math.ceil(Math.max(at + 1, at + length - HANGS) / bar))));
}

/** Ticks in a bar, and where in the file a tick comes, in samples from bar 1. */
function timesOf({ songs, front, tempo }: SimLogic): { bar: number; placeOf(tick: number): number } {
  const song = songs.files.get(front.project?.replace(/\/$/, '') ?? '')?.song;
  const tempos = song?.tempos?.length ? song.tempos : [{ at: 0, bpm: tempo }];
  return {
    bar: song ? meter(`${song.beats}/${song.unit}`).bar : 4 * 960,
    placeOf: (tick) => secondsAt(tempos, tick) * RATE,
  };
}

/** A WAVE file, 24 bit stereo, from the beginning of one bar to the beginning of another. */
export function tones(logic: SimLogic, from: number, to: number): Buffer {
  const { tracks, stereoOut, automation } = logic;
  const { bar, placeOf } = timesOf(logic);
  const start = placeOf((from - 1) * bar);
  const mix = [0, 1].map(() => new Float32Array(Math.max(1, Math.round(placeOf((to - 1) * bar) - start))));
  const soloed = tracks.some(({ solo }) => solo);
  for (const track of tracks) {
    if (track.mute || (soloed && !track.solo)) continue;
    // How loud the track is at each sample, left and right.
    const sides = mix.map((side) => new Float32Array(side.length));
    const master = 10 ** (stereoOut.volumeDb / 20);
    let [place, was] = [0, levels(automation.at(track, (from - 1) * bar))];
    for (let tick = (from - 1) * bar + LOOK; place < mix[0]!.length; tick += LOOK) {
      const [next, now] = [placeOf(tick) - start, levels(automation.at(track, tick))];
      const begun = place;
      for (; place < next && place < mix[0]!.length; place++) {
        const way = (place - begun) / (next - begun);
        sides.forEach((side, i) => { side[place] = master * (was[i]! + (now[i]! - was[i]!) * way); });
      }
      was = now;
    }
    for (const note of track.notes) {
      const begins = placeOf(note.at);
      tone(mix, sides, note, begins - start, placeOf(note.at + note.length) - begins);
    }
  }
  const data = Buffer.alloc(mix[0]!.length * 6);
  mix.forEach((side, channel) => side.forEach((x, i) => data.writeIntLE(Math.round(Math.max(-1, Math.min(1, x)) * (2 ** 23 - 1)), i * 6 + channel * 3, 3)));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 6, 28);
  head.writeUInt16LE(6, 32);
  head.writeUInt16LE(24, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Left and right. The far side gets quieter, as with Logic's balance [guess]. */
function levels({ volumeDb, pan }: { volumeDb: number; pan: number }): number[] {
  const level = 10 ** (volumeDb / 20);
  return [level * Math.min(1, 1 - pan / 64), level * Math.min(1, 1 + pan / 64)];
}

function tone(mix: Float32Array[], sides: Float32Array[], { pitch, velocity }: SimNote, at: number, length: number): void {
  const turn = (2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)) / RATE;
  const fade = RATE / 100; // 10 ms at both ends, or it clicks
  for (let i = Math.max(0, Math.ceil(-at)); i < length; i++) {
    const place = Math.round(at) + i;
    if (place >= mix[0]!.length) break;
    if (place < 0) continue;
    const shape = Math.min(1, i / fade, (length - i) / fade) * Math.exp(-i / RATE);
    const x = TONE * (velocity / 127) * shape * Math.sin(turn * i);
    for (const side of [0, 1]) mix[side]![place]! += x * sides[side]![place]!;
  }
}
