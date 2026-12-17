/**
 * What an agent gets to hear, made from what changed. A run of changes is one
 * event with the net result, a take is not disturbed, and what the agent did
 * itself is not told back to it.
 */
import type { Track, Transport } from './logic.js';
import type { LogicEvent } from './server.js';
import type { Change, State } from './state.js';
import { decibels, duration, nameOf, panned, quoted } from './view.js';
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

/** A take, or playback: where and when it began, and whether we began it. For a take also which tracks it goes to, if `sure`. */
interface Run { from?: Place; at: number; tracks: string; sure: boolean; ours: boolean }

/** Where the playhead is: bar, beat, division and tick, each from 1. */
type Place = [bar: number, beat: number, division: number, tick: number];

const SWITCHES: Record<string, [on: string, off: string]> = {
  mute: ['muted', 'unmuted'], solo: ['solo on', 'solo off'], armed: ['armed', 'disarmed'], monitor: ['input monitoring on', 'input monitoring off'], selected: ['selected', ''],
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

/**
 * Listens to the state from now on. Call what it returns to hear at once what is
 * still being gathered. `played` is told when a playback has ended, if we didn't
 * end it: which bars, or how long.
 */
export function gather(state: State, clock: Clock, tell: (news: News) => void, played?: (where: string) => void): () => void {
  const { session } = state;
  const edits = new Map<string, Edit>();
  /** Some numbers belong to other tracks since the last edits were told. */
  let shuffled = false;
  let firstEdit = 0;
  let stopWaiting: (() => void) | undefined;
  let stopNaming: (() => void) | undefined;

  /** The transport as last told, once it had settled. */
  let was: Transport['state'];
  /** Where and when that began, if we saw it begin. */
  let start: Run | undefined;
  let settling = false;
  /** What we started since it was last still. */
  let begun: Transport['state'];
  let byUs = false;
  let hidden = false;

  state.onChange((change) => {
    if (change.place === 'transport') transport(change);
    else if (change.field in SWITCHES || change.field in VALUES) edit(change.place, change);
  });

  state.onForget((track) => {
    if (track !== undefined) {
      for (const [key, { place }] of edits) if (place === track) edits.delete(key);
      return;
    }
    shuffled = false; // the numbers go with the project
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

  return () => tellEdits();

  function transport(change: Change): void {
    if (change.field === 'state') {
      was ??= change.before as Transport['state'];
      byUs = change.ours;
      if (byUs && change.after !== 'stopped') begun = change.after as Transport['state'];
      hidden = change.gap === true;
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
    const brief = begun;
    begun = undefined;
    if (now === was) { // it was only a flicker, unless it was ours: then the agent has been told that it runs
      if (now !== 'stopped' || byUs || !brief) return;
      if (brief === 'recording') tell({ text: 'Recording stopped at once. You had started it.', tags: ['logic:take'], level: 'quiet' });
      else tell({ text: 'Playback stopped at once. You had started it. Someone stopped it, or the song ended.', tags: ['logic:stopped'], level: 'companion' });
      return;
    }
    const [before, began] = [was, start];
    was = now;
    start = undefined;
    if (before !== undefined && (now === 'playing' || now === 'recording')) {
      // From rest it begins where the playhead stood: by now a count-in may be running, in the bar before.
      const from = before === 'stopped' ? state.last('transport', 'position') : session.transport.position;
      start = { from: placeOf(from), at: clock.now(), ours: byUs, ...(now === 'recording' ? target() : { tracks: '', sure: true }) };
    }

    if (before === 'recording' && !byUs) {
      tellEdits(); // first, so that whoever wakes for the take has read them
      tellTake(began);
    }
    if (before === 'playing' && now === 'stopped' && !byUs) {
      const text = `Playback stopped${told(began)}.`;
      if (began?.ours) tell({ text: `${text} You had started it. Someone stopped it, or the song ended.`, tags: ['logic:stopped'], level: 'companion' });
      else tell({ text, tags: ['logic:transport'], level: 'busy' });
      played?.(told(began, (to, time) => `${time}, up to bar ${to}`).replace(/^: /, ''));
    }
    if (now === 'recording' && start && !byUs) {
      const where = start.from ? ` at bar ${shown(start.from)}` : '';
      const on = start.tracks && `${start.sure ? '' : ', probably'} on ${start.tracks}`;
      tell({ text: `Recording started${where}${on}.`, tags: ['logic:transport'], level: 'companion' });
    }
    if (edits.size || shuffled) wait();
  }

  function tellTake(began: Run | undefined): void {
    tell({ text: `Recording stopped${told(began)}.`, tags: ['logic:take'], level: 'quiet' });
  }

  /** ": 3 "Vocals", bars 9-16", or how long it took if the bars don't tell. `ended` says it if nobody saw where it began. */
  function told(began: Run | undefined, ended = (to: string, time: string) => `at bar ${to}, ${time}`): string {
    if (!began) return '';
    const { state: now, position, cycle } = session.transport;
    const [from, to] = [began.from, placeOf(position)];
    // It may have ended when a dialog came.
    const unseen = hidden || (now === undefined && lastState() === 'recording');
    const time = `${unseen ? 'at most' : 'about'} ${duration(clock.now() - began.at)}${cycle ? ', with cycle on' : ''}`;
    let where = `from bar ${from && shown(from)}, ${time}`;
    if (!from) where = to ? ended(shown(to), time) : time;
    else if (to && isAfter(to, from) && !cycle) where = range(from, to);
    return `: ${began.tracks && `${began.sure ? '' : 'probably '}${began.tracks}, `}${where}`;
  }

  /**
   * Where a take goes: to the armed tracks, or with none armed to the selected
   * one. The surface shows both at any moment. What only the window has shown
   * may have changed since, so that isn't sure.
   */
  function target(): Pick<Run, 'tracks' | 'sure'> {
    const { tracks, allTracksSeen } = session;
    const live = (field: 'armed' | 'selected') => (t: Track) => state.source(t.number, field)?.from === 'surface';
    const armed = tracks.filter((t) => t.armed);
    if (armed.length) {
      const names = armed.length > 4 ? `${armed.length} tracks` : armed.map(called).join(', ');
      return { tracks: names, sure: armed.every(live('armed')) };
    }
    const [selected, ...more] = tracks.filter((t) => t.selected);
    if (!selected || more.length) return { tracks: '', sure: false };
    const sure = allTracksSeen === true && tracks.every((t) => t.armed === false && live('armed')(t)) && live('selected')(selected);
    return { tracks: called(selected), sure };
  }

  function edit(place: number | 'song', { field, before, after, ours, replaced }: Change): void {
    const key = `${place} ${field}`;
    if (replaced) {
      if (ours) return;
      shuffled = true;
      wait();
      return;
    }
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
    if (shuffled && (all || was !== 'recording')) {
      shuffled = false;
      lines.unshift('Tracks were added, moved, deleted or renamed. A number may mean another track now. The ones in logic_session are right.');
    }
    if (lines.length) tell({ text: lines.join('\n'), tags: ['logic:edit'], level: 'companion' });
    const [selected, ...more] = session.tracks.filter((t) => t.selected);
    if (selected && !more.length && ready.some((e) => e.field === 'selected')) {
      tell({ text: `Selected: ${called(selected)}.`, tags: ['logic:select'], level: 'busy' });
    }
  }

  function sentences(ready: Edit[]): string[] {
    const lines: string[] = [];
    const places = [...new Set(ready.map((e) => e.place))].sort((a, b) => (Number(a) || 0) - (Number(b) || 0));
    for (const place of places) {
      const here = ready.filter((e) => e.place === place);
      const track = session.tracks.find((t) => t.number === place);
      const renamed = here.some((e) => e.field === 'name'); // then both names follow
      const who = track ? `Track ${renamed ? place : called(track)}` : 'Song';
      lines.push(`${who}: ${here.map(wording).join(', ')}`);
    }
    if (ready.some((e) => e.moving && e.place !== 'song')) lines.push('Some of this can be automation, not a person.');
    return lines;
  }
}

/** "17 1 1 1", as Logic shows it. A part that isn't shown counts as 1. */
function placeOf(position: unknown): Place | undefined {
  const [bar, beat = 1, division = 1, tick = 1] = String(position).split(/[ .]+/).map(Number);
  return bar === undefined || Number.isNaN(bar) ? undefined : [bar, beat, division, tick];
}

function isAfter(a: Place, b: Place): boolean {
  const differs = a.findIndex((value, i) => value !== b[i]);
  return differs >= 0 && a[differs]! > b[differs]!;
}

const isBarLine = ([, ...rest]: Place) => rest.every((value) => value === 1);
const shown = (place: Place) => (isBarLine(place) ? `${place[0]}` : `${place[0]}.${place[1]}`);

/** As a part is written, the last bar included: from 9.1 to 17.1 is "bars 9-16". */
function range(from: Place, to: Place): string {
  if (!isBarLine(from) || !isBarLine(to)) return `from bar ${shown(from)} to ${to[0]}.${to[1]}`;
  return to[0] - from[0] === 1 ? `bar ${from[0]}` : `bars ${from[0]}-${to[0] - 1}`;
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
