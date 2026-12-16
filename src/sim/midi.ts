/** Reads the MIDI files that we give to Logic: one track. Another one is a mistake in a test. Times are in ticks, 960 to a quarter. */
export interface HeldMidi {
  name: string;
  notes: { at: number; length: number; pitch: number; velocity: number }[];
  controls: { at: number; bytes: number[] }[];
  /** The last tick that something needs. Logic doesn't care where the file says that the track ends [measured]. An event right on a bar line needs the bar after it, a note that ends there doesn't [guess]. */
  last: number;
  /** Tempo, metre or key: Logic may take those into the song. */
  aboutTheSong: boolean;
}

export function readMidi(bytes: Uint8Array): HeldMidi {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x4d546864 || view.getUint16(10) !== 1) throw new Error('Not a MIDI file as we write them');
  const unit = view.getUint16(12);
  let i = 22;
  let ticks = 0;
  const number = () => {
    for (let n = 0; ; ) {
      const byte = bytes[i++]!;
      n = n * 128 + (byte & 127);
      if (byte < 128) return n;
    }
  };
  const held = new Map<number, HeldMidi['notes'][number]>();
  const read: HeldMidi = { name: '', notes: [], controls: [], last: 0, aboutTheSong: false };
  while (i < bytes.length) {
    ticks += number();
    const at = Math.round((ticks * 960) / unit);
    const status = bytes[i++]!;
    if (status === 0xff) {
      const kind = bytes[i++]!;
      const text = bytes.subarray(i + 1, i + 1 + bytes[i]!);
      i += 1 + bytes[i]!;
      if (kind === 0x03) read.name = new TextDecoder().decode(text);
      else if (kind !== 0x2f) read.aboutTheSong = true;
      continue;
    }
    const [a, b] = [bytes[i++]!, bytes[i++]!];
    read.last = Math.max(read.last, (status & 0xe0) === 0x80 && (status < 0x90 || b === 0) ? at - 1 : at);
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
