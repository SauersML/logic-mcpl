/**
 * Logic's import windows, as they were in Logic 13.0.1: one file, at the
 * playhead. Of a MIDI file it asks whether to take its tempo too, even if it
 * has none. An audio file goes onto the selected audio track, without a
 * question. The window never lists the files, as the helper on the Mac doesn't
 * either. What it does with another sample rate, and all times, are a [guess].
 */
import type { Clock, Control, DialogUi } from '../wires.js';

/** Where the MIDI files go that we write ourselves. */
export const PARTS = '/Music/Logic/logic-mcpl parts';

export class SimImport implements DialogUi {
  /** Where it stands, which other folders it offers besides those above that one, and what is in each. A test may change it. */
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
  /** What was pressed when it asked about the tempo. */
  readonly tempo: string[] = [];
  private kind: 'audio' | 'midi' = 'audio';
  private waiting?: () => void;
  open?: 'files' | 'working' | 'question' | 'tempo';

  /** `changed`: a window has opened or closed. `bring`: this file is in now; `midi` is what a MIDI file holds. `empty`: whether the song is; then it doesn't ask about the tempo [guess]. */
  constructor(private readonly clock: Clock, private readonly changed: () => void, private readonly bring: (name: string, midi?: Uint8Array) => void, private readonly empty: () => boolean) {}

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

  /** As keepIn() in tools/place-part.ts does it on a Mac: into our own folder, below the one for songs. */
  readonly keep = async (title: string, bytes: Uint8Array): Promise<string> => {
    let path = `${PARTS}/${title}.mid`;
    for (let i = 2; this.contents.has(path); i++) path = `${PARTS}/${title} (${i}).mid`;
    this.put(path, bytes);
    return path;
  };

  /** As nearIn() in nearby.ts does it on a Mac. */
  readonly near = async (_: string, name: string): Promise<string> => {
    const there = this.disk[PARTS] ??= [];
    if (!there.includes(name)) there.push(name);
    return `${PARTS}/${name}`;
  };

  async controls(): Promise<Control[] | undefined> {
    const button = (name: string): Control => ({ kind: 'Button', name, enabled: true });
    if (this.open === 'files') return [{ kind: 'PopUpButton', id: 'where popup', value: last(this.folder), enabled: true }, { ...button('Cancel'), id: 'CancelButton' }, { ...button(this.kind === 'audio' ? 'Open' : 'Import'), id: 'OKButton' }];
    if (this.open === 'question') return [{ kind: 'StaticText', value: 'Change Project Sample Rate?' }, button("Don't Change"), button('Change')];
    if (this.open === 'tempo') return [...TEMPO.map((value): Control => ({ kind: 'StaticText', value })), { kind: 'CheckBox', name: 'Don’t ask again', value: false, enabled: true }, button('No'), button('Import Tempo'), button('Cancel')];
    return this.open && [{ kind: 'StaticText', value: 'Importing…' }];
  }

  async set(seen: Control[], which: number, to: string | boolean): Promise<'pressed'> {
    await this.asSeen(seen);
    const above = this.folder.split('/').slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join('/')).slice(1);
    const [there, ...more] = [...above, ...this.offers].filter((folder) => last(folder) === to);
    if (seen[which]!.id !== 'where popup' || !there || more.length) throw new Error(`"where popup" has ${there ? 'more than one' : 'no'} "${to}". Nothing was changed.`);
    this.clock.after(100, () => { this.folder = there; });
    return 'pressed';
  }

  async press(seen: Control[], which: number): Promise<'pressed'> {
    await this.asSeen(seen);
    const { name = '' } = seen[which]!;
    if (this.open === 'tempo') this.tempo.push(name);
    if (name === 'Cancel') this.clock.after(200, () => this.to(undefined));
    else if (this.open === 'tempo') this.waiting?.();
    return 'pressed';
  }

  async file(seen: Control[], path: string): Promise<'pressed'> {
    await this.asSeen(seen);
    const [folder, name] = [path.slice(0, path.lastIndexOf('/')), last(path)];
    const below = folder.startsWith(`${this.folder}/`) && this.disk[folder];
    if (!below && last(folder) !== last(this.folder)) throw new Error(`The window doesn't show the folder "${last(folder)}". Nothing was pressed.`);
    if (below) this.folder = folder; // it goes down by itself, folder by folder [measured]
    if (!this.disk[this.folder]?.includes(name)) throw new Error(`The window shows no file "${name}". Nothing was pressed.`);
    this.clock.after(200, () => {
      if (this.asksAbout.includes(name)) return this.to('question');
      this.waiting = () => {
        this.to('working');
        this.clock.after(this.takesMs, () => {
          this.to(undefined);
          this.bring(name, this.kind === 'midi' ? this.contents.get(path) : undefined);
        });
      };
      if (this.kind === 'midi' && !this.empty()) this.to('tempo');
      else this.waiting();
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

/** [measured] */
export const TEMPO = ['Also import tempo information?', 'This will replace the project’s current tempo information in the range of the MIDI file. Consider that the sequencer tempo will get out of sync with any previously recorded audio tracks, unless those are in Flex mode!'];

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
