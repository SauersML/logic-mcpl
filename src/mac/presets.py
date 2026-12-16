"""Puts sounds for Patina Test where macOS keeps the presets of Audio Units, and takes them away again.

    python3 presets.py list         what of ours is there
    python3 presets.py take-back    deletes what we have put there, but nothing that somebody has changed since.
                                    Older copies stay where they are

Only into this one folder, and never over a file. A hidden list in it says what is ours: each file with its
fingerprint, and the folders we have made. A newer sound takes the place of our own older one, if that is still as
we put it there. The older one is moved out first, to a folder of ours where the plug-in's menu doesn't show it, and
never over a file there either. Logic isn't touched.
"""
import hashlib, json, os, plistlib, sys
from pathlib import Path
from windows import Refused

PLACE = Path.home() / "Library/Audio/Presets/Sauers/Patina Test"  # only this one. "Patina", without the Test, is the person's own
OLDER = Path.home() / "Library/Application Support/logic-mcpl/older sounds"
CODES = {"type": "aumu", "subtype": "Ptst", "manufacturer": "Saur"}
LIST = ".logic-mcpl.json"


def put(files, inside=(), place=PLACE, older=OLDER):
    """Copies these presets into the folder with the names `inside`, one in the other. Returns how each is reached from
    the plug-in's own menu, as a list of names, and where the older copies are now that had to make room. All are looked
    at before the first one is copied."""
    for name in inside:
        if not name or name.startswith(".") or "/" in name or ":" in name:
            raise Refused(f"{name!r} can't be the name of a folder for sounds")
    ways, meant, new, moved, ours = [], {}, [], {}, read_list(place)
    for file in map(Path, files):
        try:
            data = file.read_bytes()
        except OSError as error:
            raise Refused(f"{file.name} can't be read ({error.strerror})")
        if not fits(data):
            raise Refused(f"{file.name} is no sound for {place.name}")
        there = place.joinpath(*inside, file.name)
        ways.append([*inside, file.stem])
        if meant.setdefault(there, data) != data:
            raise Refused(f"Two different sounds are called {there.name}")
        if there in new or there.is_file() and there.read_bytes() == data:
            continue
        if os.path.lexists(there) and not still_ours(place, ours, there):
            raise Refused(taken(there))
        new.append(there)
    for there in new:
        data = meant[there]
        for folder in reversed([there.parent, *there.parent.parents]):
            if not folder.exists():
                folder.mkdir()
                if folder in homes(place) or place in folder.parents:
                    ours["folders"].append(os.path.relpath(folder, place))
        if os.path.lexists(there):
            if not still_ours(place, ours, there):  # looked at again, right before it goes
                raise Refused(taken(there))
            moved["/".join([*inside, there.stem])] = move_out(there, older, moved)
        ours["files"][str(there.relative_to(place))] = fingerprint(data)
        write_list(place, ours)  # before the file, so that none of ours is ever missing in it
        try:
            with open(there, "xb") as copy:  # x: only if nothing is there
                copy.write(data)
        except FileExistsError:
            raise Refused(taken(there) + so_far(moved))
    return ways, moved


def move_out(there, older, moved):
    """Our own older copy goes to the folder `older`, with its fingerprint in the name. If it can't, it stays."""
    kept = older / f"{there.stem} {fingerprint(there.read_bytes())[:8]}{there.suffix}"
    try:
        older.mkdir(parents=True, exist_ok=True)
        try:
            os.link(there, kept)  # unlike a rename, this never replaces a file
        except FileExistsError:
            pass  # perhaps this very sound, from an earlier time
        if kept.is_symlink() or not kept.is_file() or kept.read_bytes() != there.read_bytes():
            raise Refused(f"Our older {there.name} can't be kept as {kept}, because another file is there, so it wasn't replaced{so_far(moved)}")
        there.unlink()  # what is in it stays, under its other name
    except OSError as error:
        raise Refused(f"Our older {there.name} can't be moved to {older} ({error.strerror}), so it wasn't replaced{so_far(moved)}")
    return str(kept)


def so_far(moved):
    """What has been replaced before something went wrong."""
    return "".join(f". {name} was replaced before that, and the older one is {kept} now" for name, kept in moved.items())


def take_back(place=PLACE):
    """(what was deleted, what was left because it isn't as we put it there). The second is no longer ours then."""
    ours, gone, left = read_list(place), [], []
    for name in ours["files"]:
        file = place / name
        if ".." in Path(name).parts or place not in file.parents or not file.is_file():
            continue
        if still_ours(place, ours, file):
            file.unlink()
            gone.append(name)
        else:
            left.append(name)
    (place / LIST).unlink(missing_ok=True)
    folders = {Path(os.path.normpath(place / name)) for name in ours["folders"]}
    for folder in sorted(folders, key=lambda one: -len(one.parts)):
        if folder in homes(place) or place in folder.parents:
            try:
                folder.rmdir()  # only an empty one goes
            except OSError:
                pass
    return gone, left


def still_ours(place, ours, file):
    """Is it on our list, and just as we put it there?"""
    mark = ours["files"].get(str(file.relative_to(place)))
    return mark is not None and file.is_file() and not file.is_symlink() and fingerprint(file.read_bytes()) == mark


def homes(place):
    """The plug-in's folder and its maker's."""
    return place, place.parent


def fits(data):
    """Is it a preset, and for this plug-in? For another one, Logic would show it and load nothing [guess]."""
    try:
        preset = plistlib.loads(data)
        return all(preset.get(key) == int.from_bytes(code.encode(), "big") for key, code in CODES.items())
    except Exception:
        return False


def fingerprint(data):
    return hashlib.sha256(data).hexdigest()


def taken(there):
    return f"There is another file called {there.name} in {there.parent}, and nothing is ever written over a file there"


def read_list(place):
    try:
        ours = json.loads((place / LIST).read_text("utf8"))
        return {"files": dict(ours["files"]), "folders": list(ours["folders"])}
    except FileNotFoundError:
        return {"files": {}, "folders": []}
    except (OSError, ValueError, KeyError, TypeError):
        raise Refused(f"The list of our sounds, {place / LIST}, can't be read, so nobody knows which are ours")


def write_list(place, ours):
    fresh = place / f"{LIST}.new"
    fresh.write_text(json.dumps(ours, indent=1, ensure_ascii=False), "utf8")
    os.replace(fresh, place / LIST)


def offer(sound, plug_in, inside, place, older):
    """One sound for a plug-in, asked for by our server. Only the plug-in of this folder has a place where we may put any."""
    if plug_in != place.name:
        raise Refused(f"Sounds may only be put there for {place.name}, not for {plug_in}")
    try:
        [way], moved = put([sound], inside, place, older)
        return {"place": way, **({"older": kept} if (kept := next(iter(moved.values()), None)) else {})}
    except OSError as error:
        raise Refused(f"{Path(sound).name} can't be put into {place} ({error.strerror})")


def main(step=""):
    if step == "list":
        print("\n".join(read_list(PLACE)["files"]) or "Nothing of ours is there.")
    elif step == "take-back":
        gone, left = take_back()
        print("\n".join([*(f"deleted: {name}" for name in gone), *(f"left, because it was changed: {name}" for name in left)]) or "Nothing of ours was there.")
        if OLDER.is_dir() and (count := len(list(OLDER.glob("*.aupreset")))):
            print(f"{count} older {'copy stays' if count == 1 else 'copies stay'} in {OLDER}")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except Refused as why:
        sys.exit(f"{why}.")
