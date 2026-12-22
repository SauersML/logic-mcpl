/**
 * What an agent reads as it arrives, before any tool. Without it, a fresh one
 * spent 12 of 20 calls on wishes that no tool here can grant.
 */

/** What people ask for and can't have without a tool of its own. `by` is the tool that brings it, once there is one, or several that do. `but`: what is left of it where this tool takes this argument. */
const WISHES: { what: string; by?: string | string[]; but?: [tool: string, arg: string, left: string] }[] = [
  { what: 'choosing the sound of a track', by: 'logic_sound' },
  { what: 'reading the knobs of instruments and effects', by: 'logic_plugin' },
  { what: 'setting the tempo of a song that is there', but: ['logic_set_tempo', 'tempo', 'to more than one'] },
  { what: 'markers in a song that is there', by: 'logic_markers' },
  { what: 'adding an effect', by: 'logic_effect' },
  { what: 'one room or echo for several tracks, with sends to a bus', by: 'logic_send' },
  { what: 'taking out an effect', but: ['logic_effect', 'remove', "that you haven't put there"] },
  { what: 'a track volume that changes during the song', by: 'logic_automate' },
  { what: 'bringing in audio files', by: 'logic_import_audio' },
  { what: 'bouncing the song to a file', by: 'logic_bounce' },
  { what: 'saving the song', by: 'logic_save' },
  { what: 'exporting single tracks', by: 'logic_bounce_tracks' },
  { what: 'hearing the music' },
  { what: 'seeing regions', by: ['logic_look', 'logic_read_song'] },
  { what: 'seeing notes', by: ['logic_read_part', 'logic_read_song'] },
  { what: 'selecting a region', by: 'logic_select' },
  { what: 'taking back a part', by: ['logic_remove_track', 'logic_do'] },
  { what: "removing a track of the person's", by: 'logic_do' }, // Delete Track is in a menu, and logic_do asks before it
  { what: "and whatever else is only in Logic's menus, such as cutting, copying, stacks, colors and undo", by: 'logic_do' },
];

/** From nothing to a whole song, for an agent that has never seen Logic. */
const WAY: [tool: string, does?: string][] = [
  ['logic_new_song'],
  ['logic_write_part', 'for each part'],
  ['logic_sound'],
  ['logic_set_track', 'for the levels'],
  ['logic_play_through', 'to check them'],
  ['logic_bounce', 'for the file'],
];

/** The tools that WISHES has been checked against. A test asks for each new one, so that nothing here gets out of date. */
export const CHECKED = [
  // One on each line: so two new tools don't get in each other's way.
  'logic_session',
  'logic_notify',
  'logic_transport',
  'logic_locators',
  'logic_section',
  'logic_check',
  'logic_find',
  'logic_add_track',
  'logic_write_part',
  'logic_reuse_part',
  'logic_set_track',
  'logic_bounce',
  'logic_bounce_tracks',
  'logic_listen',
  'logic_sound',
  'logic_new_song',
  'logic_open_song',
  'logic_look',
  'logic_markers',
  'logic_play_through',
  'logic_playhead',
  'logic_set_tempo',
  'logic_select',
  'logic_save',
  'logic_automate',
  'logic_show',
  'logic_import_audio',
  'logic_do',
  'logic_plugin',
  'logic_read_part',
  'logic_pitch_notes',
  'logic_remove_track',
  'logic_effect',
  'logic_send',
  'logic_open_patina_song',
  'logic_read_song',
  'logic_copy',
  'logic_compare',
  'logic_region',
  'logic_together',
  // For Patina's own songs, so nothing about Logic changes.
  'patina_sounds',
  'patina_render',
  'patina_listen',
];

/** What needs a plug-in's window, where those stay shut. */
const IN_WINDOWS = 'choosing a setting of an instrument or effect, or turning its knobs (plug-in windows stay shut)';

/** `has` tells which tools this server offers, and which arguments they take. `windows`: whether plug-in windows may open. */
export function welcome(has: (tool: string, arg?: string) => boolean, windows = true): string {
  if (!has('logic_transport')) return "Logic Pro can't be reached, so nothing in it can be changed from here. logic_session says why."
    + (has('logic_read_song') ? ' Saved songs can still be read, compared and copied, and sound files measured.' : '');
  const missing = WISHES.filter(({ by = [] }) => ![by].flat().some((tool) => has(tool))).map(({ what, but }) => (but && has(but[0], but[1]) ? `${what} ${but[2]}` : what));
  if (!windows && has('logic_sound')) missing.unshift(IN_WINDOWS);
  const way = WAY.filter(([tool]) => has(tool)).map((step) => step.join(' ')).join(', ');
  return "This is Logic Pro on somebody's Mac, and the song in it is theirs. Look with logic_session before you change anything. What it doesn't show, ask the person. "
    + 'You make it together, at the same time: they can play, click and edit while you work, and needn\'t stop or leave Logic for you. If something they did came between, look again and go on from what is there now. What they have just changed is how they want it. '
    + (has('logic_new_song') ? `A song from nothing: ${way}. ` : '')
    + (missing.length ? `Not possible here yet: ${missing.join(', ')}. If that is what they want, say so right away, and do the part that is possible. ` : '')
    + (has('logic_find') ? 'logic_find tells where they find something in Logic themselves.' : '');
}
