/**
 * "Porch Light": 32 bars, about a minute at 120 bpm, with the snare on beat 3
 * so that it feels half as fast. It is in F.
 *
 *    1-4   the electric piano alone, and three bells
 *    5-12  the tune, with bass and drums
 *   13-20  the bass walks down in half steps; guitar and strings come in
 *   21-28  the tune again, up to its highest note in bar 25
 *   29-32  up through D flat and E flat, and home
 *
 * Every tune in it begins with the same four notes, C F G A: in bar 5, darker
 * in bar 10, higher in bar 16, and as the last thing it says in bar 31.
 */

/** A sound in Logic's Library, and the folders it is in. */
export interface Patch { name: string; folders: string[] }

export interface Voice {
  /** What it is, for people: tracks can't be named through the tools yet. */
  name: string;
  /** Missing if it is the one that Logic gives new tracks. All of them, the second choices too, work without the sound library that has to be downloaded. */
  sound?: Patch;
  orElse?: Patch;
  /** The sound is a drum kit and brings a stack of tracks of its own. */
  kit?: boolean;
  /** Where its fader and pan should be. All of it together stays well below 0. */
  volumeDb: number;
  pan: number;
  part: string;
}

const KEYS = `
  vel 58
  # Alone, over a low F
  1 | (A2 C3 E3 G3):56 _ _ _ (C3 E3 G3):44 _ _ _ |
  2 | (G2 Bb2 Db3 F3):52 _ _ _ (Bb2 Db3 F3):42 _ _ _ |
  3 | (A2 C3 E3 G3):56 _ _ _ (C3 E3 G3):44 _ _ _ |
  4 | (F2 Bb2 D3):52 _ _ _ (E2 Bb2 D3):48 _ _ . |
  1-3 | (F1 C2):50 _ _ _ _ _ _ _ | F1:48 _ _ _ _ _ _ _ | (F1 C2):50 _ _ _ _ _ _ _ |
  4 | C2:50 _ _ _ _ _ _ . |
  # The tune
  5 | (A2 C3 G3):60 _ _ (A2 C3 E3):48 _ _ _ . |
  6 | (G2 Bb2 D3):58 _ _ . (G2 A2 C#3):56 _ _ . |
  7 | (F2 A2 C3):60 _ _ (F2 A2 C3):46 _ _ _ . |
  8 | (Eb2 G2 Bb2 D3):58 _ _ . (Eb2 A2 D3):56 _ _ . |
  9 | (D2 F2 A2 C3):60 _ _ (F2 A2 C3):48 _ _ _ . |
  10 | (Db2 F2 G2 Bb2):56 _ _ (F2 G2 Bb2):44 _ _ _ . |
  11 | (G2 C3 E3):60 _ _ . (F#2 C3 Eb3):58 _ _ . |
  12 | (F2 Bb2 D3):60 _ _ . (F2 Bb2 D3):54 _ (E2 Bb2 D3):50 . |
  # Down in half steps
  13 | (A2 C3 D3 F3):64 _ _ (A2 C3 D3):52 _ _ _ . |
  14 | (G2 C3 E3):62 _ _ (G2 C3 E3):50 _ _ _ . |
  15 | (G2 C3 E3):62 _ (G2 B2 E3):54 _ _ _ _ . |
  16 | (F2 A2 C3):64 _ _ (F2 A2 C3):54 _ _ _ . |
  17 | (F2 A2 B2 D3):66 _ _ (A2 B2 D3):54 _ _ _ . |
  18 | (F2 G2 Bb2 Db3):62 _ _ (G2 Bb2 Db3):50 _ _ _ . |
  19 | (F2 A2 C3):60 _ _ . (F2 Ab2 B2):60 _ _ . |
  20 | (F2 Bb2 D3):58 _ _ . (F2 Bb2 D3):52 _ (E2 Bb2 D3):48 . |
  # The tune again
  21 | (A2 C3 G3):66 _ _ (A2 C3 E3):54 _ _ _ . |
  22 | (G2 Bb2 D3):64 _ _ . (G2 A2 C#3):62 _ _ . |
  23 | (F2 A2 C3):66 _ _ (F2 A2 C3):54 _ _ _ . |
  24 | (Eb2 G2 Bb2):66 _ _ . (Eb2 A2 D3):66 _ _ . |
  25 | (D2 F2 A2 C3):72 _ _ (F2 A2 C3):60 _ _ _ . |
  26 | (Db2 F2 G2 Bb2):66 _ _ (F2 G2 Bb2):54 _ _ _ . |
  27 | (G2 C3 E3):60 _ _ . (F#2 C3 Eb3):58 _ _ . |
  28 | (F2 A2 Bb2 D3):58 _ _ . (F2 Bb2 D3):54 _ (E2 Bb2 D3):50 . |
  # Home, the last chord from the bottom up
  29 | (F2 Ab2 C3 Eb3):64 _ _ _ (Ab2 C3 Eb3):50 _ _ . |
  30 | (G2 Bb2 C3 F3):62 _ _ _ (Bb2 C3 F3):50 _ _ . |
  31-32 | F2:56 _ _ _ _ _ _ _ | _ _ _ _ _ _ _ . |
  31-32 | A2:54+40 _ _ _ _ _ _ _ | _ _ _ _ _ _ _ . |
  31-32 | C3:54+80 _ _ _ _ _ _ _ | _ _ _ _ _ _ _ . |
  31-32 | G3:58+120 _ _ _ _ _ _ _ | _ _ _ _ _ _ _ . |`;

