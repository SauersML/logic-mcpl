/** Any sound file as a WAVE file, made by macOS's own program. Nothing is played. The file is gone again before this returns. */
import { execFile } from 'node:child_process';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Decode } from '../tools/listen.js';

const run = promisify(execFile);
/** Guess. A long song takes a second or two. */
const PATIENCE_MS = 60_000;

export const decode: Decode = async (path, use, cancelled) => {
  const folder = await mkdtemp(join(tmpdir(), 'logic-mcpl-')), wave = join(folder, 'sound.wav');
  try {
    // 32-bit float, because an MP3 may go over full scale.
    await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEF32', path, wave], { timeout: PATIENCE_MS, signal: cancelled })
      .catch(() => { throw new Error(cancelled.aborted ? 'cancelled' : "macOS can't read it as sound"); });
    return await use(wave);
  } finally {
    await unlink(wave).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
};
