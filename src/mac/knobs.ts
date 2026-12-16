/** Reads the knobs of a plug-in from the Logic Pro on this Mac. Logic itself isn't asked, and nothing is kept on disk. */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { knobsIn } from '../knobs.js';
import type { Knob } from '../knobs.js';

const FOLDER = 'Contents/Frameworks/MADSP.framework/Versions/A/Resources';

/** The plug-ins that have such a file, as Logic calls them in full: "Vintage Electric Piano", not "E-Piano". A few of the files have no knobs. */
export function plugInsWithKnobs(app = '/Applications/Logic Pro.app'): string[] {
  const folder = join(app, FOLDER);
  return existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith('.plist')).map((file) => file.slice(0, -'.plist'.length)) : [];
}

/** Undefined if Logic says nothing about this plug-in, as for all that aren't Apple's. */
export function readKnobs(plugIn: string, app = '/Applications/Logic Pro.app'): Knob[] | undefined {
  if (!plugInsWithKnobs(app).includes(plugIn)) return undefined;
  try {
    const json = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(app, FOLDER, `${plugIn}.plist`)], { encoding: 'utf8', timeout: 10_000, maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'ignore'] });
    const knobs = knobsIn(JSON.parse(json));
    return knobs.length ? knobs : undefined;
  } catch {
    return undefined; // written in a way we don't know: as good as no file
  }
}
