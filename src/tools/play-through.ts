import type { Desk } from '../desk.js';
import { doing } from '../doing.js';
import { unsaid } from '../logic.js';
import type { Track, Transport } from '../logic.js';
import { whyOf } from '../mixer.js';
import type { Tool } from '../server.js';
import { giveAllBack, openPane } from '../panes.js';
import type { Lent } from '../panes.js';
import { SURE, takesPlayback } from '../sure.js';
import { switchOff } from '../switch-off.js';
import { quoted } from '../view.js';
import type { Clock, Front, Peak, UiWire } from '../wires.js';
import { notNow, sameProject } from './add-track.js';

/** Guess. While music plays, Logic's clock never stands still for so long: a dialog covers it, or Logic is gone. */
const STILL_MS = 10_000;
/** Guess. A busy Logic may leave out some of its clock, but not more bars than this. */
const SKIPS = 2;
/** When to ask for the levels after the end, in ms. Someone may be typing at first. */
const LOOKS = [300, 2000, 5000];

type Ready = UiWire & { peaks: NonNullable<UiWire['peaks']> };

/** Whether we can see how loud each strip gets. */
export function canPlayThrough(ui: UiWire | undefined): ui is Ready {
  return ui?.peaks !== undefined;
}

/** Why it ended, the last bar it was in, and where it went on if that wasn't the next one. */
interface End { why: 'done' | 'cancelled' | 'stopped' | 'moved' | 'recording' | 'still'; bar: number; to?: number }

/** Waits until the bar is over, or something else happens. It only listens to the desk: nothing is asked of Logic while it plays. */
async function until(firstBar: number, lastBar: number, desk: Desk, clock: Clock, cancelled: AbortSignal): Promise<End> {
  let bar = firstBar;
  let to: number | undefined;
  let moving = clock.now();
  const forget = desk.onTime((shown) => {
    moving = clock.now();
    if (to !== undefined) return;
    if (shown.bar < bar || shown.bar > bar + SKIPS) to = shown.bar;
    else bar = shown.bar;
  });
  const why = (): End['why'] | undefined => {
    const { state } = desk.transport;
    if (to !== undefined) return 'moved';
    if (bar > lastBar) return 'done';
    if (state === 'stopped' || state === 'recording') return state;
    if (cancelled.aborted) return 'cancelled';
    return clock.now() - moving > STILL_MS ? 'still' : undefined;
  };
  try {
    for (;;) {
      await desk.until(() => why() !== undefined, 500);
      const now = why();
      // Lights come one by one, so a stop or a take has to last a moment.
      if (now === undefined || ((now === 'stopped' || now === 'recording') && !(await desk.shown(() => why() === now)))) continue;
      return { why: now, bar, to };
    }
  } finally {
    forget();
  }
}

