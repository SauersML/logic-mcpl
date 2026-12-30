/**
 * What ProjectData says about the time line of a song: its tempos, time
 * signatures and markers. It is a format of Logic's own. Everything here is
 * measured in five songs of ours, saved by Logic 13.0.1, unless it says guess.
 *
 * A list of events begins with "qSvE". Its kind stands at 6, its number at 10
 * and its length at 28, and its events begin at 36. An event is made of rows
 * of 16 bytes, and may have more of them than its kind needs: the 7th byte of
 * a row that goes on has its highest bit set. The last event is 0xf1, or 0 at
 * the end of some lists, at a place behind all others. A marker's name is a
 * piece of rich text, "qSxT", with the same kind of head, and the marker has
 * its number.
 */
import type { TimeLine } from '../timeline.js';

/** Bar 1 begins at this tick. */
const BAR_1 = 38_400;

interface Piece { kind: number; number: number; body: Buffer }

function piecesIn(data: Buffer, tag: string): Piece[] {
  const found: Piece[] = [];
  for (let i = data.indexOf(tag); i >= 0 && i + 36 <= data.length; i = data.indexOf(tag, i + 4)) {
    const end = i + 36 + data.readUInt32LE(i + 28);
    if (end <= data.length) found.push({ kind: data.readUInt16LE(i + 6), number: data.readUInt32LE(i + 10), body: data.subarray(i + 36, end) });
  }
  return found;
}

/** Where the last event of a list says that it is. */
const BEHIND_ALL = 0x3fff_ffff;

/** Cuts a list into its events, by the size that each kind of event has at least. Undefined if there is another kind in it, or no end. */
export function eventsIn(body: Buffer, sizes: Record<number, number>): Buffer[] | undefined {
  const events: Buffer[] = [];
  let i = 0;
  while (i + 16 <= body.length) {
    const kind = body.readUInt32LE(i);
    if (kind === 0xf1 || (kind === 0 && body.readUInt32LE(i + 4) === BEHIND_ALL)) return i + 16 === body.length ? events : undefined;
    let size = sizes[kind];
    if (size === undefined || i + size > body.length) return undefined;
    while (i + size + 16 <= body.length && body[i + size + 7]! & 0x80) size += 16;
    events.push(body.subarray(i, i + size));
    i += size;
  }
  return undefined;
}

const placeOf = (event: Buffer) => event.readUInt32LE(4) - BAR_1;

/** `nameIn` gives what a piece of rich text says. What can't be read for certain is left out. */
export function timeLineIn(data: Buffer, nameIn: (text: Buffer) => string | undefined): TimeLine {
  const lists = piecesIn(data, 'qSvE');
  /** The one list of this kind. A song can have several that say the same. If they differ, nobody can tell which one counts. */
  const only = <T>(kind: number, number: number, read: (body: Buffer) => T[] | undefined): T[] | undefined => {
    const all = lists.filter((list) => list.kind === kind && list.number === number).map(({ body }) => read(body));
    return all[0] && all.every((one) => JSON.stringify(one) === JSON.stringify(all[0])) ? all[0] : undefined;
  };
  const tempos = only(3, 0, (body) => eventsIn(body, { 0x60: 32 })?.map((event) => ({ at: placeOf(event), bpm: event.readUInt32LE(16) / 10_000 })));
  // 0x32 is a key. The first signature stands at the first bar line there is, before bar 1. That later ones stand where they begin is a guess.
  const times = only(1, 0, (body) => eventsIn(body, { 0x30: 48, 0x32: 32 })?.filter((event) => event[0] === 0x30)
    .map((event) => ({ at: Math.max(0, placeOf(event)), time: `${event[12]}/${2 ** event[11]!}` })));
  const texts = new Map(piecesIn(data, 'qSxT').map(({ number, body }) => [number, body]));
  const markers = only(0x16, 4, (body) => eventsIn(body, { 0x12: 48 })?.map((event) => {
    const text = texts.get(event.readUInt32LE(16));
    return { at: placeOf(event), name: text && nameIn(text) };
  }));
  const sane = times?.length && times.every(({ time }) => /^[1-9]\d?\/(1|2|4|8|16|32)$/.test(time));
  return { ...(tempos?.length && { tempos }), ...(sane && { times }), ...(markers && { markers }) };
}
