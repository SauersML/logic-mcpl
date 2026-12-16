# Lines that sound played

For agents that use `logic_automate`. How a line is written stands in the tool's own description. This page is about what to write.

In the real Logic this tool is built, but [still locked](../README.md#where-it-stands), so for now this works in the pretended one.

The three examples are drawn in the pretended Logic each time our tests run. Nobody has listened to them yet, so take their numbers as a place to start.

## Before you write

- **Look where it stands.** A value is a place, not a change: `-6` puts the fader at -6 dB, wherever it was. `logic_session` tells you the fader, in the words that your line needs too. `logic_plugin` does the same for a knob, where the person has allowed plug-in windows.
- **Plan the whole line.** Several stretches fit into one call, each on a line of its own. Bars where something moves already are refused, unless this tool has drawn that itself.
- **To correct your own line, write those bars anew.** The answer says how they were before, in words that you can draw again. Each old corner gets a new point, so a line with many corners takes long to correct, too. It only works while the server that has drawn it still runs, and as long as nobody has changed the line. If a person has put a point between the places where the tool looked, it is still there: the answer names those places.
- **Use few corners.** Each takes about four seconds to draw. To stay on a level, write a slope between two equal values.
- **Jump only where something new begins:** on the first beat of a section, or in silence. A comma jumps. Everywhere else let it glide with `~`, if only for a beat.
- **You can't hear it.** Tell the person what moves and in which bars, and ask how it sounds.

## A filter that opens over eight bars

Track "Lead" plays Retro Synth, and a new section begins at bar 17. A knob is read in the plug-in's own window, so this one only works where the person has [allowed that](../README.md#with-your-own-logic). Volume and pan need no window.

```json
{ "name": "Lead", "what": "Cutoff", "curve": "9 0.15 ~ 13 0.25 ~ 16 0.5 ~ 17 0.85" }
```

An even climb gives everything away too early. This one opens a little in the first four bars, more in the next three, and most in the last. It arrives on the first beat of bar 17 and stays open.

It begins with a jump down to 0.15. That's fine at bar 9 if a section begins there; if none does, begin with the value that the knob has. 0.15 is how Retro Synth writes its Cutoff. Another filter may say 900 Hz or 45 %.

## A ride for a voice

The fader of "Voice" stands at -6 dB. The phrase in bars 11 and 12 gets lost, and the one in bars 15 and 16 leads into the chorus.

```json
{ "name": "Voice", "what": "volume", "curve": "10.4 -6 ~ 11 -4.5 ~ 12.3 -4.5 ~ 13 as before\n14.4 -6 ~ 15 -5 ~ 16.3 -5 ~ 17 as before" }
```

Each phrase has its own line. The fader moves in the breath before the phrase, stands still while there are words, and comes back at the end. One to three dB are plenty: if somebody notices the ride, it's too much.

Which words get lost, and where the breaths are, only the person can tell you. If nearly every phrase needs help, try a compressor first, with `logic_effect`.

## A quick duck before a drop

The fader of "Pad" stands at -8 dB, and the drop comes at bar 17.

```json
{ "name": "Pad", "what": "volume", "curve": "16.3 -8 ~ 16.4 -20, 17 as before" }
```

The pad sinks during the third beat, leaves the fourth nearly empty, and is back at once on the one. The drop seems bigger because something was missing before it. One or two beats are enough.

Give each track that holds its notes the same shape, around its own level, and leave the drum fill or the voice that leads in. For a real hole, write `-inf` in place of -20. An effect on the track itself goes down with it. A room that the track is sent to rings on, and that often helps.
