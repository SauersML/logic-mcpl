/**
 * The tracks this server has made since it started, as long as it can tell
 * which they are. Logic gives many new tracks the same name, so a name proves
 * nothing: each is followed from one list to the next, and let go of as soon
 * as that isn't certain. What was let go of is never deleted by us.
 *
 * Other tracks can be followed in the same way, to remember something by
 * them. That doesn't make them ours.
 */
import type { Track } from './logic.js';
import { sameRegion } from './regions.js';
import type { Region, UiWire } from './wires.js';

/** What a tool of ours has just done to the list, by the track's number: the new one's now, or the old one's until now. */
export type Did = { added: number } | { removed: number };

export interface Mine {
  number: number;
  name?: string;
  /** What we put onto it, in words. Missing if it is empty. */
  wrote?: string;
  /** What was on it when we had finished. Missing if that couldn't be seen. */
  regions?: Region[];
  /** The name it came with, if Logic has put it into a new song of ours. Such a track may only go as it came. */
  cameAs?: string;
  /** Why it may not be only ours any more. */
  doubt?: string;
}

type Followed = Pick<Track, 'number' | 'name'>;

/** What Logic makes of the one silent note that a new song of ours begins with [measured]. */
const SILENT = { name: 'Notes', start: '1 bar', end: '2 bars' };

export class OurTracks {
  private mine: Mine[] = [];
  /** Not made by us, or let go of since, but something is remembered by them. */
  private others: Followed[] = [];
  private last: Track[] = [];
  private readonly lost: { name?: string; why: string }[] = [];
  private expecting = false;
  /** The track that the person has selected, and our new ones that came while they had it, the last one last. */
  private beside?: { theirs: Followed; made: Followed[] };

  /** Told every list that is read. `ours`: all that is different since the last one is our own doing, and `did` is what we did. */
  saw({ tracks, all }: Awaited<ReturnType<UiWire['tracks']>>, ours = false, did?: Did): void {
    if (!all) return;
    const before = this.last;
    this.last = tracks.map(({ number, name }) => ({ number, name }));
    // Without `did`, one other name in a list that is the same is all that a tool of ours does to it.
    const renamed = ours && !did && renamedOne(before, tracks), asItWas = renamed || sameTracks(before, tracks);
    const [added, removed] = [did && 'added' in did ? did.added : undefined, did && 'removed' in did ? did.removed : undefined];
    const theirs = this.beside?.theirs, goes = theirs !== undefined && theirs.number === removed && this.followed(theirs) === theirs;
    /** Brings its number and name up to this list. Says why, if nobody can tell any more which one it is. */
    const lost = (one: Followed): string | undefined => {
      if (did) one.number = moved(one.number, did);
      else if (!asItWas) {
        const [now, ...more] = tracks.filter(({ name }) => name === one.name);
        const twins = more.length > 0 || before.filter(({ name }) => name === one.name).length > 1;
        if (!now || twins) return now ? 'the tracks have changed since then, and more than one has this name' : 'since then it was renamed or taken away';
        one.number = now.number;
      }
      const track = tracks.find(({ number }) => number === one.number);
      if (!track || (!renamed && track.name !== one.name)) return 'the tracks have changed since then';
      one.name = track.name;
      return undefined;
    };
    this.mine = this.mine.filter((one) => {
      if (one.number === removed) return false;
      const why = lost(one);
      return why === undefined || this.letGo(one, why);
    });
    this.others = this.others.filter((one) => one.number !== removed && lost(one) === undefined);
    const track = tracks.find(({ number }) => number === added);
    if (track) this.mine.push({ number: track.number, name: track.name, regions: [] });
    if (goes) { // Logic selects a neighbour then [guess], and that is what the person has now
      const [now, ...more] = tracks.filter(({ selected }) => selected);
      this.beside = now && !more.length ? { theirs: this.follow(now), made: this.beside!.made } : undefined;
    }
  }

  /**
   * These are the tracks of a song that we have just made: Logic puts them
   * there, because of us alone. Whether each of them may go again: only if it
   * holds our one silent note and nothing else.
   */
  cameWith(tracks: Track[], regions: Region[] | undefined): boolean {
    const known = tracks.filter((track) => {
      const on = regions?.filter((region) => region.track === track.number) ?? [];
      const good = track.name !== undefined && on.length === 1 && isSilent(on[0]!);
      if (good) this.mine.push({ number: track.number, name: track.name, cameAs: track.name, regions: on, wrote: 'the one silent note that came with your new song' });
      else this.lost.push({ name: track.name, why: `it came with your new song, and ${regions ? 'what lies on it isn\'t the one silent note that we know' : "what lies on it couldn't be seen then"}` });
      return good;
    });
    return known.length > 0 && known.length === tracks.length;
  }

