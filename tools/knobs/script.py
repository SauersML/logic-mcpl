#!/usr/bin/env python3
"""Puts our script for the knobs, src/mac/knobs/config.lua, where Logic looks for scripts, and takes it out again.

    python3 tools/knobs/script.py in COPY      copies Logic's control surface settings to the new file COPY, then puts the script in
    python3 tools/knobs/script.py out COPY     takes the script out, and says how the settings differ from the copy
    python3 tools/knobs/script.py compare COPY only says that; also while Logic runs
    python3 tools/knobs/script.py self-test    needs no Mac

    --folder scripts    "MIDI Device Scripts" instead of "MIDI Device Profiles". Logic has both names in it.

What `in` changes: one file, and the folders around it if they are missing:
    ~/Music/Audio Music Apps/MIDI Device Profiles/logic-mcpl/Knobs.device/config.lua
`in` and `out` refuse while Logic runs. Nothing here ever writes to Logic's settings. `out` leaves a file alone that isn't ours, and folders that something else has moved into.

What stays, and only a person can take out: Logic remembers the device in its settings. Before `out`, in Logic:
Logic Pro > Control Surfaces > Setup, select "logic-mcpl Knobs", delete it, then quit Logic.
"""
import argparse, struct, sys, tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path[:0] = [str(ROOT / "src/mac"), str(ROOT / "tools")]
import helper

SCRIPT = ROOT / "src/mac/knobs/config.lua"
SETTINGS = "Library/Preferences/com.apple.logic.pro.cs"
FIRST_LINE = SCRIPT.read_bytes().split(b"\n")[0]


def places(home):
    return {name: home / folder / helper.KNOBS_SCRIPT for name, folder in zip(("profiles", "scripts"), helper.SCRIPT_FOLDERS)}


def put_in(home, folder, copy):
    """Copies the settings first, then writes the script. An older one of ours is replaced. Returns what was done."""
    for place in places(home).values():
        if place.exists() and not ours(place):
            raise SystemExit(f"Stopping, nothing changed: {place} is not ours.")
    done, settings, file = [], home / SETTINGS, places(home)[folder]
    if settings.exists():
        with copy.open("xb") as out:
            out.write(settings.read_bytes())
        done.append(f"copied {settings} to {copy}")
    else:
        done.append(f"there is no {settings} to copy")
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(SCRIPT.read_bytes())
    return [*done, f"wrote {file}"]


def ours(file):
    return file.read_bytes().split(b"\n")[0] == FIRST_LINE


def take_out(home):
    """Removes our file from both places, and the folders that are empty then."""
    done = []
    for file in places(home).values():
        if not file.exists():
            continue
        if not ours(file):
            done.append(f"left {file} alone, it is not ours")
            continue
        file.unlink()
        done.append(f"removed {file}")
        for folder in list(file.parents)[:3]:  # Knobs.device, logic-mcpl, and Logic's own folder, which Logic makes again if it wants it
            try:
                folder.rmdir()
            except OSError:
                break
            done.append(f"removed the empty folder {folder}")
    return done or ["our script was not there"]


def entries(data):
    """The settings as (kind, bytes), in the file's order: FADR for what a control does, DEV for the devices. None if it is written in another way."""
    if data[:4] != b"MROF" or len(data) < 12 or struct.unpack_from("<I", data, 4)[0] != len(data) - 8:
        return None
    found, at = [], 12
    while at < len(data):
        if at + 8 > len(data):
            return None
        length, = struct.unpack_from("<I", data, at + 4)
        found.append((data[at:at + 4][::-1].decode("latin-1").strip(), data[at + 8:at + 8 + length]))
        at += 8 + length
    return found if at == len(data) else None


