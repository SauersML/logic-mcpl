import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

/** What a bounce is like, for someone who can't hear it. */
export interface Sound {
  seconds: number;
  channels: number;
  sampleRate: number;
  /** The highest sample, in dB below full scale; -Infinity is silence. Between samples it can be a little higher. */
  peakDb: number;
  /** Loudness of the whole file in LUFS (ITU-R BS.1770-4). Missing when it is silent or shorter than 0.4 s. */
  lufs?: number;
  /** The level over time from left to right, one sign for each equal stretch: "▁▃▅▇", and "." for silence. */
  picture: string;
}

/** The file isn't a whole WAVE file yet: Logic may still be writing it. */
export class UnfinishedError extends Error {}

const SIGNS = '▁▂▃▄▅▆▇█';

interface Wave {
  channels: number;
  sampleRate: number;
  frames: number;
  /** How its samples are stored, such as "24 bit". */
  stored: string;
  /** Its samples, channel after channel; silence after its end. */
  read(from: number, frames: number): Promise<Float64Array>;
  /** The same as they stand in the file, and nothing after its end. */
  bytes(from: number, frames: number): Promise<Buffer>;
  close(): Promise<void>;
}

/** How many frames are read at a time, so long songs are fine. */
const PIECE = 65536;

/** Reads a WAVE file: 16, 24 or 32 bit, or 32 bit float. */
export async function measure(path: string, columns = 40): Promise<Sound> {
  return (await measureAll([path], columns)).each[0]!;
}

/**
 * Files that begin together: each by itself, and in `peakDb` the highest sample
 * of all of them added up, as with every fader at 0 dB. It is missing if they
 * aren't all of one kind: then Logic converts or places them in its own way.
 */
export async function measureAll(paths: string[], columns = 40): Promise<{ each: Sound[]; peakDb?: number }> {
  const waves: Wave[] = [];
  try {
    for (const path of paths) waves.push(await openWave(path));
    const meters = waves.map(({ channels, sampleRate }) => new Meter(channels, sampleRate));
    const alike = waves.every(({ channels, sampleRate }) => channels === waves[0]!.channels && sampleRate === waves[0]!.sampleRate);
    let peak = 0;
    for (let from = 0; from < Math.max(...waves.map(({ frames }) => frames)); from += PIECE) {
      let sum: Float64Array | undefined;
      for (const [i, wave] of waves.entries()) {
        const samples = await wave.read(from, PIECE);
        const own = Math.max(0, Math.min(PIECE, wave.frames - from)) * wave.channels;
        for (let k = 0; k < own; k++) meters[i]!.add(samples[k]!);
        if (!alike) continue;
        if (sum) for (let k = 0; k < own; k++) sum[k]! += samples[k]!;
        else sum = samples;
      }
      for (const x of sum ?? []) peak = Math.max(peak, Math.abs(x));
    }
    const each = waves.map(({ channels, sampleRate, frames }, i): Sound => {
      const meter = meters[i]!;
      return { seconds: frames / sampleRate, channels, sampleRate, peakDb: decibels(meter.peak), lufs: meter.lufs(), picture: meter.picture(columns) };
    });
    return { each, ...(alike && { peakDb: decibels(peak) }) };
  } finally {
    for (const wave of waves) await wave.close();
  }
}

/** What tells two sounds apart, whatever else is in their files. */
export interface Print {
  /** Length, channels, sample rate and how it is stored, for people. Files of one kind can stand in for each other. */
  kind: string;
  /** Equal only if every sample is. */
  sound: string;
}

/**
 * Reads the sound of a WAVE file and nothing else in it: Logic writes its own
 * pictures of the sound into the copies that it keeps [measured]. If `kinds`
 * are given, any other file is left unread, and undefined comes back.
 */
export async function fingerprint(path: string): Promise<Print>;
export async function fingerprint(path: string, kinds: Set<string>): Promise<Print | undefined>;
export async function fingerprint(path: string, kinds?: Set<string>): Promise<Print | undefined> {
  const wave = await openWave(path);
  try {
    const kind = `${wave.frames} samples, ${wave.channels === 1 ? 'mono' : wave.channels === 2 ? 'stereo' : `${wave.channels} channels`}, ${wave.sampleRate / 1000} kHz, ${wave.stored}`;
    if (kinds && !kinds.has(kind)) return undefined;
    const hash = createHash('sha256');
    for (let from = 0; from < wave.frames; from += PIECE) hash.update(await wave.bytes(from, PIECE));
    return { kind, sound: hash.digest('hex') };
  } finally {
    await wave.close();
  }
}

async function openWave(path: string): Promise<Wave> {
  const file = await open(path, 'r');
  try {
    const size = (await file.stat()).size;
    const read = async (at: number, length: number): Promise<Buffer> => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at);
      if (bytesRead < length) throw new UnfinishedError('The file ends too early');
      return buffer;
    };

    const head = await read(0, 12);
    if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') {
      if (head.every((byte) => byte === 0)) throw new UnfinishedError('The file has no header yet');
      throw new Error('This is not a WAVE file');
    }
    let format: Buffer | undefined;
    let at = 12;
    let length = 0;
    for (;;) {
      if (at + 8 > size) throw new UnfinishedError('The file has no sound in it yet');
      const chunk = await read(at, 8);
      const name = chunk.toString('latin1', 0, 4);
      length = chunk.readUInt32LE(4);
      at += 8;
      if (name === 'data') break;
      if (name === 'fmt ') format = await read(at, length);
      at += length + length % 2;
    }
    if (!format) throw new Error('This WAVE file does not say how its sound is stored');
    if (length === 0 || at + length > size) throw new UnfinishedError('The sound in the file is not complete yet');

    // 65534 means the real kind follows further on.
    const kind = format.readUInt16LE(0) === 65534 ? format.readUInt16LE(24) : format.readUInt16LE(0);
    const channels = format.readUInt16LE(2);
    const bits = format.readUInt16LE(14);
    const sample = reader(kind, bits);
    const frame = channels * bits / 8;
    const frames = Math.floor(length / frame);
    const raw = (from: number, count: number) => read(at + from * frame, Math.max(0, Math.min(count, frames - from)) * frame);
    return {
      channels, sampleRate: format.readUInt32LE(4), frames, stored: `${bits} bit${kind === 3 ? ' float' : ''}`, bytes: raw,
      read: async (from, count) => {
        const samples = new Float64Array(count * channels);
        const bytes = await raw(from, count);
        for (let i = 0; i < bytes.length; i += bits / 8) samples[i / (bits / 8)] = sample(bytes, i);
        return samples;
      },
      close: () => file.close(),
    };
  } catch (error) {
    await file.close();
    throw error;
  }
}

