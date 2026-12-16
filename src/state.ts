/**
 * What we know about the session, who told us and when. Drivers report what
 * Logic showed, the view and the tools read it, and events are made from the
 * changes.
 */
import type { Session, Track, Transport } from './logic.js';
import type { Clock } from './wires.js';

/** The control surface, Logic's windows and menus, or a file. */
export type Source = 'surface' | 'window' | 'file';

/** A track by its number, or what belongs to the whole song. */
export type Place = number | 'song' | 'transport';

/** Leave out what wasn't shown. `undefined` means that we can't see it now. */
export interface Facts {
  song?: Partial<Omit<Session, 'transport' | 'tracks'>>;
  transport?: Partial<Transport>;
  track?: Partial<Track> & { number: number };
}

export interface Change {
  place: Place;
  field: string;
  /** The last value we knew. */
  before: unknown;
  after: unknown;
  /** Not ours doesn't mean a person did it: automation moves faders too. */
  ours: boolean;
  /** We couldn't see it for a while in between, so it may have changed long before now. */
  gap?: true;
  /** For a name: not a new name, but another track at this number. */
  replaced?: true;
}

export class State {
  readonly session: Session = { transport: {}, tracks: [] };
  /** `last` outlives a time of not knowing, as while a dialog covers the lights. */
  private readonly told = new Map<string, { from: Source; at: number; last: unknown }>();
  private readonly listeners: ((change: Change) => void)[] = [];
  private readonly forgetting: ((track?: number) => void)[] = [];

  constructor(private readonly clock: Clock) {}

  /**
   * Logic showed something. Listeners hear what is different from the last
   * value we knew; learning something for the first time is not a change.
   * `ours`: this is what we just asked for.
   */
  heard(from: Source, facts: Facts, { ours = false } = {}): void {
    this.take(from, facts, { ours });
  }

  private take(from: Source, facts: Facts, how: Pick<Change, 'ours' | 'replaced'>): void {
    const at = this.clock.now();
    const changes: Change[] = [];
    for (const { place, field, value } of each(facts)) {
      const key = `${place} ${field}`;
      const before = this.told.get(key)?.last;
      const gap = this.at(place)[field] === undefined;
      this.at(place)[field] = value;
      this.told.set(key, { from, at, last: value === undefined ? before : value });
      if (before === undefined || value === undefined || Object.is(before, value)) continue;
      changes.push({ place, field, before, after: value, ...how, ...(gap && !how.replaced && { gap }) });
    }
    for (const change of changes) for (const listener of this.listeners) listener(change);
  }

  /**
   * Another track has this number now, because tracks were moved, added or
   * deleted. Nothing we knew about the number holds any more, so its name is
   * the only thing that counts as changed.
   */
  replaced(from: Source, track: Partial<Track> & { number: number }, { ours = false } = {}): void {
    const key = `${track.number} name`;
    const last = this.told.get(key)?.last;
    this.forget(track.number);
    if (track.name !== undefined) this.told.set(key, { from, at: this.clock.now(), last });
    this.take(from, { track }, { ours, replaced: true });
  }

  /** Who told us, and how many milliseconds ago. */
  source(place: Place, field: string): { from: Source; age: number } | undefined {
    const told = this.told.get(`${place} ${field}`);
    return told && { from: told.from, age: this.clock.now() - told.at };
  }

  /** The last value we knew, even if we can't see it now. */
  last(place: Place, field: string): unknown {
    return this.told.get(`${place} ${field}`)?.last;
  }

  /** Forget one track that is gone, or everything, as when another project opens. This is not reported as changes. */
  forget(track?: number): void {
    for (const listener of this.forgetting) listener(track);
    const { session, told } = this;
    session.tracks = session.tracks.filter((t) => track !== undefined && t.number !== track);
    for (const key of told.keys()) if (track === undefined || key.startsWith(`${track} `)) told.delete(key);
    if (track !== undefined) return;
    for (const key of Object.keys(session)) if (key !== 'tracks') delete (session as unknown as Record<string, unknown>)[key];
    session.transport = {};
  }

  onChange(listener: (change: Change) => void): void {
    this.listeners.push(listener);
  }

  /** Called just before a track, or everything, is forgotten: the last moment to read it. */
  onForget(listener: (track?: number) => void): void {
    this.forgetting.push(listener);
  }

  private at(place: Place): Record<string, unknown> {
    const { session } = this;
    if (place === 'song') return session as unknown as Record<string, unknown>;
    if (place === 'transport') return session.transport as Record<string, unknown>;
    let track = session.tracks.find((t) => t.number === place);
    if (!track) {
      track = { number: place };
      session.tracks.push(track);
      session.tracks.sort((a, b) => a.number - b.number);
    }
    return track as unknown as Record<string, unknown>;
  }
}

function* each({ song = {}, transport = {}, track }: Facts): Generator<{ place: Place; field: string; value: unknown }> {
  for (const [field, value] of Object.entries(song)) yield { place: 'song', field, value };
  for (const [field, value] of Object.entries(transport)) yield { place: 'transport', field, value };
  if (!track) return;
  const { number, ...facts } = track;
  for (const [field, value] of Object.entries(facts)) yield { place: number, field, value };
}
