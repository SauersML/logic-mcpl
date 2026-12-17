/**
 * Two projects can be open, and the person goes from one to the other as they like. A call is meant for the one that the agent
 * was told about last, and never for whatever happens to be in front: tracks with the same number and name are in every second song.
 */
import type { Tool } from './server.js';
import { songName } from './tracklist.js';
import { quoted } from './view.js';
import type { Front, UiWire } from './wires.js';

export class SameSong {
  private known?: Front | undefined;
  /** What the edit under way is for. */
  private held?: Front | undefined;

  /** `canOpen`: whether there are tools that bring a song. */
  constructor(private readonly ui?: Pick<UiWire, 'front'>, private readonly canOpen: () => boolean = () => false) {}

  /** The agent is being told about this one. */
  knows(front: Front | undefined): void {
    if (front && nameOf(front)) this.known = front;
  }

  /** As an edit begins: why it can't be done in what is in front now. If that can't be read, the tool finds out why, and says it better. `needsNone`: it makes sense with no song, too. */
  async begins(song: Tool['song'], needsNone = false): Promise<string | undefined> {
    if (song) return undefined;
    this.held = this.known;
    const now = await this.ui?.front().catch(() => undefined);
    if (now && !needsNone && now.project === null && now.title === '' && now.dialog === null) {
      return `Logic shows no window of a song, so there is nothing to do this in${this.canOpen() ? '. logic_open_song opens a song, and logic_new_song makes one' : ''}`;
    }
    if (!now || !nameOf(now)) return undefined;
    this.held = this.known ??= now; // the first call of all: nobody has said anything about a song yet
    const why = this.elsewhere(now);
    return why && `${why}, and this call was for ${called(this.held, now)}, which you saw last. The person may have gone over to the other one, or this one has a new name. logic_session shows what is in front, and from then on calls go there`;
  }

  /** Why this isn't the song that the edit under way is for. */
  elsewhere(now: Front): string | undefined {
    const { held } = this;
    if (!held || !nameOf(now) || isSame(held, now)) return undefined;
    return `Another project is in front now, ${called(now, held)}`;
  }

  /** For a tool that says itself which song it is for: as long as this runs, that is the one. */
  async during<T>(front: Front, run: () => Promise<T>): Promise<T> {
    this.held = front;
    try {
      return await run();
    } finally {
      this.held = undefined;
    }
  }

  /** `well`: it did what it was for. */
  async ends(song: Tool['song'], well: boolean): Promise<void> {
    this.held = undefined;
    if (well && song === 'opens') this.knows(await this.ui?.front().catch(() => undefined));
  }
}

/** Undefined if it can't be read, if no song is open, or if the window in front is none of a song's. */
const nameOf = (front: Front) => (front.project || (front.project === null && front.title?.includes(' - ')) ? songName(front) : undefined) || undefined;

/** What was never saved has no file, and then its name has to do: after the dash in the title comes only the window. */
const isSame = (one: Front, other: Front) => one.project === other.project && (one.project !== null || nameOf(one) === nameOf(other));

/** By its name, or by its file if the other one has the same name. */
const called = (one: Front, other: Front) => quoted(nameOf(one) === nameOf(other) && one.project ? one.project : nameOf(one)!, 300);
