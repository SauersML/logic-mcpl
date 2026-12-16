/** Which of Apple's sound packs brings which sound. From Logic's own list of its content, which is only read. */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Pack, Sound } from '../sounds.js';

const LIST = join(homedir(), 'Music/Audio Music Apps/Databases/ContentDatabaseV02.db/index.db');

/** 65537 is an instrument's patch [measured]. */
const QUERY = 'select i.ZFILEPATH path, p.ZDISPLAYNAME name, p.ZDOWNLOADSIZE bytes from ZITEM i '
  + 'join Z_3PACKAGES j on j.Z_3ITEMS1 = i.Z_PK join ZPACKAGE p on p.Z_PK = j.Z_4PACKAGES where i.ZFILETYPE = 65537';

/** "immutable": nothing is locked, and no file is made beside it, even while Logic has it open. */
const ask = (list: string) => execFileSync('/usr/bin/sqlite3', ['-readonly', '-json', `file:${encodeURI(list)}?immutable=1`, QUERY], { encoding: 'utf8', timeout: 10_000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });

/** The sounds, and with those that are missing the packs that bring them, the smallest first. Without Logic's list they stay as they are. */
export function withPacks(sounds: Sound[], list = LIST, read = ask): Sound[] {
  const packs = new Map<string, Pack[]>();
  try {
    if (!existsSync(list)) return sounds;
    for (const { path, name, bytes } of JSON.parse(read(list) || '[]') as { path: string; name: string; bytes: number }[]) {
      const sound = path.replace(/^.*?Patches\/Instrument\//, '').replace(/\.patch$/, '').replace(/(^|\/)z_/g, '$1');
      packs.set(sound, [...packs.get(sound) ?? [], { name, bytes }]);
    }
  } catch {
    return sounds; // another version of Logic may keep it differently
  }
  for (const some of packs.values()) some.sort((a, b) => a.bytes - b.bytes);
  return sounds.map((sound) => {
    const bring = sound.here || sound.instrument ? undefined : packs.get([...sound.place, sound.name].join('/'));
    return bring ? { ...sound, packs: bring } : sound;
  });
}
