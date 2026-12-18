/**
 * What this version can do in the pretended Logic only, because nobody has seen it work in the real one yet. Its tools aren't
 * offered then, or they say nothing about it, so logic_check tells what is missing, and what the person can do in its place.
 * Each line goes by itself once the way into Logic is there.
 */
import { canDraw } from './tools/automate.js';
import { canAddEffects } from './tools/effect.js';
import { canImportAudio } from './tools/import-audio.js';
import { canSetLocators } from './tools/locators.js';
import { canMark } from './tools/markers.js';
import { canLay } from './tools/open-patina.js';
import { canRemove } from './tools/remove-track.js';
import { canReplace } from './tools/replace.js';
import { canSelect } from './tools/select.js';
import { canCutSections } from './tools/section.js';
import { canSend } from './tools/send.js';
import type { UiWire } from './wires.js';

const ALL: [there: (ui: UiWire) => boolean, says: string][] = [
  [(ui) => !!ui.rename, 'Names for tracks: new ones keep the name that Logic gives them, until the person changes it with Track > Rename Track.'],
  [(ui) => !!ui.flip, "Record enable and input monitoring: the person can press R and I in the track's header. Mute and solo work."],
  [(ui) => !!ui.modes, 'Volume, pan, mute and solo while Logic plays: the person can move them, or you do it once playback has stopped.'],
  [canDraw, 'logic_automate in the open song, for volume, pan and knobs that move: the person can draw such a line on the track. In a closed copy, with song, it draws volume, pan and the first send.'],
  [(ui) => !!ui.playhead, 'A later bar than the first, for logic_playhead, logic_play_through and for where a new region begins: the person can put the playhead anywhere.'],
  [canSelect, 'logic_select, for one region and no other: the person can click on it.'],
  [canSetLocators, "logic_locators, for where a section begins and ends: the person can type both places into the display of Logic's control bar, if it is set to Custom."],
  [canCutSections, 'logic_section, for whole bars that go, come twice or make room on all tracks: the person can set the locators, click on an empty place so that no region is selected, and choose it in Edit > Cut/Insert Time.'],
  [canMark, 'logic_markers, for named markers in a song that is there: the person can set them with Navigate > Create Marker.'],
  [canAddEffects, "logic_effect: the person can choose an effect in an empty Audio FX slot of the track's channel strip."],
  [(ui) => !ui.strip?.add || !!ui.strip.remove, 'Taking out an effect that logic_effect has put there: the person can do it in the same Audio FX slot.'],
  [canSend, "logic_send, one room or echo for several tracks: the person can choose a bus in an empty Sends slot of each track's channel strip."],
  [(ui) => !!ui.events, "logic_read_part: the person can read the notes to you from Logic's Event List."],
  [canReplace, 'Writing some bars of a part anew: the person can change notes in the Piano Roll.'],
  [canRemove, 'logic_remove_track: the person can delete a region or a track that you have made.'],
  [canImportAudio, 'logic_import_audio: the person can bring in a sound file with File > Import > Audio File… in Logic.'],
  [canLay, 'logic_open_patina_song: you can build such a song track by track, with logic_sound and logic_write_part.'],
  [(ui) => !!ui.more, "logic_do, for Logic's other menu commands: the person can choose them in the menus."],
];

/** A sentence for each. Empty without a window to look at: then something else is in the way, and logic_check says that. */
export const closedYet = (ui: UiWire | undefined): string[] => (ui ? ALL.filter(([there]) => !there(ui)).map(([, says]) => says) : []);
