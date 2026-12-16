/**
 * Patina, a synthesizer that is also a program: it renders songs written as
 * text (".song") and says what a mix is like. Here it is only ever started
 * with words that its own help knows. With any other word it opens its window
 * and the sound device, and with --play alone it plays out loud.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { availableParallelism, setPriority } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';

/** What it can do, by its own help. */
export interface Skills { listen: boolean; range: boolean; threads: boolean }
export interface Ran { out: string; err: string }
export interface Knob { name: string; min: number; max: number; curve: string }
export interface Patch { name: string; about: string; text: string }

/** Guesses. A song usually takes a tenth of its length, but this Mac may have a lot to do. */
const RENDERS_MS = 10 * 60_000;
const ANSWERS_MS = 30_000;
/** Of what it prints. Nobody reads more. */
const MOST_PRINTED = 100_000;
/** How far above a song its patches may be: Patina's own songs are in a folder beside them. */
const FOLDERS_UP = 3;
const MOST_PATCHES = 1000;

/** The program: where LOGIC_MCPL_PATINA says, or the first "patina" in PATH. Undefined if there is none that can be started. */
export function findPatina(env: NodeJS.ProcessEnv): string | undefined {
  const said = env.LOGIC_MCPL_PATINA;
  const places = said ? [said] : (env.PATH ?? '').split(delimiter).filter(isAbsolute).map((folder) => join(folder, 'patina'));
  return places.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return isAbsolute(path) && statSync(path).isFile();
    } catch {
      return false;
    }
  });
}

export class Patina {
  private known?: Promise<Skills>;
  /** One render at a time: each takes what power it gets. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(readonly program: string, private readonly patience = RENDERS_MS) {}

  skills(cancelled: AbortSignal): Promise<Skills> {
    const known = this.known ??= this.start(['--help'], { cancelled, ms: ANSWERS_MS }).then(({ out }) => {
      if (!/^Patina\b/.test(out) || !out.includes('--render')) throw new Error(`${this.program} doesn't say that it is the Patina we know, so it isn't used`);
      return { listen: /\bpatina listen\b/.test(out), range: out.includes('--range') && out.includes('--solo'), threads: out.includes('--threads') };
    });
    known.catch(() => { this.known = undefined; }); // the next one may ask again
    return known;
  }

  /** Every knob that a patch or a song can set. */
  async knobs(cancelled: AbortSignal): Promise<Knob[]> {
    await this.skills(cancelled);
    const { out } = await this.start(['--params'], { cancelled, ms: ANSWERS_MS });
    return out.split('\n').flatMap((line) => {
      const [, name, min, max, curve] = /^(\w+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(\w+)/.exec(line) ?? [];
      return name ? [{ name, min: Number(min), max: Number(max), curve: curve! }] : [];
    });
  }

  /** Renders into `file`, which must not be there: Patina itself would write over it. The levels stay as the song has them. */
  render(song: string, file: string, { range, tracks = [] }: { range?: string; tracks?: string[] }, cancelled: AbortSignal): Promise<Ran> {
    return this.inTurn(async () => {
      const { range: canCut, threads } = await this.skills(cancelled);
      if ((range || tracks.length) && !canCut) throw new Error("This Patina can't render only a part of a song yet. A newer one can");
      const args = ['--play', song, '--render', file, '--no-normalize'];
      if (range) args.push('--range', range);
      if (tracks.length) args.push('--solo', tracks.join(','));
      // Logic may be playing.
      if (threads) args.push('--threads', String(Math.max(1, Math.floor(availableParallelism() / 2))));
      return this.start(args, { cancelled, ms: this.patience, cwd: await homeOf(song) });
    });
  }

  listen(song: string, cancelled: AbortSignal): Promise<Ran> {
    return this.inTurn(async () => {
      const { listen } = await this.skills(cancelled);
      if (!listen) throw new Error("This Patina can't listen yet. A newer one can: its help has a line \"patina listen\". patina_render tells how loud a song is, and with tracks, how loud each one is");
      return this.start(['listen', song], { cancelled, ms: this.patience, cwd: await homeOf(song) });
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => {});
    return done;
  }

  /** Never through a shell, and with nothing from our surroundings that it doesn't need. Rejects with its own words if it fails. */
  private start(args: string[], { cancelled, ms, cwd }: { cancelled: AbortSignal; ms: number; cwd?: string }): Promise<Ran> {
    if (cancelled.aborted) return Promise.reject(new Error('Cancelled'));
    return new Promise((resolve, reject) => {
      const { PATH, HOME, TMPDIR, LANG } = process.env;
      const program = spawn(this.program, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH, HOME, TMPDIR, LANG } });
      const said = { out: '', err: '' };
      for (const [stream, key] of [[program.stdout, 'out'], [program.stderr, 'err']] as const) {
        stream.setEncoding('utf8').on('data', (text: string) => { said[key] = (said[key] + text).slice(0, MOST_PRINTED); });
      }
      let why: string | undefined;
      const end = (reason: string) => {
        why = reason;
        program.kill('SIGKILL');
      };
      const late = setTimeout(() => end(`Patina wasn't done after ${Math.round(ms / 1000)} s, and was stopped. Try a few bars, or fewer tracks`), ms);
      const left = () => end('Cancelled');
      cancelled.addEventListener('abort', left);
      const over = () => {
        clearTimeout(late);
        cancelled.removeEventListener('abort', left);
      };
      program.on('spawn', () => {
        try {
          setPriority(program.pid!, 10); // whoever plays or records in Logic goes first
        } catch { /* then it is only less polite */ }
      });
      program.on('error', (error) => {
        over();
        reject(new Error(`Patina can't be started: ${error.message}`));
      });
      program.on('close', (code) => {
        over();
        if (why) reject(new Error(why));
        else if (code !== 0) reject(new Error(`Patina says: ${complaint(said.err) || `nothing, but it ended with ${code}`}`));
        else resolve(said);
      });
    });
  }
}