export function playThroughTool(ui: Ready, clock: Clock, desk: Desk): Tool {
  /** Ends our playback. Returns what to say if it may go on all the same. */
  const stop = async (home: Front): Promise<string | undefined> => {
    // If Logic's window can't be seen, as with a locked screen, it is still ours, and nobody wants it to go on.
    const now = await ui.front().catch((): Front => ({}));
    if (now.project !== undefined && !sameProject(now, home)) return 'another project is in front now, so stop was not pressed';
    try {
      if (!(await desk.stop()).confirmed) return "stop was pressed once, and Logic hasn't shown that it stopped";
      desk.leaves();
      return undefined;
    } catch (error) {
      return `it can't be stopped: ${reasonOf(error)}`;
    }
  };

  /** The playhead at the beginning of a bar. */
  const goTo = async (bar: number, home: Front): Promise<void> => {
    if (bar === 1) await desk.toStart();
    else await desk.moves(() => ui.playhead!(home, bar), `${bar} 1 1 1`);
    if (!(await desk.shown(() => new RegExp(`^${bar} 1 1 1$`).test(desk.transport.position ?? '')))) throw new Error(`Logic didn't show that it went to bar ${bar}. Perhaps the song ends before that`);
  };

  const levels = async (home: Front): Promise<Peak[]> => {
    let why = '';
    for (const wait of LOOKS) {
      await new Promise<void>((resolve) => clock.after(wait, resolve));
      try {
        const now = await ui.front();
        why = notNow(now) ?? (sameProject(now, home) ? '' : 'another project is in front now');
        if (desk.transport.state !== 'stopped') why = 'somebody plays it again, and then they begin anew';
        if (!why) {
          const heard = await ui.peaks(now);
          if (heard.length) return heard;
          why = "the Mixer isn't open any more";
        }
      } catch (error) {
        why = reasonOf(error);
      }
    }
    throw new Error(why);
  };

  /** The output alone, from the inspector, if the Mixer can't be read. Empty if that can't be, either. */
  const outputAlone = async (home: Front): Promise<string> => {
    try {
      const now = await ui.front();
      if (!ui.output || notNow(now) || !sameProject(now, home) || desk.transport.state !== 'stopped') return '';
      const { name, db, clipped } = await ui.output(now);
      if (desk.transport.state !== 'stopped') return ''; // it may be from what plays now
      const over = clipped && db !== undefined && db >= 0; // below 0 the light is still on from before
      return ` Of the output alone: ${quoted(name, 60)} ${db === undefined ? 'was silent' : `got to ${signed(db)} dB`}${over ? ' and clipped' : ''}.`;
    } catch {
      return '';
    }
  };

  /** From the first look to the numbers. Throws, saying what happened, if it didn't come to that. */
  const listen = async (firstBar: number, lastBar: number, cancelled: AbortSignal): Promise<string> => {
    const home = await ui.front();
    const { tracks } = await ui.tracks(home);
    // Better now than after two minutes of music.
    const strips = await ui.peaks(home).catch((error) => { throw new Error(`The levels can't be read: ${reasonOf(error)}. Nothing was played.`); });
    if (!strips.length) throw new Error("The levels can't be read: Logic's window shows no Mixer. The person can open it with View > Show Mixer. Nothing was played.");
    if (cancelled.aborted) throw new Error('Cancelled. Nothing was played.');
    await goTo(firstBar, home).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was played.`); });
    const began = await desk.play();
    if (began.before === 'playing') throw new Error('Somebody has just begun to play, and that was left alone. Try again when it has stopped. Nothing was played by us.');
    if (!began.confirmed) throw new Error("Unknown: play was pressed once, and Logic hasn't shown that it plays. It still may. Look with logic_session before you try again.");

    const { why, bar, to } = await doing(() => `playing bars ${firstBar}-${lastBar}, at ${desk.transport.position ?? "a place we can't read"} now`, () => until(firstBar, lastBar, desk, clock, cancelled));
    if (why === 'moved') {
      throw new Error(`Only in part: after bar ${bar} it went on in bar ${to}. Somebody moved it, or Logic did so by itself. It was left alone and plays on; logic_transport with stop ends it. `
        + "The levels weren't read, because they wouldn't be those of the bars you asked for.");
    }
    if (why === 'recording') throw new Error(`Only in part: somebody began to record in bar ${bar}, and that was left alone. The levels weren't read. Try again when the take has ended.`);
    const open = why === 'stopped' ? undefined : await stop(home);
    if (open) throw new Error(`Unknown: it got to bar ${bar}, and ${open}. It may still be playing. Look with logic_session, and tell the person.`);
    if (why === 'cancelled') throw new Error(`Cancelled in bar ${bar}, and stopped.`);

    const { position, click } = desk.transport; // the click was off when it began
    // Stop comes a moment after the bar line, and a first note there may be the loudest of all.
    const over = position?.startsWith(`${lastBar + 1} `) ? ` It stopped at ${quoted(position)}, so the beginning of bar ${lastBar + 1} counts too.` : '';
    const part = why === 'stopped' ? `Only in part: it was stopped in bar ${bar}, not by this call.` : why === 'still' ? `Only in part: Logic's clock stood still in bar ${bar}, so we stopped it.` : '';
    const played = `${part || `Played bar${lastBar === firstBar ? ` ${lastBar}` : `s ${firstBar}-${lastBar}`} and stopped.`}${over}`;
    const heard = await levels(home).catch(async (error) => { throw new Error(`${played} The levels can't be read: ${reasonOf(error)}.${await outputAlone(home)}`); });
    const answer = `${played} ${part ? 'Up to there: ' : ''}${report(heard, tracks)}${click ? " Somebody switched the click on meanwhile, so it may be part of the output's level." : ''}\n\n${table(heard, tracks)}`;
    if (part) throw new Error(answer);
    return answer;
  };

  return {
    name: 'logic_play_through',
    description: 'Hear some bars of the song in numbers: it plays them, and tells how loud each track and the output got, what clipped and what stayed silent. '
      + "It can be heard in the room, at the volume the Mac has now, so ask first if that may surprise somebody. It takes as long as the music does, and makes no file. "
      + "If the person is playing, this asks first. Cycle and the click are switched off for this and on again, if they are on. If its Mixer is closed, it is opened for this and closed again. If somebody stops or moves the song meanwhile, it stays as they want it. "
      + 'A track may go over 0 dB without harm, the output may not. How it sounds can\'t be told from here.',
    effect: 'edits',
    busy: 'Logic is playing the song through',
    args: {
      ...(ui.playhead && { firstBar: { type: 'integer' as const, minimum: 1, maximum: 998, description: 'Where it begins; 1 if left out' } }),
      lastBar: { type: 'integer', minimum: 1, maximum: 998, description: ui.playhead ? 'It plays to the end of this bar' : 'It plays from bar 1 to the end of this bar' },
      ...SURE,
    },
    required: ['lastBar'],
    run: async ({ firstBar = 1, lastBar, sure }: { firstBar?: number; lastBar: number; sure?: boolean }, cancelled) => {
      if (lastBar < firstBar) throw new Error(`lastBar ${lastBar} comes before firstBar ${firstBar}. Nothing was played.`);
      const front = await ui.front();
      const not = notNow(front) ?? notReady(desk.transport);
      if (not) throw new Error(`${not}. Nothing was played.`);
      await takesPlayback(desk, `this plays bars ${firstBar}-${lastBar} instead`, sure);
      const running = () => (desk.transport.state === 'stopped' ? undefined : "Logic isn't stopped");
      const lent: Lent[] = [];
      const giveBack = async () => (await giveAllBack(lent)).join(' ');
      let answer: string;
      try {
        lent.push(await openPane({ ui, clock }, front, 'Mixer', running).catch((error) => { throw new Error(`The levels can't be read: ${reasonOf(error)}. Nothing was played.`); }));
        lent.push(await switchOff(desk, ui, front, ['cycle', 'click']).catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was played.`); }));
        answer = await listen(firstBar, lastBar, cancelled);
      } catch (error) {
        const { message } = error as Error;
        throw new Error([message, await giveBack()].filter(Boolean).join(message.includes('\n') ? '\n\n' : ' '));
      }
      return [answer, await giveBack()].filter(Boolean).join('\n\n');
    },
  };
}

function notReady(transport: Transport): string | undefined {
  return transport.cycle === undefined ? unsaid('cycle is on') : transport.click === undefined ? unsaid('the click is on') : undefined;
}

/** What matters first: what clipped, and what stayed silent, with a reason if there is one. */
function report(heard: Peak[], tracks: Track[]): string {
  const of = tracksOf(heard, tracks);
  const named = (fits: (peak: Peak) => boolean, more: (peak: Peak, track: Track | undefined) => string) => heard
    .flatMap((peak, i) => (fits(peak) ? [`${of[i] ? `${of[i]!.number} ` : ''}${quoted(peak.name, 60)}${more(peak, of[i])}`] : [])).join(', ');
  const clipped = named((peak) => peak.clipped, ({ db }) => (db === undefined ? '' : ` ${signed(db)}`));
  const soloed = tracks.some((track) => track.solo);
  const silent = named(({ db }) => db === undefined, (_, track) => (track?.mute ? ' (muted)' : soloed && track && !track.solo ? ' (another track is soloed)' : ''));
  return `${clipped ? `Clipped: ${clipped}.` : 'Nothing clipped.'} ${silent ? `Silent: ${silent}.` : 'No strip stayed silent.'}`;
}

function table(heard: Peak[], tracks: Track[]): string {
  const of = tracksOf(heard, tracks);
  const names = heard.map(({ name }) => quoted(name, 30));
  const width = Math.max(0, ...names.map((name) => name.length));
  return [
    'Peaks in dB, as they stand in the Mixer:',
    ...heard.map(({ db }, i) => `${String(of[i]?.number ?? '').padStart(3)}  ${names[i]!.padEnd(width)}  ${db === undefined ? 'silent' : signed(db)}`),
    // Each track has one, and so has the output. What is scrolled out of sight, Logic may not tell of.
    ...(heard.length > tracks.length ? [] : [`Only ${heard.length === 1 ? 'one strip is' : `${heard.length} strips are`} in sight in the Mixer. The others couldn't be read.`]),
  ].join('\n');
}

/** The track behind each strip: by the order, if the Mixer begins with all tracks of the list, and otherwise only where a name stands once in both. */
function tracksOf(heard: Peak[], tracks: Track[]): (Track | undefined)[] {
  if (tracks.every(({ number, name }, i) => number === i + 1 && name === heard[i]?.name)) return heard.map((_, i) => tracks[i]);
  return heard.map(({ name }) => {
    const [track, ...more] = tracks.filter((one) => one.name === name);
    return more.length || heard.filter((one) => one.name === name).length > 1 ? undefined : track;
  });
}

const signed = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)}`;
const reasonOf = (error: unknown) => whyOf(error).replace(/\.$/, '');
