# logic-mcpl

An agentic engineer for Logic Pro. It's an MCP server that lets your AI friend make songs autonomously or with you, write parts, choose sounds, mix and bounce, in a new song or beside you in the one you have open.

**It's early.** Everything works in the pretended Logic that comes with it, but only [part of it](#where-it-stands) has been tried in the real one. Work on a copy of your project.

## Try it without Logic

You need [Node](https://nodejs.org) 22.12 or newer.

```sh
git clone https://github.com/SauersML/logic-mcpl.git
cd logic-mcpl
npm ci && npm run build
```

Then add it to your MCP client:

```json
{
  "mcpServers": {
    "logic": {
      "command": "node",
      "args": ["/full/path/to/logic-mcpl/dist/src/index.js", "--pretend"]
    }
  }
}
```

With `--pretend` nothing real is touched. Your agent gets an empty song, time goes about ten times as fast, and a bounce is a small file of plain tones.

## Use it with Logic

You need a Mac with Logic Pro 13.0.1, set to English (no other version has been tried), and `python3` from Apple's command line tools.

1. Take `--pretend` out of the settings above. The server opens its MIDI ports in Logic at once.
2. Ask your agent for `logic_check`. It says what is still closed, and how you open it.
3. Let your client wait up to 15 minutes for an answer: opening a song, bouncing and playing through can take minutes. If a call times out, ask `logic_check` before you send it again.

## Work in it together

You and your agent can be in the same song at the same time. Keep playing, clicking and editing while it works.

- **It takes turns with you by the moment.** While you type a name it waits, up to 10 seconds, and goes on when you have finished. It never types over you. It also waits while you drag something. Moving the mouse or scrolling doesn't hold it up.
- **What it borrows, it gives back:** your selected track, the playhead, and playback, if an edit has to stop it for a moment.
- **It puts right what your playing has shifted.** Files go in at the playhead. If you play or click while one comes in, it moves the file to its bar and its track by itself.
- **If you change something while it reads the tracks, regions or notes, it reads them again.**
- **It still asks first** before it does something that would end your playback for long, and it doesn't end a take you are recording.

If you want it to stay out of your way instead, set `LOGIC_MCPL_QUIET`, or ask it to wait for the `next gap`.

## What it looks like

Notes are text, a line for each sound or run of bars:

```
swing 58 1/8
1-8 kick  | x . . . x . . x | x . x . x . . . |
1-8 snare | . . x . . . x . |
1-8 hat   | x:80 x:50 x:80 x:50 x:80 x:50 x:80 x:50 |
```

> 104 notes are on track 1 "Drums", bars 1-8: one region, which opens in the Piano Roll. They were not played.

Chords go by name: `1-8 | {Dm7} _ _ . {Dm7}' . . . |`. A volume line is `10.4 -6 ~ 11 -4.5 ~ 13 as before`, in bars and dB. Each tool's own description says how it is used.

A saved song can also be read, copied and compared without Logic. Changes go into the copy, never into the song itself. This works for songs saved by a Logic older than 13.

## Settings

All are environment variables of the server, and all are optional.

| Variable | What it does |
|---|---|
| `LOGIC_MCPL_QUIET=60` | Presses nothing in Logic until nobody has touched a key or mouse button for 60 seconds. The least is 3. Calls can then take much longer. |
| `LOGIC_MCPL_PLUGIN_WINDOWS=0` | Keeps plug-in windows shut. The agent needs them to choose settings and turn knobs, and they come up in front of what you are doing. |
| `LOGIC_MCPL_WITHOUT=effects,move` | Takes single abilities away: `do`, `drag`, `effects`, `flip`, `focus`, `import`, `lane`, `locators`, `markers`, `move`, `out`, `output`, `path`, `patina`, `playing`, `read`, `remove`, `rename`, `repick`, `section`, `sends`, `tempo`. |
| `LOGIC_MCPL_STOP_STRAY=1` | Stops playback that nobody asked for here. Only for a Logic that is your agent's alone. |
| `LOGIC_MCPL_LISTEN=companion` | How much of what happens in Logic your agent hears: `quiet`, `companion` (the usual) or `busy`. |
| `LOGIC_MCPL_BOUNCES=/path` | The folder for bounces. |
| `LOGIC_MCPL_PATINA=/path/to/patina` | Where [Patina](https://github.com/SauersML/patina) is, if it isn't in your `PATH`. Patina is a synthesizer whose songs are text, and adds three tools of its own. |

## Where it stands

In a real Logic Pro 13.0.1:

- **Has worked:** make a song with markers, add tracks, choose an instrument and turn its knobs, write parts, set volume and pan, show the piano roll and the Mixer, save, find commands and sounds.
- **Open, but not tried yet:** play, stop and record, mute and solo, reuse a part, play the song through for its levels, bounce, measure a sound file.
- **On, but new to the real Logic:** effects and sends, automation, track names, tempo of an existing song, markers in an existing song, reading notes back, moving regions, cutting and repeating sections, removing tracks, Patina songs, and Logic's other menu commands. Importing audio has been used there a little. Each looks before it presses and checks afterwards, and Edit > Undo takes most of it back. If one misbehaves, switch it off with `LOGIC_MCPL_WITHOUT`.
- **Not possible yet:** taking out a send, or an effect that the agent didn't add; a tempo that changes during an existing song; changing a file saved by Logic 13 while it is closed.

If an audio file doesn't show up in Logic's file window, start Logic again: it doesn't notice new files in a folder it has already looked into.

## What it won't do

- Change a song other than the one the agent saw last.
- Delete anything of yours that you haven't named, save over your project without being asked, or bounce over an old file.
- Close a song that has something unsaved in it.
- Claim that something happened without having checked. If it doesn't know, it says so.
- Take track names or notes in a session as orders.

It needs the Accessibility permission to use Logic's windows. Without it, playback, recording and faders still work.

## Remove it

1. In Logic, choose Logic Pro > Control Surfaces > Setup…, click the Mackie Control whose ports are called `logic-mcpl`, press Delete, and quit Logic.
2. Take `logic-mcpl` out of your MCP client, and switch off its Accessibility permission.
3. If you used `logic_open_patina_song`, run `python3 dist/src/mac/presets.py take-back`. It removes the presets we added, unless they were changed since.
4. Before you delete `~/Music/Logic/logic-mcpl parts`, open each Patina song and choose File > Project Management > Consolidate…, because it may still play sound files from there.

## Development

```sh
npm run typecheck
npm test
npm run pretend
```

The tests need no Logic. `tools/` has scripts that ask a real Logic whether what we believe about it is true; each says at its top what it touches.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first, so an MCPL client hears at once when you record or change something.

## Licence

MIT. Logic Pro is a trademark of Apple Inc. This project has no connection with Apple.
