/**
 * Reads the list of tracks, with their full names, from Logic's window into
 * the state. Only when someone asks: done on a timer, it broke a person's
 * renaming in another project.
 */
import type { Transport } from './logic.js';
import type { State } from './state.js';
import { duration, quoted } from './view.js';
import type { Clock, Front, UiWire } from './wires.js';

export class TrackList {
  private project?: string;
  private readAt?: number;
  private reading?: Promise<string | undefined>;

  constructor(
    private readonly ui: UiWire | undefined,
    private readonly state: State,
    private readonly desk: { readonly transport: Transport },
    private readonly clock: Clock,
  ) {}

  /** Looks once. If the list couldn't be read, or not to its end, this says why, and how old it is. */
  read(): Promise<string | undefined> {
    this.reading ??= this.look().finally(() => { this.reading = undefined; });
    return this.reading;
  }

  private async look(): Promise<string | undefined> {
    if (!this.ui) return this.old("macOS Accessibility isn't allowed for this program");
    // Reading a window is work for Logic, and it has something better to do.
    if (this.desk.transport.state === 'recording') return this.old('A take is running');
    try {
      const front = await this.ui.front();
      if (front.typing !== false) return this.old('Someone is typing in Logic');
      if (front.dialog) return this.old(`Logic shows a dialog, ${quoted(front.dialog, 200)}`);
      const { tracks, all } = await this.ui.tracks(front);
      this.takeProject(front);
      this.takeTracks(tracks, all);
      this.readAt = this.clock.now();
      return all ? undefined : 'The list of tracks could not be read to its end.';
    } catch (error) {
      return this.old(`Logic's window can't be read (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  old(why: string): string {
    const list = this.readAt === undefined ? "hasn't been read yet" : `is from ${duration(this.clock.now() - this.readAt)} ago`;
    return `${why}, so the list of tracks ${list}.`;
  }

  private takeProject({ project, title }: Front): void {
    // "Untitled - Tracks": what comes after the dash is the window, not the project. [guess]
    const name = project ? project.replace(/^.*\//, '').replace(/\.logicx$/, '') : title?.replace(/ - [^-]*$/, '');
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

  /**
   * A number whose name has changed may be another track. If the list has
   * moved at all, so may a number whose name is the same but not the only one.
   */
  private takeTracks(tracks: Awaited<ReturnType<UiWire['tracks']>>['tracks'], all: boolean): void {
    const { state } = this;
    const before = new Map(state.session.tracks.map(({ number }) => [number, state.last(number, 'name')]));
    const names = [...before.values(), ...tracks.map((t) => t.name)];
    const gone = [...before.keys()].filter((number) => !tracks.some((t) => t.number === number));
    const moved = (all && gone.length > 0) || tracks.some((t) => before.get(t.number) !== t.name);
    // Its name stands once in the old list and once in the new.
    const same = (number: number, name: string | undefined) =>
      before.get(number) === name && (!moved || (name !== undefined && names.filter((other) => other === name).length === 2));

    for (const track of tracks) {
      if (same(track.number, track.name)) state.heard('window', { track });
      else state.replaced('window', track);
    }
    if (all || moved) for (const number of gone) state.forget(number);
    state.heard('window', { song: { allTracksSeen: all } });
  }
}