/** Patina looks for "patches/ember.patch" from where it is started. So that is the nearest folder with patches, from the song upwards, or else the song's own. */
export async function homeOf(song: string): Promise<string> {
  return await withPatches(dirname(song)) ?? dirname(song);
}

async function withPatches(from: string): Promise<string | undefined> {
  let folder = from;
  for (let up = 0; up <= FOLDERS_UP; up++) {
    if ((await stat(join(folder, 'patches')).catch(() => undefined))?.isDirectory()) return folder;
    folder = dirname(folder);
  }
  return undefined;
}

/** The patches that this song can name; without a song, those that are kept near the program. Undefined if there is no folder with any. */
export async function patchesFor(near: { song?: string; program: string }): Promise<{ folder: string; patches: Patch[] } | undefined> {
  const home = await withPatches(dirname(near.song ?? realpathSync(near.program)));
  if (home === undefined) return undefined;
  const folder = join(home, 'patches');
  const files = (await readdir(folder)).filter((file) => /^[\w-]+\.patch$/.test(file)).sort().slice(0, MOST_PATCHES);
  return {
    folder,
    patches: await Promise.all(files.map(async (file) => {
      const text = await readFile(join(folder, file), 'utf8');
      const about = /^(?:\s*#.*\n?)+/.exec(text)?.[0].replace(/^\s*#\s?/gm, '').replace(/\s+/g, ' ').trim() ?? '';
      return { name: basename(file, '.patch'), about, text };
    })),
  };
}

/** `Error: Custom { kind: InvalidInput, error: "no track named 'x'" }` is how it says it. */
function complaint(err: string): string {
  const line = err.split('\n').filter((one) => one.startsWith('Error:') || one.startsWith('usage error:')).at(-1) ?? err;
  const quote = /"((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
  return plainText(quote?.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1') ?? line, 600);
}

/** What a program has printed, without signs that can't be seen, and not without end. */
export function plainText(text: string, most: number): string {
  const clean = text.replace(/\u001b\[[\d;]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n').replace(/(?![\n])[\p{Cc}\p{Cf}]/gu, ' ').trim();
  return clean.length > most ? `${clean.slice(0, most)}…` : clean;
}
