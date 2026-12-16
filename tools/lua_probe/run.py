#!/usr/bin/env python3
"""Does Logic run a device script of ours on a virtual MIDI port, and what does it tell the script?

    python3 tools/lua_probe/run.py listen      puts the script in, listens while you start Logic, takes it out again
    python3 tools/lua_probe/run.py remove      takes the script out, in case `listen` was killed, and looks for our name
                                               in Logic's settings. Use it once more after quitting Logic
    python3 tools/lua_probe/run.py self-test   the parts that need no Mac

What `listen` changes
    It adds one file, and the folders around it if they are missing:
        ~/Music/Audio Music Apps/MIDI Device Profiles/logic-mcpl/logic-mcpl Probe.device/config.lua
    It refuses if something of that name is there already, or if Logic is running. It takes the file and the folders
    it made out again when it ends, also after an error or Ctrl-C. A folder something else has moved into stays.

What stays, and only you can take out
    Logic may remember the device in its own settings. To remove it: Logic Pro > Control Surfaces > Setup, select
    "logic-mcpl Probe", delete it. This script only ever reads Logic's settings.

It starts nothing, presses nothing and sends Logic one kind of message: its name, when Logic asks for it. The report
and the log hold the names of tracks and plug-ins in whatever project you open meanwhile, so please use an empty one.
"""
import argparse, json, re, signal, sys, tempfile, time
from pathlib import Path

NAME = "logic-mcpl Probe"  # as in config.lua
TRACK = "Deluxe Classic Piano"  # what the person calls the first track, so that we know what should arrive
SCRIPT = Path(__file__).with_name("config.lua")
ASKED = re.compile(rb"\xf0\x7e.\x06\x01\xf7", re.S)
OUR_NAME = bytes.fromhex("f07e7f06027d4c4d010000000001f7")  # device_inquiry in config.lua
REPORT = b"\xf0\x7d\x4c\x4d"


def place(home):
    return home / "Music/Audio Music Apps/MIDI Device Profiles/logic-mcpl" / f"{NAME}.device/config.lua"


def put_in(home, made):
    """Writes the script. Each folder it has to make is added to `made` at once, so that a failure can be undone."""
    file = place(home)
    for folder in reversed(file.parents):
        if not folder.exists():
            folder.mkdir()
            made.append(folder)
    with file.open("xb") as out:
        out.write(SCRIPT.read_bytes())


def take_out(home, made=()):
    """Removes our file, if it is ours, and the folders that are empty then. Returns what it left behind."""
    file = place(home)
    if file.exists():
        if not SCRIPT.read_bytes().startswith(file.read_bytes()):  # a shorter one was cut off while writing
            return [f"{file} is not the file we wrote"]
        file.unlink()
    left = []
    for folder in dict.fromkeys([file.parent, file.parent.parent, *reversed(made)]):
        if folder.exists():
            try:
                folder.rmdir()
            except OSError:
                left.append(f"{folder} is not empty")
    return left


def words(message):
    """A report of the script as its parts: ["label", "Strip 1 volume", "3-Käse", "64", "0"]."""
    unescape = lambda part: re.sub(rb"\\x([0-9A-F]{2})", lambda m: bytes([int(m[1], 16)]), part).decode("utf-8", "replace")
    return [unescape(part) for part in message[len(REPORT):-1].split(b"|")]


def shortened(text, name):
    """Could `text` be `name` with letters left out, as DelCls is for Deluxe Classic?"""
    rest = iter(name)
    return text not in ("", name) and all(letter in rest for letter in text)


