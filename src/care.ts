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
  | { kind: 'ours'; tool: string; because?: string | undefined }
  /** Not from here at all. */
  | { kind: 'never'; because: string };

/** The front door: what has a tool of its own goes through it. */
const OURS: [RegExp, string][] = [
  [/^File > New(?: from Template)?$/, 'logic_new_song'],
  [/^File > Save$/, 'logic_save'],
  [/^File > Bounce > Project or Section$/, 'logic_bounce'],
  [/^File > Import > Audio File$/, 'logic_import_audio'],
  [/^Edit > Cut\/Insert Time > (?:Cut Section Between|Insert Silence at|Repeat Section Between) Locators$/, 'logic_section'],
  [/^Track > (?:.* > )?New Software Instrument Track$/, 'logic_add_track'],
  [/^(?:View|Mix|Window) > (?:Show|Hide|Open) (?:Mixer|Piano Roll|Smart Controls|Automation)$/, 'logic_show'],
  // Whatever begins or ends a take. But "Stop Button Options > Stop" and its like only set what a button does [measured].
  [/^(?!.* Button Options >).*> (?:Play|Stop|Pause|Record|Record Toggle|Record Repeat|Capture as Recording|Flashback Capture)$/, 'logic_transport'],
];

const NEVER: [RegExp, string][] = [
  [/^File > Share\b|AirDrop|\bMail\b|to Music$|Voice Memos|iTunes|SoundCloud|YouTube|Vimeo|GarageBand for iOS|Burn .*\bCD\b|External Sample Editor/, 'it hands the song to another program or to other people'],
  [/\b(?:Buy|Purchase|Upgrade|Subscribe|Subscription|Sign In|Sign Out|Apple Account|Passwords?|AutoFill)\b/i, "it is about the person's money or account"],
  [/^Logic Pro > (?:Quit|Services|Provide|Privacy|Hide|Show All)|My Info$|^File > Open Recent > Clear/, 'it is about more than this song'],
  [/\b(?:relocat|mov)\w* .*\blibrary\b|^Logic Pro > .*\breset\b/i, 'it is about the whole of Logic on this Mac, and no Undo brings it back'],
  [/\bSound Library\b/i, "Logic's Sound Library comes up in front of whatever they are doing, and it downloads and deletes sounds on this Mac"],
  [/Control Surfaces|Controller Assignments|Key Commands|EuControl|Rebuild Defaults|Automation Quick Access/, "it is about how the person's keys and controllers work, and we reach Logic through them ourselves"],
  [/^Help >|^Logic Pro > Learn About\b/, 'it opens pages for a person to read'],
  [/^(?!File).* > (?:Rename|Search and)\b/, 'it opens a field for typing, and until somebody types and presses Return, nothing else works'],
  [/> (?:Show Musical Typing|Start Dictation|Emoji & Symbols)$/, "the person's keyboard would do something else then"],
  [/^View > Hide Control Bar$/, 'we read there where the song is and whether it plays'],
];

/** These need a yes for a reason of their own. */
const SPECIAL: [RegExp, string][] = [
  [/^File > Revert to\b/, 'everything since that saved version is gone for good, and no Undo brings it back'],
  [/^File > Open Recent >/, 'it opens another song, and the one that is open now may be closed for it'],
  [/^(?:View > (?:Enter|Exit) Full Screen|Window > (?:Full Screen Tile|Minimize)\b)/, "the song's window may be out of our sight afterwards"],
  [/^Window > Cycle Through\b/, 'it brings another window to the front, perhaps another song'],
  [/^Mix > Move (?:Track )?Automation with Regions >/, 'it is a setting that stays, and it changes what later moves do'],
  [/^Record >/, 'it is a setting that stays, and it changes what later recordings do'],
  [/^Edit > (?:Move > Set Nudge Value to|Time Stretch > Time Stretching Algorithm) >/, 'it is a setting that stays, and it changes what later edits do'],
  [/^Edit > Delete Undo History$/, 'afterwards nobody, not even the person, can take back what was done so far'],
  [/^Edit > Cut\/Insert Time >/, 'it can move everything that comes later in the song, on all tracks'],
  [/^Mix > Autoselect\b/, 'it is a setting that stays'],
  [/^Navigate > (?:(?:Play|Stop) Button Options|Auto Set Locators) >/, 'it is a setting that stays, and it changes what Play, Stop or a selection do later'],
  // They change nothing by themselves. But nobody has tried yet whether our tools take such a window for a question, and then refuse everything.
  [/^(?:File > Project Settings|Logic Pro > Settings) > (?!Import)/, 'it opens a window with settings, and until that is closed again our tools may not work'],
];

