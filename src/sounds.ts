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

/** What musicians say, and what it is called here. With a third word only beside that one: an upright piano is no double bass. */
const SAID = new Map(([
  ['upright', 'double', 'bass'], ['acoustic', 'double', 'bass'], ['contrabass', 'double'],
  ['rhodes', 'suitcase'], ['hammond', 'organ'], ['wurly', 'wurlitzer'], ['moog', 'analog'], ['juno', 'analog'], ['marimba', 'mallet'], ['vibraphone', 'mallet'], ['glockenspiel', 'bell'],
  ['drums', 'kit'], ['drumkit', 'kit'], ['arp', 'arpeggiated'], ['atmosphere', 'soundscape'], ['spacey', 'soundscape'], ['airy', 'soft'], ['gentle', 'soft'], ['fat', 'wide'], ['big', 'wide'],
  ['gritty', 'rough'], ['dirty', 'distortion'], ['retro', 'vintage'], ['old', 'vintage'], ['plucky', 'plucked'], ['sad', 'dark'], ['happy', 'bright'],
] as [said: string, here: string, beside?: string][]).map(([said, here, beside]) => [split(said)[0], { here, beside }]));
const EMPTY = new Set('a an and the of for with to in on that is very sound sounds patch preset instrument something like some my me i want need please'.split(' '));

export interface Hit { sound: Sound; score: number; /** The words nothing here says about it. */ unmet: string[] }

