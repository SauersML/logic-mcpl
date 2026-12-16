import { Finder, meaning } from '../commands.js';
import type { Findable } from '../commands.js';
import { elsewhere, TOOLS } from '../elsewhere.js';
import type { Texts } from '../mac/texts.js';
import type { Server, Tool } from '../server.js';

const NOT_SEEN = "Nothing was pressed. The names come from Logic's own files; whether one can be chosen at this moment, only Logic's menus show.";
const NO_MENU = 'Where only a key command is named, we know no menu that has it. The person can look up or set its key in Logic Pro > Key Commands > Edit Assignments.';

/** `read` is asked once, at the first search. The server tells which of our own tools it offers, and whether an edit is under way. */
export function findTool(read: () => Texts, server: Pick<Server, 'has' | 'isEditing'>): Tool {
  /** `aside`: what is no command. If it fits about as well, it comes first, so that nobody goes around our own tools. */
  let ready: { finder: Finder<Findable>; aside: Set<Findable>; source: string; translated: string[] } | undefined;
  const open = () => {
    const { version, language, commands } = read();
    const ours = Object.entries(TOOLS).filter(([name]) => server.has(name)).map(([name, also]) => ({ name, also, help: 'A tool of this server: call it directly.' }));
    const source = `the ${commands.length} commands of Logic Pro${version ? ` ${version}` : ''}`;
    const aside: Findable[] = [...ours, ...elsewhere((tool) => server.has(tool))];
    return { finder: new Finder<Findable>([...aside, ...commands]), aside: new Set(aside), source, translated: translated(language) };
  };
  return {
    name: 'logic_find',
    description: 'What is it called in Logic? Say one thing to do, such as "export stems" or "loop this region", and get the '
      + "single commands that fit, by Logic's own names: in which menu they are, or that they are key commands, and what they do. "
      + 'It knows no ways to a goal that take several steps, and no settings inside plug-ins. If nothing fits, name the thing itself: "take", "tempo", "latency". '
      + 'It also says when one of the other tools here does it. It only looks things up: nothing happens in Logic.',
    effect: 'reads',
    args: {
      for: { type: 'string', minLength: 2, maxLength: 200, description: 'What you want to do, in a few words. One thing at a time' },
      count: { type: 'integer', minimum: 1, maximum: 8, description: 'How many answers, 5 if left out' },
    },
    required: ['for'],
    run({ for: wish, count = 5 }: { for: string; count?: number }) {
      if (server.isEditing) throw new Error('An edit is under way in Logic, and a search could make its notes late. Nothing was looked up. Ask again when it is done.');
      const { finder, aside, source, translated } = ready ??= open();
      const groups = new Map<string, Findable[]>();
      // A hint in the wrong direction is worse than none, above all to a tool that records.
      const hits = finder.find(wish, count * 3).filter(({ thing, score, whole }) => whole || score > 0.5 || !aside.has(thing));
      const close = hits.filter(({ thing, score, whole }) => aside.has(thing) && whole && score > hits[0]!.score * 0.8);
      const ranked = [...close, ...hits.filter((hit) => !close.includes(hit))], missing = [...new Set(ranked[0]?.unmet)];
      for (const { thing } of ranked) {
        const same = groups.get(meaning(thing));
        if (same) same.push(thing);
        else if (groups.size < count) groups.set(meaning(thing), [thing]);
      }
      if (!groups.size) {
        return `Nothing fits among ${source}. Name the thing and what to do with it, as Logic would: "split region", "flatten take folder", "low latency", "freeze track", "import audio".`;
      }
      const found = [...groups.values()].map((same) => same.sort((a, b) => a.name.length - b.name.length));
      const keysOnly = found.some((same) => same.some(({ keys }) => keys?.length) && !same.some(({ menus }) => menus?.length));
      return [
        `From ${source}:`, ...missing.length ? [`Only part of it fits: the first one says nothing about "${missing.join('", "')}".`] : [], ...found.map((same, i) => `${i + 1}. ${same.map(line).join('\n   or: ')}${explained(same)}`),
        NOT_SEEN, ...translated, ...keysOnly ? [NO_MENU] : [],
      ].join('\n');
    },
  };
}

function translated(language: string | undefined): string[] {
  if (language === 'en') return [];
  if (!language) return ['These are the English names. If Logic runs in another language, its menus show them translated.'];
  return [`These are the English names. By this Mac's settings Logic runs in ${new Intl.DisplayNames('en', { type: 'language' }).of(language)}, so its menus show them translated.`];
}

function line({ name, menus = [], keys = [] }: Findable): string {
  const where = [...menus.length ? [`menu ${menus.map(inWindow).join(', or ')}`] : [], ...keys.length ? [`key command (${keys.join(', ')})`] : []];
  return where.length ? `${name} - ${where.join('; ')}` : name;
}

/** "Piano Roll: Functions" is no menu at the top of the screen, but one inside that part of the window. */
function inWindow(menu: string): string {
  const [, part, path] = /^([^:>]+): (.+)$/.exec(menu) ?? [];
  return path ? `${path} (inside ${part === 'Tracks' ? 'the Tracks area' : `the ${part}`})` : menu;
}

function explained(same: Findable[]): string {
  const help = same.find((one) => one.help)?.help;
  return help ? `\n   ${help}` : '';
}
