/**
 * The tracks this server has made since it started, as long as it can tell
 * which they are. Logic gives many new tracks the same name, so a name proves
 * nothing: each is followed from one list to the next, and let go of as soon
 * as that isn't certain. What was let go of is never deleted by us.
 */
import type { Track } from './logic.js';
import type { Region, UiWire } from './wires.js';

/** What a tool of ours has just done to the list, by the track's number: the new one's now, or the old one's until now. */
export type Did = { added: number } | { removed: number };

export interface Mine {
  number: number;
  name?: string;
  /** What we played onto it, in words. Missing if it is empty. */
  wrote?: string;
  /** What was on it when we had finished. Missing if that couldn't be seen. */
  regions?: Region[];
  /** Why it may not be only ours any more. */
  doubt?: string;
}

export class OurTracks {
  private mine: Mine[] = [];
  private last: Track[] = [];
  private readonly lost: { name?: string; why: string }[] = [];
  private expecting = false;

  /** Told every list that is read. `ours`: all that is different since the last one is our own doing, and `did` is what we did. */
  saw({ tracks, all }: Awaited<ReturnType<UiWire['tracks']>>, ours = false, did?: Did): void {
    if (!all) return;
    const before = this.last;
    this.last = tracks.map(({ number, name }) => ({ number, name }));
    const asItWas = sameTracks(before, tracks);
    const [added, removed] = [did && 'added' in did ? did.added : undefined, did && 'removed' in did ? did.removed : undefined];
    this.mine = this.mine.filter(({ number }) => number !== removed);
    this.mine = this.mine.filter((one) => {
      if (did) one.number = moved(one.number, did);
      else if (!ours && !asItWas) {
        const [now, ...more] = tracks.filter(({ name }) => name === one.name);
        const twins = more.length > 0 || before.filter(({ name }) => name === one.name).length > 1;
        if (!now || twins) return this.letGo(one, now ? 'the tracks have changed since then, and more than one has this name' : 'since then it was renamed or taken away');
        one.number = now.number;
      }
      const track = tracks.find(({ number }) => number === one.number);
      const renamedByUs = ours && !did;
      if (!track || (track.name !== one.name && !renamedByUs)) return this.letGo(one, 'the tracks have changed since then');
      one.name = track.name;
      return true;
    });
    const track = tracks.find(({ number }) => number === added);
    if (track) this.mine.push({ number: track.number, name: track.name, regions: [] });
  }

  /** Another project is in front. */
  forget(): void {
    for (const one of this.mine) this.letGo(one, 'another project was in front since then');
    this.mine = [];
    this.last = [];
  }

  /** The next take is our own, onto this track. What is on it can't be told until `wrote`. */
  taking(number: number): void {
    this.expecting = true;
    const one = this.at(number);
    if (one) one.regions = undefined;
  }

  /** Our take is over, however it went. */
  wrote(number: number, what: string | undefined, regions: Region[] | undefined): void {
    this.expecting = false;
    const one = this.at(number);
    if (one) Object.assign(one, { wrote: what, regions });
  }

  /** Logic records. Unless that is our own take, nobody can tell which tracks it goes to. */
  recording(): void {
    if (!this.expecting) for (const one of this.mine) one.doubt ??= 'somebody has recorded since then, perhaps onto it';
    this.expecting = false;
  }

  /** Throws, saying why, unless we made this track and nothing speaks against its being only ours. */
  find({ number, name }: Track): Mine {
    const one = this.at(number);
    const why = one ? one.doubt : this.lost.filter((other) => other.name === name).at(-1)?.why;
    if (why) throw new Error(`You may have made it, but ${why}`);
    if (!one) throw new Error("This server hasn't made it since it started");
    return one;
  }

  /** Whether the track with this number is one of those, as far as the list tells. */
  made(number: number): boolean {
    return this.at(number) !== undefined;
  }

  private at(number: number): Mine | undefined {
    return this.mine.find((one) => one.number === number);
  }

  private letGo({ name }: Mine, why: string): false {
    this.lost.push({ name, why });
    return false;
  }
}

function moved(number: number, did: Did): number {
  if ('added' in did) return number >= did.added ? number + 1 : number;
  return number > did.removed ? number - 1 : number;
}

/** Whether both lists have the same names at the same numbers. */
export function sameTracks(one: Track[], other: Track[]): boolean {
  return one.length === other.length && one.every(({ number, name }, i) => number === other[i]!.number && name === other[i]!.name);
}
