/**
 * What ProjectData says about the notes that Flex Pitch has found in the
 * recordings of a song. Read, never written.
 *
 * [Measured in 10.3.3 songs; not compared with Logic's window yet.] The pieces,
 * tracks and regions around the notes are measured in songs of ours, saved by
 * 13.0.1, too; those have no such notes. Whatever looks different from this
 * throws: a wrong pitch would be worse than none.
 *
 * After 24 bytes the file is one piece after the other. A piece has 36 bytes in
 * front: its tag backwards, its kind at 6, its number at 10, its place among
 * its like at 18 and its length at 28. The regions of one recording share its
 * number, and which of them it is stands at 14.
 */

/** One note that somebody has sung or played. */
export interface PitchNote {
  /** In samples from the start of its region. Below 0 it begins before it, and it may lie behind its end, too. */
  start: number;
  /** In samples. */
  length: number;
  /** As a MIDI number, with what it is off as its fraction. */
  sung: number;
  /** How far somebody has moved it, in semitones. */
  shift: number;
  /** Something else about it was changed, too. What, isn't known yet. */
  other: boolean;
}

/** A region on an audio track: where it is, in ticks from bar 1, and how many samples of its recording it plays. */
export interface PitchRegion { name?: string; at: number; length: number; notes: PitchNote[] }

/** `name` is missing if it can't be read. Tracks that Logic doesn't show are in here, too. */
export interface PitchTrack { name?: string; regions: PitchRegion[] }

/** Says why, to go on after "can't be read: ". */
export class Unreadable extends Error {}

interface Piece { tag: string; kind: number; number: number; part: number; place: number; body: Buffer }

const HEAD = 36;
const RECORD = 80;
/** An arrangement is a list of this kind. So is what lies inside a folder, and each MIDI region. */
const REGIONS = 0x17;
const [AUDIO, OTHER] = [0x24, 0x20];
/** Where an arrangement begins, in ticks, and where bar 1 is in the lists of tempos and time signatures. */
const [BEGIN, BAR_1] = [34_560, 38_400];

export function pitchTracksIn(data: Buffer): PitchTrack[] {
  const pieces = piecesIn(data);
  const lists = pieces.filter(({ tag, kind, body }) => tag === 'EvSq' && kind === REGIONS && rows(body).some((row) => row[0] === AUDIO && isRegion(row)));
  if (!lists.length) return [];
  const longest = Math.max(...lists.map(({ body }) => body.length));
  const [arrangement, twin] = lists.filter(({ body }) => body.length === longest);
  if (twin) throw new Unreadable('it has two arrangements of the same length');

  const [channels, recordings] = [pieces.filter(({ tag }) => tag === 'Envi'), pieces.filter(({ tag }) => tag === 'AuRg')];
  const tracks = pieces.filter(({ tag, number, body }) => tag === 'Trak' && number === arrangement!.number && body.length >= 12).sort((a, b) => a.place - b.place)
    .map(({ place, body }) => {
      const [channel, other] = channels.filter(({ number }) => number === body.readUInt32LE(8));
      return { place, name: other ? undefined : textAt(channel?.body, 158), regions: [] as PitchRegion[] };
    });
  const bar1 = bar1In(pieces, arrangement!.number);
  let region: PitchRegion | undefined;
  for (const row of rowsOf(arrangement!.body)) {
    if (isRegion(row)) {
      region = row[0] === AUDIO ? regionIn(row, recordings, bar1) : undefined;
      if (!region) continue;
      const track = tracks.find(({ place }) => place + 1 === row.readUIntLE(20, 3));
      if (!track) throw new Unreadable('one of its regions lies on a track that it doesn\'t have');
      track.regions.push(region);
    } else {
      const note = noteIn(row);
      if (note && !region) throw new Unreadable('one of its notes belongs to no recording');
      if (note) region!.notes.push(note);
    }
  }
  return tracks.map(({ name, regions }) => ({ ...(name !== undefined && { name }), regions }));
}

