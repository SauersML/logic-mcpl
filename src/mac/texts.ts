/** Reads the names of Logic's commands from the Logic Pro on this Mac. Logic itself isn't asked, and nothing is kept on disk. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCommands } from '../commands.js';
import type { Command } from '../commands.js';

export interface Texts {
  /** Logic's version, e.g. "13.0.1". */
  version?: string;
  commands: Command[];
}

/** Throws, with a sentence for the agent, if there is no Logic or its files look different. */
export function readTexts(app = '/Applications/Logic Pro.app'): Texts {
  if (!existsSync(app)) throw new Error(`There is no ${app} on this computer, so nobody can look up what Logic's commands are called.`);
  const file = (path: string, encoding: 'utf8' | 'utf16le') => readFileSync(join(app, 'Contents', path), encoding);
  let texts: Texts;
  try {
    texts = {
      version: /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)</.exec(file('version.plist', 'utf8'))?.[1],
      commands: readCommands(
        file('Frameworks/Logic.framework/Versions/A/Resources/en.lproj/Localizable.strings', 'utf16le'),
        file('Resources/en.lproj/QuickHelp.plist', 'utf8'),
      ),
    };
  } catch (error) {
    throw new Error(`The names of Logic's commands can't be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!texts.commands.length) throw new Error(`The names of Logic's commands can't be read: ${app} keeps them in another way than we know`);
  return texts;
}
