import { isAbsolute } from 'node:path';
import { backToRest } from '../curves.js';
import type { Desk } from '../desk.js';
import { canList } from '../event-list.js';
import { notAtRest, unsaid } from '../logic.js';
import type { Part, Session, Track, Transport } from '../logic.js';
import { takeTrack } from '../midi-in.js';
import { NOTATION, parsePart, pitchName } from '../notes.js';
import type { OurTracks } from '../ours.js';
import { automationAside, makeRoom } from '../panes.js';
import { playPart, type Played } from '../play.js';
import type { Tool } from '../server.js';
import { switchOff } from '../switch-off.js';
import { MAY_GO_ON, outOfSight } from '../tracklist.js';
import { quoted } from '../view.js';
import type { Front, MidiWire, UiWire, Wires } from '../wires.js';
import { addTrack, notNow, sameProject } from './add-track.js';
import type { Lender, Saw } from './add-track.js';
import { canDraw } from './automate.js';
import { asName, nameIt } from './name-it.js';
import { fromTheTop, inTheWay, notNowFor, notYet, placeScore, scoreOf } from './place-part.js';
import type { Placing, Score } from './place-part.js';
import { canRemove } from './remove-track.js';
import { canReplace, replaceBars } from './replace.js';
import { canShow } from './show.js';

/** A part that ends after this bar is only recorded if the agent has said that it can wait. */
const SOON = 24;
/** Guess. From here on, in ticks, it is worth saying how far off notes may be. The check has to show how much Logic's display jitters by itself. */
const UNEVEN = 20;

/** Hears the tempo Logic ran at during our take; undefined if it had more than one. */
export type Timed = (bpm: number | undefined) => void;

/**
 * Records a part, played live, onto a new track of its own. It never touches
 * a track that was there before: if another one would record too, nothing starts.
 */
export async function writePart(part: Part, wires: Wires, desk: Desk, cancelled: AbortSignal, saw?: Saw, timed?: Timed, mixer?: Lender, ours?: OurTracks): Promise<string> {
  if (part.notes.length === 0) throw new Error('The part has no notes. Nothing was done.');
  const { ui } = wires;
  if (!ui) throw new Error("Logic's menus are closed to us: macOS Accessibility isn't allowed for this program. logic_check says how the person can allow it. Nothing was done.");
  const why = notReady(desk.transport);
  if (why) throw new Error(`${why}. Nothing was done.`);
  const seen = await ui.front();
  const later = notNow(seen);
  if (later) throw new Error(`${later}. Nothing was done.`);
  const before = await ui.tracks(seen);
  const listening = othersListening(before.tracks) ?? withoutHeader(before);
  if (listening) throw new Error(`${listening}. Nothing was done.`);

  const off = await switchOff(desk, ui, seen, ['cycle']).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); }); // or the take would go round
  let answer: string;
  try {
    answer = await ontoNewTrack(seen, part, wires, ui, desk, cancelled, saw, timed, mixer, ours);
  } catch (error) {
    throw new Error([(error as Error).message, await off.giveBack()].filter(Boolean).join(' '));
  }
  return [answer, await off.giveBack()].filter(Boolean).join(' ');
}

