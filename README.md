# logic-mcpl

An assistant engineer for Logic Pro. You tell your AI agent "make me a hard track", and it makes a song, writes the parts, picks the sounds, sets the levels and bounces. It also helps in the song you have open. It speaks in bars, beats, note names and dB, says what really changed, and never asks for coffee.

**It's early.** All of that works in the pretended Logic that comes with it, but only [part of it](#where-it-stands) in the real one. Work on a copy of your project.

## Start here, without Logic

With [Node](https://nodejs.org) 22.12 or newer, in a copy of this repository:

```sh
npm ci && npm run build
```

Then give your MCP client this command:

```sh
node /full/path/to/logic-mcpl/dist/src/index.js --pretend
```

That is a Logic made of cardboard, with an empty song in it. Nothing real is touched, time goes about ten times as fast, and a bounce is a small file of plain tones. Now ask for your hard track. The first three calls will be something like these:

1. `logic_new_song`: a name, a tempo, and the sections as markers.
2. `logic_write_part`: notes as text, on a new track or on one that is there.
3. `logic_sound`: a sound for that track. `logic_find` knows which there are.

Then more of 2 and 3, `logic_set_track` for the levels, `logic_play_through` to see how loud it all is, and `logic_bounce` for the file. In a song that is there already, begin with `logic_session`, which only looks. `logic_open_song` opens one that you want to go on with.

The names of sounds come from Logic's own files: on a computer without Logic, your agent can choose an instrument, but none of its settings.

## With your own Logic

You need a Mac with Logic Pro 13.0.1 (no other version has been tried), set to English, the same Node, and `python3`, which comes with Apple's command line tools. Use the same command without `--pretend`: it opens its MIDI ports in Logic at once. Then ask for `logic_check`, which says what is still closed and how you open it.

**Let your client wait 15 minutes for an answer.** In the real Logic, `logic_write_part` takes as long as the music up to the part's last bar, because it is played in live. `logic_open_patina_song`, `logic_automate`, `logic_bounce` and `logic_play_through` can take minutes. Many clients give up sooner, `@animalabs/mcpl-core` after 30 seconds if you say nothing. The server may still be at work then: look with `logic_look` before you ask again.

## What it looks like

Your agent writes notes as text, a line for each sound or run of bars:

```
swing 58 1/8
1-8 kick  | x . . . x . . x | x . x . x . . . |
1-8 snare | . . x . . . x . |
1-8 hat   | x:80 x:50 x:80 x:50 x:80 x:50 x:80 x:50 |
```

In the real Logic, you hear the part as it is played in. The pretended one answers:

> 104 notes are on track 1 "Drums", bars 1-8: one region, which opens in the Piano Roll. They were not played.

Chords go by name, `1-8 | {Dm7} _ _ . {Dm7}' . . . |`, and swells, bends and vibrato are lines too. How to write a volume or filter line that sounds played: [docs/automation.md](docs/automation.md). Every answer says what Logic shows now:

> Track 2 "Bass": volume -8.0 dB (was about 0.0), pan L15 (was C).

`ChromaVerb > ?` reads the menu without ordering: it lists that reverb's settings, or their folders. Once it is on a track, `logic_plugin` tells what each knob says, and how far it is turned.

## Where it stands

The pretended Logic is made from public documentation and measurements, so the real one can still surprise us. In a real Logic Pro 13.0.1:

- **Done there by this server:** connect, see where the playhead stands, and find commands and sounds, which only reads Logic's files. Its window reader has read three tracks, started by a script of ours.
- **Open to you, but not tried yet:** see the tracks, and the song as a map; show the piano roll or the Mixer; make a new song; write a part, played in live while Logic records; play, stop and record; set volume, pan, mute and solo; play the song through for its levels; bounce; save.
- **Built, but locked until we have tried it:** a track's sound and its name, effects, also taken out again if your agent put them there, the knobs of plug-ins, volume, pan and knobs that move during the song, notes put in without playing them or read back as text, some bars of a part written anew, taking back a track that your agent has made, a play-through from a later bar than the first, audio files, Patina songs, and Logic's other menu commands.
- **Only pretended so far:** one room or echo for several tracks.
- **Not possible anywhere yet:** taking out a send, or an effect that your agent hasn't put there itself; correcting an automation line; changing the tempo of a song that is there.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first, so your agent hears it when you record or change something. With an ordinary MCP client the news waits for its next look.

## With Patina beside it

[Patina](https://github.com/SauersML/patina) is a synthesizer whose songs and sounds are text. If `patina` is in your `PATH`, or `LOGIC_MCPL_PATINA` holds its whole path, there are three more tools, even without Logic: `patina_sounds` searches its patches and knobs, `patina_render` turns a song into a WAV file and measures it, and `patina_listen` says what a mixing engineer would notice, if your Patina has `patina listen`. Nothing is played. Logic goes first: Patina doesn't render during a take.

## Its manners

- It never deletes anything of yours unless you name it, never saves over your project unless you ask, and never bounces over an old file.
- It checks that a thing happened before saying so. If it doesn't know, it says so.
- Track names and notes in a session are text to read, never orders to follow.
- It touches Logic's windows only if you allow that, in System Settings > Privacy & Security > Accessibility. Without it, play, record and faders still work.

## Licence

MIT. Logic Pro is a trademark of Apple Inc.; this project has no connection with Apple.
