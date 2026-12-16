/**
 * How careful to be with a command from Logic's menu bar. Decided by its path,
 * in English, before anything is pressed. A command that nobody can place here
 * needs a yes: so a new Logic can bring new commands without one of them being
 * pressed by accident.
 */

export type Care =
  /** Undo takes it back, or it only changes what is shown or selected. */
  | { kind: 'free' }
  /** Only with a yes that names what it will hit. */
  | { kind: 'yes'; because: string }
  /** One of our own tools does it, with more care than a menu can take. */
  | { kind: 'ours'; tool: string }
  /** Not from here at all. */
  | { kind: 'never'; because: string };

/** The front door: what has a tool of its own goes through it. */
const OURS: [RegExp, string][] = [
  [/^File > New(?: from Template)?$/, 'logic_new_song'],
  [/^File > Save$/, 'logic_save'],
  [/^File > Bounce > Project or Section$/, 'logic_bounce'],
  [/^Track > (?:.* > )?New Software Instrument Track$/, 'logic_add_track'],
  [/^(?:View|Mix|Window) > (?:Show|Hide|Open) (?:Mixer|Piano Roll|Smart Controls|Automation)$/, 'logic_show'],
  // Whatever begins or ends a take. "Play From Selected Region" and its like only set where playing begins.
  [/> (?:Play|Stop|Pause|Record|Record Toggle|Record Repeat|Capture as Recording|Flashback Capture)$/, 'logic_transport'],
];

const NEVER: [RegExp, string][] = [
  [/^File > Share\b|AirDrop|\bMail\b|to Music$|Voice Memos|iTunes|SoundCloud|YouTube|Vimeo|GarageBand for iOS|Burn .*\bCD\b/, 'it hands the song to another program or to other people'],
  [/\b(?:Buy|Purchase|Upgrade|Subscribe|Subscription|Sign In|Sign Out|Apple Account|Password)\b/i, "it is about the person's money or account"],
  [/^Logic Pro > (?:Quit|Services|Provide|Privacy)|My Info$/, 'it is about more than this song'],
  [/Control Surfaces|Controller Assignments|Key Commands|EuControl|Rebuild Defaults/, "it is about how the person's keys and controllers work, and we reach Logic through them ourselves"],
  [/^Help >/, 'it opens pages for a person to read'],
  [/^(?!File).* > Rename\b/, 'it opens a field for typing, and until somebody types and presses Return, nothing else works'],
];

/**
 * In File and Logic Pro everything needs a yes but these. They only open a
 * window with settings, and change none.
 */
export const HARMLESS = [
  ...['General', 'Audio', 'Recording', 'Smart Tempo', 'MIDI', 'Score', 'Movie', 'Synchronization', 'Metronome', 'Tuning', 'Assets'].map((name) => `File > Project Settings > ${name}`),
  ...['General', 'Audio', 'Recording', 'MIDI', 'Score', 'Movie', 'Automation', 'View'].map((name) => `Logic Pro > Settings > ${name}`),
];

/** Elsewhere the wording decides. First what takes something away or writes over it, or writes a file. */
const TAKES: [RegExp, string][] = [
  [/\b(?:un|re)do\b/i, "it takes back or repeats the last step in this song, and that may be the person's own"],
  [/download|reinstall/i, 'it starts a download: only if the person has asked for it'],
  [/delet|remov|eras|clear|discard|\bcut\b|\bcrop\b|\btrim\b|\bstrip\b|clean|unused/i, 'it takes something away'],
  [/replac|overwrit|\bwrite\b|reset|revert|recall|convert|flatten|\bmerge\b|\bjoin\b|consolidate|normalize|\bapply\b|bounce/i, 'it puts something else in the place of what is there'],
  [/import|export|\bsave\b|audio files?\b/i, 'it works with files'],
  [/\bclose\b|\bquit\b/i, 'it closes something'],
];
/** Then what is easily taken back, or only changes what one sees. */
const EASY = /^(?:show|hide|unhide|open|zoom|scroll|select|deselect|invert|toggle hide|go to|new|create|copy|duplicate|repeat|split|move|nudge|rotate|slip|transpose|paste|mute|unmute|solo|enable|disable|set|insert|add|assign|color|quantize|loop|snap|autoselect|sort|search|configure|minimize|bring|cycle through)\b/i;
/** Menus in which everything but the above is of that kind. */
const PLAIN = /^(?:View|Window|Navigate) >/;

/** For every path that logic_do takes: names as Logic has them, with or without the "…" at the end. */
export function careFor(path: string[]): Care {
  const names = path.map(bare), whole = names.join(' > ');
  const ours = OURS.find(([fits]) => fits.test(whole));
  if (ours) return { kind: 'ours', tool: ours[1] };
  const never = NEVER.find(([fits]) => fits.test(whole));
  if (never) return { kind: 'never', because: never[1] };
  if (HARMLESS.includes(whole)) return { kind: 'free' };
  const takes = TAKES.find(([fits]) => fits.test(names.slice(1).join(' > ')));
  if (takes) return { kind: 'yes', because: takes[1] };
  if (/^(?:File|Logic Pro|Settings) >/.test(whole)) return { kind: 'yes', because: 'it reaches beyond what Undo takes back' };
  if (PLAIN.test(whole) || names.slice(1).some((name) => EASY.test(name))) return { kind: 'free' };
  return { kind: 'yes', because: "nobody has said yet that it is harmless" };
}

/** "Rename…" and "Rename..." are Rename. */
export const bare = (name: string): string => name.replace(/\s*(?:…|\.{3})$/, '').replace(/\s+/g, ' ').trim();
