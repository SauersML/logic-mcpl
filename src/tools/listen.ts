import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { RANGES, balanceOf, courseText, lineOf } from '../course.js';
import type { Course, Stretch } from '../course.js';
import type { Tool } from '../server.js';
import { kindOf, loudnessOf, measure } from '../sound.js';
import type { Sound } from '../sound.js';
import { quoted } from '../view.js';
import { reasonOf } from './place-part.js';

/** Makes a WAVE file out of another sound file for as long as `use` needs it. */
export type Decode = <T>(path: string, use: (wave: string) => Promise<T>, cancelled: AbortSignal) => Promise<T>;

/** So many pieces of the whole file get a line of their own. */
const PIECES = 8;
/** Less than this between two ranges, in dB, is nothing to act on. Guess. */
const HARDLY = 2;
/** A range so many dB below the whole isn't missed or minded by anybody, however far below it is. Guess. */
const FAINT = -40;

interface Asked { file: string; part?: string; against?: string; againstPart?: string }

/** Any sound file on the disk, in numbers, for an agent that can't hear. Logic isn't needed. `bounces`: where a bare name is looked for. */
export function listenTool(bounces: string, decode?: Decode): Tool {
  const kinds = decode ? 'WAVE, AIFF, MP3, M4A and what else macOS can read' : 'only WAVE';

  const heard = async (file: string, part: string | undefined, cancelled: AbortSignal): Promise<{ sound: Sound; course: Course; stretch?: Stretch }> => {
    const path = isAbsolute(file) ? file : file.startsWith('~/') ? join(homedir(), file.slice(2)) : join(bounces, file);
    const found = await stat(path).catch((error: NodeJS.ErrnoException) => { throw new Error(`${quoted(path, 300)} ${error.code === 'ENOENT' ? "isn't there" : `can't be read: ${error.message}`}`); });
    if (!found.isFile()) throw new Error(`${quoted(path, 300)} is no file`);
    const wave = /\.wav$/i.test(path);
    if (!wave && !decode) throw new Error(`${quoted(basename(path), 120)} can't be measured: ${kinds} files can be read here`);
    const read = (from: string) => measure(from, undefined, true);
    const sound = await (wave ? read(path) : decode!(path, read, cancelled)).catch((error) => { throw new Error(`${quoted(basename(path), 120)} can't be measured: ${reasonOf(error)}`); });
    return { sound, course: sound.course!, ...(part !== undefined && { stretch: stretchOf(part, sound.seconds) }) };
  };

  const text = (file: string, { sound, course, stretch }: Awaited<ReturnType<typeof heard>>): string => {
    const first = `${quoted(basename(file), 120)}: ${kindOf(sound)}.`;
    if (sound.peakDb === -Infinity) return `${first} It is silent from beginning to end.`;
    const length = sound.seconds / PIECES;
    const pieces = stretch ? [] : Array.from({ length: PIECES }, (_, i): Stretch => ({ called: `${clock(i * length)}-${clock((i + 1) * length)}`, from: i * length, to: (i + 1) * length }));
    return [
      `${first} ${loudnessOf(sound)}.`,
      `The level from beginning to end: ${sound.picture}`,
      courseText(course, sound.seconds < 2 * PIECES ? [] : pieces),
      stretch && `${stretch.called}: ${lineOf(course, stretch.from, stretch.to) ?? 'silent'}`,
    ].filter(Boolean).join('\n');
  };

  return {
    name: 'logic_listen',
    description: "Hear in numbers what a sound file is like, for you can't listen: length, peak, loudness, and how its tones are spread from sub to highs, piece by piece. With `against`, how it differs from another file: "
      + 'a song that it should sound like, or the bounce before your last change. Nothing is played, Logic isn\'t touched and doesn\'t have to be open. Takes a few seconds for each file.',
    effect: 'reads',
    args: {
      file: { type: 'string', minLength: 1, description: `Its whole path, or the name of a file in ${bounces}. It reads ${kinds}` },
      part: { type: 'string', pattern: PART, description: 'Only from here to there, "0:48-1:12", such as the chorus' },
      against: { type: 'string', minLength: 1, description: 'The other file' },
      againstPart: { type: 'string', pattern: PART, description: 'The same for the other file, whose chorus may be elsewhere' },
    },
    required: ['file'],
    run: async ({ file, part, against, againstPart }: Asked, cancelled) => {
      if (againstPart !== undefined && against === undefined) throw new Error('againstPart needs against. Nothing was measured.');
      const mine = await heard(file, part, cancelled).catch(unread);
      if (against === undefined) return text(file, mine);
      const other = await heard(against, againstPart, cancelled).catch(unread);
      return [text(file, mine), text(against, other), difference(mine, other)].join('\n\n');
    },
  };
}

const PART = '^[0-9]+(:[0-9]{2})? *- *[0-9]+(:[0-9]{2})?$';

const unread = (error: unknown): never => { throw new Error(`${reasonOf(error)}. Nothing was measured.`); };

/** What to do, not only what is: the first file is the one that can still be changed. */
function difference(mine: { course: Course; stretch?: Stretch }, other: { course: Course; stretch?: Stretch }): string {
  const [a, b] = [mine, other].map(({ course, stretch }) => balanceOf(course, stretch?.from, stretch?.to)) as [ReturnType<typeof balanceOf>, ReturnType<typeof balanceOf>];
  if (!a || !b) return "One of them is silent there, so they can't be compared.";
  const louder = a.lufs === undefined || b.lufs === undefined ? undefined : a.lufs - b.lufs;
  const much = a.ranges.map((db, i) => Math.round(Math.max(db, FAINT) - Math.max(b.ranges[i]!, FAINT)));
  const names = RANGES.split(', ');
  const off = much.map((db, i) => ({ db, name: names[i]! })).filter(({ db }) => Math.abs(db) >= HARDLY).sort((one, two) => Math.abs(two.db) - Math.abs(one.db));
  return [
    louder === undefined ? "Which one is louder can't be told: one is too short or too quiet for LUFS."
      : Math.abs(louder) < 0.5 ? 'The first is as loud as the second.' : `The first is ${Math.abs(louder).toFixed(1)} dB ${louder > 0 ? 'louder' : 'quieter'} than the second.`,
    off.length ? `Made equally loud, the first has: ${off.map(({ db, name }) => `${Math.abs(db)} dB ${db > 0 ? 'more' : 'less'} ${/^(under|over)/.test(name) ? name : `at ${name}`}${/Hz$/.test(name) ? '' : ' Hz'}`).join('; ')}.`
      : `Made equally loud, their tones are spread alike, within ${HARDLY} dB in each range.`,
  ].join(' ');
}

const clock = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

function stretchOf(part: string, seconds: number): Stretch {
  const [from, to] = part.split('-').map((time) => time.trim().split(':').reduce((sum, one) => sum * 60 + Number(one), 0)) as [number, number];
  if (from >= to) throw new Error(`${quoted(part, 40)} doesn't go forward`);
  if (to > seconds + 1) throw new Error(`${quoted(part, 40)} goes over the end, which is at ${clock(seconds)}`);
  return { called: `${clock(from)}-${clock(to)}`, from, to };
}
