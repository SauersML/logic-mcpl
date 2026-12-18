/**
 * Logic's commands by what they are about, in plain words. Whoever asks is a
 * language model: it knows better than any word search which shelf it wants,
 * and picks the right name once it sees them all. So these are for reading,
 * and each command stands on every shelf where somebody might look for it.
 */
import { ON_A_SOUND } from './commands.js';
import type { Command } from './commands.js';

/** Windows with a shelf of their own. What is only in there would bury the rest. */
const WINDOWS: [area: string, place: RegExp][] = [
  ['sheet music (Score)', /score/i],
  ['Step Sequencer', /step sequencer/i],
  ['Live Loops', /live loops/i],
  ['Audio File Editor', /audio file editor|windows showing audio/i],
  ['Project Audio browser', /project audio/i],
  ['Sampler and drum machines', /sampler|mapped instrument|drum machine/i],
  ['Event List, Step Editor and MIDI monitor', /event list|step editor|hyper|midi monitor|sysex|step input|musical typing/i],
  ['Environment', /environment/i],
  ['control surfaces', /control surface|external assignment|mapping|last clicked parameter/i],
  ['video', /movie|video/i],
];

/** Tried on a command's name and its menus. */
const TOPICS: [area: string, about: RegExp][] = [
  ['play, stop and go to a place', /\b(?:play|stop|pause|rewind|forward|locat|playhead|scrub|go to|shuttle|listen)|^navigation/i],
  ['cycle and locators', /\b(?:cycle|locators?|skip)\b/i],
  ['recording and punching in', /\b(?:record|\w*punch|count-in|replace mode|capture|input monitoring|overlapping)/i],
  ['takes and comping', /\b(?:takes?|comps?|quick swipe)\b/i],
  ['click and metronome', /\b(?:metronome|click|count-in)\b/i],
  ['tempo', /\b(?:tempo|bpm|beat map|varispeed|beats?\b.*(?:detect|analy))/i],
  ['key, time signature and chords', /\b(?:signatures?|chords?|scale|key signature)\b/i],
  ['markers and arrangement', /\b(?:markers?|arrangement|section)\b/i],
  ['insert or cut time and sections', /\b(?:section|silence|time between|cut\/insert|insert time|snip|splice)\b/i],
  ['make, copy and delete tracks', /\btracks?\b.*\b(?:new|create|duplicate|delete)|\b(?:new|create|duplicate|delete)\b.*\btracks?\b/i],
  ['track headers: name, color, icon, order, hide, lock', /\btracks?\b.*\b(?:names?|colou?rs?|icons?|height|numbers?|lock|protect|on|controls)\b|\b(?:rename|colou?rs?|icons?|unhide|hidden|sort|header|hide\b.*\btracks?)\b/i],
  ['stacks, folders and groups', /\b(?:stacks?|folders?|groups?|vca)\b/i],
  ['select', /select/i],
  ['copy, paste, delete and undo', /\b(?:copy|paste|cut|delete|undo|redo|duplicate|repeat)\b/i],
  ['split, join and trim', /\b(?:split|join|trim|divide|glue|crop|separate|demix|remove silence)/i],
  ['move and nudge', /\b(?:move|nudge|shuffle|swap|pickup)/i],
  ['length, stretch, loop and reverse', /\b(?:length|stretch|loop|reverse|repeat|alias|note end|remove overlaps|double|half)/i],
  ['fades', /\b(?:fades?|crossfades?)\b/i],
  ['timing: quantize, groove, Flex Time', /\b(?:quantiz|dequantiz|groove|flex|transient|humaniz|swing|timing|smart tempo)/i],
  ['regions: convert, parameters, drum replacement', /\bconvert|region\w* .*parameters|to new (?:audio files|regions)|pattern region|drum replac|anchor|downbeat|from flex pitch data/i],
  ['pitch and transpose', /\b(?:pitch|transpos|semitone|octave|tuning|tune)/i],
  ['notes, velocity and articulation', /\b(?:notes?|velocity|legato|transform|sustain|pedal|articulation|finger|midi (?:draw|channel|events?)|overlap\w*)\b/i],
  ['volume, pan, mute and solo', /\b(?:volume|gain|pan|mute|solo|level|normalize|loudness|unity)/i],
  ['automation', /\bautomation|\b(?:touch|latch|trim)\b.*mode|region data/i],
  ['plug-ins, effects and channel strips', /\b(?:plug-?ins?|insert slots?|effects?|eq|audio fx|channel strips?|bypass|smart controls?|mastering)\b/i],
  ['sends, buses and outputs', /\b(?:sends?|bus|buses|aux|outputs?|inputs?|routing|i\/o)\b/i],
  ['freeze and bounce in place', /\b(?:freeze|in place)/i],
  ['bounce, export and share', /\b(?:bounce|export|share|burn)/i],
  ['import and add files', /\b(?:import|add|open)\b.*\b(?:file|audio|midi|data|loop)|\bimport/i],
  ['save, projects and versions', /\b(?:save|project|alternatives?|template|backup|revert|consolidate|clean up|note pad)\b|^new…/i],
  ['Drummer and Session Players', /\b(?:drummer|session player|bass player|keyboard player|session|follow (?:global|region))/i],
  ['Library, loops and browsers', /\b(?:library|browsers?|loop browser|apple loops|patch(?:es)?|sound library|instrument)\b/i],
  ['show, hide and open windows', /\b(?:show|hide|open|close|window|screensets?|full screen|float|toggle (?:editor|fader|inspector|mixer|view|collapse)|inspector|toolbar|control bar|list editors|assistant|global tracks|view mode)|^mixer$/i],
  ['zoom and scroll', /\b(?:zoom|scroll|catch|page|waveform)/i],
  ['tools and mouse', /\b(?:tool|pointer|pencil|marquee|eraser|scissors|click zones?|drag)\b/i],
  ['snap and grid', /\b(?:snap|grid|division|guides)/i],
  ['settings and key commands', /\b(?:settings?|preferences|key commands|customize)\b/i],
  ['audio and MIDI devices, latency, stuck notes', /\b(?:latency|device|core audio|reset|panic|audio engine|audio hardware|software monitoring|sample rate|spatial|atmos)/i],
  ['sync with other devices', /\b(?:sync|ableton|smpte|mtc)\b/i],
  ['help, downloads, print and quit', /\b(?:help|tutorials|downloads?|privacy|print|quit)\b/i],
];

