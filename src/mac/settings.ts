/** Reads which settings the instruments have from the Logic Pro on this Mac. Logic itself isn't asked, and nothing is kept on disk. */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { INSTRUMENTS, isLogics, parts } from '../instruments.js';
import type { Instrument, Setting } from '../instruments.js';
import type { Sound } from '../sounds.js';

const LOGICS = 'Contents/Resources/Plug-In Settings';
/** Where Logic puts what a person saves [measured: Logic made this folder itself]. */
const OWN = join(homedir(), 'Music/Audio Music Apps/Plug-In Settings');

/** Where macOS keeps the presets of Audio Units: a folder for the maker, and in it one for the plug-in. That Logic's menu shows them is a [guess]. */
const UNITS = [join(homedir(), 'Library/Audio/Presets'), '/Library/Audio/Presets'];

/** Settings that we have made are in a folder of this name. They are no secret of the person's. */
const OURS = 'logic-mcpl';

export function readSettings(instrument: Instrument, app = '/Applications/Logic Pro.app', own = OWN, units = UNITS): Setting[] {
  const { name, folder = name, menu = '' } = instrument, maker = parts(menu)[1];
  if ([folder, maker ?? ''].some((one) => one.includes('/') || one.startsWith('.'))) return [];
  const settings: Setting[] = [];
  const walk = (at: string, place: string[], more: Pick<Setting, 'own'>, kind = '.pst') => {
    if (!existsSync(at)) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(at, entry.name), [...place, entry.name], more, kind);
      else if (entry.name.endsWith(kind) && !/^[#.]/.test(entry.name)) settings.push({ name: entry.name.slice(0, -kind.length), place, ...place[0] === OURS ? {} : more });
    }
  };
  if (!isLogics(instrument)) {
    for (const root of units.filter((root) => existsSync(root))) {
      for (const one of maker ? [maker] : readdirSync(root)) walk(join(root, one, name), [], { own: true }, '.aupreset');
    }
    return settings;
  }
  walk(join(app, LOGICS, folder), [], {});
  walk(join(own, folder), [], { own: true });
  return settings;
}

/** The same as sounds that can be found by name and folder. Those of instruments that compute what they play need no download. */
export function settingsAsSounds(app?: string, own?: string): Sound[] {
  return INSTRUMENTS.flatMap((instrument) => readSettings(instrument, app, own).filter(({ own }) => !own).map(({ name, place }) => (
    { name, place: [instrument.name, ...place], words: [], plugIns: [], stack: false, here: !instrument.samples, instrument: instrument.name, ...place[0] === OURS && { ours: true as const } })));
}
