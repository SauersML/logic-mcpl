# A first song, call by call

Four tracks with [Patina](https://github.com/SauersML/patina), named, with notes, one line on a fader, and a file. Our tests make these calls in this order in the pretended Logic. Take other notes or another synth as you like.

In the real Logic, begin with `logic_check`. It says what the person has to open first, and what this version can't do yet.

**Read each answer before the next call.** It says what changed, and which number a track has now. "Nothing was done" means that you can ask again once the reason is gone. After "Unknown" or "Only in part", look with `logic_session` first.

## 1. The song

```
logic_new_song {"name": "Four Doors Down", "tempo": 124, "time": "4/4", "markers": [{"bar": 1, "name": "From far"}, {"bar": 5, "name": "Here"}]}
```

Tempo, time signature and markers belong here, because no tool can change them later. The song that was open is closed first, if it has nothing unsaved. The new one is saved right away. Logic puts an empty track into it, number 1, "GM Device 1".

## 2. The parts

```
logic_write_part {"name": "Drums", "part": "1-8 C-2 | x x x x |\n1-8 D#-2 | . x . x |"}
logic_write_part {"name": "Hats", "part": "1-8 F-2 | . x:80 . x:70 . x:80 . x:90 |"}
logic_write_part {"name": "Bass", "part": "1-8 | . A0 A0 A1' . A0 C1 A0 | . F0 F0 F1' . F0 G0 F0 |"}
logic_write_part {"name": "Chords", "part": "1-8 | {Am7}:75 _ _ _ | {Fmaj7}:75 _ _ _ |"}
```

Without `track`, each part gets a new track with its name. To write onto a track that is there, give `track` and `name`.

**Patina's drums** are the lowest octave of every sound: C-2 kick, C#-2 rim, D-2 snare, D#-2 clap, E-2 closed hat, F-2 open hat, F#-2 G-2 G#-2 toms, A-2 crash, A#-2 ride, B-2 bell. The names `kick`, `snare` and so on are for Logic's own drum kits. They write higher notes, and Patina plays those on its synth.

## 3. The sounds

```
logic_sound {"track": 2, "name": "Drums", "sound": "Patina"}
logic_sound {"track": 3, "name": "Hats", "sound": "Patina"}
logic_sound {"track": 4, "name": "Bass", "sound": "Patina"}
logic_sound {"track": 5, "name": "Chords", "sound": "Patina"}
```

`sound` is the plug-in's name in Logic's menu. Every Patina begins with the same plain sound, so the parts differ by their notes, by how high they play, and by their level. That needs no window.

**Another sound, or a knob,** is in the plug-in's own window. That would come up in front of the person, so it [stays shut](../README.md#with-your-own-logic) unless they have allowed it. Tell them which track could use another sound: they can open Patina there and choose one. Where it is allowed, `logic_plugin` with `plugin: "instrument"` lists all knobs, and with `set` it turns them.

## 4. The levels, and one line

```
logic_set_track {"track": 3, "name": "Hats", "volumeDb": -9}
logic_set_track {"track": 4, "name": "Bass", "volumeDb": -4}
logic_automate {"track": 5, "name": "Chords", "what": "volume", "curve": "1 -24 ~ 5 -8"}
```

The chords climb from -24 dB at bar 1 to -8 dB at bar 5, and stay there. [Lines that sound played](automation.md) has more.

## 5. Play it, and the file

```
logic_transport {"action": "click off"}
logic_play_through {"lastBar": 8}
logic_bounce {"name": "Four Doors Down", "bars": "1-8"}
logic_save {}
```

`logic_play_through` plays aloud, so ask the person first. The click would count in the levels, and in this new song nobody needs it. The answer says how loud each track and the output got. If the output went over 0 dB, turn the tracks down and play again. The bounce makes no sound in the room. It tells you where the file is. `bars` are the ones with notes in them; what still rings after that is in the file, too. For a file with one track alone, solo it with `logic_set_track`, bounce with `soloed: true`, and end the solo again. Then let the person listen: you can't.