def compare(before, after):
    """How the settings differ, in lines."""
    ours = [f'the name "{name}" is in the settings {after.count(name.encode())} times' for name in (helper.KNOBS[0], "Knobs")]
    if before == after:
        return ["the settings are the same as in the copy, byte for byte", *ours]
    old, new = entries(before), entries(after)
    if old is None or new is None:
        return [f"the settings differ from the copy ({len(before)} bytes then, {len(after)} now), in a form we can't read", *ours]
    added, gone = Counter(new) - Counter(old), Counter(old) - Counter(new)
    lines = []
    for kind in sorted({kind for kind, _ in (*added, *gone)}):
        count = lambda side: sum(n for (one, _), n in side.items() if one == kind)
        lines.append(f"{kind}: {count(added)} new or changed, {count(gone)} gone or as they were before the change")
    return [f"the settings differ from the copy ({len(before)} bytes then, {len(after)} now)", *(lines or ["the same entries in another order"]), *ours]


def self_test():
    with tempfile.TemporaryDirectory() as folder:
        home, copy = Path(folder) / "home", Path(folder) / "copy.cs"
        (home / SETTINGS).parent.mkdir(parents=True)
        (home / SETTINGS).write_bytes(b"as it was")
        for which in ("profiles", "scripts"):
            copy = copy.with_name(f"{which}.cs")
            put_in(home, which, copy)
            assert copy.read_bytes() == b"as it was" and helper.has_script(home)
            assert places(home)[which].read_bytes() == SCRIPT.read_bytes()
        try:
            put_in(home, "profiles", copy)
            raise AssertionError("wrote over the first copy of the settings")
        except FileExistsError:
            pass
        neighbour = places(home)["profiles"].parents[2] / "Somebody Else"
        neighbour.mkdir()
        take_out(home)
        assert not helper.has_script(home) and neighbour.exists() and not places(home)["scripts"].parents[2].exists()
        assert take_out(home) == ["our script was not there"]
        strange = places(home)["scripts"]
        strange.parent.mkdir(parents=True)
        strange.write_text("-- somebody's own work")
        assert "not ours" in take_out(home)[0] and strange.exists()
        try:
            put_in(home, "profiles", copy.with_name("third.cs"))
            raise AssertionError("went on although a strange file has our place")
        except SystemExit:
            assert not places(home)["profiles"].exists() and not copy.with_name("third.cs").exists()
    def file(*parts):
        body = b"FCSS" + b"".join(kind.encode().ljust(4)[::-1] + struct.pack("<I", len(data)) + data for kind, data in parts)
        return b"MROF" + struct.pack("<I", len(body)) + body
    mackie, knob = ("DEV", b"logic-mcpl"), ("FADR", b"knob 1")
    assert entries(file(mackie, knob)) == [mackie, knob]
    assert compare(file(mackie), file(mackie))[0].endswith("byte for byte")
    said = compare(file(mackie), file(("DEV", b"logic-mcpl, Knobs, logic-mcpl knobs"), knob, knob))
    assert said[1:3] == ["DEV: 1 new or changed, 1 gone or as they were before the change", "FADR: 2 new or changed, 0 gone or as they were before the change"], said
    assert said[3].endswith("1 times") and "Knobs" in said[4], said
    assert "another order" in compare(file(mackie, knob), file(knob, mackie))[1]
    assert "can't read" in compare(file(mackie), file(mackie)[:-1])[0]
    print("knobs script self-test passed")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("step", choices=["in", "out", "compare", "self-test"])
    options.add_argument("copy", nargs="?", type=Path)
    options.add_argument("--folder", choices=["profiles", "scripts"], default="profiles")
    chosen = options.parse_args()
    if chosen.step == "self-test":
        sys.exit(self_test())
    if not chosen.copy or (chosen.step != "in" and not chosen.copy.exists()):
        sys.exit("Say where the copy of Logic's settings is, or for `in`, where it should go. Nothing changed.")
    if chosen.step != "compare":
        import check_logic
        if check_logic.find_logic()[0]:
            sys.exit("Logic is running. Nothing changed.")
        print("\n".join(put_in(Path.home(), chosen.folder, chosen.copy) if chosen.step == "in" else take_out(Path.home())))
    if chosen.step != "in":
        settings = Path.home() / SETTINGS
        print("\n".join(compare(chosen.copy.read_bytes(), settings.read_bytes()) if settings.exists() else ["there is no settings file any more"]))
