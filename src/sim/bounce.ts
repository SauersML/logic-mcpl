/**
 * Logic's two bounce windows. The first one is in the order and with the names
 * that we saw in Logic 13.0.1, and with what was on then [measured]. In the second, the three identifiers
 * were measured by MongLong0214/logic-pro-mcp in Logic 13.0, and the rest is a
 * [guess], as are the times.
 */
import type { Clock, Control, DialogUi } from '../wires.js';

export interface SimBounced { name: string; where: string; settings: Record<string, string | boolean>; at: number }

const ITEMS: Record<string, string[]> = {
  'File Type:': ['AIFF', 'WAVE', 'CAF'],
  'Bit Depth:': ['8-bit', '16-bit', '24-bit', '32-bit float'],
  'Sample Rate:': ['44.1 kHz', '48 kHz', '96 kHz'],
  'Format:': ['Split', 'Interleaved'],
  'Dithering:': ['None', 'POW-r #1 (Dithering)'],
  'Normalize:': ['On', 'Overload Protection Only', 'Off'],
  'Mode:': ['Automatic', 'Offline', 'Realtime'],
};

/** The first window from the top, as listed by macOS: a text ends with "|", and a pop-up needn't stand after its own. */
const FIRST = [
  'Uncompressed', 'Uncompressed|', 'MP3', 'MP3|', 'M4A', 'M4A: AAC|', 'Burn to CD / DVD', 'Burn to CD / DVD|', 'Cancel', 'OK',
  'Surround Bounce', 'Bit Depth:|', 'Sample Rate:|', 'Format:', 'Add to Project', 'Add to Apple Music Library', 'File Type:|', 'File Type:', 'Format:|',
  'Dithering:', 'Dithering:|', 'Sample Rate:', 'Bit Depth:', 'Start:|', 'Start:', 'End:|', 'End:', 'Mode:|', 'Mode:', 'Bounce 2nd Cycle Pass',
  'Include Audio Tail', 'Include Tempo Information', 'Normalize:|', 'Normalize:', 'Requires 46.5 MB of free disk space  (Time 2:00)|',
];
const GREY = ['Surround Bounce', 'Bounce 2nd Cycle Pass'];

export class SimBounce implements DialogUi {
  /** What the person last chose; Logic keeps it [guess]. A test may change it. */
  settings: Record<string, string | boolean> = {
    Uncompressed: true, MP3: false, M4A: false, 'Burn to CD / DVD': false,
    'File Type:': 'AIFF', 'Bit Depth:': '24-bit', 'Sample Rate:': '48 kHz', 'Format:': 'Interleaved', 'Dithering:': 'None', 'Add to Project': false, 'Add to Apple Music Library': false,
    'Start:': '1 1 1 1', 'End:': '35 1 1 1', 'Include Audio Tail': false, 'Normalize:': 'On',
    'Mode:': 'Automatic', 'Surround Bounce': false, 'Bounce 2nd Cycle Pass': false, 'Include Tempo Information': true,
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
    return FIRST.flatMap((name): Control[] => {
      if (name.endsWith('|')) return [{ kind: 'StaticText', value: name.slice(0, -1) }];
      if (name === 'Cancel' || name === 'OK') return [button(name)];
      const value = this.settings[name];
      if (value === undefined) return [];
      if (name === 'Start:' || name === 'End:') return [{ kind: 'Group', value: `\t${String(value).replaceAll(' ', '\t')}` }];
      if (name === 'Mode:') return [{ kind: 'PopUpButton', value, enabled: true }]; // the only one that doesn't say which text is its name
      return [{ kind: typeof value === 'boolean' ? 'CheckBox' : 'PopUpButton', name, value, enabled: !GREY.includes(name) }];
    });
  }

  async set(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    const { kind, name, id } = await this.found(seen, which);
    const called = name ?? id ?? (seen[which - 1]?.value === 'Mode:' ? 'Mode:' : '');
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