def summary(reports):
    """Lines of (mark, claim, seen) from everything the script reported. YES only for what can't be read another way."""
    hello = [r for r in reports if r[0] == "hello"]
    last = {(r[0], r[1]): r[2:] for r in reports if len(r) > 2 and r[0] != "hello"}
    yield ("YES" if hello else "NO", "Logic runs our script on a virtual port", " ".join(hello[0][1:]) if hello else "")
    if hello:
        # Every label ever sent, not just the last. Only the controls whose label is the bare name (@tn): "1-DelCls" is long too.
        labels = [(r[1], r[2]) for r in reports if len(r) > 2 and "label" in r[0]]
        names = list(dict.fromkeys(text for control, text in labels if re.fullmatch(r"Strip \d (pan|mute)", control)))
        yield ("YES" if TRACK in names else "NO" if any(shortened(text, TRACK) for text in names) else "?",
               f"it is told a track's full name, {TRACK}", " | ".join(names) or "no name came")
        # A label that is only our own name for the control, or an unfilled "@tp", says nothing about the instrument.
        knobs = {control: text for control, text in labels
                 if control.startswith("Instrument parameter ") and text not in ("", control) and "@" not in text}
        different = list(dict.fromkeys(knobs.values()))
        yield ("YES" if len(different) > 1 else "?", "it is told the names of an instrument's parameters",
               f"{len(knobs)} of 128, {len(different)} different" + "".join(f" | {text}" for text in different[:5]))
    for (kind, name), seen in last.items():
        yield ("SEEN", f"{kind}, {name}", " | ".join(seen))


def settings_file(home):
    return home / "Library/Preferences/com.apple.logic.pro.cs"


def remembered(home):
    """(mark, claim, seen): is our name in Logic's settings? They are only read."""
    file, claim = settings_file(home), f'Logic\'s control surface settings hold the name "{NAME}"'
    if not file.exists():
        return "NO", claim, "there is no such file"
    data = file.read_bytes()
    if any(NAME.encode(code) in data for code in ("utf-8", "utf-16-le", "utf-16-be")):
        return "YES", claim, "delete it in Control Surfaces > Setup"
    return "?", claim, "not found, but it may be written in a way we can't read"


def listen(seconds):
    sys.path.insert(0, str(SCRIPT.parents[1]))
    import check_logic as check
    home, reports = Path.home(), []
    log = Path(tempfile.mkdtemp(prefix="logic-mcpl-")) / "lua-probe.jsonl"
    settings = settings_file(home)
    changed = lambda: settings.stat().st_mtime if settings.exists() else None

    if check.find_logic()[0]:
        sys.exit("Logic is running. Please close your project, quit Logic yourself, and start this again.")
    if place(home).parents[1].exists():
        sys.exit(f"Stopping, nothing changed: {place(home).parents[1]} is there already. `remove` takes it out if it is ours.")
    check.PORT, check.PORT_IDS = NAME, (0x4C4D5042, 0x4C4D5043)
    start, before = time.time(), changed()
    with log.open("w") as file:
        def note(way, message):
            file.write(json.dumps([round(time.time() - start, 4), way, message.hex(" ")]) + "\n")

        def heard(message):
            note("logic", message)
            if ASKED.fullmatch(message):
                note("us", OUR_NAME)
                ports.send(OUR_NAME)
            elif message.startswith(REPORT):
                reports.append(words(message))

        ports, made, opened = check.Ports(check.Mac(), heard), [], False
        if ports.named(NAME):
            sys.exit("Stopping, nothing changed: another program has our MIDI ports open.")
        for name in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(name, lambda *_: sys.exit("Told to stop."))
        try:
            put_in(home, made)
            ports.open()
            opened = True
            print(f"""The script is in. Now, please, by hand:
  1. Start Logic with a new empty project and one software instrument track. Open no project of your own.
  2. Rename that first track to exactly: {TRACK}
  3. Leave it selected and wait a little.
Listening for {seconds} s; Ctrl-C ends it sooner.""", flush=True)
            time.sleep(seconds)
        except KeyboardInterrupt:
            pass
        finally:
            left, ours = take_out(home, made), place(home).parents[1].exists()
            check.say("NO" if ours else "YES", "our script and its own two folders are gone again", "; ".join(left) if ours else "")
            if left and not ours:
                check.say("SEEN", "folders we made that stay, because something else is in them now", "; ".join(left))
            if opened:
                ports.close()
    for line in summary(reports):
        check.say(*line)
    check.say("SEEN", "Logic's control surface settings", "not written so far; Logic may still do it when it quits"
              if changed() == before else "written meanwhile")
    print(f"""
Every byte is in {log}

To leave Logic as it was, please, in this order:
  1. Close the empty project without saving.
  2. Open Logic Pro > Control Surfaces > Setup. If "{NAME}" is there, select it and delete it.
  3. Quit Logic.
  4. Run `python3 tools/lua_probe/run.py remove`. It looks whether our name is still in Logic's settings.""")


