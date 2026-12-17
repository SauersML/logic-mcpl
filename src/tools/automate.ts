import { ANY_KNOB, LINE_NOTATION, marksOf, mayComeEarly, parseLine, placeOf, placeText, stretchBefore, stretchText, through, type Mark, type Moving, type Written } from '../automation.js';
import type { Desk } from '../desk.js';
import { doing } from '../doing.js';
import type { Lines, OurLine } from '../lines.js';
import { notAtRest } from '../logic.js';
import type { Mixer } from '../mixer.js';
import { near, onTheStrip, theKnob, type Knobs, type Mover, type Seen } from '../movers.js';
import { automationAside, type Aside, type Changed } from '../panes.js';
import type { Known, LookAt } from '../picture.js';
import { hasStrip, needsWindow, opensWindows } from '../plug-in.js';
import type { Tool } from '../server.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, Front, Region, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';

/**
 * One point for each corner of the line: playhead there, fader there, then
 * Logic's own menu item makes the point. All names are from Apple's guide and
 * Logic's texts; nobody has pressed them yet.
 */
const LOGIC = {
  point: ['Mix', 'Create Track Automation', 'Create 1 Automation Point for Visible Parameter'],
};
/** Each point takes about three seconds. Guess. 48 places can be asked for; at both ends the line needs one more, to meet what was there. */
const MOST_POINTS = 50;
/** And with canWait: about thirteen minutes. Hosts are asked to wait fifteen for one call. */
const MOST_WAITED_FOR = 200;
/** How long so many corners take. Guess, until the real Logic has drawn some. */
export const minutesFor = (corners: number) => corners * 4 / 60;
/** An old line of ours is looked at before it is drawn over: at its corners, and once between two of them. So many looks take as long as one new corner. Guess. */
const LOOKS_A_CORNER = 4;
/** The most places where we look, in one stretch, whether something moves there already: at the beginnings of bars, and at our own corners. */
const MOST_LOOKS = 24;
/** If nobody can tell where the song ends, we look this many bars behind our last corner. */
const FURTHER = [1, 2, 4, 8, 16, 32, 64];
/** How long the playhead may take. Guess. */
const MOVES_MS = 3000;
/** Guess. After a jump the faders follow the old line, and the mixer leaves one alone that has just moved. */
const FOLLOWS_MS = 600;
/** How long Logic needs for a new point. Guess. */
const DRAWS_MS = 300;
/** Logic writes over the names for two seconds after a fader has moved, and then nobody can tell the strips apart. */
const LOOKS = 5;
const LOOK_AGAIN_MS = 1000;

type LineUi = UiWire & Required<Pick<UiWire, 'playhead' | 'lane'>>;
export const canDraw = (ui: UiWire | undefined): ui is LineUi => ui?.playhead !== undefined && ui.lane !== undefined;

export interface Drawing {
  ui: LineUi;
  desk: Desk;
  mixer: Pick<Mixer, 'select' | 'levels' | 'setVolume' | 'setPan'>;
  /** Missing where a plug-in's knobs can't be turned yet. */
  knobs?: Knobs;
  clock: Clock;
  /** Remembers each point that we draw. Only so can a line be corrected. */
  lines?: Lines;
  /** The song's time signature, if anyone has said it. */
  time(): string | undefined;
  lookAt: LookAt;
  /** Hears whether automation is shown now and wasn't before. */
  ours?: Changed;
  /** Hears how long it took. All our times are guesses until the real Logic has drawn some lines. */
  log?(line: string): void;
}
interface Asked { track?: number; name: string; what: string; plugin?: string; slot?: number; curve: string; canWait?: boolean; keep?: boolean }

