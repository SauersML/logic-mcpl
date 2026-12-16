#!/usr/bin/env python3
"""Puts our script for the knobs, src/mac/knobs/config.lua, where Logic looks for scripts, and takes it out again.

    python3 tools/knobs/script.py in COPY      copies Logic's control surface settings to the new file COPY, then puts the script in
    python3 tools/knobs/script.py out          takes the script out
    python3 tools/knobs/script.py self-test    needs no Mac

    --folder scripts    "MIDI Device Scripts" instead of "MIDI Device Profiles". Logic has both names in it.

What `in` changes: one file, and the folders around it if they are missing:
    ~/Music/Audio Music Apps/MIDI Device Profiles/logic-mcpl/Knobs.device/config.lua
Both refuse while Logic runs. `out` leaves a file alone that isn't ours, and folders that something else has moved into.

What stays, and only a person can take out: Logic remembers the device in its settings. Before `out`, in Logic:
Logic Pro > Control Surfaces > Setup, select "logic-mcpl Knobs", delete it, then quit Logic.
"""
import argparse, sys, tempfile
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
    print("knobs script self-test passed")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("step", choices=["in", "out", "self-test"])
    options.add_argument("copy", nargs="?", type=Path)
    options.add_argument("--folder", choices=["profiles", "scripts"], default="profiles")
    chosen = options.parse_args()
    if chosen.step == "self-test":
        sys.exit(self_test())
    import check_logic
    if check_logic.find_logic()[0]:
        sys.exit("Logic is running. Nothing changed.")
    if chosen.step == "in" and not chosen.copy:
        sys.exit("Say where the copy of Logic's settings should go. Nothing changed.")
    print("\n".join(put_in(Path.home(), chosen.folder, chosen.copy) if chosen.step == "in" else take_out(Path.home())))
