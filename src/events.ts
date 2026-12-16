/**
 * What an agent gets to hear, made from what changed. A run of changes is one
 * event with the net result, a take is not disturbed, and what the agent did
 * itself is not told back to it.
 */
import type { Track, Transport } from './logic.js';
import type { LogicEvent } from './server.js';
import type { Change, State } from './state.js';
import { decibels, nameOf, panned, quoted } from './view.js';
import type { Clock } from './wires.js';

/** How much an agent wants to hear. Each includes the one before. */
export type Listening = 'quiet' | 'companion' | 'busy';

export interface News extends LogicEvent {
  /** The least an agent must be listening for this to be pushed. */
  level: Listening;
}

/** Edits are told after this long without another one... */
const CALM_MS = 10_000;
/** ...or this long after the first. */
const LONGEST_MS = 60_000;
/** Lights go out one by one and the clock's digits come one by one. Guess. */
const SETTLE_MS = 300;
/** How long a new project may take to show its name. Guess. */
const PROJECT_MS = 3000;

interface Edit { place: number | 'song'; field: string; before: unknown; after: unknown; moving: boolean }

/** A take, or playback: where and when it began, and whether we began it. `tracks` are the armed ones, for a take. */
interface Run { bar?: number; at: number; tracks: string; ours: boolean }

const SWITCHES: Record<string, [on: string, off: string]> = {
  mute: ['muted', 'unmuted'], solo: ['solo on', 'solo off'], armed: ['armed', 'disarmed'], selected: ['selected', ''],
};
const VALUES: Record<string, [name: string, show: (value: unknown) => string]> = {
  volumeDb: ['fader', (db) => `${decibels(db as number)} dB`],
  pan: ['pan', (pan) => panned(pan as number)],
  instrument: ['instrument', (name) => quoted(String(name))],
  name: ['name', (name) => quoted(String(name))],
  project: ['project', (name) => quoted(String(name), 60)],
  tempo: ['tempo', (bpm) => `${bpm} bpm`],
  timeSignature: ['meter', (meter) => quoted(String(meter))],
  key: ['key', (key) => quoted(String(key))],
};

