/**
 * Logic's window for writing all MIDI tracks into a file, and the files it has
 * written. The window is a [guess], made after the one for bounces; so are the
 * order and the names of the tracks in the file, and that audio tracks and
 * empty ones aren't in it.
 */
import type { Exports } from '../midi-out.js';
import type { Clock, Control, DialogUi } from '../wires.js';

export interface Written { name: string; notes: { at: number; length: number; pitch: number; velocity: number }[]; controls: { at: number; bytes: number[] }[] }

export class SimExport implements DialogUi {
  open = false;
  where = 'Bounces';
  folders = ['Bounces', 'Logic', 'Desktop'];
  /** Every file by its path, in folders of /Music. */
  readonly files = new Map<string, Uint8Array>();
  /** How long Logic takes to write one; Infinity if it never does. */
  writesMs = 400;
  /** Named here, a control doesn't take a change, and a button does nothing. */
  stubborn?: string;
  private name = '';

  /** Where a server finds them. */
  readonly disk: Exports = {
    folders: ['/Music/Logic', '/Music/Bounces'],
    read: async (path) => this.files.get(path),
    clear: async (path) => void this.files.delete(path),
  };

  /** `changed`: the window has opened or closed. */
  constructor(private readonly clock: Clock, private readonly song: () => { tracks: Written[]; time: string }, private readonly changed: () => void) {}

  start(): void {
    this.to(true);
  }

  async controls(): Promise<Control[] | undefined> {
    if (!this.open) return undefined;
    return [
      { kind: 'StaticText', value: 'Save As:' }, { kind: 'TextField', id: 'saveAsNameTextField', value: this.name, enabled: true },
      { kind: 'PopUpButton', id: 'where popup', value: this.where, enabled: true }, { kind: 'Button', name: 'Cancel', id: 'CancelButton', enabled: true },
      { kind: 'Button', name: 'Save', id: 'OKButton', enabled: true },
    ];
  }

  async set(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    const { id } = await this.found(seen, which);
    if (id === 'where popup' && !this.folders.includes(String(to))) throw new Error(`"${id}" has no "${to}". Nothing was changed.`);
    this.clock.after(100, () => {
      if (id === this.stubborn) return;
      if (id === 'where popup') this.where = String(to);
      else this.name = String(to);
    });
    return 'pressed';
  }

  async press(seen: Control[], which: number): Promise<'pressed'> {
    const { name } = await this.found(seen, which);
    if (name === this.stubborn) return 'pressed';
    this.clock.after(300, () => {
      this.to(false);
      if (name !== 'Save' || this.writesMs === Infinity) return;
      const { tracks, time } = this.song();
      const [path, file] = [`/Music/${this.where}/${this.name}.mid`, midi(tracks, time)];
      this.files.set(path, file.subarray(0, file.length / 2)); // half of it is there at first
      this.clock.after(this.writesMs, () => { if (this.files.has(path)) this.files.set(path, file); });
    });
    return 'pressed';
  }

  private to(open: boolean): void {
    this.open = open;
    this.changed();
  }

  private async found(seen: Control[], which: number): Promise<Control> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The window is not what was seen before. Nothing was changed.');
    return seen[which]!;
  }
}

/** A file with a track for each, after one with only the time signature. */
export function midi(tracks: Written[], time: string): Uint8Array {
  const [beats = 4, unit = 4] = time.split('/').map(Number);
  const about = [{ at: 0, bytes: [0xff, 0x58, 4, beats, Math.log2(unit), 24, 8] }];
  const chunks = [about, ...tracks.map(({ name, notes, controls }) => {
    const title = [...new TextEncoder().encode(name)];
    const events = [
      ...notes.flatMap(({ at, length, pitch, velocity }) => [{ at, order: 2, bytes: [0x90, pitch, velocity] }, { at: at + length, order: 0, bytes: [0x80, pitch, 0] }]),
      ...controls.map((one) => ({ ...one, order: 1 })),
    ].sort((a, b) => a.at - b.at || a.order - b.order);
    return [{ at: 0, bytes: [0xff, 3, ...length(title.length), ...title] }, ...events];
  })].map((events) => {
    let now = 0;
    const bytes = events.flatMap(({ at, bytes }) => {
      const wait = length(at - now);
      now = at;
      return [...wait, ...bytes];
    });
    return [0x4d, 0x54, 0x72, 0x6b, ...big(bytes.length + 4, 4), ...bytes, 0, 0xff, 0x2f, 0];
  });
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...big(6, 4), ...big(1, 2), ...big(chunks.length, 2), ...big(960, 2), ...chunks.flat()]);
}

const big = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => Math.floor(n / 256 ** (bytes - 1 - i)) % 256);
function length(n: number): number[] {
  const bytes = [n & 127];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 127) | 128);
  return bytes;
}