/** All of it that changes something in the song `seen`. Cycle is off by now. */
async function ontoNewTrack(seen: Front, part: Part, wires: Wires, ui: UiWire, desk: Desk, cancelled: AbortSignal, saw?: Saw, timed?: Timed, mixer?: Lender, ours?: OurTracks): Promise<string> {
  const added = await addTrack(wires, cancelled, saw, mixer, 'instrument', undefined, ours);
  if ('unknown' in added) throw new Error(`Unknown: a new track was asked for once, but ${added.unknown}. No note was played. Look with logic_session before you try again, or there may be two.`);
  const { track } = added;
  const called = `track ${track.number}${track.name === undefined ? '' : ` ${quoted(track.name, 60)}`}`;
  const empty = (reason: string) => new Error(`${reason}. The new ${called} is there and empty; no note was played.`);

  const refused = (error: unknown): never => { throw empty(reasonOf(error)); };

  // Everything above took a while. Look once more, right before the take.
  const now = await ui.front().catch(refused);
  if (!sameProject(now, seen)) throw empty('Another project is in front now');
  const wait = notNow(now);
  if (wait) throw empty(wait);
  const start = await desk.toStart().catch(refused);
  if (!start.confirmed) throw empty("Logic didn't show that it went to bar 1");
  await desk.readyToRecord().catch(refused); // first, so that nothing waits between the list and the press
  const list = await ui.tracks(now).catch(refused);
  if (!list.all) throw empty("The track list couldn't be read to its end"); // without "try again": that would make a second track
  const [selected, ...more] = list.tracks.filter((one) => one.selected);
  if (!selected || more.length || selected.number !== track.number || selected.name !== track.name) throw empty("It isn't the one selected track, so the notes would go elsewhere");
  const other = othersListening(list.tracks.filter((one) => one !== selected)) ?? withoutHeader(list) ?? notReady(desk.transport)
    ?? (desk.transport.cycle ? 'Somebody has just switched cycle on, and the take would go round' : undefined);
  if (other) throw empty(other);
  if (cancelled.aborted) throw empty('Cancelled');
  ours?.taking(track.number);
  const take = await desk.record().catch((error) => {
    ours?.wrote(track.number, undefined, []);
    return refused(error);
  });
  if (!take.confirmed) {
    ours?.wrote(track.number, undefined, undefined);
    throw new Error(`Unknown: record was pressed once, but Logic didn't show that it records. No note was played. Look whether it does; ${called} is new and was empty.`);
  }

  /** Asked before every note, so that none of ours ends up in a take that someone else starts. */
  const over = () => {
    if (cancelled.aborted) return 'Cancelled';
    if (!desk.takeIsOurs) return 'The take was stopped, not by us';
    return desk.transport.state === 'recording' ? undefined : 'Logic no longer shows that it records';
  };
  let played: Played | undefined;
  let trouble = '';
  let begun = false;
  const keys: MidiWire = { ...wires.keys, send: (message, at) => { begun = true; wires.keys.send(message, at); } };
  try {
    played = await playPart(part, { keys, clock: wires.clock }, (listener) => desk.onTime(listener), over);
  } catch (error) {
    trouble = reasonOf(error);
  }
  let still = await endTake(desk); // also when we were cancelled
  const count = part.notes.length === 1 ? '1 note' : `${part.notes.length} notes`;
  const wrote = played ? `${count} in ${bars(part)}` : begun ? `what was played of ${count}` : undefined;
  ours?.wrote(track.number, wrote, still ? undefined : await ui.front().then((front) => ui.regions?.(front, track.number)).catch(() => undefined));
  const shaped = begun ? (part.curves ?? []).map(({ shape }) => shape).filter((shape) => shape !== 'pedal') : []; // the pedal is up by now
  // Only once nothing records any more, or it would end up in the take.
  if (begun && !still) for (const bytes of backToRest(part)) wires.keys.send(Uint8Array.from(bytes));
  else if (shaped.length) still += ` The instrument's ${shaped.join(' and ')} may still be where the part left off.`;
  if (!played && !begun) throw new Error(`${empty(trouble).message}${still}`);
  if (!played) throw new Error(`${trouble}. The part is not complete: ${called} holds what was played until then.${still}`);
  timed?.(played.furthest > UNEVEN ? undefined : played.bpm);

  const pitches = part.notes.map((note) => note.pitch);
  const [low, high] = [Math.min(...pitches), Math.max(...pitches)];
  const range = low === high ? pitchName(low) : `${pitchName(low)} to ${pitchName(high)}`;
  const late = played.latestMs > 10 ? ` The latest left ${Math.round(played.latestMs)} ms late, because this computer was busy.` : '';
  const uneven = played.furthest > UNEVEN
    ? ` Logic's time didn't run evenly meanwhile, so notes may be off by up to ${played.furthest} ticks (a quarter has 960). A tempo change in the song does that.` : '';
  const moved = list.tracks.at(-1)!.number > track.number ? ' Every track below it has moved down by one.' : '';
  const moves = part.curves ? ` with ${part.curves.map(({ shape, called = shape }) => called).join(' and ')},` : '';
  const deaf = part.curves?.some(({ shape }) => shape === 'expression' || shape === 'mod') ? ' Not every instrument answers to expression or mod.' : '';
  const answer = `Played ${count}, ${range},${moves} into ${bars(part)} of the new ${called}, at ${played.bpm} bpm.${moved}${uneven}${late} `
    + (canList(ui) ? `Nobody has checked the notes in Logic: logic_read_part gives them back as text${canShow(ui) ? ', and logic_show with what: "piano roll" opens them for the person' : ''}.`
      : canShow(ui) ? `Nobody has checked the notes in Logic: logic_show with what: "piano roll" opens them for the person${ui.photo ? ', and then logic_look with picture: true shows them to you' : ''}.` : "Logic doesn't show us the notes, so listen to them.")
    + " Its instrument was not chosen by us" + (ui?.strip ? ': logic_sound does that.' : '.') + deaf;
  if (still) throw new Error(`${still.trim()} ${answer}`); // the notes are there, but it isn't plainly done
  return answer;
}

