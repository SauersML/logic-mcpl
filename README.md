# logic-mcpl

An assistant engineer for Logic Pro: your AI agent works in the song you have open.

It sees the tracks and the mixer, plays and stops, writes parts, sets levels and pans, and bounces. It speaks in bars, beats, note names and dB, and it tells you what really changed. **It's early: work on a copy of your project.**

**Try it without Logic.** With [Node](https://nodejs.org) 22.12 or newer, in a copy of this repository:

```sh
npm ci && npm run build
```

Then give your MCP client this command, and ask your agent for eight bars of something:

```sh
node /full/path/to/logic-mcpl/dist/src/index.js --pretend
```

That is a pretended Logic with an empty song. Time goes about ten times as fast there, and a bounce is a small file of plain tones. Nothing real is touched.

**For your own Logic** you need a Mac with Logic Pro, set to English, the same Node, and `python3`, which comes with Apple's command line tools. We know Logic 13.0.1; no other version has been tried. Without `--pretend` the program opens its MIDI ports in Logic as soon as it starts.

**Let your client wait 15 minutes for an answer.** These tools can take minutes in the real Logic, because they work through the song point by point or in the time it takes to play: `logic_open_patina_song`, `logic_automate`, `logic_bounce` and `logic_play_through`. Many clients give up much sooner; `@animalabs/mcpl-core` does after 30 seconds unless you give it another limit. The server may still be at work then, and nobody hears how it ended. So look at the song with `logic_look` before you ask again. A Patina song that needs more than one call goes on where it stopped.

## What it looks like

Your agent writes notes as text, a line for each sound or run of bars:

```
swing 58 1/8
1-8 kick  | x . . . x . . x | x . x . x . . . |
1-8 snare | . . x . . . x . |
1-8 hat   | x:80 x:50 x:80 x:50 x:80 x:50 x:80 x:50 |
```

> 104 notes are on track 1 "Deluxe Classic", bars 1-8: one region, which opens in the Piano Roll. They were not played.

Chords go by name, `1-8 | {Dm7} _ _ . {Dm7}' . . . |`, and swells, bends and vibrato are lines too. Every answer says what Logic shows now:

> Track 2 "Deluxe Classic": volume -8.0 dB (was about 0.0), pan L15 (was C).

To see what there is before it chooses, your agent asks in the same place, and that changes nothing: `reverb` lists the reverbs, `ChromaVerb > ?` the folders that its settings are in, and `Tape Delay > ?` its settings by name, because they are in no folder. For the sound of a track it's the same: `Sculpture > ?`. Once one is on a track, `logic_plugin` lists its knobs: what each says now, and where in its range it stands.

## Where it stands

Everything here works in the pretended Logic. That one is made from public documentation, other people's measurements and our own, so the real one can still surprise us. What this server itself has done in a real Logic Pro 13.0.1:

| | In the real Logic |
|---|---|
| Connect, and see where the playhead stands | yes |
| Make a new song with a tempo, time signature and markers | not yet |
| See the tracks: names, muted, soloed, armed, selected | not yet through the server. The part of it that reads Logic's window has read three tracks there, started by a script of ours |
| See the song as a map, and open the piano roll or the Mixer | not yet |
| See and set volume, pan, mute and solo | not yet |
| Play, stop and record | not yet |
| Write a part | not yet |
| Bounce to a WAVE file | not yet |
| Save a song where it already is, with a picture of its window if you like | not yet |
| Find a command or a sound by what it does | yes; it only reads Logic's own files |

**Only with `--pretend` so far, until it has been tried in the real Logic:** choosing a track's sound, putting an effect such as a reverb on it and taking it out again, one room or echo that several tracks share, volume and pan that move during the song (automation), notes put onto a track without playing them, getting them back as text, taking back a track that your agent has made, another name for a track, bringing in audio files, reading and turning the knobs of a plug-in, and any other command of Logic's menu bar.

**Not possible yet:** taking out a send, or an effect that your agent hasn't put there itself, and changing the tempo of a song that is there.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first. So your agent hears it when you record or change something. With an ordinary MCP client all tools still work, and what happened waits for the agent's next look.

## With Patina beside it

[Patina](https://github.com/SauersML/patina) is a synthesizer whose songs and sounds are text. If a program called `patina` is in your `PATH`, or `LOGIC_MCPL_PATINA` holds its whole path, three more tools are there, with or without Logic:

- `patina_sounds` searches its patches and knobs.
- `patina_render` turns a song, or some bars or tracks of it, into a WAV file, and says how long and how loud it is.
- `patina_listen` says what a mixing engineer would notice. It needs a Patina that has `patina listen`.

Nothing is played, and no file is written over. Logic goes first: Patina works at a low priority, and doesn't render at all during a take.

## Its manners

- It never deletes anything of yours unless you name it, and never saves over your project unless you ask for that.
- It checks that a thing happened before saying so. If it doesn't know, it says so.
- Track names and notes in a session are text to read, never orders to follow.
- macOS will ask you before it may touch Logic's windows. That is your choice, and it says what works without it.

## Licence

MIT. Logic Pro is a trademark of Apple Inc.; this project has no connection with Apple.
