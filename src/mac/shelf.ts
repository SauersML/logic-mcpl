/**
 * The real disk for logic_new_song: a MIDI file for Logic, and what a saved
 * song says about itself.
 *
 * A song is a folder. Its tempo and time signature stand in a property list,
 * which macOS's own plutil can read. Its markers are in ProjectData, a format
 * of Logic's own, each as a small piece of rich text [measured in 13.0.1].
 * Only those pieces are read: "Solo" is in every song, as part of "Solo Vox".
 * The list of its tempos is in there, too.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { readPatina } from '../patina-folder.js';
import { midiAt, songDisk } from '../songs.js';
import type { Shelf } from '../tools/new-song.js';
import { pitchTracksIn } from './pitch-data.js';
import { timeLineIn } from './project-data.js';

export const shelf: Shelf = {
  ...songDisk,

  list: (folder) => readdir(folder),

  async lay(name, file) {
    const path = join(await mkdtemp(join(tmpdir(), 'logic-mcpl-')), `${name}.mid`);
    await writeFile(path, file, { flag: 'wx' });
    return path;
  },

  /** Only this file, and its folder if that is empty then. */
  async clear(path) {
    await unlink(path);
    await rmdir(dirname(path));
  },

  midi: midiAt,

  patina: readPatina,

  async timeLine(path) {
    return timeLineIn((await onlyOne(path)).data, (text) => richTexts(text)[0]);
  },

  async pitchNotes(path) {
    const { inside, data } = await onlyOne(path);
    const { SampleRate: rate } = await aboutIn(inside).catch(() => ({ SampleRate: undefined }));
    return { tracks: pitchTracksIn(data), line: timeLineIn(data, () => undefined), ...(typeof rate === 'number' && rate > 0 && { rate }) };
  },

  async read(path, markers) {
    const inside = join(path, 'Alternatives', '000'); // a new song has only this one
    let facts: Record<string, unknown>;
    let data: Buffer;
    try {
      data = await readFile(join(inside, 'ProjectData'));
      facts = await aboutIn(inside);
    } catch {
      return undefined; // not there yet, or only half written
    }
    const { BeatsPerMinute: tempo, SongSignatureNumerator: beats, SongSignatureDenominator: unit } = facts;
    const there = new Set(richTexts(data));
    return {
      ...(typeof tempo === 'number' && { tempo }),
      tempos: temposIn(data),
      ...(typeof beats === 'number' && typeof unit === 'number' && { time: `${beats}/${unit}` }),
      missing: markers.filter((name) => !there.has(name.normalize('NFC'))),
    };
  },
};

/** The song's ProjectData, if there is only one that it can be. Rejects, saying why. */
async function onlyOne(path: string): Promise<{ inside: string; data: Buffer }> {
  const all = (await readdir(join(path, 'Alternatives')).catch(() => [])).filter((name) => /^\d+$/.test(name));
  if (all.length > 1) throw new Error("it has several alternatives, and its file doesn't tell which one is open");
  const inside = join(path, 'Alternatives', all[0] ?? '000');
  return { inside, data: await readFile(join(inside, 'ProjectData')).catch(() => { throw new Error("its file can't be read"); }) };
}

/** The property list beside it. */
async function aboutIn(inside: string): Promise<Record<string, unknown>> {
  const { stdout } = await promisify(execFile)('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(inside, 'MetaData.plist')], { timeout: 5000 });
  return JSON.parse(stdout) as Record<string, unknown>;
}

/** Bar 1 begins at this tick in Logic's lists. */
const BAR_1 = 38_400;

/**
 * The song's tempos. A list of events begins with "qSvE", and its length is 28
 * bytes further on. The events begin after 36: a tempo has 32 bytes, with 0x60
 * first, its tick at 4 and its bpm, times 10,000, at 16 [measured in three
 * songs of one tempo each, and in one with 228, one after the other]. If there
 * are several such lists, the longest counts. Undefined if there is none that
 * reads like this.
 */
export function temposIn(data: Buffer): { at: number; bpm: number }[] | undefined {
  let best: { at: number; bpm: number }[] | undefined;
  for (let i = data.indexOf('qSvE'); i >= 0; i = data.indexOf('qSvE', i + 4)) {
    if (i + 36 > data.length) break;
    const end = i + 36 + data.readUInt32LE(i + 28);
    const tempos: { at: number; bpm: number }[] = [];
    let event = i + 36;
    for (; event + 32 <= Math.min(end, data.length) && data.readUInt32LE(event) === 0x60; event += 32) {
      tempos.push({ at: data.readUInt32LE(event + 4) - BAR_1, bpm: data.readUInt32LE(event + 16) / 10_000 });
    }
    const whole = event + 16 === end && end <= data.length && data.readUInt32LE(event) === 0xf1;
    if (whole && tempos.length > (best?.length ?? 0)) best = tempos;
  }
  return best;
}

/** What the pieces of rich text in here say, without fonts and colors. */
export function richTexts(data: Buffer): string[] {
  return data.toString('latin1').split('{\\rtf1').slice(1).flatMap((piece) => {
    const [, said] = /\\pard[^\n]*\n+((?:\\[^]|[^\\}])*)\}/.exec(piece.slice(0, 5000)) ?? [];
    return said === undefined ? [] : [plain(said).normalize('NFC')];
  });
}

/** Letters that ASCII doesn't have are written as \'e4 or as \uc0\u228 . */
function plain(rich: string): string {
  return rich.replace(/\\'([0-9a-f]{2})|\\u(-?\d+) ?|\\([\\{}])|\\[a-z]+-?\d* ?|[\r\n]/gi, (_, byte?: string, unit?: string, sign?: string) => {
    if (byte) return new TextDecoder('windows-1252').decode(Uint8Array.of(parseInt(byte, 16)));
    return unit ? String.fromCharCode(Number(unit) & 0xffff) : sign ?? '';
  });
}
