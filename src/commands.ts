/**
 * What Logic can do, by the names in its own files, and a search over them in
 * plain words. The files are read on the user's Mac and never copied. They are
 * notes from Logic's makers to its translators: a name in there is no proof
 * that this Logic offers it now, and a menu's path is only a hint.
 */

export interface Command {
  /** As Logic spells it, e.g. "Bounce Project or Section…". */
  name: string;
  /** Where it is a key command, e.g. "Global" or "Mixer". Empty if it is none. */
  keys: string[];
  /** The menus it is in, e.g. "File > Export", or "Piano Roll: Functions" for a menu inside a window. "Tracks: …" is what a right-click opens there. */
  menus: string[];
  /** Logic's own explanation, if there is one. */
  help?: string;
}

/** What the search can find: a command, or something else that goes by several names. */
export interface Findable {
  name: string;
  also?: string[];
  menus?: string[];
  keys?: string[];
  help?: string;
}

const NOTE = /\/\*([\s\S]*?)\*\/\s*((?:"(?:[^"\\]|\\.)*"\s*=\s*"(?:[^"\\]|\\.)*"\s*;\s*)+)/g;
const PAIR = /"(?:[^"\\]|\\.)*"\s*=\s*"((?:[^"\\]|\\.)*)"/g;
/** Each line of a note is one use of the text: "Key Command (Tracks)", "Menu Item (File > Export)". Some are written in other ways. */
const USE = /^(?:(key comman)d?|(menu item)|(context menu item))\s*\(([^)]+)/i;
const IN_OTHER_WORDS: [RegExp, string][] = [[/^edit menu$/i, 'Menu Item (Edit)'], [/^key command for (stem splitter preset)$/i, 'Key Command ($1)']];
const used = (line: string) => USE.exec(IN_OTHER_WORDS.reduce((said, [other, usual]) => said.replace(other, usual), line.trim()));
/** In the place of a menu's name, so that no search takes it for a word. */
export const RIGHT_CLICK = '…';
/** What a right-click on a sound in the Browser offers. Its names are in no note of the table, only in the explanations. */
export const ON_A_SOUND = `Browser: ${RIGHT_CLICK}`;
/** Parts of Logic that nobody meets any more. */
const GONE = /legacy|garageband/i;

/** Reads Logic's table of English texts (Localizable.strings) and its explanations (QuickHelp.plist). */
export function readCommands(strings: string, quickHelp = ''): Command[] {
  const found = new Map<string, Command>();
  for (const [, note = '', pairs = ''] of strings.matchAll(NOTE)) {
    const uses = note.split('\n').map(used).filter((use) => use !== null && !GONE.test(use[4]!));
    if (!uses.length) continue;
    for (const [, text = ''] of pairs.matchAll(PAIR)) {
      const name = text.replace(/\\[nt]/g, ' ').replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim();
      if (!/[a-z]/i.test(name) || name.includes('%')) continue; // "%@" is filled in while Logic runs
      const command = found.get(name) ?? { name, keys: [], menus: [] };
      found.set(name, command);
      for (const [, key, , context, noted = ''] of uses as RegExpExecArray[]) {
        const place = noted.replace(/^[^:>]*!\s*/, '') + (context ? `: ${RIGHT_CLICK}` : ''); // "always disabled! Record > …" is a word to the translator
        const places = key ? command.keys : command.menus;
        if (!places.includes(place)) places.push(place);
      }
    }
  }
  const help = readHelp(quickHelp);
  for (const { code, title } of [...help.values()].flat()) {
    if (!/^TCB_\d+_Context/.test(code)) continue;
    for (const name of title.split(' / ')) { // "Add to Favorites / Remove from Favorites"
      if (!found.has(name)) {
        found.set(name, { name, keys: [], menus: [] });
        help.set(plain(name), help.get(plain(title))!);
      }
      found.get(name)!.menus.push(ON_A_SOUND);
    }
  }
  for (const command of found.values()) command.help = explain(command, help);
  return [...found.values()];
}

interface Help { code: string; title: string; text: string }
const HELP = /<key>([^<]+)<\/key>\s*<dict>(?:(?!<\/dict>)[\s\S])*?<key>_LOCALIZABLE_<\/key>\s*<dict>([\s\S]*?)<\/dict>/g;

/** Logic's explanations by title. The same title can stand for different things, told apart by the letters of its code. */
function readHelp(plist: string): Map<string, Help[]> {
  const help = new Map<string, Help[]>();
  for (const [, code = '', entry = ''] of plist.matchAll(HELP)) {
    const title = part(entry, 'Title'), text = part(entry, 'Text');
    if (!title || !text || !/^[A-Z]/.test(code)) continue; // codes in digits belong to plug-ins
    const same = help.get(plain(title)) ?? [];
    same.push({ code, title, text });
    help.set(plain(title), same);
  }
  return help;
}

/** Only an explanation that belongs to this command; the wrong one would be worse than none. */
function explain({ name, keys, menus }: Command, help: Map<string, Help[]>): string | undefined {
  const same = help.get(plain(name)) ?? [];
  const coded = (start: string) => same.find(({ code }) => code.startsWith(start))?.text;
  const own = (keys.length ? coded('KCE') : undefined) ?? coded('GM') ?? (menus[0] === ON_A_SOUND ? coded('TCB') : undefined);
  if (own || !menus.some((menu) => menu.includes(':'))) return own;
  const texts = new Set(same.filter(({ code }) => !/^(CSS|CAS|SET|PFS)/.test(code)).map(({ text }) => text)); // those are settings
  return texts.size === 1 ? [...texts][0] : undefined;
}

function part(entry: string, key: string): string | undefined {
  const text = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(entry)?.[1];
  return text?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

/**
 * What musicians say, and what Logic calls it. Both are tried. Add a pair when
 * a search goes wrong; keep to words, not to whole wishes.
 */
const SAME: [said: string, logic: string][] = [
  // doing
  ['add', 'create'], ['add', 'new'], ['make', 'create'], ['insert', 'create'], ['put', 'create'], ['change', 'create change'], ['switch', 'create change'],
  ['glue', 'join'], ['merge', 'join'], ['combine', 'join'], ['chop', 'split'], ['slice', 'split'], ['cut', 'split'], ['separate', 'split'],
  ['duplicate', 'repeat'], ['duplicate', 'duplicate settings'], ['copy', 'repeat'], ['times', 'multiple times'], ['move', 'nudge position'],
  ['open', 'show'], ['close', 'hide'], ['remove', 'delete'], ['get rid', 'delete'], ['erase', 'delete'], ['throw away', 'delete'],
  ['unmute', 'mute off'], ['unsolo', 'clear solo'], ['solos', 'clear solo'], ['take back', 'undo'], ['last thing', 'undo'],
  ['hidden', 'unhide'], ['lock', 'protect'], ['legato', 'note end to following notes'], ['connect notes', 'note end to following notes'], ['no gaps', 'note end to following notes'], ['without gaps', 'note end to following notes'],
  ['cut out', 'delete section between locators'], ['cut out', 'cut section between locators'], ['set tempo', 'create tempo change'], ['copy section', 'copy section between locators'],
  ['render', 'bounce'], ['mix down', 'bounce'], ['mixdown', 'bounce project'], ['mp3', 'bounce project'], ['highlight', 'select'], ['bring in', 'import'], ['load', 'import'],
  // things
  ['stems', 'all tracks as audio files'], ['multitracks', 'all tracks as audio files'], ['wav', 'audio file'], ['backing track', 'import audio file'], ['downloaded', 'import audio file'], ['film', 'movie'], ['video', 'movie'], ['song', 'project'], ['song', 'main output'],
  ['clip', 'region'], ['part', 'region'], ['parts', 'regions'], ['recording', 'audio region'], ['group', 'create track stack'], ['bus', 'create summing stack'],
  ['comp', 'take folder'], ['takes', 'take folder'], ['lyrics', 'note pad'], ['sheet music', 'score'], ['notation', 'score'], ['shortcuts', 'key commands'],
  ['folder', 'folder stack'], ['pieces', 'regions'], ['each track', 'all tracks as audio files'], ['send to someone', 'bounce project'],
  ['next section', 'next marker'], ['previous section', 'previous marker'], ['verse', 'section'], ['chorus', 'section'], ['bad bit', 'section between locators'], ['another try', 'take folder'], ['spotify', 'mastering'], ['loud', 'mastering'],
  ['metronome', 'metronome click'], ['midi', 'midi file'], ['tuning', 'flex pitch'], ['tune', 'flex pitch'], ['autotune', 'flex pitch'], ['notes', 'events'],
  ['loop', 'cycle'], ['drummer', 'drummer si'], ['bass player', 'bass player si'], ['color', 'assign color'], ['colour', 'assign color'], ['picture', 'icon'],
  ['mic', 'input monitoring'], ['headphones', 'low latency'], ['latency', 'low latency'], ['hearing late', 'low latency'], ['computer keys', 'musical typing'], ['crackles', 'track freeze'], ['cpu', 'track freeze'],
  ['humanize', 'transform'], ['same velocity', 'open transform'], ['fixed velocity', 'open transform'], ['equally strong', 'open transform'], ['equally loud', 'open transform'], ['practise', 'cycle mode'], ['practice', 'cycle mode'], ['this bit', 'section between locators'], ['wrong note', 'piano roll'], ['drums', 'drummer'],
  // how much, where, when
  ['bpm', 'tempo'], ['how fast', 'tap tempo'], ['twice', 'repeat section'], ['speed', 'tempo'], ['slower', 'tempo'], ['faster', 'tempo'], ['slow down', 'create tempo change'], ['speed up', 'create tempo change'],
  ['time', 'time signature'], ['meter', 'time signature'], ['key', 'key signature'], ['louder', 'gain +1 db'], ['harder', 'gain +1 db'], ['quieter', 'gain -1 db'], ['level', 'gain'],
  ['notes up', 'transpose +1 semitone'], ['up two notes', 'transpose +1 semitone'], ['notes down', 'transpose -1 semitone'], ['down two notes', 'transpose -1 semitone'], ['octave up', 'transpose +12 semitone'], ['up octave', 'transpose +12 semitone'], ['octave down', 'transpose -12 semitone'], ['down octave', 'transpose -12 semitone'],
  ['timing', 'quantize'], ['robotic', 'quantize off'], ['robotic', 'dequantize'], ['out tune', 'flex pitch'], ['milliseconds', 'ms'],
  ['laid back', 'nudge position right ms'], ['behind beat', 'nudge position right ms'], ['delay track', 'nudge position right'], ['tighten', 'quantize'], ['snap', 'quantize'], ['backwards', 'reverse'], ['everything', 'all'],
  ['later', 'right'], ['earlier', 'left'], ['after', 'following'], ['before', 'previous'], ['empty bars', 'silence between locators'], ['space', 'silence between locators'],
  ['section', 'section between locators'], ['to bar', 'to position'], ['jump', 'go'],
];
/** Said by everyone and meaning little. The second list may still be part of a pair above. */
const EMPTY = new Set('a an and are be by can could do does few i is it its just less let like me more my of one oops please should so some that the them then there those us want we why would you your'.split(' '));
const VAGUE = new Set('again at away back be change down for from get here how in into make off on out put set switch these this to turn two up what whole with'.split(' ').map(stem));
/** Windows that most people rarely open. Their commands come later, unless the window is named. */
const RARE = /score|environment|control surface|step |sampler|sysex|midi monitor|movie|hyper|drum machine|live loops|cell editor|audio file editor|project audio|mapped|beat editor|transform|event list|marker:/i;
/** Whoever wants one of these says so. And "all automation on this track" must not find the one for all tracks. */
const HARSH = /^(?:delete|remove|clear|reset|revert|replace|disable|close|quit)\b/i;

/** Below this, no answer is better than a wrong one. */
const ENOUGH = 0.3;

/** `whole`: every word of its name was said, and not only guessed. `unmet`: what was said, and isn't in it. */
export interface Found<T> { thing: T; score: number; whole: boolean; unmet: string[] }

/** The words of a wish that say what it is about, as they were said. */
export const telling = (wish: string) => plain(wish).split(' ').filter((word) => word && !EMPTY.has(word) && !VAGUE.has(stem(word)));

/** Finds the best fits for plain words, best first; of two that fit as well, the one that was given first. A score is 1 at most. */
export class Finder<T extends Findable> {
  private readonly pages: Page<T>[];
  private readonly seen = new Map<string, number>();
  /** The pages each word is on. The others needn't be looked at. */
  private readonly on = new Map<string, Page<T>[]>();

  constructor(private readonly things: T[]) {
    this.pages = things.flatMap((thing) => {
      const { menus = [], keys = [], help = '' } = thing;
      // "File > Export" and "All Tracks as Audio Files…" only make sense together.
      const names = [...menus.map((menu) => inMenu(thing.name, menu)), ...(keys.length || !menus.length ? [thing.name] : []), ...thing.also ?? []];
      const around = { places: [...keys, ...menus], menus: new Set(words(menus.join(' '))), help: new Set(words(help)) };
      return [...new Set(names)].map((name) => ({ thing, name: choices(name), harsh: HARSH.test(name.trim()), ...around }));
    });
    for (const page of this.pages) {
      const named = new Set(page.name.flat());
      for (const word of named) this.seen.set(word, (this.seen.get(word) ?? 0) + 1);
      for (const word of new Set([...named, ...page.menus, ...page.help])) this.on.set(word, [...this.on.get(word) ?? [], page]);
    }
  }

  find(wish: string, count = 5): Found<T>[] {
    const found = this.search(wish, 1).slice(0, count);
    if (found[0] && !found[0].unmet.length) return found;
    // A whole sentence has words in it that no command knows. If they were in the way, they count for little: a few more, as hints.
    const hints = this.search(wish, 0.15).filter(({ thing }) => !found.some((one) => one.thing === thing)).slice(0, 3);
    return [...found, ...hints].slice(0, count);
  }

  private search(wish: string, strange: number): Found<T>[] {
    const none: Found<T>['unmet'] = [];
    const best = new Map(this.things.map((thing) => [thing, { thing, score: ENOUGH, whole: false, unmet: none }])), justThis = /\b(?:this|these|selected)\b/i.test(wish);
    for (const [i, said] of wordings(wish).entries()) {
      for (const page of new Set(said.flatMap((word) => this.on.get(word) ?? []))) {
        const score = this.score(said, page, strange) * (i ? 0.97 : 1) * (justThis && page.harsh && /\ball\b(?!.*select)/i.test(page.thing.name) ? 0.7 : 1);
        if (score > best.get(page.thing)!.score) best.set(page.thing, { thing: page.thing, score, unmet: this.unmet(wish, said, page), whole: i === 0 && page.name.every((either) => either.some((one) => VAGUE.has(one) || said.includes(one))) });
      }
    }
    const all = [...best.values()].filter(({ score }) => score > ENOUGH).sort((a, b) => b.score - a.score);
    return all.filter(({ score }) => score > all[0]!.score / 2);
  }

  /** The words of the wish, as they were said, that are neither in the command nor were replaced by Logic's. */
  private unmet(wish: string, said: string[], { name, menus, help }: Page<T>): string[] {
    const without = said.filter((word) => !VAGUE.has(word) && !name.some((either) => either.includes(word)) && !menus.has(word) && !help.has(word));
    return plain(wish).split(' ').filter((word) => without.includes(stem(word)));
  }

  /** How much of the wish is in the command, and how much of the command's name was wished for. */
  private score(wish: string[], { name, menus, help, places, harsh }: Page<T>, strange: number): number {
    let asked = 0, met = 0, named = 0, meant = 0;
    for (const word of wish) {
      const weight = this.weight(word) * (this.seen.has(word) || menus.has(word) || help.has(word) ? 1 : strange);
      asked += weight;
      met += weight * (name.some((either) => either.includes(word)) ? 1 : menus.has(word) ? 0.7 : help.has(word) ? 0.5 : 0);
    }
    if (!met) return 0;
    for (const either of name) {
      const word = either.find((one) => wish.includes(one));
      const weight = this.weight(word ?? either[0]!);
      named += weight;
      if (word) meant += weight;
    }
    const rare = places.length > 0 && places.every((place) => RARE.test(place) && !words(place).some((word) => wish.includes(word)));
    const unasked = harsh && !name[0]!.some((word) => wish.includes(word));
    return met / asked * (0.5 + 0.5 * meant / named) * (rare ? 0.75 : 1) * (unasked ? 0.6 : 1);
  }

  /** Rare words say more. A number is mostly about how, not what. */
  private weight(word: string): number {
    const weight = Math.log(2 + this.pages.length / (1 + (this.seen.get(word) ?? 0)));
    return VAGUE.has(word) || /^\d+$/.test(word) ? weight / 4 : weight;
  }
}

/**
 * The same for commands that do the same: "All Tracks as Audio Files…" in File > Export, and the key command "Export All
 * Tracks as Audio Files…". With Live Loops in view, "Regions" is called "Regions/Cells". Every other word counts, and their
 * order too: "Fade-In" is the opposite of "Fade-Out", and "Name Track by Region Name" that of "Name Regions by Track Name".
 */
export function meaning({ name, menus: [menu = ''] = [] }: Findable): string {
  const said = `${menu === 'Settings' ? 'settings' : ''} ${inMenu(name, menu)}`.replace(/\/(?:cells?|scenes?)\b/gi, '').replace(/#/g, ' sharp').replace(/\bopen in\b/i, 'open');
  const words = plain(said).split(/ |(?<=[a-z])-/).filter((word) => !/^(?:|a|an|the|set|toggle)$/.test(word)).map((word) => word.replace(/(?<=\w{3})s$/, ''));
  return [...new Set(words)].join(' '); // "New Track > New Track With Duplicate Settings"
}

/** A command with the name of its submenu. */
function inMenu(name: string, menu: string): string {
  return `${/> ([^>]+)$/.exec(menu)?.[1] ?? ''} ${name}`.trim();
}

/** One name of a thing, word by word; "Regions/Events" is either of the two. */
interface Page<T> { thing: T; name: string[][]; harsh: boolean; places: string[]; menus: Set<string>; help: Set<string> }

/** The wish as it was said, then with Logic's words for some or all of the musicians'. */
function wordings(wish: string): string[][] {
  const texts = [plain(wish).split(' ').filter((word) => !EMPTY.has(word)).join(' ')];
  for (const [said, logic] of SAME) {
    const place = new RegExp(`(^| )${said}(?= |$)`);
    // No more than this in all, or a long wish would take seconds.
    for (const text of [...texts]) if (texts.length < 64 && place.test(text)) texts.push(text.replace(place, `$1${logic}`));
  }
  return texts.map(words).filter((list) => list.length > 0);
}

function plain(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9/+-]+/g, ' ').trim();
}

/** "Split Regions/Events" is [[split], [region, event]]. Fractions and signs stay whole. */
function choices(text: string): string[][] {
  return plain(text).split(/ |(?<=[a-z])-/).map((word) => (/\d/.test(word) ? [word] : word.split('/')).filter((one) => one && !EMPTY.has(one)))
    .filter((either) => either.length > 0 && !either.includes('off') && !either.includes('toggle')).map((either) => either.map(stem));
}

function words(text: string): string[] {
  const all = [...new Set(choices(text).flat())];
  const telling = all.filter((word) => !VAGUE.has(word));
  return telling.length ? telling : all;
}

/** "Splitting", "splits" and "split" are one word. */
function stem(word: string): string {
  return word.length < 4 || /\d/.test(word) ? word : word.replace(/(?:ing|ed|es|s|e)$/, '').replace(/([bdgmnpt])\1$/, '$1');
}
