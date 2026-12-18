/**
 * What people look for that isn't a command of Logic: what our own tools do,
 * and what is done by hand in one of its windows. logic_find has these too, so
 * that nobody is sent through the menus for "play", or finds nothing at all.
 */
import type { Findable } from './commands.js';

export interface Elsewhere extends Findable {
  also: string[];
  help: string;
}

const BY_HAND = 'No tool here can do that yet, so ask the person.';

/** Each thing with a verb or two, as people ask for it. */
const wishes = (things: string, ...verbs: string[]) => things.split(', ').flatMap((thing) => [thing, ...verbs.map((verb) => `${verb} ${thing}`)]);

/** `has` tells which of our own tools this server offers. `windows`: whether plug-in windows may open for them. */
export const elsewhere = (has: (tool: string) => boolean, windows = true): Elsewhere[] => [
  {
    name: 'an effect',
    also: [
      ...wishes('effect, plug-in, plugin, reverb, delay, echo, eq, equalizer, compressor, compression, sidechain, limiter, distortion, chorus effect, de-esser', 'insert', 'add'),
      ...wishes('boomy, muddy, harsh, too sharp, hiss, hum, noise, breaths, breaths too loud, s sounds, guitar amp, amp sound, frequency spectrum, too quiet in places, uneven volume'),
    ],
    help: has('logic_effect') ? `logic_effect puts one into the free Audio FX slot of a track's channel strip, ${windows ? 'with one of its settings' : 'as Logic starts it'}. How strong it is, the person sets in the effect's window.`
      : `Not a command: an effect goes into an empty Audio FX slot of the track's channel strip, in the Mixer. ${BY_HAND}`,
  },
  {
    name: 'a sound',
    also: wishes('sound, instrument, preset, patch, piano, organ, pad, strings, bass sound, synth, drum kit', 'choose', 'change'),
    help: has('logic_sound') ? `logic_sound gives a track an instrument${windows ? ' and one of its settings' : ", with its own first sound: the person chooses a setting in the instrument's window"}. Which there are: ask again with among: "sounds". Logic's ready-made patches, with their effects, are chosen by hand in its Browser: right-click on one, then Replace Patch.`
      : `Not a command: to see which sounds there are, ask again with among: "sounds". Logic gives one to the selected track in its Browser, which the Library button in the control bar opens: right-click on the sound, then Replace Patch. ${BY_HAND}`,
  },
  {
    name: 'a send',
    also: wishes('send, send to bus, send to aux, send level, output to bus', 'add', 'automate'),
    help: has('logic_send') ? 'logic_send puts one or more tracks into the same room or echo: it makes the sends, and the bus with its effect. A send that changes during the song is drawn by hand.'
      : `Not a command: a send goes into an empty Sends slot of the track's channel strip, in the Mixer. ${BY_HAND}`,
  },
  {
    name: 'a curve',
    also: wishes('automation, volume automation, volume curve, swell, swell up and down, fade in, louder in verse only, pitch bend, slide note, vibrato, change over time', 'draw'),
    help: (has('logic_write_part')
      ? 'In a part you write, logic_write_part does it: swells, bends, the mod wheel and the pedal. On what is there already, it is drawn by hand, once "Show/Hide Automation" has made the curves visible: ask the person.'
      : `Not a command: whatever changes over time is drawn on the track, once "Show/Hide Automation" has made the curves visible. ${BY_HAND}`)
      + (has('logic_automate') ? " A track's volume or pan over the song: logic_automate draws it." : ''),
  },
  {
    name: 'undo',
    also: ['undo last step', 'undo last edit', 'take back last thing', 'go back', 'step back', 'undo history', 'undo one old step', 'undo older step', 'undo earlier step', 'undo single step'],
    help: "In Logic's Edit menu. Undo takes back the last step, whoever made it, so it may be the person's. Undo History… shows all steps: a click goes back to one, "
      + "and by Apple's older manuals a Command-click takes back only that one and keeps what came after it. "
      + (has('logic_do') ? 'logic_do can press the first, once it is told which step: only take back your own.' : 'No tool here does either: set back what you changed, or ask the person.')
      + (has('logic_remove_track') ? ' A track that you have made goes with logic_remove_track, whatever came after it.' : ''),
  },
  {
    name: 'the song as MIDI',
    also: wishes('song as midi, song as midi file, midi of song', 'export', 'save'),
    help: `File > Export > All MIDI Tracks as MIDI File… writes the selected tracks to one file. A bounce is audio and has no notes in it. ${BY_HAND}`,
  },
  {
    name: 'Stem Splitter',
    also: [...['separate', 'remove', 'isolate', 'extract'].flatMap((verb) => ['vocals', 'voice from song', 'singer from song', 'drums from song'].map((what) => `${verb} ${what}`)), 'acapella', 'karaoke', 'karaoke version', 'unmix song'],
    help: 'It takes one recording apart into vocals, drums, bass, guitar, piano and the rest. For the usual ones there are key commands, such as '
      + `"Stem Splitter Preset 3 (Vocals + Instrumental)". The first time, Logic needs the internet for it. ${BY_HAND}`,
  },
];

