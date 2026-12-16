import { Finder, meaning } from '../commands.js';
import type { Findable } from '../commands.js';
import { ELSEWHERE, TOOLS } from '../elsewhere.js';
import type { Texts } from '../mac/texts.js';
import type { Tool } from '../server.js';

const NOT_SEEN = "Nothing was pressed. The names come from Logic's own files; whether one can be chosen at this moment, only Logic's menus show.";
const NO_MENU = 'Where only a key command is named, we know no menu that has it. The person can look up or set its key in Logic Pro > Key Commands > Edit Assignments.';

/** `read` is asked once, at the first search. `has` tells which of our own tools this server offers. */
export function findTool(read: () => Texts, has: (tool: string) => boolean): Tool {
  let ready: { finder: Finder<Findable>; source: string } | undefined;
  const open = () => {
    const { version, commands } = read();
    const ours = Object.entries(TOOLS).filter(([name]) => has(name)).map(([name, also]) => ({ name, also, help: 'A tool of this server: call it directly.' }));
    const source = `the ${commands.length} commands of Logic Pro${version ? ` ${version}` : ''}`;
    return { finder: new Finder<Findable>([...ours, ...ELSEWHERE, ...commands]), source };
  };
  return {
    name: 'logic_find',
    description: 'How is this done in Logic? Say in plain words what you want, such as "export stems" or "loop this region", and get the '
      + "commands that fit, by Logic's own names: in which menu they are, or that they are key commands, and what they do. "
      + 'It also says when one of the other tools here does it. It only looks things up: nothing happens in Logic.',
    effect: 'reads',
    args: {
      for: { type: 'string', minLength: 2, maxLength: 200, description: 'What you want to do, in a few words. One thing at a time' },
      count: { type: 'integer', minimum: 1, maximum: 20, description: 'How many answers, 5 if left out' },
    },
    required: ['for'],
    run({ for: wish, count = 5 }: { for: string; count?: number }) {
      const { finder, source } = ready ??= open();
      const groups = new Map<string, Findable[]>();
      for (const { thing } of finder.find(wish, count * 3)) {
        const same = groups.get(meaning(thing));
        if (same) same.push(thing);
        else if (groups.size < count) groups.set(meaning(thing), [thing]);
      }
      if (!groups.size) {
        return `Nothing fits among ${source}. Try it shorter, or in Logic's words: region, track, marker, bounce, automation, quantize.`;
      }
      const found = [...groups.values()].map((same) => same.sort((a, b) => a.name.length - b.name.length));
      const keysOnly = found.some((same) => same.some(({ keys }) => keys?.length) && !same.some(({ menus }) => menus?.length));
      return [
        `From ${source}:`, ...found.map((same, i) => `${i + 1}. ${same.map(line).join('\n   or: ')}${explained(same)}`),
        NOT_SEEN, ...keysOnly ? [NO_MENU] : [],
      ].join('\n');
    },
  };
}

function line({ name, menus = [], keys = [] }: Findable): string {
  const where = [...menus.length ? [`menu ${menus.join(', or ')}`] : [], ...keys.length ? [`key command (${keys.join(', ')})`] : []];
  return where.length ? `${name} - ${where.join('; ')}` : name;
}

function explained(same: Findable[]): string {
  const help = same.find((one) => one.help)?.help;
  return help ? `\n   ${help}` : '';
}