/** Elsewhere the wording decides. First what takes something away or writes over it, or writes a file. */
const TAKES: [RegExp, string][] = [
  [/\b(?:un|re)do\b/i, "it takes back or repeats the last step in this song, and that may be the person's own"],
  [/download|reinstall/i, 'it starts a download: only if the person has asked for it'],
  [/delet|remov|eras|clear|discard|\bcut\b(?! pro)|\bcrop\b|\btrim\b|\bstrip\b|clean/i, 'it takes something away'],
  [/replac|overwrit|\bwrite\b|reset|revert|recall|convert|flatten|\bmerge\b|\bjoin\b|consolidate|normalize|\bapply\b|\bseparate\b|bounce/i, 'it puts something else in the place of what is there'],
  [/import|export|\bsave\b|audio files?\b(?! editor)/i, 'it works with files'],
  [/\bclose\b|\bquit\b/i, 'it closes something'],
];
/** Then what is easily taken back, or only changes what one sees. Only the command's own name counts, not the menu it is in. */
const EASY = /^(?:show|hide|unhide|open|zoom|scroll|select|deselect|invert|toggle hide|go to|new|create|copy|duplicate|repeat|split|move|nudge|rotate|slip|transpose|paste|mute|unmute|solo|enable|disable|set|insert|add|assign|color|quantize|loop|snap|configure|bring)\b/i;
/** Names that say nothing without their menu [measured, or from Logic's own list of its commands]. */
const KNOWN = [
  /^Edit > Select(?: Tracks)? > (?:all|muted|overlapped|same|same-colored|empty|smpte-locked|similar|equal|next|previous|highest|lowest|folder|midi|instrument|audio|aux|drummer|frozen|soloed|sub|summing|unused)\b/i,
  /^Edit > Transpose > [+-]\d+ (?:semi|oct)[a-z]+$/i,
  /^Edit > Move > (?:to (?:playhead|recorded position|beat|focused track)|first transient to nearest beat|shuffle (?:left|right))$/i,
  /^Edit > (?:Split > (?:events|regions) at [a-z ]+|Repeat > (?:once|multiple)|Length > (?:double|halve|change))$/i,
  /^Track > Sort Tracks by > (?:(?:midi|audio|output) channel|(?:instrument|track) name|creation date)$/i,
  /^Navigate > Go To > (?:(?:left|right) locator|(?:next|previous) marker|marker number|position|selection (?:start|end))$/i,
];

/**
 * For every path that logic_do takes: names as Logic has them, with or without the "…" at the end. `title`: of the window in
 * front, for the Window menu lists all that are open, and among them may be other songs.
 */
export function careFor(path: string[], title = ''): Care {
  const names = path.map(bare), whole = names.join(' > ');
  const ours = OURS.find(([fits]) => fits.test(whole));
  const special = SPECIAL.find(([fits]) => fits.test(whole));
  if (ours) return { kind: 'ours', tool: ours[1], because: special?.[1] };
  const never = NEVER.find(([fits]) => fits.test(whole));
  if (never) return { kind: 'never', because: never[1] };
  if (special) return { kind: 'yes', because: special[1] };
  if (names[0] === 'Window' && names[1]?.includes(' - ')) {
    return title && songOf(names[1]) === songOf(title) ? { kind: 'free' } : { kind: 'yes', because: 'it brings another window to the front, perhaps another song' };
  }
  const takes = TAKES.find(([fits]) => fits.test(names.slice(1).join(' > ')));
  if (takes) return { kind: 'yes', because: takes[1] };
  if (/^(?:File|Logic Pro|Settings) >/.test(whole)) return { kind: 'yes', because: 'it reaches beyond what Undo takes back' };
  if (EASY.test(names.at(-1)!) || KNOWN.some((fits) => fits.test(whole))) return { kind: 'free' };
  return { kind: 'yes', because: "nobody has said yet that it is harmless" };
}

/** "Lid Closed.logicx - Tracks" is a window of the song "Lid Closed" [measured]. */
export const songOf = (title: string): string => title.replace(/(?:\.logicx)? - [^-]*$/, '');

/** "Rename…" and "Rename..." are Rename. */
export const bare = (name: string): string => name.replace(/\s*(?:…|\.{3})$/, '').replace(/\s+/g, ' ').trim();
