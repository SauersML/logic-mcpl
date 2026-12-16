/**
 * Logic's import windows, as they were in Logic 13.0.1: one file, at the
 * playhead, and nothing is asked. An audio file goes onto the selected audio
 * track. The window never lists the files, as the helper on the Mac doesn't
 * either. What it does with another sample rate, and all times, are a [guess].
 */
import type { Clock, Control, DialogUi } from '../wires.js';

export class SimImport implements DialogUi {
  /** Where it stands, which other folders it offers, and what is in each. A test may change it. */
  folder = '/Users/someone/Music/Logic';
  offers: string[] = [];
  disk: Record<string, string[]> = {};
  takesMs = 1500;
  /** How long each file is. */
  bars = 70;
  /** Files with another sample rate, about which Logic asks [guess]. */
  asksAbout: string[] = [];
  /** What MIDI files hold, by their whole path. */
  readonly contents = new Map<string, Uint8Array>();
  private kind: 'audio' | 'midi' = 'audio';
  open?: 'files' | 'working' | 'question';

  /** `changed`: a window has opened or closed. `bring`: this file is in now; `midi` is what a MIDI file holds. */
  constructor(private readonly clock: Clock, private readonly changed: () => void, private readonly bring: (name: string, midi?: Uint8Array) => void) {}

  start(kind: 'audio' | 'midi'): void {
    this.kind = kind;
    this.to('files');
  }

  /** Its title and its button have other names for each kind [measured]. */
  get title(): string {
    return this.kind === 'audio' ? 'Open File' : 'Import';
  }

  /** A MIDI file on the disk. */
  put(path: string, bytes: Uint8Array): void {
    this.contents.set(path, bytes);
    (this.disk[path.slice(0, path.lastIndexOf('/'))] ??= []).push(last(path));
  }

  async controls(): Promise<Control[] | undefined> {
    const button = (name: string): Control => ({ kind: 'Button', name, enabled: true });
    if (this.open === 'files') return [{ kind: 'PopUpButton', id: 'where popup', value: last(this.folder), enabled: true }, { ...button('Cancel'), id: 'CancelButton' }, { ...button(this.kind === 'audio' ? 'Open' : 'Import'), id: 'OKButton' }];
    if (this.open === 'question') return [{ kind: 'StaticText', value: 'Change Project Sample Rate?' }, button("Don't Change"), button('Change')];
    return this.open && [{ kind: 'StaticText', value: 'Importing…' }];
  }

  async set(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    await this.asSeen(seen);
    const there = this.offers.find((folder) => last(folder) === to);
    if (seen[which]!.id !== 'where popup' || !there) throw new Error(`"where popup" has no "${to}". Nothing was changed.`);
    this.clock.after(100, () => { this.folder = there; });
    return 'pressed';
  }

  async press(seen: Control[], which: number): Promise<'pressed'> {
    await this.asSeen(seen);
    if (seen[which]!.name === 'Cancel') this.clock.after(200, () => this.to(undefined));
    return 'pressed';
  }

  async file(seen: Control[], path: string): Promise<'pressed'> {
    await this.asSeen(seen);
    const [folder, name] = [path.slice(0, path.lastIndexOf('/')), last(path)];
    const below = folder.slice(0, folder.lastIndexOf('/')) === this.folder && this.disk[folder];
    if (!below && last(folder) !== last(this.folder)) throw new Error(`The window doesn't show the folder "${last(folder)}". Nothing was pressed.`);
    if (below) this.folder = folder; // the step goes down by itself
    if (!this.disk[this.folder]?.includes(name)) throw new Error(`The window shows no file "${name}". Nothing was pressed.`);
    this.clock.after(200, () => {
      if (this.asksAbout.includes(name)) return this.to('question');
      this.to('working');
      this.clock.after(this.takesMs, () => {
        this.to(undefined);
        this.bring(name, this.kind === 'midi' ? this.contents.get(path) : undefined);
      });
    });
    return 'pressed';
  }

  private async asSeen(seen: Control[]): Promise<void> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The window is not what was seen before. Nothing was changed.');
  }

  private to(window: SimImport['open']): void {
    this.open = window;
    this.changed();
  }
}

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
