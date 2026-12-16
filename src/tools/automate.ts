import { LINE_NOTATION, marksOf, parseLine, placeOf, placeText, SCALES, stretchText, type Mark, type Moving, type Written } from '../automation.js';
import type { Desk } from '../desk.js';
import type { Mixer } from '../mixer.js';
import type { Known, LookAt } from '../picture.js';
import type { Tool } from '../server.js';
import { songName } from '../tracklist.js';
import { findTrack, quoted } from '../view.js';
import type { Clock, Front, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';

/**
 * One point for each corner of the line: playhead there, fader there, then
 * Logic's own menu item makes the point. All names are from Apple's guide and
 * Logic's texts; nobody has pressed them yet.
 */
const LOGIC = {
  point: ['Mix', 'Create Track Automation', 'Create 1 Automation Point for Visible Parameter'],
  /** What the lane calls them. */
  names: { volume: 'Volume', pan: 'Pan' } satisfies Record<Moving, string>,
};
/** Each point takes about three seconds. Guess. */
const MOST_POINTS = 48;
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
/** How far what we read may be from what we wrote: the desk's own scale is only an estimate between known heights. */
const NEAR: Record<Moving, number> = { volume: 0.5, pan: 1 };

type LineUi = UiWire & Required<Pick<UiWire, 'playhead' | 'lane'>>;
export const canDraw = (ui: UiWire | undefined): ui is LineUi => ui?.playhead !== undefined && ui.lane !== undefined;

export interface Drawing {
  ui: LineUi;
  desk: Desk;
  mixer: Pick<Mixer, 'select' | 'levels' | 'setVolume' | 'setPan'>;
  clock: Clock;
  /** Hears of each track that has got a point, also if the line isn't complete. */
  drew?(line: { project?: string; number: number; name: string; what: Moving }): void;
  /** The song's time signature, if anyone has said it. */
  time(): string | undefined;
  lookAt: LookAt;
}
interface Asked { track?: number; name: string; what: string; curve: string }

export function automateTool(drawing: Drawing): Tool {
  return {
    name: 'logic_automate',
    description: "Makes a track's volume or pan move over time. It draws a line that the person sees on the track and can go on editing: Logic's own track automation. "
      + 'Afterwards it reads the line back from Logic. Logic must be stopped, nothing is played. It takes about four seconds for each corner of the line. '
      + "Bars where that volume or pan moves already are refused, because old points can't be taken out yet.\n\n"
      + LINE_NOTATION,
    effect: 'edits',
    busy: 'Logic is drawing an automation line',
    args: {
      track: { type: 'integer', minimum: 1, description: "The track's number in Logic's list. Needed if several have the same name" },
      name: { type: 'string', minLength: 1, description: 'Its full name' },
      what: { type: 'string', description: 'volume or pan' },
      curve: { type: 'string', description: 'The line, in the notation above' },
    },
    required: ['name', 'what', 'curve'],
    run: (asked: Asked, cancelled) => draw(asked, drawing, cancelled),
  };
}

async function draw({ track, name, what: called, curve }: Asked, { ui, desk, mixer, clock, time, drew, lookAt }: Drawing, cancelled: AbortSignal): Promise<string> {
  const what = movingOf(called);
  const line = parseLine(what, curve, time());
  const { say } = SCALES[what];
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));

  let tidying = false;
  /** What is in front, if Logic may be touched at all. */
  const front = async (home?: Front): Promise<Front> => {
    const { state } = desk.transport;
    if (state !== 'stopped') throw new Error(state === undefined ? "Logic hasn't said whether it is playing" : 'Logic is running; stop it first');
    if (cancelled.aborted && !tidying) throw new Error('Cancelled');
    const seen = await ui.front();
    const why = notNow(seen) ?? (home && !sameProject(seen, home) ? 'Another project is in front now' : undefined);
    if (why) throw new Error(why);
    return seen;
  };

  let left = 'Nothing was done';
  /** Puts back what we have moved, as long as no point is drawn: then Undo is the way. Says what isn't as before. */
  let putBack: (() => Promise<string>) | undefined;
  try {
    const home = await front();
    const list = await ui.tracks(home);
    const which = { ...chosen(list, { number: track, name }), cancelled };
    const title = `track ${which.number} ${quoted(which.name, 60)}`;
    const begun = desk.transport.position;
    let landed = begun; // where the playhead was after our last move
    let was: number | undefined; // the fader or knob, before we moved it

    const isAt = (at: number) => numbersOf(desk.transport.position).join() === placeOf(at, line).join();
    const reach = async (at: number): Promise<boolean> => {
      if (isAt(at)) return true;
      await ui.playhead(await front(home), ...placeOf(at, line));
      const there = await desk.until(() => isAt(at), MOVES_MS);
      landed = desk.transport.position;
      if (!there) return false;
      await pause(FOLLOWS_MS);
      return true;
    };
    const goTo = async (at: number): Promise<void> => {
      if (!await reach(at)) {
        throw new Error(`The playhead was sent to ${placeText(at, line)}, and Logic shows it at ${desk.transport.position ?? "a place we can't read"}. Perhaps the song is in another time than ${line.bar / line.beat} beats a bar`);
      }
    };
    /** What the strip shows with the playhead there. */
    const read = async (at: number): Promise<number> => {
      await goTo(at);
      for (let look = 0; look < LOOKS; look++) {
        if (look > 0) await pause(LOOK_AGAIN_MS);
        const levels = mixer.levels();
        const level = (await levels(await ui.tracks(await front(home)))).find(({ number }) => number === which.number);
        const value = what === 'volume' ? level?.volumeDb : level?.pan;
        if (value !== undefined) return value;
      }
      throw new Error(`The desk doesn't show the ${what} of ${title}. Perhaps the track isn't among the eight that it shows: select it in Logic, and ask again`);
    };

    // How it is now. The new line has to meet the old one, and may not have old points in it. The desk follows the selection.
    left = 'Nothing was drawn. This track may be selected now';
    putBack = async () => {
      const ready = await front(home).then(() => true, () => false);
      const set = was === undefined || (ready && await put(mixer, { number: which.number, name: which.name }, what, was).then(() => true, () => false));
      const at = desk.transport.position;
      // If it isn't where we left it, someone has moved it since, and it is theirs.
      const place = at === begun ? '' : at === landed ? await goBack(begun, goTo, line) : ELSEWHERE;
      return [set ? '' : `The ${what} may not be back at ${say(was!)}.`, place].filter(Boolean).join(' ');
    };
    const { confirmed } = await mixer.select(which);
    if (!confirmed) throw new Error(`${title} was selected once, and Logic doesn't show that it is`);
    const end = await songEnd(ui, home, line);
    const before = new Map<number, number>();
    const old = (at: number) => before.get(at)!;
    let seenTo: number | undefined; // how far we looked, if nobody can tell where the song ends
    for (const { from, until, points } of line.stretches) {
      const last = points.at(-1)!.at;
      const inside = placesIn(from, until ?? Math.max(end ?? 0, last + 1), line.bar, points.map(({ at }) => at));
      for (const at of [from - 1, ...inside, until].filter((one): one is number => one !== undefined && one >= 0)) before.set(at, await read(at));
      if (until === undefined && end === undefined) {
        seenTo = last;
        for (const at of FURTHER.map((bars) => (Math.floor(last / line.bar) + bars) * line.bar)) {
          if (!await reach(at)) break;
          before.set(at, await read(at));
          inside.push(seenTo = at);
        }
      }
      const moves = inside.find((at) => !near(what, old(at), old(from)));
      if (moves !== undefined) {
        const stop = (Math.floor(last / line.bar) + 1) * line.bar;
        throw new Error(`The ${what} of ${title} moves already where you want to draw: ${say(old(from))} at ${placeText(from, line)}, ${say(old(moves))} at ${placeText(moves, line)}. ${until === undefined && moves > stop
          ? `Your line goes to the end of the song. To leave what comes later as it is, end yours before that: ${curve.includes('|') ? 'write the bars it is for, like 9-12 |, not 9- |' : `add ", ${placeText(stop, line).replace(/\.1$/, '')} as before"`}`
          : "Its old points would stay between the new ones, and we can't take them out yet. The person can, in Logic's Mix menu, or by hand on the track"}`);
      }
    }
    const marks = line.stretches.map((stretch) => marksOf(stretch, old));
    const count = marks.flat().length;
    if (count > MOST_POINTS) throw new Error(`This line has ${count} corners, and each takes about four seconds. ${MOST_POINTS} are the most in one call: write fewer bars at a time`);

    // Draw it.
    let drawn = 0;
    for (const { at, value } of marks.flat()) {
      await goTo(at);
      if (value !== old(at)) was ??= old(at); // most lines begin with what was there
      await put(mixer, which, what, value);
      const seen = await front(home);
      const now = await ui.tracks(seen);
      const selected = now.tracks.filter((one) => one.selected);
      if (selected.length !== 1 || selected[0]!.number !== which.number || selected[0]!.name !== which.name) throw new Error('Someone has selected another track');
      const shows = await ui.lane(seen, LOGIC.names[what]);
      if (shows !== LOGIC.names[what]) throw new Error(`The track's automation should show ${LOGIC.names[what]}, and ${shows === undefined ? "we can't read what it shows" : `shows ${quoted(shows)}`}`);
      if (!isAt(at)) throw new Error('Someone has moved the playhead');
      if (cancelled.aborted) throw new Error('Cancelled');
      const pressed = await ui.menu(LOGIC.point, seen);
      drawn++;
      putBack = undefined;
      drew?.({ project: songName(home), number: which.number, name: which.name, what });
      left = `${drawn} of ${count} points were asked for, up to ${placeText(at, line)}, so the line is not complete. Edit > Undo in Logic takes them back one by one`;
      if (pressed === 'unknown') throw new Error("Logic didn't answer when it was asked for the last of them, so that one may be there or not");
      await pause(DRAWS_MS);
    }

    // And is it so? At each corner, and in the middle of each slope.
    left = `All ${count} points were asked for, but the line isn't as it should be. Edit > Undo in Logic takes them back one by one`;
    const wrong: string[] = [];
    let looks = 0;
    for (const { at, low, high } of checks(marks)) {
      const value = await read(at);
      looks++;
      if (value < low - NEAR[what] || value > high + NEAR[what]) wrong.push(`${say(value)} at ${placeText(at, line)}, not ${low === high ? say(low) : `between ${say(low)} and ${say(high)}`}`);
    }
    if (wrong.length) throw new Error(`Logic shows ${wrong.slice(0, 6).join('; ')}${wrong.length > 6 ? `; and ${wrong.length - 6} more` : ''}`);

    const [first] = line.stretches;
    const same = [...before.values()].every((value) => near(what, value, old(first!.from)));
    const back = await goBack(begun, goTo, line);
    const picture = await lookAt(which, { lines: line.stretches.map((stretch) => spanOf(what, stretch, line)) });
    return `${[
      `The ${what} of ${title} moves now, as a line on the track: ${line.stretches.map((stretch) => stretchText(what, stretch, old, line)).join('; ')}.`,
      ...line.again?.map((words) => `${words}.`) ?? [],
      `Logic has shown it so at ${looks} places. ${same ? `Before, it was ${say(old(first!.from))} there` : 'Before, it stood still in each of these stretches'}.`,
      seenTo === undefined ? '' : `We can't see where the song ends, and have looked for older points only up to ${placeText(seenTo, line)}: any that come later are still there.`,
      back,
    ].filter(Boolean).join(' ')}\n\n${picture}`;
  } catch (error) {
    tidying = true;
    throw new Error([`${reasonOf(error)}. ${left}.`, await putBack?.()].filter(Boolean).join(' '));
  }
}

/** From which bar to which it moves, and between which values. */
function spanOf(what: Moving, { from, until, points }: Written['stretches'][number], { bar }: Written): NonNullable<Known['lines']>[number] {
  const values = points.map(({ value }) => value);
  const [first, last] = [from, until === undefined ? points.at(-1)!.at : until - 1].map((at) => Math.floor(at / bar) + 1) as [number, number];
  return { what, from: first, to: last, low: SCALES[what].say(Math.min(...values)), high: SCALES[what].say(Math.max(...values)) };
}

/** Which of the things that can move is meant. */
function movingOf(called: string): Moving {
  const what = called.trim().toLowerCase();
  if (what === 'volume' || what === 'pan') return what;
  throw new Error(`Only volume and pan can move with this tool yet, not ${quoted(called)}. ${/vol|gain|level|loud|fader/.test(what) ? 'You may mean volume. ' : ''}Nothing was done.`);
}

/** The track that is meant. The outputs aren't in the list, so whoever wants to fade the song hears how. */
function chosen({ tracks, all }: Awaited<ReturnType<UiWire['tracks']>>, asked: { number?: number; name: string }): { number: number; name: string } {
  if (asked.number === undefined && /^(st(ereo)? ?out(put)?|master|main( out(put)?)?|output)$/i.test(asked.name.trim()) && !tracks.some(({ name }) => name === asked.name)) {
    throw new Error(`${quoted(asked.name)} is no track, so it can't have a line here. To fade out the whole song, ask the person to choose Track > Show Output Track in Logic: then it stands in the track list, and this may work. Or give every track the same line`);
  }
  const { number, name = asked.name } = findTrack({ transport: {}, tracks, allTracksSeen: all }, asked);
  return { number, name };
}

