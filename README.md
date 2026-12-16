# logic-mcpl

An assistant engineer for Logic Pro.

`logic-mcpl` lets an AI agent sit in on your session. It can see the tracks and the mixer, notice when you hit record or finish a bounce, and lend a hand: play and stop, add a track, write a part, set levels and pans, turn a plug-in's knobs by name, bounce a mix. It speaks in bars, beats, note names and dB, and it tells you what really changed.

It is an [MCPL](https://github.com/anima-research/mcpl) server: MCP, plus a way for the server to speak first. With an ordinary MCP client all the tools still work; you only miss the tap on the shoulder.

## Where it stands

**Early. Try it on a copy of a project.** On one Mac with Logic Pro 13.0.1 it has connected and read where the playhead stands. It hasn't pressed a button in a real Logic yet. Everything else is tested only against a simulated Logic, made from public documentation and other people's measurements.

What it offers today: looking at the session, play, stop and record, listening for what happens, adding a track, writing a part by playing it in live, and setting volume, pan, mute and solo in songs with up to eight tracks. It also finds Logic's commands and sounds by what they do or how they sound, and says which ways into Logic are open when something doesn't work. Choosing sounds, plug-ins and bouncing are on their way.

## Moving in

You need a Mac with Logic Pro, set to English, and an app that can use MCP servers. These steps use the Claude app. You'll use Terminal once: it's an app that comes with every Mac, where you type a line and press Return. Nothing here needs your password in Terminal.

1. **Get Node.** Download the installer marked LTS from [nodejs.org](https://nodejs.org) and open it. It runs `logic-mcpl`.
2. **Get this project.** On its GitHub page choose Code > Download ZIP and open the file. Drag the folder `logic-mcpl-main` into your home folder, the one with the little house in Finder. In Downloads, Documents or on the Desktop, macOS may keep other apps away from it.
3. **Build it.** Open Terminal, paste these lines one at a time, and wait until each has finished:

   ```sh
   python3 --version
   cd ~/logic-mcpl-main
   npm ci
   npm run build
   ```

   If the first line makes macOS offer you the "command line developer tools", choose Install and wait for it to finish. They contain Python, which holds the MIDI ports.
4. **Introduce it to the Claude app.** This line puts the settings it needs on your clipboard:

   ```sh
   node -p 'JSON.stringify({ mcpServers: { "logic-mcpl": { command: process.execPath, args: [process.cwd() + "/dist/src/index.js"] } } }, null, 2)' | pbcopy
   ```

   In the Claude app choose Settings > Developer > Edit Config, open the file it shows you in TextEdit, paste, and save. If there's already something in the file, don't paste over it: ask Claude to join the two for you. Then quit the Claude app and open it again.
5. **Introduce it to Logic.** Logic will take it for a Mackie Control, a mixing desk with real faders. Leave the Claude app open, because the ports exist only while `logic-mcpl` runs.
   - In Logic choose Logic Pro > Control Surfaces > Setup…, and in that window New > Install….
   - Select Mackie Control in the list and click Add, once.
   - On the left, set both Output Port and Input Port to `logic-mcpl`. The port `logic-mcpl keys` is its keyboard; leave that one alone here.
   - Quit Logic and open it again. Logic writes this setting down when it quits.

   If there is no Control Surfaces menu, turn on Settings > Advanced > Enable Complete Features first.
6. **Say hello.** Ask Claude: "What do you see in Logic?"

## What it asks of your Mac

**Accessibility,** if you want it to use Logic's menus and windows: the full list of tracks, or a new track. macOS doesn't ask you by itself. Open System Settings > Privacy & Security > Accessibility, add the app that starts `logic-mcpl` (here the Claude app), and open that app again.

Think about it for a moment: macOS gives this to the whole app and for all your programs, not only for Logic. `logic-mcpl` itself looks at nothing but Logic. Without it, play, stop and everything else on the mixing desk still works, and it tells you what it can't see.

**Nothing else.** MIDI ports need no permission. `logic-mcpl` opens no network connection and writes no files of its own. But whatever it tells your agent, such as track names, goes wherever your agent's words go: with the Claude app, to Anthropic.

## Moving out again

Any order will do, and your projects aren't touched.

1. **Logic:** Logic Pro > Control Surfaces > Setup…, click the picture of the Mackie Control once, and press Delete. If you own a real Mackie Control too, look for the one whose port is `logic-mcpl`. Then quit Logic, so that it writes that down.
2. **The Claude app:** Settings > Developer > Edit Config, take the `logic-mcpl` part out again, and restart the app.
3. **The permission:** System Settings > Privacy & Security > Accessibility, and switch the app off if you turned it on only for this.
4. **The files:** move `logic-mcpl-main` to the Trash. Node stays, in case something else uses it.

Logic may remember the names of the ports. That does nothing.

## Its manners

- It never deletes, and never saves over your project unless you ask for that.
- It checks that a thing happened before saying so. If it doesn't know, it says so.
- Track names and notes in a session are text to read, never orders to follow.
- macOS will ask you before it may touch Logic's windows. That is your choice, and it says what works without it.

## Thanks

To [MongLong0214/logic-pro-mcp](https://github.com/MongLong0214/logic-pro-mcp), an MCP server for Logic that measures before it believes, and publishes what it measured. Much of what our simulated Logic knows about the real one, we learned there first.

## Licence

MIT. Logic Pro is a trademark of Apple Inc.; this project has no connection with Apple.