  /** Another project is in front. */
  forget(): void {
    for (const one of this.mine) this.letGo(one, 'another project was in front since then');
    this.mine = [];
    this.others = [];
    this.last = [];
    this.beside = undefined;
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

  /** We have laid this region onto a track, without playing it. All else there is as it was. */
  laid(number: number, region: Region, what: string): void {
    const one = this.at(number);
    if (!one) return;
    if (one.cameAs !== undefined) one.doubt ??= 'you have written onto it since then';
    one.wrote = one.wrote ? `${one.wrote} and ${what}` : what;
    one.regions?.push(region);
  }

  /** We have taken this region off its track again. `mixed`: what we have put in its place has notes in it that weren't ours. */
  tookOut(number: number, { name, start, end }: Region, mixed = false): void {
    const one = this.at(number);
    if (!one) return;
    const i = one.regions?.findIndex((other) => other.name === name && other.start.trim() === start.trim() && other.end.trim() === end.trim()) ?? -1;
    if (i >= 0) one.regions!.splice(i, 1);
    if (mixed) one.doubt ??= 'a region on it has notes in it that somebody else wrote';
  }

  /** We have moved this region, perhaps onto another track. One that wasn't ours stays somebody else's. */
  moved(from: number, was: Region, to: number, now: Region): void {
    const [home, goal] = [this.at(from), this.at(to)];
    const known = home?.regions?.some((one) => sameRegion(one, was)) ?? false;
    this.tookOut(from, was);
    if (!goal) return;
    if (goal !== home) goal.wrote = goal.wrote ? `${goal.wrote} and a region from another track` : 'a region from another track';
    if (!known) goal.doubt ??= "a region on it isn't from you";
    goal.regions?.push(now);
  }

  /** Logic records. Unless that is our own take, nobody can tell which tracks it goes to. */
  recording(): void {
    if (!this.expecting) for (const one of this.mine) one.doubt ??= 'somebody has recorded since then, perhaps onto it';
    this.expecting = false;
  }

  /** Throws, saying why, unless we made this track and nothing speaks against its being only ours. */
  find({ number, name }: Track): Mine {
    const one = this.at(number);
    const renamed = one?.cameAs !== undefined && one.name !== one.cameAs ? 'it has another name now than the one Logic gave it, so it is in use' : undefined;
    const why = one ? one.doubt ?? renamed : this.lost.filter((other) => other.name === name).at(-1)?.why;
    if (why) throw new Error(`${one?.cameAs === undefined ? 'You may have made it' : 'It came with your new song'}, but ${why}`);
    if (!one) throw new Error("This server hasn't made it since it started");
    return one;
  }

  /**
   * Something to remember a track by, whether we made it or not: the same object for as long as the lists tell which track
   * it is, whatever number and name it has by now. After the first doubt it is another one, and what hung on the old one is
   * forgotten.
   */
  handle(track: Followed): object {
    return this.follow(track);
  }

  private follow(track: Followed): Followed {
    const known = this.followed(track);
    if (known) return known;
    const one = { number: track.number, name: track.name };
    this.others.push(one);
    return one;
  }

  /** Right before a new track comes while the person has `theirs` selected. Returns what to call with the new one. */
  comes(theirs: Followed): (made: Followed) => void {
    const at = this.follow(theirs);
    return (made) => { this.beside = { theirs: at, made: [...(this.beside?.theirs === at ? this.beside.made : []), this.follow(made)] }; };
  }

  /**
   * The last of our new tracks that is still there, if the person has the same one selected as when it came. They get that back
   * after each call, so without this every new track would come right below it, and several would stand in the wrong order.
   * Whoever selects another one in between chooses the place, too.
   */
  lastBeside(theirs: Followed): Followed | undefined {
    if (!this.beside || this.followed(theirs) !== this.beside.theirs) return undefined;
    return this.beside.made.filter((one) => this.followed(one) === one).at(-1);
  }

  /** What is selected now was asked for: the next new track goes right below it. */
  chosen(): void {
    this.beside = undefined;
  }

  /** Logic shows that it is called `to` now, by our doing. For a list that can't be read to its end: nobody else would tell us. */
  renamed({ number, name }: Followed, to: string): void {
    const one = this.followed({ number, name });
    if (one) one.name = to;
    // Otherwise the next list is compared with a name that is gone, and nobody notices that two had the new one.
    const there = this.last.find((track) => track.number === number && track.name === name);
    if (there) there.name = to;
  }

  /** Whether the track with this number is one of those, as far as the list tells. */
  made(number: number): boolean {
    return this.at(number) !== undefined;
  }

  private followed({ number, name }: Followed): Followed | undefined {
    return [...this.mine, ...this.others].find((one) => one.number === number && one.name === name);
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

const isSilent = ({ name, start, end }: Region) => name === SILENT.name && start.trim() === SILENT.start && end.trim() === SILENT.end;

/** Whether both lists have the same names at the same numbers. */
export function sameTracks(one: Track[], other: Track[]): boolean {
  return one.length === other.length && one.every(({ number, name }, i) => number === other[i]!.number && name === other[i]!.name);
}

/** Whether they differ in one name and nothing else. */
function renamedOne(one: Track[], other: Track[]): boolean {
  return one.length === other.length && one.every(({ number }, i) => number === other[i]!.number)
    && one.filter(({ name }, i) => name !== other[i]!.name).length === 1;
}