function piecesIn(data: Buffer): Piece[] {
  const found: Piece[] = [];
  let i = 24;
  while (i + HEAD <= data.length) {
    const tag = data.toString('latin1', i, i + 4), end = i + HEAD + Number(data.readBigUInt64LE(i + 28));
    if (!/^[A-Za-z]{4}$/.test(tag) || end > data.length) break;
    found.push({ tag: [...tag].reverse().join(''), kind: data.readUInt16LE(i + 6), number: data.readUInt32LE(i + 10), part: data.readUInt32LE(i + 14), place: data.readUInt32LE(i + 18), body: data.subarray(i + HEAD, end) });
    i = end;
  }
  if (!found.length || i !== data.length) throw new Unreadable('it isn\'t built the way we know it');
  return found;
}

const rows = (body: Buffer) => Array.from({ length: Math.floor(body.length / RECORD) }, (_, i) => body.subarray(i * RECORD, (i + 1) * RECORD));
const isRegion = (row: Buffer) => row[23] === 0x89 && (row[0] === AUDIO || row[0] === OTHER);

/** Its rows, if it is made of nothing but regions and what belongs to them, and has its end. */
function rowsOf(body: Buffer): Buffer[] {
  const all = rows(body);
  const whole = body.length % RECORD === 16 && body.readUInt32LE(body.length - 16) === 0xf1;
  if (!whole || !all.every((row) => isRegion(row) || row[7] === 0xaa)) throw new Unreadable('something in its arrangement is new to us');
  return all;
}

/**
 * Bar 1 in the arrangement, in ticks. Mostly that is where it begins, but a song
 * can begin before bar 1. The song says where it ends, counted from bar 1, and
 * the arrangement how long it is. [Measured in songs saved by 10.3.3, 10.7.4 and 13.0.1.]
 */
function bar1In(pieces: Piece[], arrangement: number): number {
  const song = pieces.find(({ tag }) => tag === 'Song')?.body;
  const head = pieces.find(({ tag, kind, number }) => tag === 'MSeq' && kind === REGIONS && number === arrangement)?.body;
  // Its name stands in front of the length, filled up to an even number of bytes.
  const name = head && head.length >= 18 ? head.readUInt16LE(16) : 0, at = 78 + name + name % 2;
  if (!song || song.length < 388 || !head || head.length < at + 4) throw new Unreadable('it doesn\'t say where bar 1 is');
  const bar1 = BEGIN + BAR_1 + head.readUInt32LE(at) - song.readUInt32LE(384);
  if (bar1 < BEGIN) throw new Unreadable('it says that bar 1 is before its beginning');
  return bar1;
}

function regionIn(row: Buffer, recordings: Piece[], bar1: number): PitchRegion {
  const [one, other] = recordings.filter(({ number, part }) => number === row.readUInt32LE(44) && part === row.readUInt32LE(40));
  if (!one) throw new Unreadable('the recording of one of its regions is missing');
  if (other) throw new Unreadable('two pieces of its recordings have the same number, so nobody can tell which one a region plays');
  if (one.body.length < 74) throw new Unreadable('one of its recordings is shorter than we know it');
  const name = textAt(one.body, 74);
  return { ...(name !== undefined && { name }), at: row.readUIntLE(4, 3) - bar1, length: Number(one.body.readBigUInt64LE(22)), notes: [] };
}

/** Undefined for a mark without a pitch: Flex Time has those. */
function noteIn(row: Buffer): PitchNote | undefined {
  // [Measured: against the sound of frozen tracks.]
  const [shift, sung] = [row.readFloatLE(32), row.readFloatLE(40)];
  if (sung === 0) return undefined;
  if (!(sung > 0 && sung < 128) || !(Math.abs(shift) <= 127)) throw new Unreadable('one of its notes has a pitch that can\'t be');
  // In notes that were changed by hand, these four are where a number other than 0 was seen.
  return { start: row.readInt32LE(0), length: row.readUInt32LE(16), sung, shift, other: [28, 48, 64, 76].some((at) => row.readFloatLE(at) !== 0) };
}

/** A text with its length, in bytes, in front of it. */
function textAt(body: Buffer | undefined, at: number): string | undefined {
  if (!body || at + 2 > body.length) return undefined;
  const end = at + 2 + body.readUInt16LE(at);
  if (end === at + 2 || end > body.length) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(at + 2, end));
  } catch {
    return undefined;
  }
}