/** Puts the fader or the knob there. Throws if Logic doesn't show it there. */
async function put(mixer: Drawing['mixer'], which: { number: number; name: string }, what: Moving, value: number): Promise<void> {
  const { say } = SCALES[what];
  if (what === 'pan') {
    const { after, confirmed, why } = await mixer.setPan(which, value);
    if (!confirmed || after !== value) throw new Error(`The pan went to ${after === undefined ? 'a place that Logic hasn\'t shown' : say(after)}, not to ${say(value)}${why ? `. ${why}` : ''}`);
    return;
  }
  const { after, about, confirmed, why } = await mixer.setVolume(which, value);
  const now = after ?? about;
  if (!confirmed || now === undefined || !near(what, now, value)) throw new Error(`The volume went to ${now === undefined ? 'a place that Logic hasn\'t shown' : say(now)}, not to ${say(value)}${why ? `. ${why}` : ''}`);
}

/** Where the song's last region ends, in ticks. Undefined if nobody can tell. */
async function songEnd(ui: UiWire, front: Front, { bar }: Written): Promise<number | undefined> {
  const regions = await ui.regions?.(front).catch(() => undefined) ?? [];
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

const near = (what: Moving, one: number, other: number) => one === other || Math.abs(one - other) <= NEAR[what];

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.?( Nothing was (done|pressed|changed))?\.?$/, '');
}