const BASS = `
  vel 72
  5 | F1:76 _ _ C2 _ . F1 _ |
  6 | E1:74 _ _ Bb1 A1:74 _ _ C#2:66 |
  7 | D2:76 _ _ A1 _ . D2 _ |
  8 | C2:74 _ _ G1 F1:74 _ _ A1:66 |
  9 | Bb1:76 _ _ F1 _ . Bb1 _ |
  10 | Bb1:72 _ _ Db2 _ _ Bb1:64 _ |
  11 | A1:74 _ _ E1 D1:74 _ _ F#1:66 |
  12 | G1:74 _ _ D2 C2:70 _ _ E1:64 |
  # Down: B flat, A, D, then B, B flat, A, A flat, G
  13 | Bb1:78 _ _ F1 _ _ Bb1 _ |
  14 | Bb1:76 _ _ C2 _ _ Bb1 _ |
  15 | A1:76 _ _ E1 _ . A1 C2:66 |
  16 | D2:80 _ _ A1 _ _ D2 C2:68 |
  17 | B1:80 _ _ F1 _ _ B1 _ |
  18 | Bb1:76 _ _ F1 _ _ Bb1 _ |
  19 | A1:74 _ _ C2:66 Ab1:74 _ _ _ |
  20 | G1:72 _ _ D2:64 C2:70 _ C1:66 _ |
  21 | F1:82 _ _ C2 _ F1:66 A1:70 F1:68 |
  22 | E1:80 _ _ Bb1 A1:78 _ _ C#2:70 |
  23 | D2:82 _ _ A1 _ F1:66 A1:70 D2:72 |
  24 | C2:82 _ _ G1 F1:80 _ _ A1:72 |
  25 | Bb1:86 _ _ F1 _ Bb1:72 C2:74 D2:76 |
  26 | Db2:80 _ _ Bb1 _ _ F1:68 _ |
  27 | A1:76 _ _ E1 D1:74 _ _ F#1:66 |
  28 | G1:74 _ _ D2 C2:70 _ _ _ |
  29 | Db2:76 _ _ _ Ab1:66 _ _ . |
  30 | Eb2:76 _ _ _ Bb1:66 _ _ . |
  31-32 | F1:72 _ _ _ _ _ _ _ | _ _ _ _ _ _ . . |`;