/** Best first. A word in the name counts most, then the folder, then what Logic says about it. */
export function findSounds(sounds: Sound[], wish: string, count: number): Hit[] {
  const asked = [...new Set(split(wish).filter((word) => !EMPTY.has(word)))], thing = asked.at(-1);
  const pages = sounds.map((sound) => ({ sound, name: split(sound.name), place: split(sound.place.join(' ')), rest: split([...sound.words, ...sound.plugIns].join(' ')) }));
  const at = (page: (typeof pages)[number], word: string) => (page.name.includes(word) ? 1 : page.place.includes(word) ? 0.9 : page.rest.includes(word) ? 0.7 : 0);
  const worth = (page: (typeof pages)[number], word: string) => {
    const said = SAID.get(word);
    return !said || said.beside !== undefined && !asked.includes(said.beside) ? at(page, word) : Math.max(at(page, word), at(page, said.here) * (said.beside ? 0.8 : 0.95));
  };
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

/** A whole kit. Steel drums are something else. */
const KIT = /\b(?:drum ?)?kits?\b|\bdrum ?sets?\b|(?<!\b(?:steel|hand|frame|skin|wood|tribal|taiko) )\bdrums\b/i;
const DRUMS = ['kick', 'snare', 'hi-hat', 'cymbal', 'tom'];
/** The one with hammers and strings, which "piano" alone means, too. */
const PIANO = /^(?!.*\b(?:electr\w*|e[- ]?pianos?|stage|synth\w*|fm|digital|toy|rhodes|wurl\w*|suitcase)\b).*\bpianos?\b/i;
/** Strings under a bow, one or many. Whoever names a synthesizer, or strings that are plucked, gets what the search finds. */
const BOWED = /^(?!.*\b(?:synth\w*|machines?|analog\w*|retro|mellotron|pads?|bells?|pluck\w*|pizz\w*|nylon|steel|guitars?|bass|harps?|pianos?)\b).*\b(?:strings?|cellos?)\b/i;
/** How many play, and not what it is like. These words are so rare here that with one of them nothing else would count. */
const SECTION = new Set(['ensemble', 'section', 'orchestra', 'orchestral', 'quartet', 'quintet', 'trio']);
/** Asked for often, and nothing of the kind comes without a download. */
const KIN: { wish: RegExp; near: string }[] = [
  { wish: /\b(?:clarinet|oboe|bassoon|recorder|piccolo|saxophone|sax)s?\b/i, near: 'blown flute' },
  { wish: /\b(?:trumpet|trombone|tuba|flugelhorn|french horn)s?\b/i, near: 'synth brass' },
  { wish: /\b(?:violin|viola|fiddle)s?\b/i, near: 'solo bowed' },
  { wish: /\b(?:celesta|celeste|music box)\b/i, near: 'modeled bells' },
  { wish: /\b(?:banjo|mandolin|ukulele|sitar|lute)s?\b/i, near: 'plucked guitar' },
];

export interface Nearest {
  /** To be said before them. */
  says: string;
  hits: Hit[];
  /** What to look for among those that need a download. */
  away?: string;
  /** To be said after them. */
  more?: string;
}

/**
 * For what is asked for often and isn't ready under that name: what comes nearest, and after it those of `found` that are what was
 * asked for. Instead of a kit there are single drums. All of it goes by the names, and nobody has compared the sounds.
 */
export function nearestTo(ready: Sound[], wish: string, found: Hit[], count: number): Nearest | undefined {
  const isOne = (said: string) => ({ unmet }: Hit) => !split(said).some((word) => unmet.includes(word));
  const before = (first: Hit[], said: string, rest = found) => [...first, ...rest.filter(isOne(said)).filter(({ sound }) => !first.some((hit) => hit.sound === sound))].slice(0, count);

  const kit = KIT.exec(wish)?.[0];
  if (kit !== undefined && !ready.some(({ name }) => split(name).includes('kit'))) {
    const singles = ready.filter(({ instrument }) => instrument === 'Drum Synth'), how = split(wish.replace(KIT, ' ')).filter((word) => word && !EMPTY.has(word));
    const hits = DRUMS.flatMap((drum) => {
      const [first, ...others] = findSounds(singles, drum, singles.length);
      if (!first) return [];
      const same = [first, ...others.filter(({ score }) => score === first.score)].map(({ sound }) => sound);
      return [findSounds(same, how.join(' '), 1)[0] ?? { ...first, unmet: how }];
    });
    if (hits.length) {
      return {
        says: 'No drum kit is ready as one sound, but single drums are. Each goes on a track of its own:', hits: before(hits, kit),
        away: how.length ? `${how.join(' ')} drums` : 'acoustic drums', more: `For more of one kind, ask here for that word alone: ${DRUMS.join(', ')}.`,
      };
    }
  }
  if (PIANO.test(wish) && !ready.some(({ place }) => place.includes('Acoustic Piano'))) {
    const grands = ['hybrid grand', 'electric grand'].flatMap((name) => findSounds(ready, name, 1)).filter(({ unmet }) => !unmet.length);
    return { says: 'No acoustic piano is ready. Nearest by name:', hits: before(grands, 'piano'), away: /\bacoustic\b/i.test(wish) ? wish : `acoustic ${wish}` };
  }
  if (BOWED.test(wish) && !ready.some(({ place }) => place.includes('Studio Strings') || place.includes('Orchestral') && place.includes('Strings'))) {
    const one = /\bcellos?\b/i.test(wish) ? 'cello' : 'string', how = split(wish).filter((word) => word && word !== one && !EMPTY.has(word) && !SECTION.has(word));
    const solo = findSounds(ready, 'solo bowed', ready.length).filter(({ unmet }) => !unmet.length).slice(0, 2);
    const isSolo = ({ sound }: Hit) => Number(solo.some((hit) => hit.sound === sound)), rest = findSounds(ready, [...how, one].join(' '), count);
    if (solo.length) {
      // What is all that was asked for comes first. "Strings" alone is true of every synth string, and the bowed ones aren't called that.
      const fits = one === 'cello' || how.length ? rest.filter(({ unmet }) => !unmet.length).sort((a, b) => isSolo(b) - isSolo(a)).slice(0, Math.max(1, count - solo.length)) : [];
      const others = solo.filter(({ sound }) => !fits.some((hit) => hit.sound === sound)).map(({ sound, score }) => {
        const known = split([...sound.place, sound.name, ...sound.words].join(' '));
        return { sound, score, unmet: [...how, ...one === 'cello' ? [one] : []].filter((word) => !known.includes(word)) };
      });
      return { says: 'By their names, none that is ready is a recording of strings. Nearest are bowed ones and synth strings:', hits: before([...fits, ...others], one, rest), away: `studio ${one}` };
    }
  }
  const kin = KIN.find((one) => one.wish.test(wish)), said = kin?.wish.exec(wish)?.[0];
  if (!kin || said === undefined || found.some(isOne(said))) return undefined;
  const hits = findSounds(ready, kin.near, Math.min(count, 3)).map((hit) => ({ ...hit, unmet: [] }));
  return hits.length ? { says: `None that is ready is called "${said}". Nearest by name:`, hits } : undefined;
}

/** Lower case, without the plural. Brushes, brushed and brush are one word. */
function split(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim().split(' ').map((word) => (word.length > 3 && !/\d/.test(word) ? word.replace(/(?<!s)s$/, '').replace(/^brushed?$/, 'brush') : word));
}
