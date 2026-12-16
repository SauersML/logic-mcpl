/** Logic's own software instruments, and their settings. The menu is as printed from Logic 13.0.1 on 16 December 2026. */

import { EFFECTS } from './effects.js';

export interface Instrument {
  name: string;
  /** The part of the slot's menu that it is in. */
  menu?: string;
  /** What the slot says, if that isn't simply the name cut short. */
  label?: string;
  /** Where Logic keeps its settings, if that isn't its name. */
  folder?: string;
  /** It plays recordings, which are a download of their own. Without them it is silent, or Logic asks. */
  samples?: true;
}

export const INSTRUMENTS: Instrument[] = [
  ...['Alchemy', 'EFM1', 'ES E', 'ES M', 'ES P', 'ES1', 'ES2', 'Retro Synth', 'Sculpture'].map((name) => ({ name, menu: 'Synthesizer' })),
  { name: 'EVOC 20 PS', menu: 'Synthesizer', folder: 'EVOC 20 PolySynth' },
  { name: 'Vintage B3 Organ', menu: 'Vintage Keys', folder: 'Vintage B3' },
  { name: 'Vintage Clav', menu: 'Vintage Keys', label: 'Clav' },
  { name: 'Vintage Electric Piano', menu: 'Vintage Keys', label: 'E-Piano' },
  { name: 'Vintage Mellotron', menu: 'Vintage Keys', samples: true },
  { name: 'Drum Synth', menu: 'Drums' },
  ...['Drum Kit Designer', 'Ultrabeat'].map((name) => ({ name, menu: 'Drums', samples: true as const })),
  ...['Quick Sampler', 'Sample Alchemy', 'Sampler'].map((name) => ({ name, menu: 'Sampler', samples: true as const })),
  ...['Studio Bass', 'Studio Horns', 'Studio Piano', 'Studio Strings'].map((name) => ({ name, menu: 'Studio Instruments', samples: true as const })),
  ...['Klopfgeist', 'Test Oscillator'].map((name) => ({ name, menu: 'Utility' })),
];

/** What Logic 13.0.1 puts into the slot of every new instrument track [measured]. */
export const GIVEN = 'E-Piano';

export interface Setting {
  name: string;
  /** The folders it is in, "08 Plucked Instruments". */
  place: string[];
  /** The person's own. Found if somebody asks for it by name, and never listed. */
  own?: true;
}