const DRUMS = `
  4 snare | . . . . . . x:34 x:42 |
  5-12 kick | x:78 . . x:58 . . . . |
  5-12 rim | . . . . x:62+12 . . . |
  5-11 hat | x:50 x:34 x:46 x:36 x:52 x:34 x:46 x:38 |
  12 hat | x:50 x:34 x:46 x:36 x:52 x:34 . . |
  12 open-hat | . . . . . . x:42 _ |
  # The ride opens it up
  13-20 kick | x:82 . . x:60 . . . . | x:80 . . x:60 . . x:48 . |
  13-19 rim | . . . . x:66+12 . . . |
  13-19 ride | x:54 . x:44 x:36 x:52 . x:44 x:38 |
  20 ride | x:52 . x:42 . . . . . |
  20 snare | . . . . x:50 x:38 x:54 x:62 |
  13 crash | x:54 _ _ _ . . . . |
  # The snare for the tune's return
  21-28 kick | x:86 . . x:64 . x:50 . . |
  21-28 snare | . . . . x:70+10 . . . | . . . . x:72+10 . . x:32 |
  21-27 hat | x:58 x:40 x:52 x:42 x:58 x:40 x:52 x:44 |
  28 hat | x:52 x:36 x:46 x:36 x:44 . . . |
  21 crash | x:62 _ _ _ . . . . |
  25 crash | x:66 _ _ _ . . . . |
  29-30 kick | x:66 . . . . . . . |
  29-30 ride | x:46 . x:38 . x:42 . x:36 . |
  31 kick | x:60 . . . . . . . |
  31 crash | x:44 _ _ _ _ _ _ _ |`;

const TUNE = `
  vel 74
  5 | . C3:62 F3:68 G3:72 A3:80 _ _ _ |
  6 | G3:74 _ _ _ F3:70 _ E3:64 _ |
  7 | F3:70 _ _ . . A3:66 C4:74 D4:80 |
  8 | D4:78 _ _ C4:72 A3:74 _ . G3:62 |
  9 | A3:74 _ F3:68 _ D3:66 _ _ . |
  10 | . C3:56 Db3:62 F3:66 G3:72 _ _ _ |
  11 | A3:76 _ _ G3:68 F#3:72 _ . A3:66 |
  12 | Bb3:78 _ A3:72 G3:68 F3:70 _ E3:60 . |
  # Higher, and longer notes
  13 | . . D4:78 _ C4:72 _ D4:78 _ |
  14 | E4:86 _ _ D4:78 C4:74 _ G3:66 _ |
  15 | C4:80 _ B3:72 _ _ _ . . |
  16 | . A3:68 D4:76 E4:82 F4:90 _ _ _ |
  17 | E4:84 _ _ D4:78 B3:74 _ _ . |
  18 | . Bb3:68 Db4:78 _ C4:74 _ _ _ |
  19 | A3:70 _ C4:74 _ B3:70 _ D4:76 _ |
  20 | C4:76 _ Bb3:70 A3:66 G3:68 _ _ . |
  # Again, up to the F in bar 25
  21 | . C3:66 F3:74 G3:78 A3:86 _ _ C4:76 |
  22 | G3:80 _ _ _ F3:74 _ E3:68 _ |
  23 | F3:76 _ _ . . A3:72 C4:80 D4:86 |
  24 | Eb4:92 _ D4:84 C4:80 A3:80 _ . G3:70 |
  25 | A3:82 _ C4:88 _ F4:98 _ _ _ |
  26 | . F4:82 Eb4:78 Db4:74 C4:78 _ _ . |
  27 | . . C4:70 _ A3:68 _ F#3:64 _ |
  28 | G3:66 _ _ Bb3:70 A3:68 _ G3:60 . |
  29 | Ab3:74 _ _ _ _ _ F3:62 _ |
  30 | G3:76 _ _ _ _ Bb3:68 C4:72 . |
  31-32 | . C3:58 F3:62 G3:64 A3:70 _ _ _ | _ _ _ _ . . . . |`;

const GUITAR = `
  vel 44
  13 | D3:54 F3 A3 F3:50 A3 C4 A3 F3 |
  14 | C3:54 E3 G3 E3:50 G3 C4 G3 E3 |
  15 | C3:54 E3 G3 E3:50 G3 B3 G3 E3 |
  16 | C3:56 F3 A3 F3:52 A3 C4 A3 F3 |
  17 | B2:56 F3 A3 F3:52 A3 B3 A3 F3 |
  18 | Bb2:54 F3 G3 F3:50 G3 Bb3 G3 F3 |
  19 | A2:52 C3 F3 C3 Ab2:52 B2 F3 B2 |
  20 | Bb2:50 D3 F3 A3 Bb2:48 F3 E3 G3 |
  21 | C3:58 E3 G3 E3:54 G3 C4 G3 E3 |
  22 | Bb2:58 D3 G3 D3 A2:56 C#3 G3 C#3 |
  23 | A2:58 C3 F3 C3:54 F3 A3 F3 C3 |
  24 | Bb2:60 D3 G3 D3 A2:58 D3 G3 D3 |
  25 | A2:64 D3 F3 D3:58 F3 A3 F3 D3 |
  26 | G2:58 Db3 F3 Db3:52 F3 G3 F3 Db3 |
  27 | G2:52 C3 E3 C3 F#2:52 C3 Eb3 C3 |
  28 | F2:50 Bb2 D3 Bb2 F2:48 Bb2 E3 Bb2 |
  29 | Ab2:54 C3 F3 C3:48 F3 Ab3 F3 C3 |
  30 | Bb2:54 C3 F3 C3:48 G3 Bb3 G3 F3 |
  31-32 | (C3 A3):46 _ _ _ _ _ _ _ | _ _ _ _ _ _ . . |`;