/** Where Logic's own windows can't be used for it yet. It works only with what inCopy() adds. */
export function automateElsewhere(): Tool {
  return {
    name: 'logic_automate',
    description: `Make a track's volume, pan or send to a bus move during the song, as Logic's own track automation, which the person sees and can go on editing. For a level that stays, take logic_set_track; for a swell inside one part, its expression line in logic_write_part.\n\n${LINE_NOTATION}\n\n`
      + "In the song that is open in Logic it can't be done yet: give song.",
    effect: 'edits',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. Needed if several have the same name" },
      name: { type: 'string', minLength: 1, description: 'Its full name' },
      what: { type: 'string', description: 'volume, pan, or a send by its bus: "send to bus 3"' },
      curve: { type: 'string', description: 'The line, in the notation above' },
      keep: { type: 'boolean', description: 'true refuses if anything moves there already' },
    },
    required: ['name', 'what', 'curve'],
    run: () => { throw new Error("In the open song no line can be drawn yet. Make a copy with logic_copy, and give its name as song. Or the person can draw it, on the track in Logic. Nothing was done."); },
  };
}

export function automateTool(drawing: Drawing): Tool {
  const aside = automationAside(drawing);
  const { ui, ours } = drawing;
  const look = async () => {
    const front = await ui.front();
    return { front, views: await ui.views?.(front) ?? {} };
  };
  /** The line stays in sight. That can be put back, however the call ends. */
  const remembering = async (work: () => Promise<string>): Promise<string> => {
    const before = await look().catch(() => undefined);
    try {
      return await work();
    } finally {
      const after = await look().catch(() => undefined);
      if (before && after && sameProject(before.front, after.front)) ours?.saw(after.front, ['Automation'], before.views, after.views);
    }
  };
  return {
    name: 'logic_automate',
    description: `Make a track's volume${drawing.knobs ? ', its pan or a knob of its plug-ins' : ' or pan'} move during the song. It draws Logic's own track automation, which the person sees and can go on editing. `
      + 'For a level that stays, take logic_set_track; for a swell inside one part, its expression line in logic_write_part. '
      + 'Afterwards it reads the line back from Logic. Nothing is played: if Logic plays, it stands still for this, and then plays on. About four seconds for each corner of the line. '
      + "A line that it has drawn itself can be corrected as long as this server runs: write those bars anew, and the answer says how they were before. Bars where anything else moves already are refused.\n\n"
      + LINE_NOTATION,
    effect: 'edits',
    busy: 'Logic is drawing an automation line',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. Needed if several have the same name" },
      name: { type: 'string', minLength: 1, description: 'Its full name' },
      what: { type: 'string', description: drawing.knobs ? 'volume, pan, or the name of a knob as its plug-in shows it, like Cutoff. Its values are written as it shows them, like 900 Hz or 45 %' : 'volume or pan' },
      ...(drawing.knobs && {
        plugin: { type: 'string', description: 'The plug-in, if several on the track have a knob of that name' },
        slot: { type: 'integer', minimum: 1, description: 'The place of the effect from the top, if the track has two of that name' },
      }),
      curve: { type: 'string', description: 'The line, in the notation above' },
      canWait: { type: 'boolean', description: `true draws a line with more than ${MOST_POINTS} corners too, up to ${MOST_WAITED_FOR}. Logic is busy with it all that time` },
      keep: { type: 'boolean', description: 'true refuses if anything moves there already, also if it is a line that this tool has drawn' },
    },
    required: ['name', 'what', 'curve'],
    run: (asked: Asked, cancelled) => remembering(() => aside.during(async () => {
      const { said, which, ...known } = await drawLine(asked, { ...drawing, aside }, cancelled);
      return `${said}\n\n${await drawing.lookAt(which, known)}`;
    })),
  };
}

/** Some points of the line are in the song, but not all, or not as they should be. */
export class HalfALine extends Error {}

/** Something moves there already, so nothing was drawn. `agrees`: whether that line is the one that was asked for, and where, for "It is as in ... at 5 of the 10 corners". */
export class MovesAlready extends Error {
  constructor(said: string, readonly agrees: { whole: boolean; where: string }) { super(said); }
}

type Drawn = { said: string; which: { number: number; name: string }; lines: NonNullable<Known['lines']>; regions?: Region[] };
type DrawnWith = Omit<Drawing, 'lookAt'> & { aside?: Pick<Aside, 'hide'> };

/**
 * Draws one line, for the tool above and for whoever puts a whole song together. If it rejects with a HalfALine, something
 * was drawn. With any other error nothing was, and the song can go on without this line. The message says what isn't as before.
 */