/** Where Logic's own files explain nothing, and the name alone leaves people guessing. */
export const NOTES: [names: RegExp, note: string][] = [
  [/ \(Global\)$/, 'For everything, selected or not. The one with (Selection) in its name takes only what is selected.'],
  [/ \(Selection\)$/, 'Only for what is selected. The one with (Global) in its name takes everything.'],
  [/^(?:Adapt Project Tempo to Region Tempo|Apply Region Tempo to Project Tempo…?)$/, "The project's tempo follows the selected region, not the other way round."],
];

/** Words for our own tools. Only those that this server really has are found. */
export const TOOLS: Record<string, string[]> = {
  logic_session: ['which tracks', 'list tracks', 'tracks and regions', 'track names', 'what\'s in song', 'what is in the song', 'session at a glance', 'what happened'],
  logic_look: ['see regions', 'where are regions', 'map of song', 'song structure', 'what is on track', 'look at track'],
  logic_show: ['show piano roll', 'open piano roll', 'see notes', 'show mixer', 'open mixer', 'show smart controls', 'show automation', 'hide automation', 'see automation lines'],
  logic_transport: ['play', 'stop', 'play song', 'start playing', 'stop playing', 'pause', 'record', 'record take', 'record another try', 'start recording', 'stop recording', 'go to start', 'go to beginning', 'cycle on', 'cycle off', 'click on', 'click off', 'metronome on', 'metronome off', 'clicking sound off'],
  logic_locators: ['set locators', 'left locator', 'right locator', 'where are locators', 'cycle area', 'set cycle area'],
  logic_section: ['cut out bars', 'cut out section', 'delete bars', 'remove bars', 'insert empty bars', 'insert bars', 'make space', 'repeat section', 'repeat bars', 'chorus twice', 'make song shorter', 'make song longer'],
  logic_check: ['is logic connected', 'is logic set up', 'connection to logic', 'nothing works', 'why does nothing work', 'permission missing', 'control surface missing'],
  logic_notify: ['notify', 'events', 'watch', 'subscribe', 'leave alone', 'be quiet'],
  logic_add_track: ['make drums', 'add instrument track', 'new software instrument track', 'add track'],
  logic_write_part: ['write notes', 'write part', 'write melody', 'write chords', 'add chords', 'bass line', 'drum beat', 'midi notes'],
  logic_reuse_part: ['use part again', 'reuse part', 'repeat part later', 'same part later', 'verse part again', 'double part an octave higher', 'same part softer', 'tighten part', 'part less stiff'],
  logic_read_part: ['read notes', 'see notes', 'show notes', 'which notes', 'what did i write', 'notes on track', 'look at melody', 'change notes', 'edit notes', 'fix wrong note'],
  logic_pitch_notes: ['read flex pitch', 'flex pitch notes', 'what was sung', 'which notes were sung', 'is singer in tune', 'how far off pitch', 'pitch corrections', 'melody of vocal', 'vocal notes'],
  logic_remove_track: ['take back part', 'take back last part', 'remove part', 'remove part you wrote', 'delete part you wrote', 'remove track you made', 'undo part', 'remove empty first track'],
  logic_set_track: ['track volume', 'set volume', 'track louder', 'track quieter', 'pan track', 'pan left', 'pan right', 'more to left', 'more to right', 'mute track', 'solo track', 'fader'],
  logic_plugin: ['plug-in settings', 'plugin parameters', 'read knobs', 'which plug-ins', 'which effects'],
  logic_effect: ['put effect on track', 'audio effect slot'],
  logic_send: ['reverb bus', 'reverb on bus', 'aux', 'tracks in same room', 'shared reverb', 'shared delay', 'reverb for all tracks', 'further back in mix', 'send slot'],
  logic_sound: ['choose instrument', 'change instrument', 'choose sound', 'load preset', 'load plug-in setting', 'software instrument slot', 'instrument slot'],
  logic_import_audio: ['import stems', 'add stems', 'stems', 'import audio', 'import wav', 'add audio file', 'bring in audio', 'drag in audio', 'load samples into song'],
  logic_play_through: ['play song through', 'play whole song', 'how loud is each track', 'how loud is bar', 'hear bars', 'peak of each track', 'track levels', 'what clips', 'is anything clipping', 'which track is silent', 'does every track sound'],
  logic_playhead: ['move playhead', 'set playhead', 'put playhead at bar', 'playhead to bar', 'go to bar', 'go to beat', 'go to position'],
  logic_select: ['select region', 'select one region', 'select only this region', 'choose region', 'pick region'],
  logic_set_tempo: ['set tempo', 'change tempo', 'song faster', 'song slower', 'slow song down', 'speed song up'],
  logic_markers: ['add marker', 'set markers', 'marker at bar', 'name marker', 'list markers', 'which markers', 'name sections of song', 'mark sections'],
  logic_new_song: ['new song', 'make song', 'make new song', 'start new song', 'new project', 'make new project', 'empty song', 'empty project', 'new song at another tempo'],
  logic_open_song: ['open song', 'open project', 'open my song', 'open song again', 'reopen song', 'close and open song', 'go on with song'],
  logic_read_song: ['read saved song', 'read song file', 'look into song without opening it', 'what is in saved song', 'song without logic'],
  logic_copy: ['copy song', 'copy project', 'copy of song', 'duplicate song', 'song copy to try things in'],
  logic_compare: ['compare songs', 'compare two songs', 'compare projects', 'what differs between songs', 'difference between two versions of song', 'what changed since copy'],
  logic_region: ['move region', 'move region to bar', 'shorten region', 'make region shorter', 'make region longer', 'change length of region', 'move region to track', 'put region on track', 'move part to bar'],
  logic_together: ['several changes at once', 'many changes in one call', 'all or nothing', 'batch of changes', 'change several tracks', 'close song change it and open it again', 'change copy that is open'],
  logic_open_patina_song: ['open patina song', 'patina song in logic', 'import patina song', 'patina'],
  patina_sounds: ['patina sounds', 'patina patches', 'patina knobs', 'search patina'],
  patina_render: ['render patina song', 'render song file', 'patina to wav', 'hear patina song'],
  patina_listen: ['listen to patina song', 'what is wrong with patina mix', 'check patina mix'],
  logic_automate: ['automate volume', 'automate pan', 'volume automation', 'pan automation', 'volume over time', 'pan over time', 'fade in', 'fade out', 'auto pan', 'draw automation'],
  logic_save: ['save', 'save song', 'save project', 'save my work', 'keep changes'],
  logic_listen: ['compare with reference song', 'reference track', 'does my mix sound like this song', 'measure sound file', 'how loud is this wav', 'compare two bounces', 'is my mix too bright', 'too much bass'],
  logic_bounce_tracks: ['bounce each track', 'every track as its own file', 'each track separately', 'single tracks as wav', 'stems of my song', 'which track is muddy', 'loudness of each track'],
  logic_bounce: ['bounce', 'bounce song', 'bounce project', 'export song', 'mix down', 'mixdown', 'song as wav', 'song as audio file', 'loudness', 'how loud is song', 'how loud is mix', 'measure mix', 'peak of mix', 'listen to mix'],
};