/** Ends our take, and only ours. Returns what to say if Logic may be recording all the same. */
async function endTake(desk: Desk): Promise<string> {
  let why = "it didn't show that it stopped";
  try {
    if ((await desk.endOurTake()).confirmed) {
      desk.leaves();
      return '';
    }
  } catch (error) {
    why = reasonOf(error);
  }
  const { state } = desk.transport;
  if (state === 'stopped' || state === 'playing') return '';
  return ` Logic ${state === 'recording' ? 'is' : 'may still be'} recording, and was left alone: ${why}.`;
}

/** Why something was refused, without a "Nothing was done" or "pressed" that isn't true any more. */
function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed))?\.?$/, '');
}

function notReady(transport: Transport): string | undefined {
  return notAtRest(transport) ?? (transport.cycle === undefined ? unsaid('cycle is on') : undefined);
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

function withoutHeader(list: Parameters<typeof outOfSight>[0]): string | undefined {
  const numbers = outOfSight(list);
  if (numbers) return `Logic's window doesn't show these tracks: ${numbers}. They may be hidden or in a closed stack, and if one of them is armed, the notes would be recorded there too`;
  return list.more ? `${MAY_GO_ON}, and if one of them is armed, the notes would be recorded there too. Someone has to scroll the tracks down to their end first` : undefined;
}

function bars({ from, bars: count }: Part): string {
  return count === 1 ? `bar ${from}` : `bars ${from}-${from + count - 1}`;
}

interface Wish { part: string; from?: string; track?: number; name?: string; bar?: number; onTop?: boolean; replace?: string; theirs?: boolean }

/** For every tool that lays notes onto tracks: automation is out of the way meanwhile, and the track that Logic makes for them has room in sight. */
export function layer(placing: Placing) {
  const { ui } = placing;
  const running = () => notAtRest(placing.desk.transport);
  const aside = automationAside(placing);
  /** Room in sight for so many more tracks, and what to say if something was pressed for it. If anything is in the way, nothing is, and the checks after this say what. */
  const room = async (added: number, cancelled: AbortSignal): Promise<string | undefined> => {
    try {
      const front = await ui.front();
      if (notNowFor(front) ?? running() ?? await inTheWay(ui, front)) return undefined;
      return await makeRoom(placing, front, await ui.tracks(front), added, cancelled);
    } catch {
      return undefined;
    }
  };
  return {
    running,
    aside,
    /** Where nothing can move the playhead, only bar 1 can be reached. Then the region begins there, with silence before the first note. */
    inReach: (score: Score) => (ui.playhead ? score : fromTheTop(score)),
    /** `added`: how many tracks the list gets for it, also if one of them goes again. */
    lay: async (added: number, cancelled: AbortSignal, write: () => Promise<string>): Promise<string> => {
      await placing.desk.rest();
      return aside.during(async () => {
        await aside.hide().catch((error) => { throw new Error(`${reasonOf(error)}. No notes were written.`); });
        // The track that Logic makes for the notes comes at the very end, and out of sight it isn't even listed.
        const pressed = await room(added, cancelled);
        if (!pressed) return write();
        const said = await write().catch((error: Error) => { throw new Error(`${error.message.replace('Nothing was done.', 'Nothing was written.')} ${pressed}`); });
        return `${said}\n\n${pressed}`;
      });
    },
  };
}

/** Writes parts into the song without playing them: onto a track that is there, or onto a new one. */
export function placePartTool(placing: Placing): Tool {
  const { ui } = placing, { running, aside, inReach, lay } = layer(placing);
  const swapping = canReplace(ui) ? { ...placing, ui } : undefined;
  const read = async ({ part, from, bar }: Wish): Promise<Score> => {
    if (from === undefined) {
      return inReach({ ...scoreOf(parsePart(part, placing.time?.())), ...(bar !== undefined && { from: bar }) });
    }
    if (!isAbsolute(from)) throw new Error(`${quoted(from, 200)} needs its whole path, from the first slash on`);
    const bytes = await placing.read(from).catch((error) => { throw new Error(`${quoted(from, 200)} can't be read: ${reasonOf(error)}`); });
    const fromBar1 = bar === undefined && !placing.ui.playhead;
    return inReach({ ...takeTrack(bytes, part, { fromBar1 }), ...(bar !== undefined && { from: bar }) });
  };

  return {
    name: 'logic_write_part',
    description: 'Write notes into the song, as a region that the person can open in the Piano Roll. They go onto an instrument track that is there, with its sound; '
      + "without `track` they get a new one below the selected track and those you have put there before, with the sound Logic gives new tracks" + (ui.strip ? '; logic_sound gives it another' : '') + ". Nothing is played, so a long part doesn't take longer. "
      + 'Logic first makes a track of its own for the notes, at the end of the list, and that one is deleted again once it is empty. '
      + 'If Logic plays, it stands still for this, and then plays on. If something lies in those bars already, nothing happens unless you say onTop. One part is for one track. '
      + (swapping ? 'To change some bars of what is there, say which with `replace`: all else in that region stays as it was, to the tick. ' : '')
      + (canDraw(ui) ? 'For a level that moves over the whole track, take logic_automate; the expression line is for a swell inside this part. ' : '')
      + (ui.playhead ? '' : "Nothing here can move Logic's playhead yet, so each new region begins at bar 1, with silence before the notes: write all that a track is to play as one part. ")
      + 'Write the notes yourself, or take them from a MIDI file with `from`: its tempo and markers stay out of the song.\n\n'
      + NOTATION,
    effect: 'edits',
    busy: 'Logic is taking in a part',
    args: {
      part: { type: 'string', description: 'The notes, in the notation above. With `from`: what the track is called in that file' },
      from: { type: 'string', description: 'The whole path of a MIDI file (.mid) to take the notes from, with all their controllers and bends' },
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. Goes with `name`" },
      name: { type: 'string', minLength: 1, description: 'With `track`: its name, as a check, because numbers change when tracks are moved. Without: what the new part is to be called' + (placing.rename ? ', and its track with it' : '') },
      bar: { type: 'integer', minimum: 1, description: 'Moves the whole part so that it begins at this bar. Left out, it lies where its own bar numbers say' },
      onTop: { type: 'boolean', description: 'true adds the notes although something lies in those bars already. Both sound then' },
      ...(swapping && {
        replace: { type: 'string', minLength: 1, description: '"9-16", or "9" for one bar: in these bars `part` takes the place of the notes that are there. A pedal, swell or other controller stays, unless the part has a line for it. Needs `track` and `name`' },
        theirs: { type: 'boolean', description: "With `replace`: true if the person wants it, although the region isn't yours, or somebody has worked on it since" },
      }),
    },
    required: ['part'],
    run: async (wish: Wish, cancelled) => {
      const { track, name, onTop, replace } = wish;
      if (replace !== undefined && swapping) {
        if (track === undefined || name === undefined) throw new Error('With replace, say track and name, too: where the region lies. Nothing was done.');
        if (wish.from !== undefined || wish.bar !== undefined || onTop) throw new Error('With replace, the part is text with its own bar numbers, and nothing comes on top of anything. Leave from, bar and onTop out. Nothing was done.');
        return aside.during(() => replaceBars({ part: wish.part, bars: replace, number: track, name, theirs: wish.theirs }, swapping, aside, running, cancelled));
      }
      if (wish.theirs !== undefined) throw new Error('theirs only goes with replace. Nothing was done.');
      const title = wish.from === undefined ? undefined : wish.part;
      if (track !== undefined && name === undefined) throw new Error(`Track ${track} needs its name too, as a check. Nothing was done.`);
      const wanted = track === undefined ? asName(name ?? title ?? '') : undefined;
      if (track === undefined && name !== undefined && wanted === undefined) throw new Error('name has to be one line with something in it, 100 characters at most. Nothing was done.');
      const score = await read(wish).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was done.`); });
      const write = async (): Promise<string> => {
        if (track !== undefined) {
          return placeScore(score, title ?? name!, { number: track, name: name!, onTop }, placing, cancelled).catch((error: Error) => {
            if (swapping && wish.from === undefined && error.message.endsWith('onTop: true.')) throw new Error(`${error.message} To put them in place of what is there, say which bars with replace.`);
            throw error;
          });
        }
        const why = running() ?? await notYet(placing.ui);
        if (why) throw new Error(`${why}. Nothing was done.`);
        const added = await addTrack(placing, cancelled, placing.saw, placing.mixer, 'instrument', undefined, placing.ours);
        if ('unknown' in added) throw new Error(`Unknown: a new track was asked for once, but ${added.unknown}. No notes were written. Look with logic_session before you try again, or there may be two.`);
        const { number, name: given } = added.track;
        if (given === undefined) throw new Error(`Track ${number} is new and empty, but Logic doesn't say what it is called. No notes were written.`);
        // Logic calls a new track after its sound, like every other with that sound. While it is still empty, it gets the part's name. Without that the notes go in all the same.
        const { called, says } = await nameIt(placing.rename, { number, name: given, cancelled }, wanted);
        return placeScore({ ...score, ...says && { remarks: [...score.remarks ?? [], says] } }, wanted ?? title ?? called, { number, name: called }, placing, cancelled).catch((error: Error) => {
          throw new Error(`${error.message.replace(/ Nothing was done\.$/, '')} Track ${number} ${quoted(called, 60)} is new.${says ? ` ${says}` : ''}`);
        });
      };
      return lay(track === undefined ? 2 : 1, cancelled, write);
    },
  };
}