const STRINGS = `
  vel 50
  # Above, one long F over all that moves
  13-20 | A3 | G3 | _ | F3 | _ | _ | _ | _ _ _ E3 |
  13-20 | D3 | E3 | _ | D3 | _ | Db3 | C3 B2 | Bb2 |
  21-28 | E4:58 | D4 C#4 | C4 | Bb3 D4 | D4:62 | Bb3 | C4 | D4 |
  21-28 | C4:56 | Bb3 A3 | A3 | G3 A3 | A3:60 | G3 | G3 F#3 | F3 _ _ E3 |
  # Up by steps, and home
  29-32 | C4:54 | D4:56 | E4:54 | _ _ _ . |
  29-32 | Eb3:52 | F3:54 | G3:50 | _ _ _ . |`;

const BELLS = `
  vel 50
  2-3 | . . . . . C4:44 Db4:46 F4:50 | G4:54 _ _ _ _ _ . . |
  15-16 | . . . . . . E4:44 G4:48 | A4:52 _ _ . . . . . |
  20-21 | . . . . . . C4:44 E4:48 | G4:54 _ _ _ _ . . . |
  31-32 | . . . . . . C4:42 E4:44 | G4:46 _ _ _ _ _ . . |`;

const synth = (folder: string, name: string): Patch => ({ name, folders: ['Synthesizer', folder] });
const kit = (name: string): Patch => ({ name, folders: ['Drums & Percussion', 'Electronic Drums'] });

/**
 * In the order in which they are recorded. The drums come last, because a drum
 * kit brings a stack of tracks of its own, and with those there are too many
 * for `mix`. In both kits all seven drums that play here are where we expect
 * them.
 */
export const PORCH_LIGHT: Voice[] = [
  { name: 'Electric piano', volumeDb: -14, pan: 0, part: KEYS },
  { name: 'Bass', sound: synth('Bass', 'Nylon Plucked Bass'), orElse: synth('Bass', 'Simple Bass'), volumeDb: -14, pan: 0, part: BASS },
  { name: 'Tune', sound: synth('Mallets', 'Realistic Vibraphones'), orElse: synth('Mallets', 'Midnight Mallets'), volumeDb: -13, pan: 0, part: TUNE },
  { name: 'Guitar', sound: synth('Plucked', 'Plucked Nylon Guitar'), orElse: synth('Plucked', 'Delicate Touch Plucks'), volumeDb: -20, pan: 25, part: GUITAR },
  { name: 'Strings', sound: synth('Strings', 'Smooth and Gentle'), orElse: synth('Strings', 'Way To Live Strings'), volumeDb: -22, pan: -20, part: STRINGS },
  { name: 'Bells', sound: synth('Bells', 'Delicate Bells'), orElse: synth('Bells', 'Gentle Sine Bells'), volumeDb: -22, pan: -30, part: BELLS },
  { name: 'Drums', sound: kit('Drum Synth Kit'), orElse: kit('Shockwave'), kit: true, volumeDb: -16, pan: 0, part: DRUMS },
];

export interface Call {
  /** A tool of our server, or `BY_HAND`. */
  tool: string;
  args: object;
  /** For a sound: another one, if this can't be had. Whether to take it is up to whoever plays. */
  orElse?: Patch;
  /** What the answer looks like if all is well. If it doesn't, stop there and look. Never call again just like that. */
  fine: RegExp;
}

