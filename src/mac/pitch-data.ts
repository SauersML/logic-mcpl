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
 * its like at 18 and its length at 28.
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

interface Piece { tag: string; kind: number; number: number; place: number; body: Buffer }

const HEAD = 36;
const RECORD = 80;
/** An arrangement is a list of this kind. So is what lies inside a folder, and each MIDI region. */
const REGIONS = 0x17;
const [AUDIO, OTHER] = [0x24, 0x20];
/** Bar 1 in an arrangement, in ticks. In the list of tempos it is another one. */
const BAR_1 = 34_560;

export function pitchTracksIn(data: Buffer): PitchTrack[] {
  const pieces = piecesIn(data);
  const lists = pieces.filter(({ tag, kind, body }) => tag === 'EvSq' && kind === REGIONS && rows(body).some((row) => row[0] === AUDIO && isRegion(row)));
  if (!lists.length) return [];
  const longest = Math.max(...lists.map(({ body }) => body.length));
  const [arrangement, twin] = lists.filter(({ body }) => body.length === longest);
  if (twin) throw new Unreadable('it has two arrangements of the same length');

  const [names, recordings] = [numbered(pieces, 'Envi'), numbered(pieces, 'AuRg')];
  const tracks = pieces.filter(({ tag, number, body }) => tag === 'Trak' && number === arrangement!.number && body.length >= 12).sort((a, b) => a.place - b.place)
    .map(({ place, body }) => {
      const [channel, other] = names.get(body.readUInt32LE(8)) ?? [];
      return { place, name: other ? undefined : textAt(channel, 158), regions: [] as PitchRegion[] };
    });
  let region: PitchRegion | undefined;
  for (const row of rowsOf(arrangement!.body)) {
    if (isRegion(row)) {
      region = row[0] === AUDIO ? regionIn(row, recordings) : undefined;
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
    found.push({ tag: [...tag].reverse().join(''), kind: data.readUInt16LE(i + 6), number: data.readUInt32LE(i + 10), place: data.readUInt32LE(i + 18), body: data.subarray(i + HEAD, end) });
    i = end;
  }
  if (!found.length || i !== data.length) throw new Unreadable('it isn\'t built the way we know it');
  return found;
}

/** Several pieces can share a number. */
function numbered(pieces: Piece[], tag: string): Map<number, Buffer[]> {
  const all = new Map<number, Buffer[]>();
  for (const piece of pieces) if (piece.tag === tag) all.set(piece.number, [...all.get(piece.number) ?? [], piece.body]);
  return all;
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

function regionIn(row: Buffer, recordings: Map<number, Buffer[]>): PitchRegion {
  const [one, ...others] = (recordings.get(row.readUInt32LE(44)) ?? []).map((body) => {
    if (body.length < 74) throw new Unreadable('one of its recordings is shorter than we know it');
    const name = textAt(body, 74);
    return { ...(name !== undefined && { name }), length: Number(body.readBigUInt64LE(22)) };
  });
  if (!one) throw new Unreadable('the recording of one of its regions is missing');
  if (others.some(({ name, length }) => name !== one.name || length !== one.length)) throw new Unreadable('several pieces of its recordings share a number, so nobody can tell which one a region plays');
  return { ...one, at: row.readUIntLE(4, 3) - BAR_1, notes: [] };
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
