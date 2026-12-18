/**
 * How the simulated Logic opens, saves and closes songs, with the disk they
 * lie on. [measured] in Logic 13.0.1: a MIDI file brings its tempo, time
 * signature and markers; Logic makes a song "Untitled" of it, with a file of
 * its own, and a track "GM Device 1" of a track with notes; a saved song
 * closes without a question, and one with changes asks, and "Save" then writes
 * and closes it; what the save window is made of. The texts of its questions
 * are from Logic's own files. All times are a [guess].
 */
import type { Times } from '../songs.js';
import type { TimeLine } from '../timeline.js';
import type { Saved, Shelf } from '../tools/new-song.js';
import type { Clock, Control, DialogUi, Front } from '../wires.js';

export interface SimSong {
  /** The first one, and all of them if there are more. */
  tempo: number;
  tempos?: { at: number; bpm: number }[];
  beats: number;
  unit: number;
  markers: { at: number; name: string }[];
  /** Tracks that have notes. */
  tracks: number;
}

const NEW = '/Music/Logic/Untitled.logicx';

export class SimSongs implements DialogUi, Shelf {
  /** What is on the disk, by its path: a song, or a MIDI file. */
  readonly files = new Map<string, Times & { song?: SimSong; midi?: Uint8Array }>();
  /** Called when `edited` changes. */
  light?: () => void;
  /** What is in the open song at this moment. What it returns brings that back, once the song is open again. */
  content?: () => () => void;
  /** The markers of the open song at this moment, once one of them has changed. A save writes them into its file. */
  marks?: () => SimSong['markers'];
  private readonly kept = new Map<string, () => void>();
  private changes = false;
  /** Whether Logic writes a song again when nothing in it is new. Nobody has seen that yet, so that it does is a [guess]. */
  rewrites = true;
  /** The folder that the save window begins with, and what its pop-up offers. */
  where = 'Bounces';
  folders = ['Bounces', 'Logic', 'Desktop'];
  /** Named here, a control doesn't take a change, and a button does nothing. */
  stubborn?: string;
  /** How long Logic takes to write a song, and to open one; Infinity if it never does. */
  savesMs = 800;
  opensMs = 3000;
  /** Logic shows this instead of doing what it should: a question, or with `busy` a window that shows how far it is. */
  shows?: string;
  busy?: string;
  /** What Logic says on the way that a song needs and this Mac doesn't have. */
  missing?: string;
  private goOn?: () => void;
  /** The pictures of its window that Logic puts into a song. None here unless a test has some. */
  picture?: Shelf['picture'];
  /** Every button that was pressed. */
  readonly pressed: string[] = [];
  open?: 'question' | 'busy' | 'save' | 'missing';
  private name = '';

  /** `inFront` is Logic's own, to be changed here. `changed`: another song is open now, or none; `fresh`: Logic has just made it. */
  constructor(private readonly clock: Clock, private readonly inFront: () => Front, private readonly changed: (song: SimSong | undefined, fresh: boolean) => void) {}

  private get front(): Front {
    return this.inFront();
  }

  /** The open song has something that isn't saved. */
  get edited(): boolean {
    return this.changes;
  }

  set edited(on: boolean) {
    if (on === this.changes) return;
    this.changes = on;
    this.light?.();
  }

  /** Puts something on the disk, made and written at this moment. */
  put(path: string, what: { song?: SimSong; midi?: Uint8Array } = {}): void {
    this.files.set(path, { born: this.clock.now(), written: this.clock.now(), ...what });
  }

  async times(path: string): Promise<Times | undefined> {
    const file = this.files.get(path);
    return file && { born: file.born, written: file.written };
  }

  now(): number {
    return this.clock.now();
  }

