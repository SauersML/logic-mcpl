/**
 * A picture of one window, by its number at macOS's window server. Whatever
 * lies over it isn't in the picture, and nothing else on the screen is. Two of
 * macOS's own programs do it. The files are gone again before this returns.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** The longer side in pixels. More would cost an agent more and show it nothing new. */
const LONGEST = 1568;

/** As JPEG. Only call it if macOS allows screen recording, or macOS would ask the person. */
export async function photograph(window: number): Promise<Uint8Array> {
  const folder = await mkdtemp(join(tmpdir(), 'logic-mcpl-'));
  const [full, small] = [join(folder, 'full.png'), join(folder, 'small.jpg')];
  try {
    // -x: no sound. -o: without the window's shadow.
    await run('/usr/sbin/screencapture', ['-x', '-o', '-t', 'png', `-l${window}`, full], { timeout: 15_000 });
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', String(LONGEST), full, '--out', small], { timeout: 15_000 });
    return await readFile(small);
  } catch {
    throw new Error("macOS gave no picture of Logic's window");
  } finally {
    for (const file of [full, small]) await unlink(file).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}