export async function drawLine(asked: Asked, drawing: DrawnWith, cancelled: AbortSignal): Promise<Drawn> {
  const work = () => draw(asked, drawing, cancelled);
  return drawing.knobs?.during ? drawing.knobs.during(work) : work();
}

async function draw({ track, name, what: called, plugin, slot, curve, canWait, keep }: Asked, { ui, desk, mixer, knobs, clock, time, lines, aside, log }: DrawnWith, cancelled: AbortSignal): Promise<Drawn> {
  const strip = movingOf(called, plugin ?? slot, knobs !== undefined, hasStrip(ui) && !opensWindows(ui));
  let mover = strip && onTheStrip(strip, mixer, ui);
  const song = time();
  let line = parseLine(mover?.scale ?? ANY_KNOB, curve, song);
  await desk.rest();
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));

  let tidying = false;
  /** What is in front, if Logic may be touched at all. */
  const front = async (home?: Front): Promise<Front> => {
    const running = notAtRest(desk.transport);
    if (running) throw new Error(running);
    if (cancelled.aborted && !tidying) throw new Error('Cancelled');
    const seen = await ui.front();
    const why = notNow(seen) ?? (home && !sameProject(seen, home) ? 'Another project is in front now' : undefined);
    if (why) throw new Error(why);
    return seen;
  };

  /** What Logic has refused while the plug-in's window was open. */
  const alone = new Set<string>();
  /** A step in the song's own window, which does nothing if it rejects, or nothing that a second time could spoil. Nobody has seen yet whether Logic takes it while a plug-in's window is open. If it doesn't, that window is closed for it, and opens again for the next look at the knob. */
  const inTheSong = async <T>(called: string, step: () => Promise<T>): Promise<T> => {
    if (alone.has(called)) await knobs?.rest?.();
    try {
      return await step();
    } catch (error) {
      if ((cancelled.aborted && !tidying) || !await knobs?.rest?.()) throw error;
      const done = await step();
      alone.add(called);
      return done;
    }
  };

  const laps: string[] = [];
  let since = clock.now();
  const lap = (what: string) => {
    laps.push(`${what} in ${((clock.now() - since) / 1000).toFixed(1)} s`);
    since = clock.now();
  };

  let left = 'Nothing was done';
  let drawn = 0;
  /** Puts back what we have moved, as long as no point is drawn: then Undo is the way. Says what isn't as before. */
  let putBack: (() => Promise<string>) | undefined;
  try {
    const home = await front();
    const list = await ui.tracks(home);
    const which = { ...chosen(list, { number: track, name }), cancelled };
    const title = `track ${which.number} ${quoted(which.name, 60)}`;
    const begun = desk.transport.position;
    let landed = begun; // where the playhead was after our last move
    let was: Seen | undefined; // the fader or knob, before we moved it
    let ours: Seen | undefined; // and the last place where we have put it

    const isAt = (at: number) => numbersOf(desk.transport.position).join() === placeOf(at, line).join();
    const send = async (at: number): Promise<boolean> => {
      await inTheSong('playhead', async () => ui.playhead(await front(home), ...placeOf(at, line)));
      const there = await desk.until(() => isAt(at), MOVES_MS);
      landed = desk.transport.position;
      return there;
    };
    let went = false; // whether the playhead has gone to a place in this call
    const reach = async (at: number): Promise<boolean> => {
      if (isAt(at)) {
        if (went) return true;
        // It was there before us, right after opening the song for example. A fader follows its line only when the playhead moves,
        // so until then it may show what it was without any line [guess]. So away first, and back.
        await send(at > 0 ? 0 : line.bar);
      }
      if (!await send(at)) return false;
      went = true;
      await pause(mover?.follows ?? FOLLOWS_MS);
      return true;
    };
    const goTo = async (at: number): Promise<void> => {
      if (!await reach(at)) {
        throw new Error(`The playhead was sent to ${placeText(at, line)}, and Logic shows it at ${desk.transport.position ?? "a place we can't read"}. Perhaps the song is in another time than ${line.bar / line.beat} beats a bar. If so, begin the curve with a line like: time 3/4`);
      }
    };

    // How it is now. The new line has to meet the old one, and may not have old points in it. The desk follows the selection.
    left = 'Nothing was drawn';
    let thing: Mover;
    putBack = async () => {
      const ready = await front(home).then(() => true, () => false);
      const said: string[] = [];
      if (was) {
        const { what, scale: { say } } = thing;
        const mine = { number: which.number, name: which.name };
        const now = ready ? await thing.read(mine, () => front(home)).catch(() => undefined) : undefined;
        // If it isn't where we have put it, someone has moved it since, and it is theirs.
        const back = now && (same(now, was) || (ours && same(now, ours) && await thing.put(mine, was.value).then(() => true, () => false)));
        if (!back) said.push(now && !(ours && same(now, ours)) ? `The ${what} is at ${say(now.value)}, and was at ${say(was.value)} before.` : `The ${what} may not be back at ${say(was.value)}.`);
      }
      const at = desk.transport.position;
      if (at !== begun) said.push(at === landed ? await goBack(begun, goTo, line) : ELSEWHERE); // the same goes for the playhead
      return said.filter(Boolean).join(' ');
    };
    const { confirmed } = await mixer.select(which);
    if (!confirmed) throw new Error(`${title} was selected once, and Logic doesn't show that it is. Look with logic_session before you try again`);
    if (!mover) {
      mover = await theKnob(knobs!, which.name, called, plugin, slot);
      line = parseLine(mover.scale, curve, song);
    }
    thing = mover;
    const { what, scale } = thing;
    const { say } = scale;

    let looking = 'looking at how it is now';
    /** What Logic shows with the playhead there. */
    const read = (at: number): Promise<Seen> => doing(looking, async () => {
      await goTo(at);
      for (let look = 0; look < LOOKS; look++) {
        if (look > 0) await pause(LOOK_AGAIN_MS);
        const seen = await thing.read(which, () => front(home));
        if (seen) return seen;
      }
      throw new Error(strip
        ? `The desk doesn't show the ${what} of ${title}. Perhaps the track isn't among the eight that it shows: select it with logic_set_track, and ask again`
        : `The ${what} shows no number with the playhead at ${placeText(at, line)}`);
    });
    let span = 0; // from the line's lowest value to its highest, once we know them
    const move = async (value: number): Promise<Seen> => ours = await thing.put(which, value, span);

    // An older line may be in sight, and then Logic doesn't tell where the song ends. Ours shows automation again.
    await aside?.hide().catch(() => {});
    const regions = await ui.regions?.(await front(home)).catch(() => undefined);
    const end = songEnd(regions ?? [], line);
    const before = new Map<number, Seen>();
    const old = (at: number) => before.get(at)!.value;
    const behind = (at: number) => (Math.floor(at / line.bar) + 1) * line.bar;
    const endBefore = (at: number) => `To leave what comes later as it is, end yours before that: ${curve.includes('|') ? 'write the bars it is for, like 9-12 |, not 9- |' : `add ", ${placeText(at, line).replace(/\.1$/, '')} as before"`}`;

    // What we have drawn there ourselves. Each old point gets a new one in its place, so that none stays between ours.
    const known = lines?.at({ home, number: which.number, name: which.name, lane: thing.lane, plugin: thing.plugin, slot: thing.slot, bar: line.bar, beat: line.beat }, thing.short);
    const corners = line.stretches.map(({ from, until }) => known?.corners(from, until) ?? []);
    const replaced = corners.flat().length;
    const plan = (was: (at: number) => number) => line.stretches.map((stretch, i) => through(marksOf(stretch, was), corners[i]!.map(({ at }) => at), thing.between));
    const affordable = (marks: Mark[][]): number => {
      const count = marks.flat().length, looks = line.stretches.flatMap(({ from, until }) => known?.places(from, until) ?? []).length;
      const work = count + Math.round(looks / LOOKS_A_CORNER);
      if (work <= MOST_POINTS || (canWait && work <= MOST_WAITED_FOR)) return count;
      throw new Error(`This line has ${count} corners${replaced ? `, with a new point for each of the ${replaced} that the old line has there` : ''}, and each takes about four seconds${replaced ? '. The old line is looked at first' : ''}. ${work > MOST_WAITED_FOR ? `${replaced ? 'All that is too long for one call' : `${MOST_WAITED_FOR} are the most in one call`}: write fewer bars at a time`
        : `That is about ${Math.round(minutesFor(work))} minutes in which nobody can use Logic. If that is fine, call again with canWait: true. Or write fewer bars at a time`}`);
    };
    /** Rejects if our line would run over what comes later in the old one. */
    const nothingLater = (mine: OurLine) => {
      const open = line.stretches.find(({ until }) => until === undefined);
      if (open) {
        const stop = behind(open.points.at(-1)!.at), stays = say(mine.about(stop)!), later = mine.corners(stop).find(({ value }) => say(value) !== stays);
        if (later) throw new Error(`As we have left it, the ${what} of ${title} still moves after the last place you have written, to ${say(later.value)} at ${placeText(later.at, line)}, and your line goes to the end of the song. ${endBefore(stop)}. To replace that, too, write yours up to there`);
      }
    };
    if (known && replaced && !keep) { // this needs no look, and looking takes minutes
      affordable(plan((at) => known.about(at)!));
      if (!known.unsure) nothingLater(known); // it may have been taken back, and then only a look tells
    }
    let corrects = false;
    let seenTo: number | undefined; // how far we looked, if nobody can tell where the song ends
    since = clock.now();
    for (const { from, until, points } of line.stretches) {
      const last = points.at(-1)!.at;
      const inside = [...new Set([...placesIn(from, until ?? Math.max(end ?? 0, last + 1), line.bar, points.map(({ at }) => at)), ...until === undefined ? [] : [until - 1], ...known?.places(from, until) ?? []])].sort((a, b) => a - b);
      for (const at of [from - 1, ...inside, until].filter((one): one is number => one !== undefined && one >= 0)) before.set(at, await read(at));
      if (until === undefined && end === undefined) {
        seenTo = last;
        for (const at of FURTHER.map((bars) => (Math.floor(last / line.bar) + bars) * line.bar)) {
          if (!await reach(at)) break;
          before.set(at, await read(at));
          inside.push(seenTo = at);
        }
      }
      const moves = inside.find((at) => !same(before.get(at)!, before.get(from)!));
      if (moves === undefined) continue;
      const stray = known ? known.stray(before, inside) : from;
      if (stray === undefined && !keep) {
        if (known!.unsure) nothingLater(known!); // it is still there
        corrects = true;
        continue;
      }
      const stop = behind(last);
      throw new MovesAlready(`The ${what} of ${title} moves already where you want to draw: ${say(old(from))} at ${placeText(from, line)}, ${say(old(moves))} at ${placeText(moves, line)}. ${
        until === undefined && moves > stop ? `Your line goes to the end of the song. ${endBefore(stop)}`
          : stray === undefined ? 'It is our own line, and keep leaves it as it is'
            : `${known?.spans(stray) ? `We have drawn a line there, but it isn't as we left it: ${say(old(stray))} at ${placeText(stray, line)}. ` : ''}Its old points would stay between the new ones, and we can't take them out yet. The person can, in Logic's Mix menu, or by hand on the track`}`, agreement(points, before, thing, line));
    }
    lap(`${before.size} places looked at`);
    const marks = plan(old);
    const count = affordable(marks);
    if (corrects && known!.has(marks.flat(), say)) {
      throw new MovesAlready(`The ${what} of ${title} moves like that already, and Logic shows it so at all ${before.size} places where we have looked`, agreement(line.stretches.flatMap(({ points }) => points), before, thing, line));
    }
    const earlier = corrects ? line.stretches.map((stretch, i) => stretchText(scale, stretchBefore(scale, stretch, corners[i]!, old), old, line, Infinity)).join('; ') : undefined;
    const undo = `Edit > Undo in Logic takes them back one by one${earlier === undefined ? '' : `. Before, the line there was: ${earlier}`}`;
    const heights = marks.flat().map(({ value }) => value).filter(Number.isFinite);
    span = heights.length ? Math.max(...heights) - Math.min(...heights) : 0;

    // A knob may not go as far as was asked. Better to learn that now than with half a line drawn.
    if (thing.tries) {
      was = before.get(marks[0]![0]!.at)!;
      const wanted = line.stretches.flatMap(({ points }) => points.map(({ value }) => value));
      for (const value of new Set([Math.min(...wanted), Math.max(...wanted)])) await move(value);
    }

    const isOurs = (selected: { number: number; name?: string }[]) => selected.length === 1 && selected[0]!.number === which.number && selected[0]!.name === which.name;
    /** A point lands a moment after it was asked for, on the track that is selected then, and where the playhead is then. Why the last one may be somewhere else. */
    const strayed = async (at: number): Promise<string | undefined> => {
      const seen = await ui.front().catch(() => undefined); // if that can't be told, the next step says why
      const list = seen && sameProject(seen, home) ? await ui.tracks(seen).catch(() => undefined) : undefined;
      const selected = list?.tracks.filter((one) => one.selected);
      if (selected && !isOurs(selected)) return `Someone has selected ${selected.length === 1 ? `track ${selected[0]!.number}${selected[0]!.name === undefined ? '' : ` ${quoted(selected[0]!.name, 60)}`}` : 'something else'} just after the last point was asked for. So that point, at ${placeText(at, line)}, may be there and not on this track`;
      return isAt(at) ? undefined : `The playhead has moved just after the last point was asked for, so that point may not be at ${placeText(at, line)}`;
    };

    const kept = known?.outside(line.stretches) ?? [];

    // Draw it.
    since = clock.now();
    const stands = new Map<number, number>(); // for each value that was asked for
    for (const mark of marks.flat()) {
      await doing(`drawing point ${drawn + 1} of ${count}`, async () => {
        const { at, value } = mark;
        await goTo(at);
        if (drawn === 0 && value !== old(at)) was ??= before.get(at); // most lines begin with what was there
        const stood = await move(value);
        mark.value = stood.value; // a knob has only so many places
        if (!mark.added) stands.set(value, mark.value);
        const pressed = await inTheSong('point', async () => {
          const seen = await front(home);
          const now = await ui.tracks(seen);
          if (!isOurs(now.tracks.filter((one) => one.selected))) throw new Error('Someone has selected another track');
          const shows = await ui.lane(seen, thing.lane, thing.plugin, thing.slot);
          if (shows !== thing.lane) throw new Error(`The track's automation should show ${strip ? thing.lane : quoted(thing.lane, 60)}, and ${shows === undefined ? "we can't read what it shows" : `shows ${quoted(shows)}`}`);
          if (!isAt(at)) throw new Error('Someone has moved the playhead');
          if (cancelled.aborted) throw new Error('Cancelled');
          return ui.menu(LOGIC.point, seen);
        });
        drawn++;
        putBack = undefined;
        if (pressed === 'unknown') known?.doubt();
        else known?.point(at, stood, value);
        left = `${drawn} of ${count} points were asked for, up to ${placeText(at, line)}, so the line is not complete. ${undo}`;
        if (pressed === 'unknown') throw new Error("Logic didn't answer when it was asked for the last of them, so that one may be there or not");
        await pause(DRAWS_MS);
        const why = await strayed(at);
        if (why) {
          known?.doubt();
          throw new Error(why);
        }
      });
    }
    lap(`${drawn} points drawn`);

    // And is it so? At each corner, and in the middle of each slope.
    const asked = (but: string) => `All ${count} points were asked for, but ${but}. ${undo}`;
    const wrong: string[] = [];
    const places = checks(marks), now = new Map<number, Seen>();
    for (const [looks, { at, low, high }] of places.entries()) {
      left = asked(`only ${looks} of the ${places.length} places where we check the line were looked at`);
      looking = `checking place ${looks + 1} of ${places.length}`;
      const seen = await read(at), { value, within } = seen;
      now.set(at, seen);
      if (value < low - within || value > high + within) wrong.push(`${say(value)} at ${placeText(at, line)}, not ${low === high ? say(low) : `between ${say(low)} and ${say(high)}`}`);
    }
    lap(`${places.length} places checked`);
    if (wrong.length) {
      left = asked("the line isn't as it should be");
      throw new Error(`Logic shows ${wrong.slice(0, 6).join('; ')}${wrong.length > 6 ? `; and ${wrong.length - 6} more` : ''}`);
    }

    for (const [at, seen] of [...kept, ...now]) known?.saw(at, seen);

    const nearest = [...stands].filter(([asked, now]) => say(now) !== say(asked)).map(([asked, now]) => `${say(now)} for ${say(asked)}`);
    const there = line.stretches.map((stretch) => ({ ...stretch, points: stretch.points.map((point) => ({ ...point, value: stands.get(point.value) ?? point.value })) }));
    const [first] = line.stretches;
    const still = [...before.values()].every((seen) => same(seen, before.get(first!.from)!));
    const back = await goBack(begun, goTo, line);
    const said = [
      `The ${what} of ${title} moves now, as a line on the track: ${there.map((stretch) => stretchText(scale, stretch, old, line)).join('; ')}.`,
      ...line.again?.map((words) => `${words}.`) ?? [],
      nearest.length ? `It stands at the nearest places it has: ${nearest.join(', ')}.` : '',
      `Logic has shown it so at ${places.length} places. ${earlier !== undefined ? `Before, the line there was: ${earlier}. To have it back, draw that again. ${replaced ? `Its ${replaced === 1 ? 'point there has a new one' : `${replaced} points there have new ones`} in the same place. ` : ''}If somebody has put a point between the places where we looked, it is still there. We looked at ${[...before.keys()].sort((a, b) => a - b).map((at) => placeText(at, line)).join(', ')}` : still ? `Before, it was ${say(old(first!.from))} there` : 'Before, it stood still in each of these stretches'}.`,
      seenTo === undefined ? '' : `We can't see where the song ends, and have looked for older points only up to ${placeText(seenTo, line)}: any that come later are still there.`,
      mayComeEarly([which.name], marks.flat().map(({ value }) => value)),
      back,
    ].filter(Boolean).join(' ');
    return {
      said, which: { number: which.number, name: which.name }, lines: there.map((stretch) => spanOf(thing, stretch, line)),
      ...(regions?.every(({ track: on }) => on !== undefined) && { regions: regions.filter(({ track: on }) => on === which.number) }),
    };
  } catch (error) {
    tidying = true;
    if (left.includes(' points were asked for, up to ')) lap(`${drawn} points drawn, then it stopped`);
    const said = [`${reasonOf(error)}. ${left}.`, await putBack?.()].filter(Boolean).join(' ');
    if (error instanceof MovesAlready) throw new MovesAlready(said, error.agrees);
    throw drawn ? new HalfALine(said) : new Error(said);
  } finally {
    if (alone.size) laps.push(`only with the plug-in's window closed: ${[...alone].join(', ')}`);
    if (laps.length) log?.(`a line: ${laps.join('; ')}`);
  }
}

