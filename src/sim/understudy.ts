/**
 * Plays the parts that no tool of ours can play in the real Logic yet, so that
 * logic_open_patina_song can be tried with --pretend. All of it is a [guess].
 */
import { basename } from 'node:path';
import { readMidi } from '../midiread.js';
import type { Front, Marks, Understudy } from '../wires.js';
import type { SimLogic, Strip } from './logic.js';

/** `midi` reads a MIDI file. */
export function understudyIn(logic: SimLogic, midi: (path: string) => Promise<Uint8Array>): Understudy {
  const lines = new WeakMap<Strip, Marks['lines']>();
  /** The selected track, on the terms of menu(). */
  const chosen = async (seen: Front): Promise<Strip> => {
    await logic.wires.ui!.panes!(seen);
    if (!logic.tracks.includes(logic.selected)) throw new Error('No track is selected. Nothing was done.');
    return logic.selected;
  };
  const soon = (does: () => void): 'pressed' => {
    logic.clock.after(400, () => {
      does();
      logic.songs.edited = true;
    });
    return 'pressed';
  };
  return {
    look: async (seen) => {
      const track = await chosen(seen);
      return { notes: track.notes.map(({ at, pitch }) => ({ at, pitch })), lines: lines.get(track) ?? [] };
    },
    offer: async (sound, { name }, song) => {
      const place = ['logic-mcpl', song, basename(sound, '.aupreset')];
      logic.slots.offer(name, place.join(' > '));
      return place;
    },
    notes: async (seen, file, part) => {
      const track = await chosen(seen);
      const from = readMidi(await midi(file)).tracks.find(({ name, notes }) => name === part && notes.length);
      if (!from) throw new Error(`The file has no part ${part}. Nothing was done.`);
      return soon(() => {
        track.notes.push(...from.notes.map(({ start, ...note }) => ({ at: start, ...note })));
        track.controls.push(...from.messages);
      });
    },
    line: async (seen, knob, points) => {
      const track = await chosen(seen), drawn = lines.get(track) ?? [];
      if (drawn.some((line) => line.knob === knob)) throw new Error(`${knob} moves already. Nothing was done.`);
      return soon(() => { lines.set(track, [...drawn, { knob, points }]); });
    },
  };
}