function reader(kind: number, bits: number): (b: Buffer, at: number) => number {
  if (kind === 1 && bits === 16) return (b, at) => b.readInt16LE(at) / 2 ** 15;
  if (kind === 1 && bits === 24) return (b, at) => b.readIntLE(at, 3) / 2 ** 23;
  if (kind === 1 && bits === 32) return (b, at) => b.readInt32LE(at) / 2 ** 31;
  if (kind === 3 && bits === 32) return (b, at) => b.readFloatLE(at);
  throw new Error(`I can't read this kind of WAVE file (kind ${kind}, ${bits} bit)`);
}

function decibels(amplitude: number): number {
  return 20 * Math.log10(amplitude);
}

/** Takes samples one by one, channel after channel, and keeps sums for each tenth of a second. */
class Meter {
  peak = 0;
  private readonly heard: number[] = [];
  private readonly plain: number[] = [];
  private readonly filters: Array<(x: number) => number>;
  private readonly step: number;
  private readonly channels: number;
  private count = 0;
  private heardSum = 0;
  private plainSum = 0;

  constructor(channels: number, sampleRate: number) {
    this.channels = channels;
    this.step = Math.round(sampleRate / 10) * channels;
    this.filters = Array.from({ length: channels }, () => hearing(sampleRate));
  }

  add(x: number): void {
    this.peak = Math.max(this.peak, Math.abs(x));
    this.plainSum += x * x;
    this.heardSum += this.filters[this.count % this.channels]!(x) ** 2;
    this.count++;
    if (this.count === this.step) this.close();
  }

  private close(): void {
    this.heard.push(this.heardSum / (this.count / this.channels));
    this.plain.push(this.plainSum / this.count);
    this.count = this.heardSum = this.plainSum = 0;
  }

  /** Blocks of 0.4 s, a new one every 0.1 s; quiet ones don't count, first by a fixed limit, then by one relative to the rest. */
  lufs(): number | undefined {
    const blocks: number[] = [];
    for (let i = 3; i < this.heard.length; i++) blocks.push(mean(this.heard.slice(i - 3, i + 1)));
    const loudness = (power: number): number => -0.691 + 10 * Math.log10(power);
    const loud = blocks.filter((p) => loudness(p) > -70);
    if (!loud.length) return undefined;
    const limit = loudness(mean(loud)) - 10;
    return loudness(mean(loud.filter((p) => loudness(p) > limit)));
  }

  picture(columns: number): string {
    if (this.count) this.close();
    const n = Math.min(columns, this.plain.length);
    return Array.from({ length: n }, (_, i) => {
      const part = this.plain.slice(Math.floor(i * this.plain.length / n), Math.floor((i + 1) * this.plain.length / n));
      const db = 10 * Math.log10(mean(part));
      // Each sign is 6 dB; the lowest is everything under -42.
      return db < -70 ? '.' : SIGNS[Math.min(7, Math.max(0, Math.floor((db + 48) / 6)))];
    }).join('');
  }
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** The two filters of BS.1770 in a row: the head's lift of high tones, then a cut of the lowest. For any sample rate. */
export function hearing(sampleRate: number): (x: number) => number {
  const [lift, cut] = hearingFilters(sampleRate);
  const a = biquad(lift);
  const b = biquad(cut);
  return (x) => b(a(x));
}

type Filter = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** The standard gives numbers for 48 kHz only; these are the analogue shapes behind them. */
export function hearingFilters(sampleRate: number): [Filter, Filter] {
  const shape = (hertz: number, q: number): { k: number; q: number; a0: number } => {
    const k = Math.tan(Math.PI * hertz / sampleRate);
    return { k, q, a0: 1 + k / q + k * k };
  };
  const l = shape(1681.974450955533, 0.7071752369554196);
  const high = 10 ** (3.999843853973347 / 20);
  const band = high ** 0.4996667741545416;
  const c = shape(38.13547087602444, 0.5003270373238773);
  const tail = ({ k, q, a0 }: typeof l): [number, number] => [2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0];
  return [
    [(high + band * l.k / l.q + l.k * l.k) / l.a0, 2 * (l.k * l.k - high) / l.a0, (high - band * l.k / l.q + l.k * l.k) / l.a0, ...tail(l)],
    [1, -2, 1, ...tail(c)],
  ];
}

function biquad([b0, b1, b2, a1, a2]: Filter): (x: number) => number {
  let s1 = 0;
  let s2 = 0;
  return (x) => {
    const y = b0 * x + s1;
    s1 = b1 * x - a1 * y + s2;
    s2 = b2 * x - a2 * y;
    return y;
  };
}