/**
 * No tool of ours yet: someone chooses the sound `name` in these `folders` of
 * the Library, for this `track`, which is the selected one at that moment. The
 * answer to hand back is "YES  'Simple Bass' is chosen: track 3 is now called
 * 'Simple Bass'", and it may say more. Anything less plain, and the piece stops.
 */
export const BY_HAND = 'choose a sound';

/**
 * The whole piece as an agent makes it, one step at a time: whoever plays it
 * hands back each answer, because only the answers say which track is new. The
 * test plays the same to the simulated Logic.
 *
 * It wants a new project at 120 bpm in 4/4, with one track in it and nothing
 * armed: the faders can be set in projects with up to eight tracks. Every part
 * is recorded from bar 1 in real time, a good minute each, so give a call two
 * minutes before you call it lost.
 *
 * Each sound is chosen right after its part. It goes to the selected track, and
 * a tool gives the person back the one they had, so the new one is selected
 * first. After the kit, look whether the drums' fader is still where `mix` has
 * put it. The bounce at the end is by hand too. If no sounds can be chosen,
 * leave the drums out: the other six also work on the electric piano.
 */
export function* porchLight(voices = PORCH_LIGHT): Generator<Call, void, string> {
  const made = yield* write(voices);
  yield* mix(voices, made.map(({ number }) => number));
  yield* kits(voices, made);
}

/** A new track, with the name it had when its part was on it. */
export interface Made { number: number; name: string }

/** Every part, and every sound but the kit. Returns the new tracks. */
export function* write(voices = PORCH_LIGHT): Generator<Call, Made[], string> {
  const made: Made[] = [];
  yield { tool: 'logic_session', args: {}, fine: ONE_TRACK_AT_REST };
  for (const voice of voices) {
    const answer = yield { tool: 'logic_write_part', args: { part: voice.part, canWait: true }, fine: WRITTEN };
    const [, number, name] = WRITTEN.exec(answer)!, track = { number: Number(number), name: name! };
    made.push(track);
    if (!voice.kit) yield* choose(voice, track);
  }
  return made;
}

/** The kit, last of all: from then on there are more tracks than our tools can work with. */
export function* kits(voices: Voice[], made: Made[]): Generator<Call, void, string> {
  for (const [i, voice] of voices.entries()) if (voice.kit) yield* choose(voice, made[i]!);
}

function* choose({ sound, orElse }: Voice, { number: track, name }: Made): Generator<Call, void, string> {
  if (!sound) return;
  yield { tool: 'logic_set_track', args: { track, name, select: true }, fine: /^Track \d+ "[^"]*": selected( already)?\.$/ };
  const either = [sound, ...(orElse ? [orElse] : [])].map(({ name }) => name).join('|');
  yield { tool: BY_HAND, args: { track, ...sound }, ...(orElse && { orElse }), fine: new RegExp(`^ *YES +'(${either})' is chosen\\b.*\\btrack ${track} is now called '`, 'm') };
}

/** The names come from the session, because a track may be named after its sound. */
export function* mix(voices: Voice[], numbers: number[]): Generator<Call, void, string> {
  const session = yield { tool: 'logic_session', args: {}, fine: /■ Stopped/ };
  for (const [i, { volumeDb, pan }] of voices.entries()) {
    const number = numbers[i]!;
    const name = new RegExp(`^ *${number} +"([^"]*)"`, 'm').exec(session)?.[1];
    if (name === undefined) throw new Error(`Track ${number} isn't in the session, or has no name there.`);
    yield { tool: 'logic_set_track', args: { track: number, name, volumeDb, pan }, fine: SET };
  }
  yield { tool: 'logic_transport', args: { action: 'to start' }, fine: /^At bar 1(?:\.$| already\.)/ };
}

/** Logic's own new song may come with cycle on and more tracks. Better to notice before the first note than after the seventh part. */
const ONE_TRACK_AT_REST = /■ Stopped[^\n]*cycle off[^]*\n *1 +"(?![^]*\n *2 +")/;
const WRITTEN = /^Played \d+ notes, .* of the new track (\d+) "([^"]*)"/;
/** If Logic doesn't write the volume, the fader still stands where we think it should: that will do. */
const SET = /^Track \d+ "[^"]*": (volume|the fader is where) -\d+\.\d dB.*, pan .*\.$/;
