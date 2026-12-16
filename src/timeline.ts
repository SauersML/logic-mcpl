/**
 * The time line of a song in words: how fast it goes where, in which time, and
 * its markers. An agent pays for every word, so many small steps are told as
 * one move, and what never changes is said once.
 */
import { meter } from './notes.js';
import { quoted } from './view.js';

/** In ticks from bar 1, a quarter has 960. What can't be read is missing. */
export interface TimeLine {
  tempos?: { at: number; bpm: number }[];
  times?: { at: number; time: string }[];
  /** One without a name has none that can be read. */
  markers?: { at: number; name?: string }[];
}

/** Changes that go the same way are one move, if they are no further apart than this, in ticks, and no bigger, in bpm. */
const [NEAR, SMALL] = [3840, 3];
/** More than this many are counted, not told one by one. */
const [MOST_TEMPOS, MOST_MARKERS] = [16, 60];

/** Three lines: tempo, time signature, markers. */
export function timeLineText({ tempos, times, markers }: TimeLine): string {
  const place = times && placesIn(times);
  const unknown = "can't be read from its file";
  const noBars = "can't be told by bars, because the time signature can't be read from its file";
  return [
    `Tempo: ${!tempos?.length ? unknown : tempos.length > 1 && !place ? `changes, but where ${noBars}` : tempoText(tempos, place)}.`,
    `Time signature: ${times?.length ? times.map(({ at, time }, i) => (i ? `${place!(at)} ${time}` : time)).join(', ') : unknown}.`,
    `Markers: ${!markers ? unknown : !markers.length ? 'none' : !place ? noBars : markerText(markers, place)}.`,
  ].join('\n');
}

type Place = (at: number) => string;

/** In ticks: a sixteenth, as Logic divides beats until somebody chooses otherwise. */
const DIVISION = 240;

function tempoText(tempos: { at: number; bpm: number }[], place: Place | undefined): string {
  const [first, ...rest] = tempos;
  const said: string[] = [];
  for (let i = 0; i < rest.length;) {
    const step = (to: number) => tempos[to + 1]!.bpm - tempos[to]!.bpm, up = step(i) > 0;
    const goesOn = (to: number) => to < rest.length && rest[to]!.at - rest[to - 1]!.at <= NEAR && step(to) !== 0 && step(to) > 0 === up && Math.abs(step(to)) <= SMALL;
    let last = i;
    if (Math.abs(step(i)) <= SMALL) while (goesOn(last + 1)) last++;
    const [from, to] = [rest[i]!, rest[last]!];
    said.push(last === i ? `${place!(from.at)} ${bpm(from.bpm)}` : `${place!(from.at)} to ${place!(to.at)} gradually ${up ? 'up' : 'down'} to ${bpm(to.bpm)}`);
    i = last + 1;
  }
  const all = tempos.map((one) => one.bpm);
  const more = said.length - MOST_TEMPOS;
  return [`${bpm(first!.bpm)} bpm`, ...said.slice(0, MOST_TEMPOS), ...(more > 0 ? [`and ${more} more changes, all of them between ${bpm(Math.min(...all))} and ${bpm(Math.max(...all))}`] : [])].join(', ');
}

function markerText(markers: { at: number; name?: string }[], place: Place): string {
  const more = markers.length - MOST_MARKERS;
  return [
    ...markers.slice(0, MOST_MARKERS).map(({ at, name }) => `${place(at)} ${name === undefined ? '(a name that can\'t be read)' : quoted(name, 60)}`),
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join(', ');
}

const bpm = (value: number) => String(Number(value.toFixed(2)));

/** A place as Logic's display shows it, and as other tools take it: "7", "7 2" or "7 2 1 120" for bar, beat, division and tick. The bar before the first one is 0. */
export function exactly(times: { at: number; time: string }[]): Place {
  return (at) => {
    let [bars, from, now] = [0, 0, times[0]!];
    for (const next of times.slice(1)) {
      if (next.at > at) break;
      bars += Math.round((next.at - from) / meter(now.time).bar);
      [from, now] = [next.at, next];
    }
    const { bar, beats } = meter(now.time), beat = bar / beats;
    const into = (((at - from) % bar) + bar) % bar, inBeat = into % beat;
    const all = [bars + Math.floor((at - from) / bar) + 1, Math.floor(into / beat) + 1, Math.floor(inBeat / DIVISION) + 1, inBeat % DIVISION + 1];
    while (all.length > 1 && all.at(-1) === 1) all.pop();
    return all.join(' ');
  };
}

/** "bar 7", or "bar 7.2" for a beat in it. What lies between two beats counts as the beat before. */
function placesIn(times: { at: number; time: string }[]): Place {
  const barAt = barsIn(times);
  return (at) => {
    const { bar, beat } = barAt(at);
    return `bar ${bar}${beat < 2 ? '' : `.${Math.floor(beat)}`}`;
  };
}

/** The bar in which a tick lies, and its beat there: 2.5 is half a beat behind the second. */
export function barsIn(times: { at: number; time: string }[]): (at: number) => { bar: number; beat: number } {
  return (at) => {
    let [bars, from, now] = [0, 0, times[0]!];
    for (const next of times.slice(1)) {
      if (next.at > at) break;
      bars += Math.round((next.at - from) / meter(now.time).bar);
      [from, now] = [next.at, next];
    }
    const { bar, beats } = meter(now.time);
    return { bar: bars + Math.floor((at - from) / bar) + 1, beat: 1 + (((at - from) % bar) + bar) % bar * beats / bar };
  };
}