  async list(folder: string): Promise<string[]> {
    return [...this.files.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1));
  }

  async lay(name: string, midi: Uint8Array): Promise<string> {
    this.put(`/tmp/${name}.mid`, { midi });
    return `/tmp/${name}.mid`;
  }

  async clear(path: string): Promise<void> {
    this.files.delete(path);
  }

  async midi(path: string): Promise<Uint8Array> {
    const midi = this.files.get(path)?.midi;
    if (!midi) throw new Error('there is no such file');
    return midi;
  }

  async timeLine(path: string): Promise<TimeLine> {
    const song = this.files.get(path)?.song;
    if (!song) throw new Error("its file can't be read");
    return { tempos: song.tempos?.length ? song.tempos : [{ at: 0, bpm: song.tempo }], times: [{ at: 0, time: `${song.beats}/${song.unit}` }], markers: song.markers };
  }

  async read(path: string, markers: string[]): Promise<Saved | undefined> {
    const song = this.files.get(path)?.song;
    return song && { tempo: song.tempo, tempos: song.tempos, time: `${song.beats}/${song.unit}`, missing: markers.filter((name) => !song.markers.some((one) => one.name === name)) };
  }

  // --- The menu, and a file that macOS hands over ---

  save(): void {
    if (/^Untitled/.test(this.front.title!)) return this.saveAs(); // it needs a name first [measured]
    if (this.shows) return this.to('question', this.shows);
    const path = this.front.project!.replace(/\/$/, ''), file = this.files.get(path);
    if (!this.edited && !this.rewrites) return;
    this.edited = false;
    const content = this.content?.(), markers = this.marks?.();
    if (file && this.savesMs < Infinity) this.clock.after(this.savesMs, () => {
      file.written = this.clock.now();
      if (file.song && markers) file.song = { ...file.song, markers };
      if (content) this.kept.set(path, content);
    });
  }

  saveAs(): void {
    this.name = this.front.title!.replace(/ - .*$/, '');
    this.to('save', 'Save As:');
  }

  close(): void {
    if (this.edited || this.shows) this.to('question', this.shows ?? `Do you want to save the changes made to the document “${this.front.title!.replace(/ - .*$/, '')}“?`);
    else if (this.stubborn !== 'Close Project') this.show(undefined, null, '');
  }

  take(path: string): void {
    if (this.shows) return this.to('question', this.shows);
    if (this.busy) this.to('busy', this.busy);
    if (this.opensMs === Infinity) return;
    const come = () => {
      this.to(undefined, null);
      const { song, midi } = this.files.get(path)!;
      if (midi) this.put(NEW, { song: readSong(midi) });
      this.show(song ?? this.files.get(NEW)!.song, midi ? NEW : path, undefined, midi !== undefined, this.kept.get(path));
      this.edited = midi !== undefined;
    };
    this.clock.after(this.opensMs, () => {
      if (!this.missing) return come();
      this.goOn = come;
      this.to('missing', this.missing);
    });
  }

  // --- The window in front ---

  async controls(): Promise<Control[] | undefined> {
    const button = (name: string, id?: string): Control => ({ kind: 'Button', name, ...(id && { id }), enabled: true });
    if (this.open === undefined) return undefined;
    if (this.open === 'busy') return [{ kind: 'StaticText', value: this.front.dialog! }, button('Cancel')];
    if (this.open === 'missing') return [{ kind: 'Button', enabled: true }, button('Continue')]; // its messages stand in rows [measured], and those are no controls
    if (this.open === 'question') return [{ kind: 'StaticText', value: this.front.dialog! }, button('Don’t Save'), button('Cancel'), button('Save')];
    return [
      { kind: 'StaticText', value: 'Save As:' }, { kind: 'TextField', id: 'saveAsNameTextField', value: this.name, enabled: true },
      { kind: 'PopUpButton', id: 'where popup', value: this.where, enabled: true }, button('Cancel', 'CancelButton'), button('Save', 'OKButton'),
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
    this.pressed.push(name!);
    if (name === this.stubborn) return 'pressed';
    const { open } = this;
    this.clock.after(300, () => {
      this.to(undefined, null);
      if (open === 'missing') return void this.clock.after(1000, this.goOn!);
      if (name !== 'Save') return;
      if (open === 'question') {
        // What "Save" does in any other question, and with a song that has no name yet, nobody has seen.
        if (this.shows || !this.edited || /^Untitled/.test(this.front.title!)) return;
        this.save();
        this.clock.after(Number.isFinite(this.savesMs) ? this.savesMs : 0, () => this.show(undefined, null, ''));
        return;
      }
      const { song } = this.files.get(this.front.project!.replace(/\/$/, ''))!, markers = this.marks?.();
      const path = `/Music/${this.where}/${this.name}.logicx`;
      this.front.project = `${path}/`;
      this.front.title = `${this.name}.logicx - Tracks`;
      this.edited = false;
      const content = this.content?.();
      this.clock.after(this.savesMs, () => {
        this.put(path, { song: song && markers ? { ...song, markers } : song });
        if (content) this.kept.set(path, content);
      });
    });
    return 'pressed';
  }

  private async found(seen: Control[], which: number): Promise<Control> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The window is not what was seen before. Nothing was changed.');
    return seen[which]!;
  }

  private to(open: SimSongs['open'], text: string | null): void {
    this.open = open;
    this.front.dialog = text;
    this.front.typing = open === 'save'; // the cursor stands in the name [measured]
  }

  /** Another song is in front, or none. macOS ends its path with a slash, and Finder may show all endings [measured]. */
  show(song: SimSong | undefined, path: string | null, title = `${path!.replace(/^.*\//, '')} - Tracks`, fresh = false, content?: () => void): void {
    this.front.project = path && `${path}/`;
    this.front.title = title;
    this.edited = false;
    this.changed(song, fresh);
    content?.();
  }
}

