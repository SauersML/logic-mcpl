import { AREAS, areasOf, BESIDE } from '../areas.js';
import { Finder, meaning, ON_A_SOUND, RIGHT_CLICK, telling } from '../commands.js';
import type { Command, Findable, Found } from '../commands.js';
import { elsewhere, NOTES, TOOLS } from '../elsewhere.js';
import type { Texts } from '../mac/texts.js';
import type { Server, Tool } from '../server.js';
import { findSounds, nearestTo } from '../sounds.js';
import type { Hit, Sound } from '../sounds.js';
import { quoted } from '../view.js';

const NOT_SEEN = "The names come from Logic's own files; whether one can be chosen at this moment, only Logic's menus show.";
/** Said once for all of them, or whoever asks goes on searching for one that can be called. */
const NOBODY_PRESSES = 'Nothing was pressed, and no tool here can press a command of Logic yet: if none of our own is named above, tell the person where it is.';
const NO_MENU = 'Where only a key command is named, we know no menu that has it. The person can look up or set its key in Logic Pro > Key Commands > Edit Assignments.';

/** Commands and sounds are each read once, at the first search in them. The server tells which of our own tools it offers, and whether an edit is under way. `windows`: whether plug-in windows may open, which a setting needs. */
export function findTool(read: () => Texts, server: Pick<Server, 'has' | 'isEditing'>, readSounds: () => Sound[] = () => [], windows = true): Tool {
  let sounds: Sound[] | undefined;
  /** `aside`: what is no command. If it fits about as well, it comes first, so that nobody goes around our own tools. */
  let ready: { finder: Finder<Findable>; aside: Set<Findable>; commands: Command[]; source: string; translated: string[] } | undefined;
  const end = () => [server.has('logic_do') ? 'Nothing was pressed. What is in a menu of the menu bar, logic_do can press.' : NOBODY_PRESSES, NOT_SEEN];
  const open = () => {
    const { version, language, commands } = read();
    const ours = Object.entries(TOOLS).filter(([name]) => server.has(name)).map(([name, also]) => ({ name, also, help: 'A tool of this server: call it directly.' }));
    const source = `the ${commands.length} commands of Logic Pro${version ? ` ${version}` : ''}`;
    const aside: Findable[] = [...ours, ...elsewhere((tool) => server.has(tool), windows)];
    return { finder: new Finder<Findable>([...aside, ...commands]), aside: new Set(aside), commands, source, translated: translated(language) };
  };
  return {
    name: 'logic_find',
    description: "Look up what a sound or a command is called in Logic. Nothing happens there. "
      + 'The sound of a software instrument: among: "sounds", and in "for" one or two words, "warm pad". A whole sentence misleads the search. '
      + 'A command: best choose the area it belongs to, and read all that is in it. Not there? Try the next area. '
      + 'Or say in "for" what it is called, or nearly ("flatten take folder"): you get its menu, or that it is a key command, and what it does. '
      + 'Both also say when another tool here does it.',
    effect: 'reads',
    args: {
      area: { enum: AREAS, description: 'All commands of this area, by name only. A command can be in several. Settings inside plug-ins are in none' },
      for: { type: 'string', minLength: 2, maxLength: 200, description: "A command's name, or nearly. With an area: these come first" },
      among: { enum: ['commands', 'sounds'], description: 'commands if left out' },
      count: { type: 'integer', minimum: 1, maximum: 8, description: 'How many answers to "for", 5 if left out' },
    },
    run({ area, for: wish, among, count = 5 }: { area?: string; for?: string; among?: 'commands' | 'sounds'; count?: number }) {
      if (server.isEditing) throw new Error('An edit is under way in Logic, and a search could make its notes late. Nothing was looked up. Ask again when it is done.');
      if (among === 'sounds') {
        if (!wish) throw new Error('For sounds, say with "for" what it should sound like, such as "warm electric piano".');
        return soundsFor(sounds ??= readSounds(), wish, count, server.has('logic_sound'), windows);
      }
      const { finder, aside, commands, source, translated } = ready ??= open();
      if (area) return shelf(area, commands, [...aside], source, [...end(), ...translated], wish ? finder.find(wish, 40) : []);
      if (!wish) throw new Error('Choose an area, or say with "for" what the command is called, or nearly.');
      const groups = new Map<string, Findable[]>();
      // A hint in the wrong direction is worse than none, above all to a tool that records.
      const hits = finder.find(wish, count * 3).filter(({ thing, score, whole }) => whole || score > 0.5 || !aside.has(thing));
      const close = hits.filter(({ thing, score, whole }) => aside.has(thing) && whole && score > hits[0]!.score * 0.8);
      const exact = hits.filter((hit) => !close.includes(hit) && plain(hit.thing.name) === plain(wish));
      const ranked = [...new Set([...close, ...exact, ...hits])], missing = [...new Set(ranked[0]?.unmet)];
      const met = telling(wish).filter((word) => !missing.includes(word)); // if only "all" or "new" fits, nothing does
      if (met.length || !missing.length) for (const { thing } of ranked) {
        const same = groups.get(meaning(thing));
        if (same) same.push(thing);
        else if (groups.size < count) groups.set(meaning(thing), [thing]);
      }
      if (!groups.size) {
        return `Nothing fits among ${source}. That doesn't mean that Logic can't do it: choose the area it belongs to, and read its commands.`;
      }
      const found = [...groups.values()].map((same) => same.sort((a, b) => a.name.length - b.name.length));
      const keysOnly = found.some((same) => same.some(({ keys }) => keys?.length) && !same.some(({ menus }) => menus?.length));
      return [
        `From ${source}:`, ...sure(wish, ranked) ? [] : [`Not sure. Rather read the area ${nearest(wish, ranked).map((name) => `"${name}"`).join(' or ')}.`], ...missing.length ? [`Only part of it fits: the first one says nothing about "${missing.join('", "')}". Logic may have nothing for that.`] : [], ...found.map((same, i) => `${i + 1}. ${same.map(line).join('\n   or: ')}${explained(same)}`),
        ...end(), ...translated, ...keysOnly ? [NO_MENU] : [],
      ].join('\n');
    },
  };
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9+-]+/g, ' ').trim();

