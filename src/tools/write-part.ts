import type { Change, Part, Session, Track, Transport } from '../logic.js';
import { NOTATION, parsePart, pitchName } from '../notes.js';
import { playPart, type OnTime, type Played } from '../play.js';
import type { Tool } from '../server.js';
import { quoted } from '../view.js';
import type { Wires } from '../wires.js';
import { addTrack, notNow, sameProject } from './add-track.js';
import type { Saw } from './add-track.js';

/**
 * What recording needs from the control surface. A call rejects if it pressed
 * nothing, with the reason; otherwise it tells whether Logic showed the result.
 */
export interface Deck {
  readonly transport: Transport;
  readonly onTime: OnTime;
  /** Bar 1, from standstill. */
  toStart(): Promise<Pick<Change<unknown>, 'confirmed'>>;
  /** Waits until the surface can tell what is armed among the strips it shows, and presses nothing. */
  readyToRecord(): Promise<void>;
  /** From standstill, at once. */
  record(): Promise<Pick<Change<unknown>, 'confirmed'>>;
  /** From our confirmed record() until Logic shows that it stopped or only plays, whoever did that. A take after it isn't ours. */
  readonly takeIsOurs: boolean;
  /** Ends the take that our record() began. Rejects if that one is over, so that it never ends a person's own. */
  endOurTake(): Promise<Pick<Change<unknown>, 'confirmed'>>;
}

/** A part that ends after this bar is only recorded if the agent has said that it can wait. */
const SOON = 24;

/**
 * Records a part, played live, onto a new track of its own. It never touches
 * a track that was there before: if another one would record too, nothing starts.
 */
export async function writePart(part: Part, wires: Wires, deck: Deck, cancelled: AbortSignal, saw?: Saw): Promise<string> {
  if (part.notes.length === 0) throw new Error('The part has no notes. Nothing was done.');
  const { ui } = wires;
  if (!ui) throw new Error("Logic's menus are closed to us: macOS Accessibility isn't allowed for this program. Nothing was done.");
  const why = notReady(deck.transport);
  if (why) throw new Error(`${why}. Nothing was done.`);
  const seen = await ui.front();
  const later = notNow(seen);
  if (later) throw new Error(`${later}. Nothing was done.`);
  const { tracks } = await ui.tracks(seen);
  const listening = othersListening(tracks) ?? withoutHeader(tracks);
  if (listening) throw new Error(`${listening}. Nothing was done.`);

  const added = await addTrack(wires, cancelled, saw);
  if ('unknown' in added) throw new Error(`Unknown: a new track was asked for once, but ${added.unknown}. No note was played. Look at the track list before you try again, or there may be two.`);
  const { track } = added;
  const called = `track ${track.number}${track.name === undefined ? '' : ` ${quoted(track.name, 60)}`}`;
  const empty = (reason: string) => new Error(`${reason}. The new ${called} is there and empty; no note was played.`);

  const refused = (error: unknown): never => { throw empty(reasonOf(error)); };

  // Everything above took a while. Look once more, right before the take.
  const now = await ui.front().catch(refused);
  if (!sameProject(now, seen)) throw empty('Another project is in front now');
  const wait = notNow(now);
  if (wait) throw empty(wait);
  const start = await deck.toStart().catch(refused);
  if (!start.confirmed) throw empty("Logic didn't show that it went to bar 1");
  await deck.readyToRecord().catch(refused); // first, so that nothing waits between the list and the press
  const list = await ui.tracks(now).catch(refused);
  if (!list.all) throw empty("The track list couldn't be read to its end");
  const [selected, ...more] = list.tracks.filter((one) => one.selected);
  if (!selected || more.length || selected.number !== track.number || selected.name !== track.name) throw empty("It isn't the one selected track, so the notes would go elsewhere");
  const other = othersListening(list.tracks.filter((one) => one !== selected)) ?? withoutHeader(list.tracks) ?? notReady(deck.transport);
  if (other) throw empty(other);
  if (cancelled.aborted) throw empty('Cancelled');
  const take = await deck.record().catch(refused);
  if (!take.confirmed) {
    throw new Error(`Unknown: record was pressed once, but Logic didn't show that it records. No note was played. Look whether it does; ${called} is new and was empty.`);
  }

  /** Asked before every note, so that none of ours ends up in a take that someone else starts. */
  const over = () => {
    if (cancelled.aborted) return 'Cancelled';
    if (!deck.takeIsOurs) return 'The take was stopped, not by us';
    return deck.transport.state === 'recording' ? undefined : 'Logic no longer shows that it records';
  };
  let played: Played | undefined;
  let trouble: string | undefined;
  try {
    played = await playPart(part, wires, (listener) => deck.onTime(listener), over);
  } catch (error) {
    trouble = reasonOf(error);
  }
  const still = await endTake(deck); // also when we were cancelled
  if (!played) throw new Error(`${trouble}. The part is not complete: ${called} holds what was played until then.${still}`);

  const pitches = part.notes.map((note) => note.pitch);
  const [low, high] = [Math.min(...pitches), Math.max(...pitches)];
  const range = low === high ? pitchName(low) : `${pitchName(low)} to ${pitchName(high)}`;
  const count = part.notes.length === 1 ? '1 note' : `${part.notes.length} notes`;
  const late = played.latestMs > 10 ? ` The latest left ${Math.round(played.latestMs)} ms late, because this computer was busy.` : '';
  const moved = list.tracks.at(-1)!.number > track.number ? ' Every track below it has moved down by one.' : '';
  const { position } = deck.transport;
  const playhead = position === undefined ? '' : ` The playhead is at ${quoted(position)} now.`;
  return `Played ${count}, ${range}, into ${bars(part)} of the new ${called}, at ${played.bpm} bpm.${moved}${late}${still}${playhead} `
    + "Logic doesn't show us the notes, so listen to them. Its instrument was not chosen by us.";
}

