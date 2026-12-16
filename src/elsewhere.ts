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

export const ELSEWHERE: Elsewhere[] = [
  {
    name: 'an effect',
    also: ['effect', 'plug-in', 'plugin', 'reverb', 'delay', 'echo', 'eq', 'equalizer', 'compressor', 'compression', 'limiter', 'distortion', 'chorus effect', 'de-esser']
      .flatMap((effect) => [effect, `insert ${effect}`, `add ${effect}`]),
    help: `Not a command: an effect goes into an empty Audio FX slot of the track's channel strip, in the Mixer. ${BY_HAND}`,
  },
  {
    name: 'a sound',
    also: ['sound', 'choose sound', 'choose instrument', 'instrument sound', 'preset', 'choose preset', 'patch', 'load patch'],
    help: `Not a command: the selected track's sound is chosen in the Library ("Show/Hide Library"). ${BY_HAND}`,
  },
  {
    name: 'a send',
    also: ['send', 'send to bus', 'send to aux', 'add send', 'route to bus', 'output to bus'],
    help: `Not a command: a send goes into an empty Sends slot of the track's channel strip, in the Mixer. ${BY_HAND}`,
  },
  {
    name: 'undo',
    also: ['undo last step', 'take back last thing', 'step back'],
    help: 'In Logic\'s Edit menu. It takes back the last step, whoever made it, so it may be the person\'s. No tool here does it: '
      + 'set back what you changed, or ask the person.',
  },
];

/** Words for our own tools. Only those that this server really has are found. */
export const TOOLS: Record<string, string[]> = {
  logic_session: ['which tracks', 'list tracks', 'track names', 'what is in the song', 'session at a glance', 'what happened'],
  logic_transport: ['play', 'stop', 'play song', 'start playing', 'stop playing', 'pause', 'cycle on', 'cycle off', 'click on', 'click off', 'metronome on', 'metronome off'],
  logic_listen: ['events', 'leave alone', 'be quiet', 'notify'],
  logic_add_track: ['add instrument track', 'new software instrument track', 'add track'],
  logic_write_part: ['write notes', 'write part', 'write melody', 'write chords', 'add chords', 'bass line', 'drum beat', 'midi notes'],
  logic_set_track: ['track volume', 'set volume', 'track louder', 'track quieter', 'pan track', 'mute track', 'solo track', 'fader'],
};