const REST = 'the rest';

/** What is no command, but belongs on a shelf all the same: our own tools, and what elsewhere.ts explains. */
export const BESIDE: Record<string, string[]> = {
  'play, stop and go to a place': ['logic_transport', 'logic_playhead', 'logic_play_through'],
  'cycle and locators': ['logic_locators', 'logic_transport'],
  'recording and punching in': ['logic_transport', 'logic_write_part'],
  'click and metronome': ['logic_transport'],
  tempo: ['logic_set_tempo', 'logic_new_song'],
  'insert or cut time and sections': ['logic_section', 'logic_locators'],
  'make, copy and delete tracks': ['logic_add_track', 'logic_remove_track'],
  'markers and arrangement': ['logic_markers', 'logic_look'],
  'regions: convert, parameters, drum replacement': ['logic_look'],
  'notes, velocity and articulation': ['logic_write_part', 'logic_read_part', 'logic_reuse_part', 'logic_show'],
  'volume, pan, mute and solo': ['logic_set_track', 'logic_play_through', 'logic_listen', 'a curve'],
  'fades': ['logic_automate', 'a curve'],
  'automation': ['logic_automate', 'logic_show', 'a curve'],
  'pitch and transpose': ['a curve', 'logic_pitch_notes', 'logic_reuse_part'],
  'timing: quantize, groove, Flex Time': ['logic_reuse_part'],
  'plug-ins, effects and channel strips': ['logic_effect', 'logic_send', 'logic_sound', 'logic_plugin', 'an effect'],
  'sends, buses and outputs': ['logic_send', 'a send'],
  'Library, loops and browsers': ['logic_sound', 'a sound'],
  'select': ['logic_select'],
  'copy, paste, delete and undo': ['undo', 'logic_remove_track', 'logic_reuse_part'],
  'import and add files': ['logic_import_audio'],
  'bounce, export and share': ['logic_bounce', 'logic_bounce_tracks', 'logic_listen', 'the song as MIDI'],
  'show, hide and open windows': ['logic_show'],
  'save, projects and versions': ['logic_new_song', 'logic_open_song', 'logic_save', 'logic_open_patina_song', 'logic_read_song', 'logic_copy', 'logic_compare', 'logic_together'],
  'split, join and trim': ['Stem Splitter', 'logic_region'],
  'audio and MIDI devices, latency, stuck notes': ['logic_check'],
};

/** The names of all areas, as an agent chooses from them. */
export const AREAS = [...TOPICS.map(([area]) => area), ...WINDOWS.map(([area]) => area), REST];

/** The areas a command belongs to: always one at least. */
export function areasOf({ name, keys, menus }: Command): string[] {
  const places = [...keys, ...menus];
  if (places.every((one) => one === ON_A_SOUND)) return ['Library, loops and browsers', .../\btrack\b/i.test(name) ? ['make, copy and delete tracks'] : []];
  const own = WINDOWS.filter(([, place]) => places.every((one) => place.test(one))).map(([area]) => area);
  if (own.length) return own;
  const named = WINDOWS.filter(([, window]) => window.test(name)).map(([area]) => area); // "Open Score Editor" is about both
  const text = [name, ...menus.map((menu) => menu.replace(/^[^:>]+: /, ''))].join(' / ');
  const about = [...TOPICS.filter(([, words]) => words.test(text)).map(([area]) => area), ...named];
  return about.length ? about : [REST];
}
