/** Reads the MIDI files that we write: one track, 960 ticks to a quarter. Another one is a mistake in a test. */
export interface HeldMidi {
  name: string;
  notes: { at: number; length: number; pitch: number; velocity: number }[];
  controls: { at: number; bytes: number[] }[];
  /** Where the track ends, in ticks. */
  end: number;
  /** Tempo, metre or key: Logic may take those into the song. */
  aboutTheSong: boolean;
}

export function readMidi(bytes: Uint8Array): HeldMidi {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x4d546864 || view.getUint16(10) !== 1 || view.getUint16(12) !== 960) throw new Error('Not a MIDI file as we write them');
  let i = 22;
  let at = 0;
  const number = () => {
    for (let n = 0; ; ) {
      const byte = bytes[i++]!;
      n = n * 128 + (byte & 127);
      if (byte < 128) return n;
    }
  };
  const held = new Map<number, HeldMidi['notes'][number]>();
  const read: HeldMidi = { name: '', notes: [], controls: [], end: 0, aboutTheSong: false };
  while (i < bytes.length) {
    at += number();
    const status = bytes[i++]!;
    if (status === 0xff) {
      const kind = bytes[i++]!;
      const text = bytes.subarray(i + 1, i + 1 + bytes[i]!);
      i += 1 + bytes[i]!;
      if (kind === 0x03) read.name = new TextDecoder().decode(text);
      else if (kind === 0x2f) read.end = at;
      else read.aboutTheSong = true;
      continue;
    }
    const [a, b] = [bytes[i++]!, bytes[i++]!];
    if (status === 0x90 && b > 0) {
      const note = { at, length: 0, pitch: a, velocity: b };
      held.set(a, note);
      read.notes.push(note);
    } else if (status === 0x80 || status === 0x90) {
      const note = held.get(a);
      if (note) note.length = at - note.at;
      held.delete(a);
    } else read.controls.push({ at, bytes: [status, a, b] });
  }
  return read;
}
