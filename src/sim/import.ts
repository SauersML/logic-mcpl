/**
 * Logic's import window for audio files, as it was in Logic 13.0.1: one file,
 * onto the selected audio track, at the playhead, and nothing is asked. It
 * never lists the files, as the helper on the Mac doesn't either. What it does
 * with another sample rate, and all times, are a [guess].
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
  open?: 'files' | 'working' | 'question';

  /** `changed`: a window has opened or closed. `bring`: this file is in now. */
  constructor(private readonly clock: Clock, private readonly changed: () => void, private readonly bring: (name: string) => void) {}

  start(): void {
    this.to('files');
  }

  async controls(): Promise<Control[] | undefined> {
    const button = (name: string): Control => ({ kind: 'Button', name, enabled: true });
    if (this.open === 'files') return [{ kind: 'PopUpButton', id: 'where popup', value: last(this.folder), enabled: true }, { ...button('Cancel'), id: 'CancelButton' }, { ...button('Open'), id: 'OKButton' }];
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
    if (last(folder) !== last(this.folder)) throw new Error(`The window doesn't show the folder "${last(folder)}". Nothing was pressed.`);
    if (!this.disk[this.folder]?.includes(name)) throw new Error(`The window shows no file "${name}". Nothing was pressed.`);
    this.clock.after(200, () => {
      if (this.asksAbout.includes(name)) return this.to('question');
      this.to('working');
      this.clock.after(this.takesMs, () => {
        this.to(undefined);
        this.bring(name);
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