/** What stands in a MIDI file, read by the standard and not by how we write one. */
export function readSong(file: Uint8Array): SimSong {
  const tempos: { at: number; bpm: number }[] = [];
  const song: SimSong = { tempo: 120, tempos, beats: 4, unit: 4, markers: [], tracks: 0 };
  const data = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const quarter = data.getUint16(12);
  let i = 14;
  const number = () => {
    let n = 0;
    for (;;) {
      const byte = data.getUint8(i++);
      n = n * 128 + (byte & 127);
      if (byte < 128) return n;
    }
  };
  for (let tracks = data.getUint16(10); tracks > 0; tracks--) {
    if (data.getUint32(i) !== 0x4d54726b) throw new Error('No track begins here.');
    const end = i + 8 + data.getUint32(i + 4);
    i += 8;
    let at = 0;
    let notes = 0;
    while (i < end) {
      at += number();
      const status = data.getUint8(i++);
      if (status >= 0x80 && status < 0xc0) {
        if (status >= 0x90 && status < 0xa0 && data.getUint8(i + 1) > 0) notes++;
        i += 2;
      } else if (status === 0xff) {
        const kind = data.getUint8(i++);
        const length = number();
        const inside = file.subarray(i, i + length);
        i += length;
        if (kind === 0x51) tempos.push({ at: at * 960 / quarter, bpm: Math.round(6e10 / (inside[0]! * 65536 + inside[1]! * 256 + inside[2]!)) / 1000 });
        if (kind === 0x58) [song.beats, song.unit] = [inside[0]!, 2 ** inside[1]!];
        if (kind === 0x06) song.markers.push({ at: at * 960 / quarter, name: new TextDecoder().decode(inside) });
        if (kind === 0x2f && i !== end) throw new Error('The track goes on after its end.');
      } else throw new Error(`The simulator doesn't know the MIDI event 0x${status.toString(16)}.`);
    }
    if (i !== end) throw new Error('The last event goes on after the end of its track.');
    if (notes) song.tracks++;
  }
  song.tempo = tempos.find(({ at }) => at === 0)?.bpm ?? 120;
  return song;
}
