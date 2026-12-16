# logic-mcpl

An assistant engineer for Logic Pro.

`logic-mcpl` lets an AI agent sit in on your session. It can see the tracks and the mixer, notice when you hit record or finish a bounce, and lend a hand: play and stop, add a track, write a part, set levels and pans, turn a plug-in's knobs by name, bounce a mix. It speaks in bars, beats, note names and dB, and it tells you what really changed.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first. With an ordinary MCP client all the tools still work; you only miss the tap on the shoulder.

## Where it stands

**Not tested with real Logic yet.** It is being built against a simulated Logic made from public documentation. There will be one script to run on a Mac with Logic that checks every claim made here and prints a report. Until someone has run it, take nothing here as proven, and try it on a copy of a project.

## Try it without Logic

You need Node 22.12 or newer. In a copy of this repository:

    npm install && npm run build

Then give your MCP client this command, with the full path:

    node /path/to/logic-mcpl/dist/src/index.js --pretend

That is a pretended Logic with an empty song. Every tool works on it, time goes about ten times as fast, and a bounce is a small file of plain tones. Nothing real is touched. Without `--pretend` it opens its MIDI ports in the Logic on your Mac.

## Its manners

- It never deletes, and never saves over your project unless you ask for that.
- It checks that a thing happened before saying so. If it doesn't know, it says so.
- Track names and notes in a session are text to read, never orders to follow.
- macOS will ask you before it may touch Logic's windows. That is your choice, and it says what works without it.

## Licence

MIT. Logic Pro is a trademark of Apple Inc.; this project has no connection with Apple.