/** Either all of its name was said and nothing else, or just this stands in the names of one or two and no more: "tuner". */
function sure(wish: string, [first, ...others]: Found<Findable>[]): boolean {
  if (plain(first!.thing.name) === plain(wish)) return true;
  // The search passes over these small words, but in "zoom in" it is half of what was asked.
  const way = / (?:in|out|up|down)$/.exec(plain(wish))?.[0];
  if (way && !new RegExp(`[ -]${way.trim()}\\b`).test(plain(first!.thing.name))) return false;
  if (first!.whole && !first!.unmet.length) return true;
  const says = ({ thing }: Found<Findable>) => plain(thing.name).includes(plain(wish));
  return says(first!) && new Set(others.filter(says).map(({ thing }) => meaning(thing)).filter((one) => one !== meaning(first!.thing))).size < 2;
}

/** In the names of areas, but they say nothing about where a wish belongs. */
const COMMON = /^(?:make|copy|play|stop|place|move|open|show|save|time|with|other|names?|look|rest)$/;

/** The two or three areas where the wish belongs most likely: by their names, and by what was found. */
function nearest(wish: string, found: Found<Findable>[]): string[] {
  const said = wish.toLowerCase(), points = new Map<string, number>();
  const add = (area: string, more: number) => points.set(area, (points.get(area) ?? 0) + more);
  for (const area of AREAS) if (area.toLowerCase().match(/[a-z]{4,}/g)?.some((word) => !COMMON.test(word) && said.includes(word.replace(/s$/, '')))) add(area, 1);
  for (const { thing, score } of found.slice(0, 6)) {
    const areas = 'keys' in thing ? areasOf(thing as Command) : AREAS.filter((area) => BESIDE[area]?.includes(thing.name));
    for (const area of areas) add(area, score / areas.length);
  }
  return [...points].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([area]) => area);
}

