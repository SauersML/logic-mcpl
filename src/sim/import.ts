/**
 * Logic's import window for audio files, as it was in Logic 13.0.1: one file,
 * onto the selected audio track, at the playhead, and nothing is asked. What
 * happens with another sample rate, and all times, are a [guess].
 */
import type { Clock, Control, DialogUi } from '../wires.js';

export class SimImport implements DialogUi {
  /** The folder it shows, and what is in there. A test may change it. */
  folder = '';
  there: string[] = [];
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
    if (this.open === 'files') return [button('Cancel'), button('Open')];
    if (this.open === 'question') return [{ kind: 'StaticText', value: 'Change Project Sample Rate?' }, button("Don't Change"), button('Change')];
    return this.open && [{ kind: 'StaticText', value: 'Importing…' }];
  }

  async set(): Promise<never> {
    throw new Error('There is nothing to set. Nothing was changed.');
  }

  async press(seen: Control[], which: number): Promise<'pressed'> {
    if (JSON.stringify(await this.controls()) !== JSON.stringify(seen)) throw new Error('The window is not what was seen before. Nothing was changed.');
    if (seen[which]!.name === 'Cancel') this.clock.after(200, () => this.to(undefined));
    return 'pressed';
  }

  async file(path: string): Promise<'pressed'> {
    const name = path.slice(this.folder.length + 1);
    if (this.open !== 'files') throw new Error('No window for choosing files is open. Nothing was pressed.');
    if (path !== `${this.folder}/${name}` || !this.there.includes(name)) throw new Error('The window shows another folder. Nothing was pressed.');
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

  private to(window: SimImport['open']): void {
    this.open = window;
    this.changed();
  }
}