def self_test():
    with tempfile.TemporaryDirectory() as folder:
        home, made = Path(folder), []
        put_in(home, made)
        assert place(home).read_bytes() == SCRIPT.read_bytes()
        try:
            put_in(home, [])
            raise AssertionError("wrote over a file that was there")
        except FileExistsError:
            pass
        assert take_out(home, made) == [] and list(home.iterdir()) == []

        made = []
        put_in(home, made)
        neighbour = place(home).parents[2] / "Somebody Else"
        neighbour.mkdir()
        assert len(take_out(home, made)) == 3 and neighbour.exists() and not place(home).parents[1].exists()

        made = []
        put_in(home, made)
        place(home).write_text("-- somebody's own work")
        assert take_out(home, made) and place(home).exists(), "removed a file that was not ours"
        place(home).write_bytes(SCRIPT.read_bytes()[:100])  # the disk was full halfway
        take_out(home, made)
        assert not place(home).exists() and neighbour.exists()

    lua = SCRIPT.read_text()
    assert f"NAME = '{NAME}'" in lua
    assert "device_inquiry = { " + ", ".join(f"0x{byte:02X}" for byte in OUR_NAME) + " }" in lua
    assert ASKED.fullmatch(bytes.fromhex("f07e7f0601f7"))
    report = words(REPORT + rb"label|Strip 1 volume|3-K\xC3\xA4se \x7C Gesang|64|0" + b"\xf7")
    assert report == ["label", "Strip 1 volume", "3-Käse | Gesang", "64", "0"]

    def marks(*reports):
        return "".join(line[0][0] for line in list(summary([["hello", "Logic Pro", "true"], *reports]))[1:3])
    assert [line[0] for line in summary([])] == ["NO"]
    assert marks() == "??"
    assert marks(["label", "Strip 1 volume", "1-DelCls"], ["text", "Selected automation", "Off: Read"]) == "??"
    assert marks(["label", "Strip 1 volume", f"1-{TRACK}"]) == "??"  # the bare name should have come too
    assert marks(["label", "Strip 1 pan", "DelCls"]) == "N?" and marks(["label", "Strip 1 pan", "Deluxe Classic P"]) == "N?"
    assert marks(["label", "Strip 1 pan", "Inst 1"]) == "??"  # not renamed: nothing learned
    assert marks(["label", "Strip 1 pan", "Inst 1"], ["long label", "Strip 1 mute", TRACK], ["label", "Strip 1 mute", ""]) == "Y?"
    knob = "Instrument parameter "
    assert marks(["label", knob + "0", knob + "0"], ["label", knob + "1", knob + "1"], ["label", knob + "2", "@tp"]) == "??"
    assert marks(["label", knob + "0", "-"], ["label", knob + "1", "-"]) == "??"
    assert marks(["label", knob + "0", "Cutoff"], ["label", knob + "1", "Resonance"]) == "?Y"

    with tempfile.TemporaryDirectory() as folder:
        file = settings_file(Path(folder))
        file.parent.mkdir(parents=True)
        assert remembered(Path(folder))[0] == "NO"
        for data, mark in ((b"bplist00", "?"), (b"\0" + NAME.encode() + b"\0", "YES"), (b"\0" + NAME.encode("utf-16-be"), "YES")):
            file.write_bytes(data)
            assert remembered(Path(folder))[0] == mark and file.read_bytes() == data
    print("lua probe self-test passed")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("step", choices=["listen", "remove", "self-test"])
    options.add_argument("--seconds", type=int, default=300, help="how long `listen` listens")
    chosen = options.parse_args()
    if chosen.step == "self-test":
        self_test()
    elif chosen.step == "remove":
        print("\n".join(take_out(Path.home())) or "Our script is gone, or was never there.")
        mark, claim, seen = remembered(Path.home())
        print(f"{mark:4} {claim}: {seen}\nIf Logic is still running, look again after quitting: it may write its settings then.")
    else:
        listen(chosen.seconds)
