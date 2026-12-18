/**
 * Some bars of a region written anew. Logic gets one new region, with the old
 * notes outside of these bars and the new ones inside. It is read back, and only
 * when it is right to the tick does the old one go, whole. Nothing is ever cut,
 * so whatever goes wrong on the way, the old region is still what it was.
 */
import { rangeOf } from '../bars.js';
import { canList, lyingOn, notesOn } from '../event-list.js';
import type { Listing, Lying } from '../event-list.js';
import { isSetting, whatOf } from '../midi-in.js';
import { laneOf } from '../midiread.js';
import type { Note } from '../logic.js';
import { meter, parsePart } from '../notes.js';
import type { Aside } from '../panes.js';
import { home } from '../print.js';
import { dragInTheWay, editorInTheWay, sameRegion } from '../regions.js';
import { canTakeOut, takeOut } from '../take-out.js';
import type { Taking } from '../take-out.js';
import { findTrack, quoted } from '../view.js';
import { eventsIn, isPlaceholder, unlike, weave } from '../weave.js';
import type { Events } from '../weave.js';
import type { Region, UiWire } from '../wires.js';
import { sameProject, whyCut } from './add-track.js';
import { barsOf, canPlace, listed as listOf, notYet, placeRegion, reasonOf } from './place-part.js';
import type { Placing } from './place-part.js';

type SwapUi = Placing['ui'] & Listing & Taking;
/** Whether we can read a region, lay down another, and take the old one out. */
export const canReplace = (ui: UiWire | undefined): ui is SwapUi => canPlace(ui) && canList(ui) && canTakeOut(ui);

export interface Swap {
  /** The new notes, as text, or made of those that are there, in ticks from the first of these bars. `over`: how long they are. */
  part: string | ((notes: Note[], over: number) => Note[]);
  /** "9-16": these and no others change. */
  bars: string;
  /** The track. */
  number: number;
  name: string;
  /** The song's time signature as its file has it, for as long as Logic hasn't told. */
  time?: string;
  /** The person wants it, although the region isn't ours alone. */
  theirs?: boolean;
}

