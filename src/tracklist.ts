/**
 * Reads the list of tracks, with their full names, from Logic's window into
 * the state. Only when someone asks: done on a timer, it broke a person's
 * renaming in another project.
 */
import type { Track, Transport } from './logic.js';
import type { Did, OurTracks } from './ours.js';
import type { State } from './state.js';
import { STILL } from './still.js';
import { oddRows } from './tools/add-track.js';
import { duration, quoted } from './view.js';
import type { Clock, Front, UiWire } from './wires.js';

export type List = Awaited<ReturnType<UiWire['tracks']>>;

/** Whether the last header is a closed stack. Then nobody can see how many tracks come after it. */
const endsShut = ({ tracks, shut = [] }: List) => tracks.length > 0 && shut.includes(tracks.at(-1)!.number);

/** The numbers of the tracks without a header, such as "3, 5-6, 9 and on". They leave gaps. */
export function outOfSight(list: List): string | undefined {
  const gaps: string[] = [];
  let next = 1;
  for (const { number } of list.tracks) {
    if (number > next) gaps.push(number - next === 1 ? `${next}` : `${next}-${number - 1}`);
    next = number + 1;
  }
  if (endsShut(list)) gaps.push(`${next} and on`);
  return gaps.join(', ') || undefined;
}

/** For a list that may go on below what can be seen of it. */
export const MAY_GO_ON = "There may be tracks below the last one that Logic's window shows";

/** What the song in front is called, by its file or else its window; undefined if neither can be read. */
export function songName({ project, title }: Front): string | undefined {
  // "Untitled - Tracks": what comes after the dash is the window, not the project. [guess]
  // A project is a folder, and macOS may write a slash after it. If Finder shows all endings, the title has one too [measured].
  return (project ? project.replace(/\/+$/, '').replace(/^.*\//, '') : title?.replace(/ - [^-]*$/, ''))?.replace(/\.logicx$/, '');
}

export class TrackList {
  private project?: string;
  private readAt?: number;
  /** The song that all of this is about. */
  front?: Front;
  /** What the last look saw. Undefined if it saw no list. */
  latest?: List;
  private reading?: Promise<string | undefined>;
  /** What the control bar showed at the last look, if that saw it, and where the playhead stood then. */
  private tempo?: { bpm: number; at: string | undefined };

  constructor(
    private readonly ui: UiWire | undefined,
    private readonly state: State,
    private readonly desk: { readonly transport: Transport },
    private readonly clock: Clock,
    private readonly ours?: OurTracks,
  ) {}

  /** Looks once. If the list couldn't be read, or not to its end, this says why, and how old it is. */
  read(): Promise<string | undefined> {
    this.reading ??= this.look().finally(() => { this.reading = undefined; });
    return this.reading;
  }

  private async look(): Promise<string | undefined> {
    this.latest = undefined;
    if (!this.ui) return this.old('macOS Accessibility isn\'t allowed for the app that started this server. The person can allow it in '
      + 'System Settings > Privacy & Security > Accessibility, and then start it again. Until then Logic\'s windows can\'t be read');
    // Reading a window is work for Logic, and it has something better to do.
    if (this.desk.transport.state === 'recording') return this.old('A take is running');
    try {
      const front = await this.ui.front();
      if (front.typing) return this.old('Someone is typing in Logic');
      if (front.silent) return this.old(STILL);
      if (front.typing === undefined) return this.old("It can't be seen whether someone is typing in Logic");
      if (front.dialog) return this.old(`Logic shows a dialog, ${quoted(front.dialog, 200)}`);
      const list = await this.ui.tracks(front);
      this.saw(front, list);
      const { state, position: at } = this.desk.transport;
      const bpm = state === 'stopped' ? await this.ui.tempo?.(front).catch(() => undefined) : undefined; // not every display mode shows it
      this.tempo = bpm === undefined ? undefined : { bpm, at };
      if (list.odd?.length) return `${oddRows(list.odd)}. What is said here is about the others.`;
      return list.all ? this.hidden(list) : 'The list of tracks could not be read to its end.';
    } catch (error) {
      return this.old(`Logic's window can't be read (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  /** The tempo at the playhead [guess: that Logic's control bar shows that one]. Undefined once the playhead is somewhere else. */
  get tempoHere(): number | undefined {
    const { state, position } = this.desk.transport;
    return state === 'stopped' && position === this.tempo?.at ? this.tempo?.bpm : undefined;
  }

  /** Also for a tool that has read the list itself. `ours`: all that is different since the last time is that tool's doing, and `did` is what it did. */
  saw(front: Front, list: List, ours = false, did?: Did): void {
    this.front = front;
    this.takeProject(front);
    this.takeTracks(list.tracks, list.all && !endsShut(list) && !list.more, ours);
    this.ours?.saw(list, ours, did);
    this.readAt = this.clock.now();
    this.latest = list;
  }

  old(why: string): string {
    this.tempo = undefined; // it may have been changed since, or another song is in front
    const list = this.readAt === undefined ? "hasn't been read yet" : `is from ${duration(this.clock.now() - this.readAt)} ago`;
    return `${why}, so the list of tracks ${list}.`;
  }

  private takeProject(front: Front): void {
    const { project } = front;
    const name = songName(front);
    const which = project ?? name;
    if (project === undefined || which === undefined) return; // it couldn't be read
    if (this.project !== undefined && this.project !== which) {
      this.state.forget();
      // The desk only tells what changes, and this hasn't.
      this.state.heard('surface', { transport: this.desk.transport });
    }
    this.project = which;
    this.state.heard('window', { song: { project: name } });
  }

  private hidden(list: List): string | undefined {
    const numbers = outOfSight(list);
    return [
      numbers && `Logic's window doesn't show these tracks: ${numbers}. They may be hidden or in a closed stack, and what is listed for them may be old.`,
      list.more && `${MAY_GO_ON}. Someone can scroll down to see.`,
    ].filter(Boolean).join(' ') || undefined;
  }

  /**
   * One new name in a list that is otherwise the same is a rename. If the list
   * has moved, a number is still the same track only if its name is the same,
   * and the only one.
   */
  private takeTracks(tracks: Track[], all: boolean, ours: boolean): void {
    const { state } = this;
    const before = new Map(state.session.tracks.map(({ number }) => [number, state.last(number, 'name')]));
    const [end, now] = [lastOf(before.keys()), lastOf(tracks.map((t) => t.number))];
    const differ = tracks.filter((t) => before.has(t.number) && before.get(t.number) !== t.name);
    // Next to a track of either name it can also be one that went and one that came: "A B B" and "A B C".
    const renamed = ({ number, name }: Track) => all
      && [number - 1, number + 1].every((next) => !before.has(next) || ![name, before.get(number)].includes(before.get(next)));
    const moved = (all ? now !== end : now > end) || differ.length > 1 || differ.some((t) => !renamed(t));

    const names = [...before.values(), ...tracks.map((t) => t.name)];
    const same = ({ number, name }: Track) => !moved
      // Its name stands once in the old list and once in the new.
      || (before.get(number) === name && name !== undefined && names.filter((other) => other === name).length === 2);
    for (const track of tracks) {
      if (same(track)) state.heard('window', { track }, { ours });
      else state.replaced('window', track, { ours });
    }
    // One that is only out of sight keeps what we knew.
    if (moved) for (const number of before.keys()) if (!tracks.some((t) => t.number === number)) state.forget(number);
    state.heard('window', { song: { allTracksSeen: all && tracks.length === now } });
  }
}

const lastOf = (numbers: Iterable<number>) => Math.max(0, ...numbers);
