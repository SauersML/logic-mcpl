import { basename, dirname } from 'node:path';
import { quoted } from '../view.js';
import type { Clock, Control, DialogUi, UiWire } from '../wires.js';
import { one } from './bounce.js';

/** Seen in Logic 13.0.1, for audio files and for MIDI files. The window shows only the last name of its folder. */
const LOGIC = {
  open: { id: 'OKButton' },
  where: { id: 'where popup' },
  cancel: { kind: 'Button', name: 'Cancel' },
};
/** When to look for the window, in ms. Guess. */
const OPENS_MS = [500, 1000, 2000];
/** Guess. How long the window needs to show another folder, or to go. */
const SETTLE_MS = 500;

export type FilesUi<K extends 'file' | 'midiFile'> = UiWire & { dialog: DialogUi & Required<Pick<DialogUi, K>> };

/** Logic's window for bringing in one file, after our own press has opened it. `bring`: dialog.file for audio, dialog.midiFile for notes. */
export function fileWindow(ui: UiWire & { dialog: DialogUi }, clock: Clock, bring: NonNullable<DialogUi['file']>) {
  const pause = (ms: number) => new Promise<void>((resolve) => clock.after(ms, resolve));

  /** The window as it is now, and nothing if it isn't that. */
  const look = async (): Promise<Control[] | undefined> => {
    const list = await ui.dialog.controls().catch(() => undefined);
    return list && one(list, LOGIC.open) !== undefined && one(list, LOGIC.where) !== undefined ? list : undefined;
  };

  return {
    /** Waits for it to open. */
    async opened(): Promise<Control[] | undefined> {
      for (const wait of OPENS_MS) {
        await pause(wait);
        const list = await look();
        if (list) return list;
      }
      return undefined;
    },

    /** Goes to the file's folder if the window shows another, and brings the file in. Rejects with nothing brought in. */
    async choose(shown: Control[], file: string): Promise<void> {
      const folder = basename(dirname(file));
      const where = one(shown, LOGIC.where)!;
      if (plain(String(shown[where]!.value)) === plain(folder)) return void await bring(shown, file);
      if (await ui.dialog.set(shown, where, folder).then(() => true, () => false)) {
        await pause(SETTLE_MS);
        return void await bring(await look() ?? shown, file);
      }
      await bring(shown, file); // it isn't offered, but it may lie in the folder that is shown
    },

    /** Presses Cancel in it, once. Whether nothing is open any more. */
    async letGo(): Promise<boolean> {
      const list = await look();
      const cancel = list && one(list, LOGIC.cancel);
      if (list && cancel !== undefined) await ui.dialog.press(list, cancel).catch(() => {});
      await pause(SETTLE_MS);
      return ui.front().then(({ dialog }) => dialog === null, () => false);
    },
  };
}

/** macOS can write an "é" in two ways. */
export const plain = (text: string) => text.normalize('NFC');
