/**
 * Logic's two bounce windows, as far as we know them. The names of the
 * settings are from Logic 13.0.1's own files; the kinds of control, the three
 * identifiers in the save window, and "Add to Project" being on were measured
 * by MongLong0214/logic-pro-mcp in Logic 13.0. Order, other defaults, times
 * and how Start and End are written are a [guess].
 */
import type { Clock, Control, DialogUi } from '../wires.js';

export interface SimBounced { name: string; where: string; settings: Record<string, string | boolean>; at: number }

const ITEMS: Record<string, string[]> = {
  'File Type:': ['AIFF', 'WAVE', 'CAF'],
  'Bit Depth:': ['16-bit', '24-bit', '32-bit float'],
  'Sample Rate:': ['44.1 kHz', '48 kHz', '96 kHz'],
  'Format:': ['Split', 'Interleaved'],
  'Dithering:': ['None', 'POW-r #1 (Dithering)'],
  'Normalize:': ['On', 'Overload Protection Only', 'Off'],
};

export class SimBounce implements DialogUi {
  /** What the person last chose; Logic keeps it [guess]. A test may change it. */
  settings: Record<string, string | boolean> = {
    Uncompressed: true, MP3: false, M4A: false, 'Burn to CD / DVD': false,
    'File Type:': 'AIFF', 'Bit Depth:': '24-bit', 'Sample Rate:': '44.1 kHz', 'Format:': 'Interleaved', 'Dithering:': 'None', 'Add to Project': true,
    'Start:': '1 1 1 1', 'End:': '35 1 1 1', 'Include Audio Tail': true, 'Normalize:': 'Overload Protection Only',
  };
  /** Where the second window stands. It may be another folder than last time [measured]. */
  where = 'Bounces';
  /** What its pop-up offers. */
  folders = ['Bounces', 'Desktop'];
  /** Each bounce that was started. */
  readonly made: SimBounced[] = [];
  /** How long Logic works on one. */
  takesMs = 8000;
  /** Named here, a control doesn't take a change. */
  stubborn?: string;
  open?: 'settings' | 'save' | 'working';
  private name = '';

  /** `changed`: a window has opened or closed. */
  constructor(private readonly clock: Clock, private readonly song: () => string, private readonly changed: () => void) {}

  /** What the menu item does. */
  start(): void {
    this.to('settings');
  }

  async controls(): Promise<Control[] | undefined> {
    if (!this.open) return undefined;
    const button = (name: string, id?: string): Control => ({ kind: 'Button', name, ...(id && { id }), enabled: true });
    if (this.open === 'working') return [{ kind: 'StaticText', value: 'Bouncing…' }, button('Cancel')];
    if (this.open === 'save') {
      return [
        { kind: 'StaticText', value: 'Save As:' }, { kind: 'TextField', id: 'saveAsNameTextField', value: this.name, enabled: true },
        { kind: 'PopUpButton', id: 'where popup', value: this.where, enabled: true }, button('Cancel', 'CancelButton'), button('Bounce', 'OKButton'),
      ];
    }
    const kindOf = (name: string, value: string | boolean) => (typeof value === 'boolean' ? 'CheckBox' : name in ITEMS ? 'PopUpButton' : 'TextField');
    const all = Object.entries(this.settings).map(([name, value]): Control => ({ kind: kindOf(name, value), name, value, enabled: true }));
    return [...all, button('Cancel'), button('OK')];
  }

  async set(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    const { kind, name, id } = await this.found(seen, which);
    const called = name ?? id ?? '';
    const items = called === 'where popup' ? this.folders : ITEMS[called];
    if (kind === 'PopUpButton' && !items!.includes(String(to))) throw new Error(`"${called}" has no "${to}". Nothing was changed.`);
    this.clock.after(100, () => {
      if (called === this.stubborn) return;
      if (called === 'saveAsNameTextField') this.name = String(to);
      else if (called === 'where popup') this.where = String(to);
      else this.settings[called] = to;
    });
    return 'pressed';
  }

  async press(seen: Control[], which: number): Promise<'pressed' | 'unknown'> {
    const { name } = await this.found(seen, which);
    this.clock.after(300, () => {
      if (name === 'OK') {
        this.name = this.song();
        this.to('save');
      } else if (name === 'Bounce') {
        this.made.push({ name: this.name, where: this.where, settings: { ...this.settings }, at: this.clock.now() });
        this.to('working');
        this.clock.after(this.takesMs, () => this.to(undefined));
      } else this.to(undefined);
    });
    return 'pressed';
  }

  private to(window: SimBounce['open']): void {
    this.open = window;
    this.changed();
  }

  private async found(seen: Control[], which: number): Promise<Control> {
    const now = await this.controls();
    if (!now || JSON.stringify(now) !== JSON.stringify(seen)) throw new Error('The window is not what was seen before. Nothing was changed.');
    return now[which]!;
  }
}
