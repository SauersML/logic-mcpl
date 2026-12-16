/**
 * Finds a sound by name or character. Logic's own patches say what they are
 * like ("Cold / Warm", 0.66) and which files they need; both come from there.
 */
export interface Sound {
  name: string;
  /** The folders it is in, e.g. ["Synthesizer", "Pad"]. */
  place: string[];
  /** Logic's own words for it, the clearest first: "analog", "soft", "80s". */
  words: string[];
  plugIns: string[];
  /** It brings several tracks, folded into one. */
  stack: boolean;
  /** All its files are on this Mac, so that choosing it can't start a download. */
  here: boolean;
  /** It is one of this instrument's own settings, not a patch: no effects come with it. */
  instrument?: string;
  /** An agent has made this setting here, with this server. It isn't Apple's, and it isn't the person's either. */
  ours?: true;
  /** Apple's packs that bring it, if it isn't here. */
  packs?: Pack[];
}

export interface Pack { name: string; /** The download. */ bytes: number }

export type Tags = Pick<Sound, 'words' | 'plugIns' | 'stack'> & { needs?: string[] };

/** Not about how it sounds. */
const DULL = new Set(['Content Type', 'PlugIns', 'Maintenance', 'Soundpack', 'Artist', 'MASKAssetDependencies', 'Number Of Players']);
const DULL_WORDS = new Set(['pitch mode enabled', 'featured', 'track stack', 'reverb size', 'stereo', 'tonal', 'electronic music']);

/** What a patch says about itself. Without `needs`, it doesn't say which files it needs, not even that it needs none. */
export function readTags(plist: string): Tags {
  const lists = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<array>(.*?)<\/array>/gs)].map(([, key, list]) => [key!, list!] as const);
  const strings = (list = '') => [...list.matchAll(/<string>([^<]*)<\/string>/g)].map(([, text]) => decoded(text!));
  const words: [word: string, clear: number][] = [];
  for (const [key, list] of lists) {
    if (DULL.has(key)) continue;
    for (const [tag] of list.matchAll(/<dict>.*?<\/dict>/gs)) {
      const label = strings(tag)[0]?.toLowerCase();
      const weight = Number(/<key>MASKTagWeight<\/key>\s*<(?:real|integer)>([^<]+)/.exec(tag)?.[1] ?? NaN);
      if (!label || DULL_WORDS.has(label)) continue;
      const [low, high] = label.split(' / ');
      // Of a pair, 0 is all the first and 1 all the second. In the middle it is neither.
      if (high === undefined) { if (!(weight < 0.3)) words.push([label, 0.8]); }
      else if (weight < 0.4) words.push([[low, ...high.split(' ').slice(1)].join(' '), 1 - weight]); // "Fast / Slow Attack"
      else if (weight > 0.6) words.push([high, weight]);
    }
  }
  return {
    words: [...new Set(words.sort((a, b) => b[1] - a[1]).map(([word]) => word))].filter((word) => !DULL_WORDS.has(word)),
    stack: plist.includes('<string>Track Stack</string>'),
    plugIns: strings(lists.find(([key]) => key === 'PlugIns')?.[1]).filter((name) => name !== 'Software Instrument'),
    ...plist.includes('<key>MASKContentInfo</key>') ? { needs: strings(lists.find(([key]) => key === 'MASKAssetDependencies')?.[1]) } : {},
  };
}

function decoded(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[name] ?? "'");
}

/** What musicians say, and what it is called here. */
const SAID = new Map(([
  ['rhodes', 'suitcase'], ['hammond', 'organ'], ['wurly', 'wurlitzer'], ['moog', 'analog'], ['juno', 'analog'], ['marimba', 'mallet'], ['vibraphone', 'mallet'], ['glockenspiel', 'bell'],
  ['drums', 'kit'], ['drumkit', 'kit'], ['arp', 'arpeggiated'], ['atmosphere', 'soundscape'], ['spacey', 'soundscape'], ['airy', 'soft'], ['gentle', 'soft'], ['fat', 'wide'], ['big', 'wide'],
  ['gritty', 'rough'], ['dirty', 'distortion'], ['retro', 'vintage'], ['old', 'vintage'], ['plucky', 'plucked'], ['sad', 'dark'], ['happy', 'bright'],
] as const).map(([said, here]) => [split(said)[0], here]));
const EMPTY = new Set('a an and the of for with to in on that is very sound sounds patch preset instrument something like some my me i want need please'.split(' '));

export interface Hit { sound: Sound; score: number; /** The words nothing here says about it. */ unmet: string[] }

/** Best first. A word in the name counts most, then the folder, then what Logic says about it. */
export function findSounds(sounds: Sound[], wish: string, count: number): Hit[] {
  const asked = [...new Set(split(wish).filter((word) => !EMPTY.has(word)))], thing = asked.at(-1);
  const pages = sounds.map((sound) => ({ sound, name: split(sound.name), place: split(sound.place.join(' ')), rest: split([...sound.words, ...sound.plugIns].join(' ')) }));
  const worth = (page: (typeof pages)[number], word: string) => Math.max(...[word, SAID.get(word)].map((one, i) => (
    one === undefined ? 0 : (page.name.includes(one) ? 1 : page.place.includes(one) ? 0.9 : page.rest.includes(one) ? 0.7 : 0) * (i ? 0.95 : 1))));
  const table = asked.map((word) => {
    const values = pages.map((page) => worth(page, word));
    // The last word is what it is, those before say how: "soft electric piano".
    return { word, values, rare: Math.log(2 + pages.length / (1 + values.filter((value) => value > 0).length)) * (word === thing ? 2 : 1) };
  });
  const all = table.reduce((sum, { rare }) => sum + rare, 0);
  /** In how many ways it is what was asked for. A "Warm Arp Pad" is warm and a pad by its name only, and its words say "cold". */
  const ways = ({ name, place, rest }: (typeof pages)[number]) => asked.reduce((sum, word) => sum + [name, place, rest].filter((some) => some.includes(word)).length, 0);
  return pages.map((page, i) => ({
    sound: page.sound,
    ways: ways(page),
    score: table.reduce((sum, { values, rare }) => sum + values[i]! * rare, 0) / (all || 1),
    unmet: table.filter(({ values }) => !values[i]).map(({ word }) => word),
  })).filter(({ score }) => score > 0.25).sort((a, b) => b.score - a.score || b.ways - a.ways || a.sound.name.length - b.sound.name.length).slice(0, count);
}

/** Lower case, without the plural. */
function split(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim().split(' ').map((word) => (word.length > 3 && !/\d/.test(word) ? word.replace(/(?<!s)s$/, '') : word));
}