/** Only its letters and digits, small. */
export const letters = (text: string | null | undefined): string => (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const is = (said: string) => ({ name, label }: Instrument) => letters(name) === letters(said) || label !== undefined && letters(label) === letters(said);

/** One of Logic's own, or one of its effects. Of any other, such as an Audio Unit, we know neither what its slot says nor all that is in its menu. */
export const isLogics = (instrument: Instrument): boolean => INSTRUMENTS.includes(instrument) || EFFECTS.includes(instrument);

/** Logic's own instrument of this name. For any other, such as an Audio Unit, only what was asked for: the slot's menu knows whether it is there. */
export function instrumentCalled(asked: string): Instrument {
  const path = parts(asked), name = path.at(-1) ?? '';
  const ours = path.length > 1 && !INSTRUMENTS.some(({ menu }) => letters(menu!) === letters(path.at(-2)!)) ? undefined
    : INSTRUMENTS.find(is(name));
  return ours ?? { name, ...path.length > 1 && { menu: path.slice(0, -1).join(' > ') } };
}

export const pathOf = ({ name, menu }: Instrument): string[] => [...menu ? parts(menu) : [], name];

/**
 * Nothing at all, or a ">" with nothing behind it, is a question that wasn't finished, so it is the same as "?". Without its
 * end, "ChromaVerb >" would be ChromaVerb, and that would put one on the track.
 */
export const finished = (said: string): string => (said.trim() ? said.replace(/\s*>\s*$/, ' > ?') : '?');

/** Only the menu of a slot knows which Audio Units there are, and nobody opens that for a question. `folder`: how it is called there. */
export const unitsThere = (folder: string): There => ({ there: `Which Audio Units there are can't be listed from here: the menu of the slot in Logic shows them. One is asked for as "${folder} > its maker > its name".` });

/** "Synthesizer > Sculpture" in its parts. A ">" without spaces belongs to a name: Sculpture has "0002 LFO>pick pad". */
export const parts = (path: string): string[] => path.split(/(?:^|\s)>(?:\s|$)/).map((part) => part.trim()).filter(Boolean);

/** Whether what a slot says can be this one: "Sculpt" for Sculpture, "RetroSyn" for Retro Synth, "Tape Dly" for Tape Delay. */
export function saysSo(label: string | null | undefined, { name, label: known }: Instrument): boolean {
  if (!label) return false;
  if (known !== undefined && letters(known) === letters(label)) return true;
  const [short, long] = [letters(label), letters(name)];
  let at = 0;
  for (const letter of long) if (letter === short[at]) at++;
  return short.length > 1 && at === short.length && short[0] === long[0];
}

/**
 * Whether two names can mean one plug-in, one of them as a slot shortens it: "Tape Delay" and "Tape Dly", "Vintage Electric Piano" and "E-Piano".
 * Two names that Logic itself has are two plug-ins, such as "Distortion" and "Distortion II".
 */
export function canBeOne(one: string, other: string): boolean {
  if (letters(one) && letters(one) === letters(other)) return true;
  const [first, second] = [one, other].map((name) => [...INSTRUMENTS, ...EFFECTS].find(is(name)));
  if (first && second) return first === second;
  if (first) return saysSo(other, first);
  if (second) return saysSo(one, second);
  return shortens(one, other) || shortens(other, one);
}

/** Of plug-ins that we don't know. Each word has to leave something: "Patina Te" is short for "Patina Test", but "Patina" is another one. */
function shortens(short: string, long: string): boolean {
  const left = [...letters(short)];
  if (left.length < 2 || left[0] !== letters(long)[0]) return false;
  return long.split(/\s+/).map(letters).filter(Boolean).every((word) => {
    const before = left.length;
    for (const letter of word) if (letter === left[0]) left.shift();
    return left.length < before;
  }) && left.length === 0;
}

/** "08 Plucked Instruments" and "plucked instruments" are the same folder. */
const bare = (name: string) => name.toLowerCase().replace(/^\d+ +/, '').trim();

/** Whether a setting is in these folders, or in some that end with them. */
const inside = (path: string[]) => ({ place }: Setting) => path.every((part, i) => bare(place.at(i - path.length) ?? '') === bare(part));

/** Whether its name has a longer word of this one. */
export const like = (name: string): ((one: Setting) => boolean) => {
  const words = bare(name).split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  return (one: Setting) => words.some((word) => bare(one.name).includes(word));
};

/** What there is, for somebody who asked just that: "ChromaVerb > ?", or a folder. It is an answer and no mistake, and nothing is chosen. */
export interface There { there: string; /** The one plug-in that was asked about, "ChromaVerb > ?". */ of?: string }
export const isThere = (meant: object | string): meant is There => typeof meant === 'object' && 'there' in meant;

/** `knobs`: whether logic_plugin is here. Settings are all that the disk tells; knobs can only be read in a plug-in that is on a track. */
export const whatThere = ({ there, of }: There, knobs: boolean): string => `${there}${of !== undefined && knobs ? ` Once it is on a track, logic_plugin lists the knobs of ${of}, what each says and where in its range it stands.` : ''}`;

const listed = (names: string[]) => `${names.slice(0, 40).join(', ')}${names.length > 40 ? ` and ${names.length - 40} more` : ''}`;

/** By name where they are in no folder, as all of Tape Delay's are, and else the folders. */
function contents(all: Setting[]): string {
  const loose = all.filter(({ place }) => !place.length).map(({ name }) => name), folders = [...new Set(all.map(({ place }) => place.join(' > ')).filter(Boolean))];
  return [loose.length && `Its settings: ${listed(loose)}.`, folders.length && `Its folders: ${folders.join(', ')}.`].filter(Boolean).join(' ');
}

/** The one setting that is meant, or what there is if a folder is named or "?", or a sentence about why there is none. What ends with "?" never chooses one. */
export function settingCalled(asked: string, all: Setting[], of: string): Setting | There | string {
  const said = parts(asked), asks = said.at(-1) === '?', whole = asks ? said.slice(0, -1) : said;
  const path = whole.slice(0, -1), name = whole.at(-1) ?? '', ours = all.filter(({ own }) => !own);
  if (asks && !whole.length) return { there: ours.length ? `${of} has ${ours.length} setting${ours.length === 1 ? '' : 's'}. ${contents(ours)}` : `As far as we can see on this Mac, Logic brings no settings for ${of}. Its own menu in Logic may have some.`, of };
  const named = asks ? [] : all.filter((one) => bare(one.name) === bare(name)), found = named.filter(inside(path));
  if (found.length === 1) return found[0]!;
  const shown = (some: Setting[]) => some.filter(({ own }) => !own).slice(0, 12).map(({ place, name }) => [...place, name].join(' > ')).join('; ');
  if (found.length) return `${of} has several settings called "${name}": ${shown(found)}. Say which, with its folder.`;
  if (named.length) return `"${name}" isn't in ${path.join(' > ')}. It is in: ${shown(named)}.`;
  const folder = ours.filter(({ place }) => place.length > 0 && inside(whole)({ name: '', place }));
  if (folder.length) return { there: `"${name}" is a folder of ${of}. In it are: ${listed(folder.map((one) => one.name))}. Say which.` };
  const near = asks ? [] : ours.filter(like(name));
  return `${of} has no ${asks ? 'folder' : 'setting'} called "${name}". ${near.length ? `Nearest: ${shown(near)}.` : contents(ours)}`.trim();
}

export interface Chosen {
  instrument: Instrument;
  /** Where the setting is in the instrument's own menu. Without it, only the instrument is meant. */
  path?: string[];
  /** Nothing we know has this name, so it can only be an Audio Unit. If it isn't one, this helps. */
  nearest?: string;
}

/**
 * What is meant by "Sculpture > 08 Plucked Instruments > Nylon Fingered Guitar", as logic_find writes it; by a part of it, if
 * there is only one such setting; by "Sculpture"; or by "Patina", which only the slot's menu knows. An Audio Unit's preset is
 * "AU Instruments > Sauers > Patina > Pad", or "Patina > Pad" if it is on the disk. Or what there is, or a sentence about why not.
 */
export function soundCalled(asked: string, settings: (instrument: Instrument) => Setting[]): Chosen | There | string {
  const said = parts(finished(asked.replace(/^\s*\d+\. /, ''))), name = said.at(-1); // copied with its number, "2. Sculpture > …"
  if (name === undefined || (name === '?' && said.length === 1)) return { there: `Logic's instruments are: ${INSTRUMENTS.map((one) => one.name).join(', ')}. "Sculpture > ?" tells the settings of one, and logic_find with among: "sounds" searches them all.` };
  if (letters(said[0]!) === 'auinstruments' && (said.length === 1 || said.slice(1, 3).includes('?'))) return unitsThere('AU Instruments');
  if (letters(said[0]!) === 'auinstruments') return settingInMenu(instrumentCalled(said.slice(0, 3).join(' > ')), said.slice(3), settings); // then its maker, then its name [measured]
  const from = said.length > 1 && INSTRUMENTS.some(({ menu }) => letters(menu!) === letters(said[0]!)) && INSTRUMENTS.some(is(said[1]!)) ? 1 : 0;
  const instrument = INSTRUMENTS.find((one) => is(said[from]!)(one) && (!from || letters(one.menu!) === letters(said[0]!)));
  if (instrument) return settingInMenu(instrument, said.slice(from + 1), settings);
  const all = INSTRUMENTS.flatMap((one) => settings(one).map((setting) => ({ instrument: one, setting })));
  const found = all.filter(({ setting }) => bare(setting.name) === bare(name) && inside(said.slice(0, -1))(setting));
  const shown = (some: typeof all) => some.filter(({ setting }) => !setting.own).slice(0, 8).map(({ instrument, setting }) => [instrument.name, ...setting.place, setting.name].join(' > ')).join('; ');
  if (found.length === 1) return { instrument: found[0]!.instrument, path: [...found[0]!.setting.place, found[0]!.setting.name] };
  if (found.length) return `Several sounds are called "${said.join(' > ')}": ${shown(found)}. Say which, with what stands before it.`;
  const kind = INSTRUMENTS.filter(({ menu }) => letters(menu) === letters(said[0]));
  if (kind.length && (said.length === 1 || said.length === 2 && name === '?')) return { there: `"${said[0]}" is a kind of instrument. In it are: ${kind.map((one) => one.name).join(', ')}. Say which.` };
  const near = shown(all.filter(({ setting }) => like(name)(setting))), nearest = near ? `Nearest: ${near}.` : 'logic_find with among: "sounds" tells which there are.';
  if (said.length === 1) return { instrument: { name }, nearest };
  const unit = { name: said[0]! };
  return settings(unit).length ? settingInMenu(unit, said.slice(1), settings)
    : `No sound of an instrument here is called "${said.join(' > ')}". ${nearest} A preset of an Audio Unit is "AU Instruments > its maker > its name > the preset".`;
}

/** The instrument, or the effect, with the one setting that this path means, or what there is. */
export function settingInMenu(instrument: Instrument, path: string[], settings: (instrument: Instrument) => Setting[]): Chosen | There | string {
  if (!path.length) return { instrument };
  const all = settings(instrument), asks = path.at(-1) === '?';
  if (!all.length && !asks) return { instrument, path }; // not on the disk where we look, so the menu has to know
  const found = settingCalled(path.join(' > '), all, instrument.name);
  if (asks && typeof found === 'string' || isThere(found)) return found;
  if (typeof found !== 'string') return { instrument, path: [...found.place, found.name] };
  // Some menus have more than the settings on the disk: Sampler's has the instruments with their recordings, an Audio Unit's what it brings itself.
  return (instrument.samples || !isLogics(instrument)) && !all.some((one) => bare(one.name) === bare(path.at(-1)!)) ? { instrument, path } : found;
}