/** How far the line that is there is the one that was asked for. `seen`: what Logic showed, at some of the corners or at all. */
function agreement(points: Written['stretches'][number]['points'], seen: Map<number, Seen>, { room, scale: { say } }: Mover, line: Written): MovesAlready['agrees'] {
  const values = points.map(({ value }) => value).filter(Number.isFinite), span = values.length ? Math.max(...values) - Math.min(...values) : 0;
  const looked = points.filter(({ at }) => seen.has(at));
  const off = looked.filter(({ at, value }) => !near(seen.get(at)!.value, value, Math.max(seen.get(at)!.within, room(value, span))));
  const corners = `${looked.length} corners${looked.length < points.length ? ` that were looked at, of ${points.length}` : ''}`, [first] = off;
  return first ? { whole: false, where: `at ${looked.length - off.length} of the ${corners}. The first that isn't is at ${placeText(first.at, line)}: ${say(seen.get(first.at)!.value)}, not ${say(first.value)}` }
    : { whole: true, where: `at all ${corners}` };
}

/** From which bar to which it moves, and between which values. */
function spanOf({ short: what, scale: { say } }: Mover, { from, until, points }: Written['stretches'][number], { bar }: Written): NonNullable<Known['lines']>[number] {
  const values = points.map(({ value }) => value);
  const [first, last] = [from, until === undefined ? points.at(-1)!.at : until - 1].map((at) => Math.floor(at / bar) + 1) as [number, number];
  return { what, from: first, to: last, low: say(Math.min(...values)), high: say(Math.max(...values)) };
}

