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

/** Leave out what wasn't shown. `undefined` means that we no longer know it. */
export interface Facts {
  song?: Partial<Omit<Session, 'transport' | 'tracks'>>;
  transport?: Partial<Transport>;
  track?: Partial<Track> & { number: number };
}

export interface Change {
  place: Place;
  field: string;
  before: unknown;
  after: unknown;
  /** Not ours doesn't mean a person did it: automation moves faders too. */
  ours: boolean;
}

interface Expected { place: Place; field: string; value: unknown; until: number }

export class State {
  readonly session: Session = { transport: {}, tracks: [] };
  private readonly told = new Map<string, { from: Source; at: number }>();
  private readonly listeners: ((change: Change) => void)[] = [];
  private expected: Expected[] = [];

  constructor(private readonly clock: Clock) {}

  /**
   * Logic showed something. Listeners hear what changed from one known value
   * to another; learning something for the first time is not a change.
   */
  heard(from: Source, facts: Facts, { ours = false } = {}): void {
    const at = this.clock.now();
    const changes: Change[] = [];
    for (const { place, field, value } of each(facts)) {
      const target = this.at(place);
      const before = target[field];
      target[field] = value;
      this.told.set(`${place} ${field}`, { from, at });
      const expected = this.wasExpected(place, field, value, at);
      if (before !== undefined && value !== undefined && !Object.is(before, value)) {
        changes.push({ place, field, before, after: value, ours: ours || expected });
      }
    }
    for (const change of changes) for (const listener of this.listeners) listener(change);
  }

  /**
   * Call this just before asking Logic for a change: when Logic then shows
   * exactly these values, the change is ours. Each counts once, and only for
   * `ms`. Call what it returns if nothing was sent after all.
   */
  expect(facts: Facts, ms = 5000): () => void {
    const until = this.clock.now() + ms;
    const mine = [...each(facts)].map((fact) => ({ ...fact, until }));
    this.expected.push(...mine);
    return () => { this.expected = this.expected.filter((e) => !mine.includes(e)); };
  }

  /** Who told us, and how many milliseconds ago. */
  source(place: Place, field: string): { from: Source; age: number } | undefined {
    const told = this.told.get(`${place} ${field}`);
    return told && { from: told.from, age: this.clock.now() - told.at };
  }

  /** Forget one track that is gone, or everything, as when another project opens. Nobody is told of a change. */
  forget(track?: number): void {
    const { session, told } = this;
    session.tracks = session.tracks.filter((t) => track !== undefined && t.number !== track);
    for (const key of told.keys()) if (track === undefined || key.startsWith(`${track} `)) told.delete(key);
    this.expected = this.expected.filter((e) => track !== undefined && e.place !== track);
    if (track !== undefined) return;
    for (const key of Object.keys(session)) if (key !== 'tracks') delete (session as unknown as Record<string, unknown>)[key];
    session.transport = {};
  }

  onChange(listener: (change: Change) => void): void {
    this.listeners.push(listener);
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

  private wasExpected(place: Place, field: string, value: unknown, now: number): boolean {
    this.expected = this.expected.filter((e) => e.until >= now);
    const found = this.expected.findIndex((e) => e.place === place && e.field === field && Object.is(e.value, value));
    if (found >= 0) this.expected.splice(found, 1);
    return found >= 0;
  }
}

function* each({ song = {}, transport = {}, track }: Facts): Generator<{ place: Place; field: string; value: unknown }> {
  for (const [field, value] of Object.entries(song)) yield { place: 'song', field, value };
  for (const [field, value] of Object.entries(transport)) yield { place: 'transport', field, value };
  if (!track) return;
  const { number, ...facts } = track;
  for (const [field, value] of Object.entries(facts)) yield { place: number, field, value };
}
