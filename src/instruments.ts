/** Logic's own software instruments, and their settings. The menu is as printed from Logic 13.0.1 on 16 December 2026. */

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

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Logic's own instrument of this name. For any other, such as an Audio Unit, only what was asked for: the slot's menu knows whether it is there. */
export function instrumentCalled(asked: string): Instrument {
  const path = parts(asked), name = path.at(-1) ?? '';
  const ours = path.length > 1 && !INSTRUMENTS.some(({ menu }) => letters(menu!) === letters(path.at(-2)!)) ? undefined
    : INSTRUMENTS.find((one) => letters(one.name) === letters(name) || one.label !== undefined && letters(one.label) === letters(name));
  return ours ?? { name, ...path.length > 1 && { menu: path.slice(0, -1).join(' > ') } };
}

export const pathOf = ({ name, menu }: Instrument): string[] => [...menu ? parts(menu) : [], name];

/** "Synthesizer > Sculpture" in its parts. */
export const parts = (path: string): string[] => path.split('>').map((part) => part.trim()).filter(Boolean);

/** Whether what a slot says can be this one: "Sculpt" for Sculpture, "RetroSyn" for Retro Synth, "Tape Dly" for Tape Delay. */
export function saysSo(label: string | null | undefined, { name, label: known }: Instrument): boolean {
  if (!label) return false;
  if (known !== undefined && letters(known) === letters(label)) return true;
  const [short, long] = [letters(label), letters(name)];
  let at = 0;
  for (const letter of long) if (letter === short[at]) at++;
  return short.length > 1 && at === short.length && short[0] === long[0];
}

/** "08 Plucked Instruments" and "plucked instruments" are the same folder. */
const bare = (name: string) => name.toLowerCase().replace(/^\d+ +/, '').trim();

/** The one setting that is meant, or a sentence about why there is none. */
export function settingCalled(asked: string, all: Setting[], of: string): Setting | string {
  const path = parts(asked), name = path.pop() ?? '';
  const named = all.filter((one) => bare(one.name) === bare(name));
  const found = named.filter(({ place }) => path.every((part, i) => bare(place.at(i - path.length) ?? '') === bare(part)));
  if (found.length === 1) return found[0]!;
  const shown = (some: Setting[]) => some.filter(({ own }) => !own).slice(0, 12).map(({ place, name }) => [...place, name].join(' > ')).join('; ');
  if (found.length) return `${of} has several settings called "${name}": ${shown(found)}. Say which, with its folder.`;
  if (named.length) return `"${name}" isn't in ${path.join(' > ')}. It is in: ${shown(named)}.`;
  const words = bare(name).split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  const near = all.filter((one) => words.some((word) => bare(one.name).includes(word)));
  const folders = [...new Set(all.filter(({ own }) => !own).map(({ place }) => place.join(' > ')).filter(Boolean))];
  return `${of} has no setting called "${name}". ${near.some(({ own }) => !own) ? `Nearest: ${shown(near)}.` : folders.length ? `Its folders: ${folders.join(', ')}.` : ''}`.trim();
}