/** All names of an area, by the menu they are in; at the end those that are in none. */
function shelf(area: string, all: Command[], aside: Findable[], source: string, end: string[], hits: Found<Findable>[]): string {
  const here = all.filter((command) => areasOf(command).includes(area)), beside = aside.filter(({ name }) => BESIDE[area]?.includes(name));
  const others = here.filter(({ menus }) => !menus.length), menus = new Map<string, Command[]>();
  for (const command of here) {
    // Where the person is anyway, if it is there too, and not in a window that has to be opened first.
    const menu = command.menus.find((one) => !/^[^:>]+: /.test(one) || one.startsWith('Tracks: ')) ?? command.menus[0];
    if (menu) menus.set(menu, [...menus.get(menu) ?? [], command]);
  }
  const first = hits.map(({ thing }) => thing).filter((thing) => here.includes(thing as Command)).slice(0, 3);
  return [
    `${area}: ${here.length} of ${source}.`,
    ...beside.length ? ['No commands, but they belong here:', ...beside.map((one) => `${one.name}${explained([one])}`)] : [],
    ...first.length ? ['Nearest to what you said:', ...first.map((one) => `${line(one)}${explained([one])}`)] : [],
    ...menus.size ? ['In menus:', ...[...menus].map(([menu, inside]) => `${inWindow(menu)}: ${names(inside)}`)] : [],
    ...others.length ? [`Key commands, in no menu we know: ${names(others)}`] : [],
    'To see what one of them does, ask with "for" and its name.', ...end,
  ].join('\n');
}

/** Each name once. Of "Recall Screenset 1" to "Recall Screenset 90" only one line stays. */
function names(commands: Command[]): string {
  const like = new Map<string, string[]>();
  for (const { name } of commands) {
    const pattern = name.replace(/\d+/g, '#');
    const same = like.get(pattern) ?? [];
    if (!same.includes(name)) same.push(name);
    like.set(pattern, same);
  }
  return [...like.values()].flatMap((same) => (same.length < 4 ? same : [`${same[0]} (and ${same.length - 1} more like it, to ${same.at(-1)})`])).join(' | ');
}

/** `canChoose`: logic_sound is there. It puts an instrument's settings on a track, but no patches, so those come first. `windows`: without them it puts only the instrument there. */
function soundsFor(sounds: Sound[], wish: string, count: number, canChoose: boolean, windows: boolean): string {
  const [here, away] = [sounds.filter((sound) => sound.here), sounds.filter((sound) => !sound.here)];
  const mine = here.filter((sound) => !canChoose || sound.instrument), found = findSounds(mine, wish, count);
  const near = nearestTo(mine, wish, found, count), shown = near?.hits ?? found;
  const named = (hits: Hit[]) => hits.map(({ sound }) => `${path(sound)}${boxed(sound)}`).join('; ');
  const closer = (others: Sound[]) => named(findSounds(others, wish, 3).filter(({ score }) => score > (found[0]?.score ?? 0)));
  const patches = closer(here.filter((sound) => !mine.includes(sound)));
  const missing = near?.away === undefined ? closer(away) : named(findSounds(away, near.away, 3).filter(({ score }, _, [best]) => score > best!.score * 0.6));
  const asked = (word: string) => Number(wish.toLowerCase().includes(word));
  const about = ({ sound, unmet }: Hit) => [
    [sound.plugIns.join(' and '), [...sound.words].sort((a, b) => asked(b) - asked(a)).slice(0, 7).join(', ')].filter(Boolean).join(': '),
    sound.ours ? 'Not from Apple: an agent has made it on this Mac, and you can use it' : '', sound.stack ? 'Brings several tracks, folded into one' : '', unmet.length ? `Not known as "${unmet.join('", "')}"` : '',
  ].filter(Boolean).map((part) => `${part}.`).join(' ');
  return [
    `Of Logic's own sounds for software instruments, ${here.length} have all they need on this Mac, and ${away.length} don't, or don't say.`,
    // What fits better comes first. At the end, after six electric pianos, a newcomer who wanted a real one read it too late, and searched three times more.
    ...missing || patches ? [`What fits ${quoted(wish, 60)} best can't be chosen from here:`] : [],
    ...missing ? [`- As far as we can tell, they need a download first, and that is for the person to decide: ${missing}.`] : [],
    ...patches ? [`- They are patches from Logic's Library, and no tool here can choose one yet: ${patches}.`] : [],
    ...(near || missing || patches) && shown.length ? [near?.says ?? 'Less close, but ready:'] : [],
    ...shown.map((hit, i) => `${i + 1}. ${path(hit.sound)}${about(hit) && `\n   ${about(hit)}`}`),
    ...near?.more && shown.length ? [near.more] : [],
    ...shown.length ? [] : [`${missing || patches ? 'Nothing that is ready fits' : 'Nothing fits among those that are here'}. Try one word for the instrument and one for its character, such as "warm pad".`],
    ...shown.length && canChoose ? [windows ? 'To put one on a track, give its line to logic_sound as "sound".'
      : 'logic_sound puts only the instrument of such a line on a track, with its own first sound. The setting is chosen in the instrument\'s window, and that stays shut here: tell the person its name.'] : [],
    `The words are Logic's own${shown.some(({ sound }) => sound.ours) ? ', except for what an agent has made' : ''}. Nothing was chosen, and nobody has listened.`,
  ].join('\n');
}