/** Listens to the state from now on. */
export function gather(state: State, clock: Clock, tell: (news: News) => void): void {
  const { session } = state;
  const edits = new Map<string, Edit>();
  let firstEdit = 0;
  let stopWaiting: (() => void) | undefined;
  let stopNaming: (() => void) | undefined;

  /** The transport as last told, once it had settled. */
  let was: Transport['state'];
  /** Where and when that began, if we saw it begin. */
  let start: Run | undefined;
  let settling = false;
  let byUs = false;

  state.onChange((change) => {
    if (change.place === 'transport') transport(change);
    else if (change.field in SWITCHES || change.field in VALUES) edit(change.place, change);
  });

  state.onForget((track) => {
    if (track !== undefined) {
      // The name waits on: another track may be taking the number, and that is news.
      for (const [key, { place, field }] of edits) if (place === track && field !== 'name') edits.delete(key);
      return;
    }
    tellEdits({ all: true });
    // The take ends with its project, or it had just ended and was still settling.
    if (was === 'recording' && !(byUs && lastState() !== 'recording')) tellTake(start);
    was = start = undefined;
    stopNaming?.();
    stopNaming = clock.after(PROJECT_MS, () => {
      if (session.project === undefined && session.tracks.length === 0) return; // Logic may be gone
      const name = session.project === undefined ? 'Another project' : `Project ${quoted(session.project, 60)}`;
      tell({ text: `${name} is open now.`, tags: ['logic:project'], level: 'companion' });
    });
  });

  function transport(change: Change): void {
    if (change.field === 'state') {
      was ??= change.before as Transport['state'];
      byUs = change.ours;
    }
    if (settling || lastState() === was) return;
    settling = true;
    clock.after(SETTLE_MS, () => {
      settling = false;
      settled();
    });
  }

  /** While a dialog covers the lights, what we saw before it still counts. */
  function lastState(): Transport['state'] {
    return state.last('transport', 'state') as Transport['state'];
  }

  function settled(): void {
    const now = lastState();
    if (now === was) return; // it was only a flicker
    const [before, began] = [was, start];
    was = now;
    start = undefined;
    if (before !== undefined && (now === 'playing' || now === 'recording')) {
      // From rest it begins where the playhead stood: by now a count-in may be running, in the bar before.
      const from = before === 'stopped' ? state.last('transport', 'position') : session.transport.position;
      start = { bar: barOf(from), at: clock.now(), tracks: now === 'recording' ? armed() : '', ours: byUs };
    }

    if (before === 'recording' && !byUs) {
      tellEdits(); // first, so that whoever wakes for the take has read them
      tellTake(began);
    }
    if (before === 'playing' && now === 'stopped' && !byUs) {
      const text = `Playback stopped${told(began)}.`;
      if (began?.ours) tell({ text: `${text} You had started it. Someone stopped it, or the song ended.`, tags: ['logic:stopped'], level: 'companion' });
      else tell({ text, tags: ['logic:transport'], level: 'busy' });
    }
    if (now === 'recording' && start && !byUs) {
      const where = start.bar === undefined ? '' : ` at bar ${start.bar}`;
      tell({ text: `Recording started${where}${start.tracks && ` on ${start.tracks}`}.`, tags: ['logic:transport'], level: 'companion' });
    }
    if (edits.size) wait();
  }

  function tellTake(began: Run | undefined): void {
    tell({ text: `Recording stopped${told(began)}.`, tags: ['logic:take'], level: 'quiet' });
  }

  /** ": 3 "Vocals", from bar 9 to bar 17", or how long it took if the bars don't tell. */
  function told(began: Run | undefined): string {
    if (!began) return '';
    const { position, cycle } = session.transport;
    const [from, to] = [began.bar, barOf(position)];
    const time = `about ${duration(clock.now() - began.at)}${cycle ? ', with cycle on' : ''}`;
    let where = `from bar ${from}, ${time}`;
    if (from === undefined) where = to === undefined ? time : `at bar ${to}, ${time}`;
    else if (to !== undefined && to > from && !cycle) where = `from bar ${from} to bar ${to}`;
    return `: ${began.tracks && `${began.tracks}, `}${where}`;
  }

  function armed(): string {
    const tracks = session.tracks.filter((t) => t.armed);
    return tracks.length > 4 ? `${tracks.length} tracks` : tracks.map(called).join(', ');
  }

  function edit(place: number | 'song', { field, before, after, ours }: Change): void {
    const key = `${place} ${field}`;
    if (ours) {
      edits.delete(key); // the tool's answer has just said what it was and what it is
      return;
    }
    const known = edits.get(key);
    const moving = known?.moving || session.transport.state !== 'stopped';
    edits.set(key, { place, field, before: known ? known.before : before, after, moving });
    wait();
  }

  function wait(): void {
    const now = clock.now();
    if (!stopWaiting) firstEdit = now;
    stopWaiting?.();
    stopWaiting = clock.after(Math.max(0, Math.min(CALM_MS, firstEdit + LONGEST_MS - now)), () => tellEdits());
  }

  /** Nothing during a take. And automation moves faders all through a song: only where they end up is news. */
  function held({ field }: Edit): boolean {
    return was === 'recording' || (was === 'playing' && (field === 'volumeDb' || field === 'pan'));
  }

  function tellEdits({ all = false } = {}): void {
    stopWaiting?.();
    stopWaiting = undefined;
    const ready: Edit[] = [];
    for (const [key, edit] of edits) {
      if (!all && held(edit)) continue;
      edits.delete(key);
      if (wording(edit)) ready.push(edit); // back where it was is no news
    }
    const lines = sentences(ready.filter((e) => e.field !== 'selected'));
    if (lines.length) tell({ text: lines.join('\n'), tags: ['logic:edit'], level: 'companion' });
    const [selected, ...more] = session.tracks.filter((t) => t.selected);
    if (selected && !more.length && ready.some((e) => e.field === 'selected')) {
      tell({ text: `Selected: ${called(selected)}.`, tags: ['logic:select'], level: 'busy' });
    }
  }

  function sentences(ready: Edit[]): string[] {
    const lines: string[] = [];
    const renamed = ready.filter((e) => e.field === 'name');
    if (renamed.length === 1) lines.push(`Track ${renamed[0]!.place}: ${wording(renamed[0]!)}`);
    if (renamed.length > 1) lines.push('Tracks were added, moved or renamed. A number may mean another track now.');
    // Under a new name it may be another track, and the rest then only compares the two.
    const rest = ready.filter((e) => !renamed.some((r) => r.place === e.place));
    const places = [...new Set(rest.map((e) => e.place))].sort((a, b) => (Number(a) || 0) - (Number(b) || 0));
    for (const place of places) {
      const who = place === 'song' ? 'Song' : `Track ${called(session.tracks.find((t) => t.number === place)!)}`;
      lines.push(`${who}: ${rest.filter((e) => e.place === place).map(wording).join(', ')}`);
    }
    if (rest.some((e) => e.moving && e.place !== 'song')) lines.push('Some of this can be automation, not a person.');
    return lines;
  }
}

function barOf(position: unknown): number | undefined {
  const found = /^-?\d+/.exec(String(position));
  return found ? Number(found[0]) : undefined;
}

function called(track: Track): string {
  return `${track.number} ${nameOf(track)}`;
}

/** Empty if there is no difference to be seen. */
function wording({ field, before, after }: Edit): string {
  const words = SWITCHES[field];
  if (words) return before === after ? '' : words[after ? 0 : 1];
  const [name, show] = VALUES[field]!;
  return show(before) === show(after) ? '' : `${name} ${show(before)} → ${show(after)}`;
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 120 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