/** Volume or pan; undefined if it can only be a knob. `shut`: plug-in windows aren't allowed. */
function movingOf(called: string, plugin: string | number | undefined, knobs: boolean, shut: boolean): Moving | undefined {
  const what = called.trim().toLowerCase();
  if (plugin === undefined && (what === 'volume' || what === 'pan')) return what;
  if (knobs) return undefined;
  throw new Error(`${shut ? `Only volume and pan can move here, not ${quoted(called)}. ${needsWindow("A plug-in's knob")}.` : `Only volume and pan can move with this tool yet, not ${quoted(called)}.`} ${/vol|gain|level|loud|fader/.test(what) ? 'You may mean volume. ' : ''}Nothing was done.`);
}

/** The track that is meant. The outputs aren't in the list, so whoever wants to fade the song hears how. */
function chosen({ tracks, all }: Awaited<ReturnType<UiWire['tracks']>>, asked: { number?: number; name: string }): { number: number; name: string } {
  if (asked.number === undefined && /^(st(ereo)? ?out(put)?|master|main( out(put)?)?|output)$/i.test(asked.name.trim()) && !tracks.some(({ name }) => name === asked.name)) {
    throw new Error(`${quoted(asked.name)} is no track, so it can't have a line here. To fade out the whole song, ask the person to choose Track > Show Output Track in Logic: then it stands in the track list, and this may work. Or give every track the same line`);
  }
  const { number, name = asked.name } = findTrack({ transport: {}, tracks, allTracksSeen: all }, asked);
  return { number, name };
}