/** Which download brings it. Of several packs the smallest is enough. */
const boxed = ({ packs }: Sound) => (packs?.[0] ? ` (in Apple's sound pack ${quoted(packs[0].name, 60)}, ${size(packs[0].bytes)})` : '');
const size = (bytes: number) => (bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

/** As logic_sound takes it. */
const path = ({ place, name }: Sound) => [...place, name].join(' > ');

function translated(language: string | undefined): string[] {
  if (language === 'en') return [];
  if (!language) return ['These are the English names. If Logic runs in another language, its menus show them translated.'];
  return [`These are the English names. By this Mac's settings Logic runs in ${new Intl.DisplayNames('en', { type: 'language' }).of(language)}, so its menus show them translated.`];
}

function line({ name, menus = [], keys = [] }: Findable): string {
  const [clicks, real] = [menus.filter(clicked), menus.filter((menu) => !clicked(menu))];
  const where = [...real.length ? [`menu ${real.map(inWindow).join(', or ')}`] : [], ...clicks.map(inWindow), ...keys.length ? [`key command (${keys.join(', ')})`] : []];
  return (where.length ? `${name} - ${where.join('; ')}` : name) + (CHANGES_FILE.test(`${menus[0]} > ${name}`) ? '. It changes the audio file itself, and so every region that uses it' : '');
}

/** Apple's manual calls these destructive. The rest of that menu only searches, or sets something. */
const CHANGES_FILE = /^Audio File Editor: Functions > (?!search|adjust|function settings)/i;

const clicked = (menu: string) => menu.endsWith(`: ${RIGHT_CLICK}`);

/** "Piano Roll: Functions" is no menu at the top of the screen, but one inside that part of the window. */
function inWindow(menu: string): string {
  const [, part, path] = /^([^:>]+): (.+)$/.exec(menu) ?? [];
  const window = part === 'Tracks' ? 'the Tracks area' : menu === ON_A_SOUND ? 'the Browser, on a sound' : `the ${part}`;
  return clicked(menu) ? `right-click in ${window}` : path ? `${path} (inside ${window})` : menu;
}

function explained(same: Findable[]): string {
  const help = same.find((one) => one.help)?.help ?? NOTES.find(([names]) => same.some(({ name }) => names.test(name)))?.[1];
  return help ? `\n   ${help}` : '';
}