/** The way back where no window can be used: plays them live. */
export function writePartTool(wires: Wires, desk: Desk, session: () => Session, saw?: Saw, timed?: Timed, mixer?: Lender, ours?: OurTracks): Tool {
  return {
    name: 'logic_write_part',
    description: 'Write notes into the song. Each part gets a new software instrument track of its own, below the selected one and those you have put there before; you need no logic_add_track first. '
      + (wires.ui?.strip ? 'Its sound is the one Logic gives new tracks, for drums too, until logic_sound gives it another. '
        : "Its sound is the one Logic gives new tracks. Choosing another isn't possible yet, and drums come out as notes of that sound too, so tell the person. ")
      + 'Nothing that is there already changes. To correct a part, write all of it again: that makes another track, and the old one goes on playing beside it, so '
      + (canRemove(wires.ui) ? 'take that one back with logic_remove_track once the new one is there. ' : 'mute it or ask the person to. ')
      + 'The notes are played live while Logic records, always from bar 1, so a part that ends in bar 40 takes as long as 40 bars.\n\n'
      + NOTATION,
    effect: 'edits',
    busy: 'Logic is recording a part',
    args: {
      part: { type: 'string', description: 'The notes, in the notation above' },
      canWait: { type: 'boolean', description: `true goes ahead with a part that ends after bar ${SOON}, although Logic is busy recording for as long as the song takes up to there` },
    },
    required: ['part'],
    run: ({ part: text, canWait }: { part: string; canWait?: boolean }, cancelled) => {
      const part = parsePart(text, session().timeSignature);
      const last = part.from + part.bars - 1;
      if (last > SOON && !canWait) throw new Error(`This would record from bar 1 to the end of bar ${last}${duration(last, part.time, session().tempo)}. If that is fine, call again with canWait: true. Nothing was done.`);
      return writePart(part, wires, desk, cancelled, saw, timed, mixer, ours);
    },
  };
}

function duration(count: number, time: string, bpm: number | undefined): string {
  if (bpm === undefined) return ', in real time';
  const [beats = 4, unit = 4] = time.split('/').map(Number);
  const seconds = Math.round((count * beats * 4 / unit) * 60 / bpm);
  return seconds < 120 ? `, about ${seconds} s` : `, about ${Math.round(seconds / 60)} minutes`;
}
