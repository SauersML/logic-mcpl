/** Saved songs on the disk. song_copy.py does the work, a new one for each job; it needs neither Logic nor its ports. */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CantChange } from '../song-files.js';
import type { AnyChanged, Copied, SavedSong, SongFiles } from '../song-files.js';
import { BARE } from './wires.js';

/** Guess. Reading takes a tenth of a second, and a copy on another disk as long as that disk needs. */
const LONGEST_MS = 120_000;

/** `keep`: where the list of our own copies is, and how each was before a change. */
export function songFiles(keep = join(homedir(), 'Library/Application Support/logic-mcpl/song copies')): SongFiles {
  /** One change after the other: each begins with the file as the last one left it. */
  let last: Promise<unknown> = Promise.resolve();
  return {
    change: (song, changes, file) => {
      const done = last.then(() => ask<{ changed: AnyChanged[] }>({ do: 'change', song, keep, changes, file }));
      last = done.catch(() => {});
      return done;
    },
    rehearse: async (song, changes, file, anySong = false) => { await ask({ do: 'rehearse', song, changes, file, ...(!anySong && { keep }) }); },
    read: (song) => ask<SavedSong>({ do: 'read', song }),
    copy: (song, name, file) => ask<Copied>({ do: 'copy', song, keep, ...(name !== undefined && { name }), ...(file !== undefined && { file }) }),
    compare: (song, other) => ask({ do: 'compare', song, with: other }),
  };
}

function ask<T>(job: { do: string; song: string } & Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const program = spawn('python3', [...BARE, fileURLToPath(new URL('./song_copy.py', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] });
    const late = setTimeout(() => program.kill('SIGKILL'), LONGEST_MS);
    const said: Buffer[] = [];
    program.stdout.on('data', (piece: Buffer) => said.push(piece));
    program.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(late);
      reject(new Error(error.code === 'ENOENT' ? "python3 isn't installed, and logic-mcpl needs it to read a song's file" : error.message));
    });
    program.once('close', (code, signal) => {
      clearTimeout(late);
      let answer: T & { refused?: string; at?: number; unknown?: unknown };
      try {
        answer = JSON.parse(Buffer.concat(said).toString('utf8')) as typeof answer;
      } catch {
        const ended = `the program that reads songs ended without an answer (${signal ?? `code ${code}`})`;
        return reject(new Error(job.do === 'copy' ? `Unknown: ${ended}. There may be a copy now` : job.do === 'change' ? `Unknown: ${ended}. The copy may be changed; logic_read_song shows it` : ended));
      }
      if (answer.refused !== undefined) reject(answer.at === undefined ? new Error(answer.refused) : new CantChange(answer.refused, answer.at));
      else if (typeof answer.unknown === 'string') reject(new Error(`Unknown: ${answer.unknown}`)); // for a song that was read it is a list
      else resolve(answer);
    });
    program.stdin.on('error', () => {}); // it has ended, and `close` says so
    program.stdin.end(`${JSON.stringify(job)}\n`);
  });
}