/** Ends our take, and only ours. Returns what to say if Logic may be recording all the same. */
async function endTake(deck: Deck): Promise<string> {
  let why = "it didn't show that it stopped";
  try {
    if ((await deck.endOurTake()).confirmed) return '';
  } catch (error) {
    why = reasonOf(error);
  }
  const { state } = deck.transport;
  if (state === 'stopped' || state === 'playing') return '';
  return ` Logic ${state === 'recording' ? 'is' : 'may still be'} recording, and was left alone: ${why}.`;
}

/** Why something was refused, without a "Nothing was done" or "pressed" that isn't true any more. */
function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed))?\.?$/, '');
}

function notReady({ state, cycle }: Transport): string | undefined {
  if (state !== 'stopped') return state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first';
  if (cycle !== false) return cycle ? 'Cycle is on, and the take would go round; turn it off first' : "Logic hasn't said whether cycle is on";
  return undefined;
}

/** Notes go to every armed track, not only to the selected one. */
function othersListening(tracks: Track[]): string | undefined {
  const armed = tracks.filter((track) => track.armed !== false);
  if (armed.length === 0) return undefined;
  const names = armed.slice(0, 4).map(({ number, name }) => (name === undefined ? String(number) : `${number} ${quoted(name)}`)).join(', ');
  const known = armed.every((track) => track.armed);
  return known
    ? `Armed: ${names}. The notes would be recorded there too; disarm first`
    : `It isn't known whether these are armed, and then the notes would be recorded there too: ${names}`;
}

/** Such tracks leave gaps in the numbers. At the end of the list nobody would notice. */
function withoutHeader(tracks: Track[]): string | undefined {
  const gaps: string[] = [];
  let next = 1;
  for (const { number } of tracks) {
    if (number > next) gaps.push(number - next === 1 ? `${next}` : `${next}-${number - 1}`);
    next = number + 1;
  }
  if (gaps.length === 0) return undefined;
  return `Logic's window doesn't show these tracks: ${gaps.join(', ')}. They may be hidden or in a closed stack, and if one of them is armed, the notes would be recorded there too`;
}

function bars({ from, bars: count }: Part): string {
  return count === 1 ? `bar ${from}` : `bars ${from}-${from + count - 1}`;
}

export function writePartTool(wires: Wires, deck: Deck, session: () => Session, saw?: Saw): Tool {
  return {
    name: 'logic_write_part',
    description: 'Write notes into the song: they are recorded, played live, onto a new software instrument track below the selected one. '
      + 'What is already there stays as it is; to change a part, write the whole part again and it gets a track of its own. '
      + 'Recording runs in real time and always from bar 1, so a part that ends in bar 40 takes as long as 40 bars.\n\n'
      + NOTATION,
    effect: 'edits',
    busy: 'Logic is recording a part',
    args: {
      part: { type: 'string', description: 'The notes, in the notation above' },
      canWait: { type: 'boolean', description: `Needed for a part that ends after bar ${SOON}: yes, take the time from bar 1 on` },
    },
    required: ['part'],
    run: ({ part: text, canWait }: { part: string; canWait?: boolean }, cancelled) => {
      const part = parsePart(text);
      const last = part.from + part.bars - 1;
      if (last > SOON && !canWait) throw new Error(`This would record from bar 1 to the end of bar ${last}${duration(last, part.time, session().tempo)}. If that is fine, call again with canWait: true. Nothing was done.`);
      return writePart(part, wires, deck, cancelled, saw);
    },
  };
}

function duration(count: number, time: string, bpm: number | undefined): string {
  if (bpm === undefined) return ', in real time';
  const [beats = 4, unit = 4] = time.split('/').map(Number);
  const seconds = Math.round((count * beats * 4 / unit) * 60 / bpm);
  return seconds < 120 ? `, about ${seconds} s` : `, about ${Math.round(seconds / 60)} minutes`;
}
