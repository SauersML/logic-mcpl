/**
 * The ways into Logic. The real ones talk to macOS; the simulator offers the
 * same three. Everything above this file runs unchanged on either.
 */

/** A pair of virtual MIDI ports: whole messages, one Uint8Array each. */
export interface MidiWire {
  send(message: Uint8Array): void;
  onMessage(listener: (message: Uint8Array) => void): void;
}

/** Logic's menus and windows, through macOS Accessibility. */
export interface UiWire {
  /** Choose a menu item by its path, e.g. ["File", "Save A Copy As…"]. Rejects if it is missing or greyed out. */
  menu(path: string[]): Promise<void>;
}

export interface Wires {
  /** The control surface: transport, mixer, plug-in parameters, with Logic's feedback. */
  surface: MidiWire;
  /** A keyboard: notes played into the selected track. */
  keys: MidiWire;
  /** Missing when the user has not allowed Accessibility. */
  ui?: UiWire;
  close(): Promise<void>;
}
