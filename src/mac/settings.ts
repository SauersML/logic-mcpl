/** Reads which settings the instruments have from the Logic Pro on this Mac. Logic itself isn't asked, and nothing is kept on disk. */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { INSTRUMENTS } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Sound } from '../sounds.js';

const LOGICS = 'Contents/Resources/Plug-In Settings';
/** Where Logic puts what a person saves [measured: Logic made this folder itself]. */
const OWN = join(homedir(), 'Music/Audio Music Apps/Plug-In Settings');

/** Settings that we have made are in a folder of this name. They are no secret of the person's. */
const OURS = 'logic-mcpl';

/** Empty for an instrument that isn't Logic's. */
export function readSettings({ name, folder = name }: Instrument, app = '/Applications/Logic Pro.app', own = OWN): Setting[] {
  if (folder.includes('/')) return [];
  const settings: Setting[] = [];
  const walk = (at: string, place: string[], more: Pick<Setting, 'own'>) => {
    if (!existsSync(at)) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(at, entry.name), [...place, entry.name], more);
      else if (entry.name.endsWith('.pst') && !entry.name.startsWith('#')) settings.push({ name: entry.name.slice(0, -'.pst'.length), place, ...place[0] === OURS ? {} : more });
    }
  };
  walk(join(app, LOGICS, folder), [], {});
  walk(join(own, folder), [], { own: true });
  return settings;
}

/** The same as sounds that can be found by name and folder. Those of instruments that compute what they play need no download. */
export function settingsAsSounds(app?: string, own?: string): Sound[] {
  return INSTRUMENTS.flatMap((instrument) => readSettings(instrument, app, own).filter(({ own }) => !own).map(({ name, place }) => (
    { name, place: [instrument.name, ...place], words: [], plugIns: [], stack: false, here: !instrument.samples, instrument: instrument.name })));
}
