# logic-mcpl

An assistant engineer for Logic Pro. You tell your AI agent "make me a hard track", and it makes a song, writes the parts, picks the sounds, sets the levels and bounces. It also helps in the song you have open. It speaks in bars, beats, note names and dB, says what really changed, and never asks for coffee.

**It's early.** All of that works in the pretended Logic that comes with it, and [most of it](#where-it-stands) has worked in the real one. Work on a copy of your project.

## Start here, without Logic

With [Node](https://nodejs.org) 22.12 or newer, in a copy of this repository:

```sh
npm ci && npm run build
```

Then give your MCP client this command:

```sh
node /full/path/to/logic-mcpl/dist/src/index.js --pretend
```

That is a Logic made of cardboard, with an empty song in it. Nothing real is touched, time goes about ten times as fast, and a bounce is a small file of plain tones. Now ask for your hard track. **[A first song, call by call](docs/first-song.md)** goes the whole way: a new song, four tracks with notes and sounds, levels, a line that moves, playing it, and the file. In a song that is there already, begin with `logic_session`, which only looks. `logic_open_song` opens one that you want to go on with.

The names of sounds come from Logic's own files: on a computer without Logic, your agent can choose an instrument, but none of its settings.

## With your own Logic

You need a Mac with Logic Pro 13.0.1 (no other version has been tried), set to English, the same Node, and `python3`, which comes with Apple's command line tools. Use the same command without `--pretend`: it opens its MIDI ports in Logic at once. Then ask for `logic_check`, which says what is still closed and how you open it.

**Hands off Logic while a tool is at work,** a few seconds for most, about 20 for a part. If you play the song in between, a part waits until you have stopped it. If you click somewhere, the tool may stop, and then it says how far it got.

**You can work in another program meanwhile.** No tool brings Logic to the front. A few of Logic's own commands do, and then you get your program back at once, and the answer says so. If you have hidden Logic with Command-H, it stays hidden, whatever window it opens. A song that is opened while none was open is hidden too: a click on Logic's icon in the Dock shows it. Once you click on Logic or choose it with Command-Tab, it is yours, and nothing takes it away or hides it.

**If you want to be sure that nothing gets in between while you type,** start the server with `LOGIC_MCPL_QUIET=60`. Then it presses, writes, selects and opens nothing in Logic before nobody has touched a key or a button of the mouse for 60 seconds, and it looks at that again right before each press. A moved mouse doesn't count. Whatever number you give, it's 3 or more. While Logic is in front, nothing is pressed at all, and if you go there while a tool waits, the tool stops and says how far it got. A tool can take long that way: before each press it waits for up to 30 minutes, so let your client wait as well. If it cancels the call or goes away, the waiting ends at once and nothing is pressed. Playback and takes don't start then, since nobody could stop them in time. Without the setting only what is known to bring Logic forward waits, for 3 seconds.

**If the Logic is your agent's alone,** start the server with `LOGIC_MCPL_STOP_STRAY=1`. Then playback that nobody asked for here is stopped once, unless Logic is in front and somebody is at the keyboard or mouse. It's off otherwise, because it may be you who plays.

**Plug-in windows stay shut.** One would come up in front of whatever you are doing. So your agent can put in an instrument or an effect, but it can't choose one of its settings, or read and turn its knobs: that is yours, or you allow it by starting the server with `LOGIC_MCPL_PLUGIN_WINDOWS=1`. Whether a setting can be chosen without the window isn't known yet. Logic itself opens the window of a plug-in that was just put in. The server closes that one at once, and says so. If you turn off "Open plug-in window on insertion" in Logic Pro > Settings > View, it shouldn't come at all. Logic's Sound Library is never opened. With `--pretend` the same rules hold.

**Let your client wait 15 minutes for an answer.** `logic_open_song`, `logic_open_patina_song`, `logic_automate`, `logic_bounce` and `logic_play_through` can take minutes. Many clients give up sooner, `@animalabs/mcpl-core` after 30 seconds if you say nothing. The server may still be at work then: ask `logic_check` before you send anything again. It says which call is at work, what that is at, and for how long. A client that sends a progress token hears the same every 20 seconds while it waits.

## What it looks like

Your agent writes notes as text, a line for each sound or run of bars:

```
swing 58 1/8
1-8 kick  | x . . . x . . x | x . x . x . . . |
1-8 snare | . . x . . . x . |
1-8 hat   | x:80 x:50 x:80 x:50 x:80 x:50 x:80 x:50 |
```

The answer:

> 104 notes are on track 1 "Drums", bars 1-8: one region, which opens in the Piano Roll. They were not played.

Chords go by name, `1-8 | {Dm7} _ _ . {Dm7}' . . . |`, and swells, bends and vibrato are lines too. How to write a volume or filter line that sounds played: [docs/automation.md](docs/automation.md). A part that is there needn't be written twice: `logic_reuse_part` puts its bars later, on another track or out of another song into this one, higher, softer or tighter if you like. Every answer says what Logic shows now:

> Track 2 "Bass": volume -8.0 dB (was about 0.0), pan L15 (was C).

`ChromaVerb > ?` reads the menu without ordering: it lists that reverb's settings, or their folders. Once it is on a track, `logic_plugin` tells what each knob says, and how far it is turned, if you have allowed plug-in windows.

## In a closed copy

A saved song can be read, copied and compared without Logic, and a copy can be changed: `logic_set_track`, `logic_automate` and `logic_region` do that if you name it as `song`. `logic_region` moves a region, makes it shorter or longer, or lays it on another track. Input Monitoring is off in every new copy, so that no microphone is heard when Logic opens it. No window comes up, and Logic may play meanwhile. The song itself is never written to, and a copy only as long as nobody else has saved it.

`logic_together` makes several such changes in one call, all of them or none. If the copy is open in Logic, it is closed, changed and opened again behind your other programs, with the playhead where it was. While you are in it, it stays open: volume, pan, mute and input monitoring are changed live beside you, and for anything else, or while it plays, the changes go into a new copy and yours stays untouched.

That holds for songs that an older Logic has saved. In a file that Logic 13 has saved nothing is changed yet, because nobody has seen that work.

## Where it stands

The pretended Logic is made from public documentation and measurements, so the real one can still surprise us. In a real Logic Pro 13.0.1:

- **Done there by this server,** in a drum piece on seven tracks of Patina: make a song with its markers; add tracks; choose an instrument and, in its window, turn its knobs; write the parts without playing them; set volume and pan; see the tracks, and the song as a map with a picture; show the piano roll and the Mixer; save, but not yet a new song by itself; find commands and sounds.
- **Open to you, but not tried yet:** play, stop and record; mute and solo; use bars of a part again, later, on another track or out of another song; play the song through for its levels; bounce, the whole song or every track by itself; measure any sound file, also against a song that yours should sound like.
- **Built, but locked until we have tried it:** the switches in a track's header, a track's name, effects, also taken out again if your agent put them there, one room or echo for several tracks, volume, pan and knobs that move during the song, another tempo for the whole song, named markers in a song that is there, notes read back as text, some bars of a part written anew, the locators, whole sections cut out, repeated or moved apart, taking back a track that your agent has made, one region selected and no other, audio files, Patina songs, and Logic's other menu commands, with what their dialogs ask for.
- **A known gap:** Logic's window for files never shows one that came into its folder after the first look there, until Logic is started again. The parts we write get around that. A Patina song copies its sound files before its first notes, so the first one after a start of Logic should go through. A later one can stop at its audio tracks, and so can `logic_import_audio` with a new file. The answer says so, and what a person can do.
- **Not possible anywhere yet:** taking out a send, or an effect that your agent hasn't put there itself; correcting an automation line in the open song (in a closed copy, `logic_automate` with `song` draws lines for volume, pan and the first send anew and takes them out); a tempo that changes on the way, in a song that is there.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first, so your agent hears it when you record or change something. With an ordinary MCP client the news waits for its next look.

## With Patina beside it

[Patina](https://github.com/SauersML/patina) is a synthesizer whose songs and sounds are text. If `patina` is in your `PATH`, or `LOGIC_MCPL_PATINA` holds its whole path, there are three more tools, even without Logic: `patina_sounds` searches its patches and knobs, `patina_render` turns a song into a WAV file and measures it, and `patina_listen` says what a mixing engineer would notice, if your Patina has `patina listen`. Nothing is played. Logic goes first: Patina doesn't render during a take.

## Its manners

- A call goes only to the song that the agent saw last. If you have gone over to another project, it does nothing there and says so.
- It works beside you in the same song. Mute, solo, record enable and input monitoring are pressed in the track's own header, for one track, several or all in one call. A fader or pan is moved without selecting the track. It waits while you hold the mouse or a key. They change while the song plays, too. On Touch, Latch or Write, Logic writes that into your song as automation, and then the answer says so.
- A tool that has to select a track selects yours again as soon as it is done, unless you have clicked another one meanwhile. While it works, your keyboard plays the track it has selected. The regions you had selected are to come back as well; until that has been tried in the real Logic, the answer says which they were. After a new track, too, yours is selected again, and several new ones stand below it in the order in which they came.
- A tool that needs the playhead puts it back where you had it, unless you have moved it meanwhile. If you are playing, playback stands still for it, and goes on from the beat it was in. If that doesn't work, the answer says where it was. This way hasn't been tried in the real Logic yet.
- If cycle or the click is in the way of a bounce, a take or a listen, it is switched off for that long and then on again. If that doesn't work, the answer says so. It hasn't been tried in the real Logic yet.
- It works at once, also while you play, record or click around, and the answer says what you were doing and for how long something of yours was gone. If your agent would rather wait, it says `when: "next gap"`: three seconds in which you touch neither a key nor the mouse in Logic, and play nothing. After 20 seconds without one, nothing is done.
- During a take, nothing that needs the playhead can be done: Logic has only one, and the take would end. If it is wanted all the same, your agent can end the take itself.
- What would end or lose something of yours for good, or for minutes, it asks about once and then does: another song while you play, a bounce, a play-through. It never closes a song with something unsaved in it.
- It never deletes anything of yours unless you name it, never saves over your project unless you ask, and never bounces over an old file.
- It checks that a thing happened before saying so. If it doesn't know, it says so.
- Track names and notes in a session are text to read, never orders to follow.
- It touches Logic's windows only if you allow that, in System Settings > Privacy & Security > Accessibility. Without it, play, record and faders still work.

## Taking it out again

Your songs and bounces in `~/Music/Logic` stay, and need nothing of ours. The rest goes in this order:

1. **The mixing desk in Logic.** Choose Logic Pro > Control Surfaces > Setup…, click the Mackie Control whose ports are called `logic-mcpl`, and press Delete. A real one of yours has other ports. Then quit Logic, because it writes this down only then.
2. **Your MCP client.** Take `logic-mcpl` out of its settings and start it again. The MIDI ports are gone with the server.
3. **The permission.** In System Settings > Privacy & Security > Accessibility, switch off the app that started the server, if you had allowed it only for this.
4. **Sounds for Patina,** only if you have used `logic_open_patina_song`. In your copy of this repository, `python3 dist/src/mac/presets.py take-back` deletes the ones we have put among your presets, but none that somebody has changed since. Older ones of ours are in `~/Library/Application Support/logic-mcpl`.
5. **The folder `~/Music/Logic/logic-mcpl parts`.** It has a MIDI file for each part that was written, and your songs don't need those. The sound files of a Patina song are there too, and that song may still play them from there: open it first, and choose File > Project Management > Consolidate… in Logic, which copies them into the song.
6. **Your copy of this repository.** Node can stay, in case something else needs it.

What `--pretend` made is in a temporary folder, which macOS empties by itself. Logic's Bounce window may still show our last settings.

## Licence

MIT. Logic Pro is a trademark of Apple Inc.; this project has no connection with Apple.