/** `busy` tells why Logic must be left alone now. `aside` hides automation, and whoever calls this shows it again. */
export async function replaceBars({ part: text, bars: asked, number, name, time: saved, theirs = false }: Swap, placing: Placing & { ui: SwapUi }, aside: Pick<Aside, 'hide'>, busy: () => string | undefined, cancelled: AbortSignal): Promise<string> {
  const { ui, clock, written, ours: tracks } = placing;
  /** Once both regions are there, it is better to finish than to stop half way. */
  const toTheEnd = new AbortController().signal;

  /** Everything that can be known before anything is pressed for good. */
  const prepare = async () => {
    const known = placing.time?.() ?? saved;
    const part = typeof text === 'string' ? parsePart(text, known) : undefined, { from, to } = rangeOf(asked), bars = to - from + 1;
    if (known === undefined && !(typeof text === 'string' && /^\s*time\s/m.test(text))) throw new Error(`Logic hasn't told which time signature the song has. ${part ? 'Write it above the part, like "time 4/4". ' : ''}If you don't know it, ask the person`);
    if (part && known !== undefined && known !== part.time) throw new Error(`The song is in ${known}, and the part counts in ${part.time}. Write "time ${known}" above it`);
    // The text that logic_read_part gives may begin a bar earlier, silent, for a note just before the bar line.
    if (part && (part.from < from - 1 || part.from + part.bars > to + 1)) throw new Error(`Only ${barsOf({ from, bars })} should change, and the part goes over ${barsOf(part)}`);
    const time = part?.time ?? known!, { bar } = meter(time);

    await placing.desk.rest();
    const why = busy() ?? await notYet(ui);
    if (why) throw new Error(why);
    const front = await ui.front();
    const editor = await editorInTheWay(ui, front, 'Delete');
    if (editor) throw new Error(`${editor}; logic_show can do that, with shown: false`);
    const drag = await dragInTheWay(ui, front);
    if (drag) throw new Error(drag);
    const list = await ui.tracks(front);
    if (!list.all) throw new Error(whyCut(list));
    placing.saw?.(front, list, false);
    const track = findTrack({ transport: {}, tracks: list.tracks, allTracksSeen: true }, { number, name });
    const it = `track ${number} ${quoted(track.name ?? name, 60)}`;

    await aside.hide();
    const all = await ui.regions(front), lying = await lyingOn(ui, front, number, time);
    placing.mixer.minds(list.tracks, all);
    const [start, end] = [(from - 1) * bar, to * bar];
    const [old, ...more] = lying.filter((one) => one.from < end && one.to > start);
    if (!old) throw new Error(`Nothing lies on ${it} in ${barsOf({ from, bars })}, so there is nothing to replace. Without replace, the notes are simply written there`);
    if (more.length) throw new Error(`${more.length + 1} regions lie on ${it} in ${barsOf({ from, bars })}: ${[old, ...more].slice(0, 6).map((one) => `${quoted(one.name, 60)} from ${one.start.trim()} to ${one.end.trim()}`).join('; ')}. Only one can change at a time, so say bars that only one of them has`);

    const listed = await notesOn({ ui, clock }, front, [old], time, busy, cancelled);
    const fresh: Events = part ? eventsIn(part) : { messages: [], notes: (text as Exclude<Swap['part'], string>)(
      listed.track.notes.filter((note) => home(note.start) >= start && home(note.start) < end).map((note) => ({ ...note, start: note.start - start })), end - start,
    ).map((note) => ({ ...note, start: note.start + start })) };
    const woven = weave({ ...listed, region: old }, fresh, { from, bars, time, name: nextName(old.name, all, track.name) });
    if (!woven.notes.length) throw new Error(`Then ${quoted(old.name, 60)} would have no notes left at all. If it should go, the person can delete it in Logic`);
    const [first, last] = [(woven.from - 1) * bar, (woven.from - 1 + woven.bars) * bar];
    const next = lying.find((one) => one !== old && one.from < last && one.to > first);
    if (next) throw new Error(`The new region would go over ${barsOf(woven)}, as far as its notes ring, and ${quoted(next.name, 60)} lies there from ${next.start.trim()} to ${next.end.trim()}`);
    if (!unlike(woven, listed, time)) return { same: `${capital(barsOf({ from, bars }))} on ${it} ${bars === 1 ? 'is' : 'are'} like that already, to the tick. Nothing was changed.` };

    const wrote = written?.of(old, all);
    const mine = wrote !== undefined && !unlike(wrote, listed, time);
    if (!mine && !theirs) {
      throw new Error(`${wrote ? `Somebody has changed ${quoted(old.name, 60)} since you wrote it` : `This server can't tell that ${quoted(old.name, 60)} is only yours: it hasn't written it since it started, or there are other notes in it, too`}. `
        + `It can't be seen from here ${unseen(listed.untold)}. The new region has none of that: every note in it sounds, as it is written. If the person wants it changed, call again with theirs: true`);
    }
    const lanes = fresh.messages.map(laneOf);
    const kept = listed.track.messages.filter((one) => one.at >= start && one.at < end && !isPlaceholder(one) && !isSetting(one) && !lanes.includes(laneOf(one)));
    return { front, all, old, listed, woven, time, bar, mine, where: barsOf({ from, bars }), from, kept: [...new Set(kept.map(whatOf))] };
  };
  const plan = await prepare().catch((error) => { throw new Error(`${reasonOf(error)}. Nothing was changed.`); });
  if ('same' in plan) return plan.same!;
  const { front, all, old, listed, woven, time, bar, mine, where, from, kept } = plan;
  const was = quoted(old.name, 60);

  /** After a failure: what has become of the old region. Not only a person can have changed it. In some Drag modes Logic itself cuts off what a later region covers [manual]; whether Paste does that, nobody has seen. */
  const oldNow = async (): Promise<string> => {
    const alike = (regions: Region[]) => regions.filter((one) => sameRegion({ ...one, track: old.track }, old)).length; // its track may have another number for the moment
    try {
      const now = await ui.front();
      if (!sameProject(now, front)) throw new Error('Another project is in front now');
      return alike(await ui.regions(now)) >= alike(all) ? `The old region ${was} is still there; we haven't touched it.`
        : `The old region ${was} isn't as it was any more: it is different now, or gone. Edit > Undo in Logic brings it back, step by step.`;
    } catch {
      return `It can't be seen whether the old region ${was} is still as it was.`;
    }
  };

  const { region: laid, track, under, song } = await placeRegion(woven, { number, name, onTop: true }, placing, cancelled).catch(async (error: Error) => {
    throw new Error(/ Nothing (was done|has changed in the song)\.$/.test(error.message) ? error.message : `${error.message} ${await oldNow()}`);
  });
  const is = quoted(laid.name, 60);

  const read = async (region: Region) => {
    const there: Lying | undefined = (await lyingOn(ui, await ui.front(), number, time)).find((one) => sameRegion(one, region));
    if (!there) throw new Error(`${quoted(region.name, 60)} isn't where it was any more`);
    return notesOn({ ui, clock }, front, [there], time, busy, cancelled);
  };
  try {
    if (under.length !== 1 || !sameRegion(under[0]!, old)) throw new Error(`Something else than ${was} lies in ${barsOf(woven)} by now`);
    const wrong = unlike(woven, await read(laid), time);
    if (wrong) throw new Error(`Logic shows the new region otherwise than it was written: ${wrong}`);
    // Last of all, because somebody may have gone on working on it.
    const since = unlike(listed.track, await read(old), time);
    if (since) throw new Error(`Somebody has changed ${was} meanwhile`);
  } catch (error) {
    // The new one is ours and a few seconds old. Without it the song is as it was.
    const out = await takeOut(laid, { ui, clock }, front, busy, toTheEnd).then(() => {
      tracks?.tookOut(number, laid);
      return 'The new region is out again.';
    }, (failed: Error) => `The new region ${is} should go again, and that didn't work: ${failed.message} As long as both are there, both sound.`);
    throw new Error(`${reasonOf(error)}. ${out} ${await oldNow()}`);
  }

  await takeOut(old, { ui, clock }, front, busy, toTheEnd).catch((error: Error) => {
    throw new Error(`The new region ${is} is there and right, but the old one should go, and that isn't certain: ${error.message} As long as both are there, both sound.`);
  });
  tracks?.tookOut(number, old, !mine);
  const rub = written?.add(laid, woven, { tracks: song.tracks, regions: song.regions.filter((one) => !sameRegion(one, old)) }, bar, mine);

  const { went, came, stayed, ringing } = woven;
  return [
    `${capital(where)} of ${was} on track ${number} ${quoted(track.name ?? name, 60)} ${/^bars/.test(where) ? 'are' : 'is'} written anew: ${notes(went)} went, ${came} came${stayed ? `, and the other ${stayed} ${stayed === 1 ? 'is where it was' : 'are where they were'}` : ''}.`,
    `Read back from Logic, all of it is right to the tick. The region is called ${is} now, and the old one is gone. Nothing was played.`,
    ringing ? `${capital(notes(ringing))} from before bar ${from} ${ringing === 1 ? 'rings' : 'ring'} on into it.` : '',
    kept.length ? `As before in ${/^bars/.test(where) ? 'these bars' : 'this bar'}, because the part has no line for ${kept.length === 1 ? 'it' : 'them'}: ${listOf(kept)}.` : '',
    `Of the old region it couldn't be seen ${unseen(listed.untold)}. The new one has none of that: every note in it sounds, as it is written.`,
    `Edit > Undo in Logic brings the old region ${was} back, step by step. Go on until ${is} is gone, because as long as both are there, both sound.`,
    rub,
  ].filter(Boolean).join(' ') + `\n\n${await placing.lookAt({ number, name: track.name })}`;
}

/** "Piano" becomes "Piano 2", and "Piano 2" becomes "Piano 3", or the next that no region has. A number that is the track's own, as in "Inst 3", stays. */
export function nextName(name: string, regions: Region[], track?: string): string {
  const counted = name === track ? null : /^(.*\S)\s+(\d{1,4})$/.exec(name);
  const stem = counted?.[1] ?? name.trim();
  for (let i = counted ? Number(counted[2]) + 1 : 2; ; i++) {
    const next = `${stem} ${i}`;
    if (!regions.some((one) => one.name === next)) return next;
  }
}

/** Also of a region of ours: somebody may have muted a note in it since, and then it still looks as we wrote it. */
const unseen = (untold: string[]) => listOf([...untold, 'whether the region itself is muted, transposed, looped or quantized']);
const notes = (count: number) => (count === 1 ? '1 note' : `${count} notes`);
const capital = (words: string) => words[0]!.toUpperCase() + words.slice(1);