/** Where the song's last region ends, in ticks. Undefined if nobody can tell. */
function songEnd(regions: Region[], { bar }: Written): number | undefined {
  const ends = regions.map(({ end }) => Number(/^\s*(\d+) bars?\b/.exec(end)?.[1])).filter((n) => n > 0);
  return ends.length ? Math.max(...ends) * bar : undefined; // perhaps it ends within that bar
}

/** Where to look for an older line: at the beginning, where bars begin, and at our own corners, for the same pattern may be there already. */
function placesIn(from: number, until: number, bar: number, corners: number[]): number[] {
  const bars = Array.from({ length: Math.ceil((until - from) / bar) }, (_, i) => from + i * bar);
  return [...new Set([...some(bars), ...some(corners.filter((at) => at < until))])].sort((a, b) => a - b);
}

/** All of them, or if there are too many, some in equal steps and the last. */
function some(all: number[]): number[] {
  const step = Math.ceil(all.length / MOST_LOOKS);
  return all.filter((_, i) => i % step === 0 || i === all.length - 1);
}

/** Where to look, and between which values Logic should be there. */
function checks(marks: Mark[][]): { at: number; low: number; high: number }[] {
  return marks.flatMap((run) => run.flatMap(({ at, value }, i) => {
    const next = run[i + 1];
    const here = { at, low: value, high: value };
    if (!next || next.at - at < 2 || next.value === value) return [here];
    return [here, { at: Math.round((at + next.at) / 2), low: Math.min(value, next.value), high: Math.max(value, next.value) }];
  }));
}

const ELSEWHERE = 'The playhead is somewhere else than before.';

/** The playhead goes back to where the person had it. It is only a courtesy, so if it fails, that is said and nothing more. */
async function goBack(begun: string | undefined, goTo: (at: number) => Promise<void>, { bar, beat }: Written): Promise<string> {
  const [bars = 0, beats = 0, sixteenths = 0, ticks = 0] = numbersOf(begun);
  if (![bars, beats, sixteenths, ticks].every((n) => n > 0)) return ELSEWHERE; // also before bar 1, or if it couldn't be read
  return goTo((bars - 1) * bar + (beats - 1) * beat + (sixteenths - 1) * 240 + ticks - 1).then(() => '', () => ELSEWHERE);
}

/** "9 1 1 1", as the desk shows a place. */
const numbersOf = (position = '') => position.trim().split(/\s+/).map(Number);

const same = (one: Seen, other: Seen) => near(one.value, other.value, Math.max(one.within, other.within));

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');
}
