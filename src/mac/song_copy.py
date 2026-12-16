"""Copies of saved songs that can be changed without Logic. src/song-file.ts starts this once for each job: one line of JSON
comes in, one goes out.

    {"do": "copy", "song": PATH, "keep": FOLDER, "name": "Try"}     makes a copy beside the song. The name can be left out.
                                                                    Input Monitoring is off in it, and Logic's autosave
                                                                    isn't in it. All else is the same. With "file", from
                                                                    the answer of "read": only if the song is still as it
                                                                    was then. In the answer, "file" is that of the copy
    {"do": "read", "song": PATH}                                    says what is in it, which of its plug-ins aren't found
                                                                    on this Mac, and what is wrong with it. Any song
    {"do": "compare", "song": PATH, "with": PATH}                   says what differs
    {"do": "change", "song": PATH, "keep": FOLDER, "changes": [{"set": "fader", "track": 3, "called": "Bass", "to": -4}]}
          All of them or none; if one can't be done, "at" says which, from 0.
          With "file", from the answer of "read": only if the song is still as it was then. What a
          change can say stands with its function in song_file.py.
    {"do": "rehearse", ...}                                         the same, but nothing is written: would it work? Without
                                                                    "keep" for any song, as if it were a copy

Only a copy that was made here is ever written to, and only as long as nobody else has saved it. A list in the folder `keep`
says which ones are ours: each with its number on the disk and the fingerprint of the file as we left it. The song that was
copied is only read. Nothing is deleted, and nothing that is there already is written over but the two files of our own copy
that a change is about. How they were before stays in `keep`.

A change is made in memory by song_file.py. song_reader.py, which shares no code with it, then reads the old file and the
new one, and only if they differ in what was asked for and in nothing else, the new one gets written.
"""
import hashlib, json, os, plistlib, shutil, subprocess, sys, tempfile, time
from pathlib import Path
import song_file, song_reader
from windows import Refused, Unread

LIST = "copies.jsonl"
# Where macOS has Audio Units. Each says in its Info.plist what is in it, so none of them has to be started. Those that come inside an app aren't there.
UNITS = Path("/Library/Audio/Plug-Ins/Components"), Path.home() / "Library/Audio/Plug-Ins/Components", Path("/System/Library/Components")


class Unsure(Exception):
    """Something was written, and it isn't known what is there now."""


# Songs on the disk

def inside(song):
    """The folder with the song's two files. A song can have several alternatives, and nobody has read yet which one counts."""
    song = Path(song)
    if song.suffix != ".logicx" or not song.is_absolute():
        raise Refused(f"{str(song)!r} isn't the whole path of a song. It ends in .logicx")
    all_ = sorted(p for p in (song / "Alternatives").glob("*") if p.name.isdigit() and (p / "ProjectData").is_file())
    if len(all_) != 1:
        raise Refused(f"{song.name} has several alternatives, and its files don't tell which one is open" if all_ else f"There is no saved song at {str(song)!r}")
    return all_[0]


def fingerprint(data):
    return hashlib.sha256(data).hexdigest()


def identity(song):
    """What stays when a folder is renamed or moved on the same disk, and isn't taken over by a copy of it."""
    about = os.stat(song)
    return [about.st_ino, round(getattr(about, "st_birthtime", 0), 3)]


def misfit(folder, reading):
    """Why Logic would lose something of the song when it opens it, or None. How many tracks a song has stands in MetaData.plist, too, without the main output, and in further places of the file itself. Where they said less, Logic dropped the rest without a word [measured]."""
    tracks, said = len(reading.tracks), plistlib.loads((folder / "MetaData.plist").read_bytes()).get("NumberOfTracks")
    if said != tracks - 1:
        return f"The song has {tracks - 1} tracks, but says that it has {said}. Logic would lose some of them"
    wrong = reading.astray()
    return wrong and f"The song's file doesn't fit together: {wrong}. Logic would lose tracks, or put regions on others"


def fits(folder, reading):
    if wrong := misfit(folder, reading):
        raise Refused(wrong)


def absent(reading, folders=UNITS):
    """The Audio Units of the song that are in none of these folders."""
    here = set()
    for info in (p for folder in folders for p in folder.glob("*.component/Contents/Info.plist")):
        try:
            here |= {(one.get("type"), one.get("subtype"), one.get("manufacturer")) for one in plistlib.loads(info.read_bytes()).get("AudioComponents", [])}
        except Exception:  # made by others, so anything can be wrong with it. What it brings then counts as not found
            continue
    return [{"name": name, "maker": unit[2]} for unit, name in reading.units().items() if unit not in here]


def autosaves(song):
    """What Logic has kept by itself since the song was saved. It offers that as it opens the song, in place of what was saved [measured once]."""
    return [p for p in (Path(song) / "Alternatives").glob("*/Autosave") if any(p.glob("*.songData"))]


def clone(song, goal, without=()):
    """Copies a file or a folder. On a Mac that takes no room on the disk until one of the two changes."""
    if any(song in p.parents for p in without):
        goal.mkdir()
        for part in song.iterdir():
            if part not in without:
                clone(part, goal / part.name, without)
        shutil.copystat(song, goal)
    elif sys.platform == "darwin":
        subprocess.run(["/bin/cp", "-Rcp", str(song), str(goal)], check=True, capture_output=True)
    elif song.is_dir() and not song.is_symlink():
        shutil.copytree(song, goal, symlinks=True)
    else:
        shutil.copy2(song, goal, follow_symlinks=False)


def load(song):
    return song_reader.Reading((inside(song) / "ProjectData").read_bytes())


# The jobs

def copy(song, keep, name=None, file=None):
    song, folder = Path(song), inside(song)
    if name is not None and (not name.strip() or name != name.strip() or name.startswith(".") or not name.isprintable() or "/" in name or ":" in name or len(name.encode()) > 200):
        raise Refused(f"{name!r} can't be the name of a song")
    names = [name] if name else [f"{song.stem} (copy)"] + [f"{song.stem} (copy {n})" for n in range(2, 1000)]
    goal = next((g for g in (song.with_name(f"{n}.logicx") for n in names) if not os.path.lexists(g)), None)
    if goal is None:
        raise Refused(f"There is a song called {names[0]!r} beside it already")
    before = (folder / "ProjectData").read_bytes()
    if file is not None and fingerprint(before) != file:
        raise Refused(f"{song.name} was changed just now, after it was looked at. Look again")
    # Made under another name first, so that nobody takes half a copy for a song.
    box = Path(tempfile.mkdtemp(prefix=".logic-mcpl copy ", dir=song.parent))
    half = box / goal.name
    try:
        kept = autosaves(song)
        clone(song, half, kept)
        there = inside(half)
        if not (folder / "ProjectData").read_bytes() == before == (there / "ProjectData").read_bytes():
            raise Refused("The song was saved while it was copied. Try again")
        reading = song_reader.Reading(before)
        fits(there, reading)
        monitoring, data, can_change = [t["track"] for t in reading.song()["tracks"] if t.get("monitoring")], before, reading.version in song_file.WRITES
        if can_change:
            paper = song_file.SongFile(before)
            paper.no_microphone()
            data = paper.data()
        if data != before:
            if not song_reader.only_without_microphone(before, data):
                raise Refused("Input Monitoring couldn't be switched off without changing something else")
            put(there / "ProjectData.new", data)
            os.replace(there / "ProjectData.new", there / "ProjectData")
        if os.path.lexists(goal):
            raise Refused(f"There is a song called {goal.stem!r} beside it by now")
        note(keep, half, data, of=str(song), song=str(goal))  # first the list: a copy that isn't in it could never be changed
        os.rename(half, goal)
    except (OSError, subprocess.CalledProcessError, Refused, Unread) as error:
        raise Refused(f"{reason(error)}. No copy was made. What there was of it lies in {str(box)!r}")
    os.rmdir(box)
    return {"copy": str(goal), "of": str(song), "file": fingerprint(data), "savedBy": reading.saved_by, "tracks": len(reading.tracks) - 1, "canChange": can_change, "monitoring": monitoring, "autosave": bool(kept)}


def rehearse(song, changes, keep=None, writes=song_file.WRITES, file=None):
    """(what the file is, what it would be, what each change does). Writes nothing."""
    song, folder = Path(song), inside(song)
    ours = keep is not None and last(keep, song)
    if ours is None:
        raise Refused(f"{song.name} isn't a copy that was made here, and nothing else is ever written to. Make a copy of it first")
    old = (folder / "ProjectData").read_bytes()
    if ours and fingerprint(old) not in ours["files"]:
        raise Refused(f"{song.name} was saved by somebody since it was last changed here. It stays as it is. Make a copy of it, and change that")
    if file is not None and fingerprint(old) != file:
        raise Refused(f"{song.name} was changed just now, after it was looked at. Look again")
    if not isinstance(changes, list) or not changes:
        raise Refused("There is nothing to change")
    paper, done = song_file.SongFile(old, writes), []
    for i, one in enumerate(changes):
        try:
            done.append(paper.change(one))
        except Refused as error:
            error.at = i
            raise
    new = paper.data()
    wrong = song_reader.why_not(old, new, done)
    if wrong:
        raise Refused(f"The change didn't come out as it should: {wrong}")
    reading = song_reader.Reading(new)
    fits(folder, reading)
    beside(done, reading)
    return old, new, done


def change(song, keep, changes, writes=song_file.WRITES, file=None):
    old, new, done = rehearse(song, changes, keep, writes, file)
    song, goal, ours = Path(song), inside(song) / "ProjectData", last(keep, song)
    if autosaves(song):  # not in rehearse(): while Logic has the song open there may be one, and nobody has read yet whether it goes when the song is closed
        raise Refused(f"Logic has had {song.name} open and left an autosave in it, and would offer that in place of the change. It stays as it is. Make a copy of it, which leaves the autosave out, and change that")
    if new == old:
        return {"song": str(song), "changed": done, "bytes": 0}
    before = Path(keep) / "before" / f"{fingerprint(old)}.ProjectData"
    before.parent.mkdir(parents=True, exist_ok=True)
    if not before.exists():
        put(before, old)
    note(keep, song, old, new, of=ours["of"], song=str(song))  # both count: if this ends in the middle, the file is one of the two
    fresh = goal.with_name(f"ProjectData.{os.getpid()}.new")
    put(fresh, new)
    if fingerprint(goal.read_bytes()) != fingerprint(old):
        raise Refused(f"{song.name} was saved by somebody just now. It stays as it is. {str(fresh)!r} is left over")
    os.replace(fresh, goal)
    try:
        right = goal.read_bytes() == new
    except OSError:
        right = False
    if not right:
        raise Unsure(f"the disk doesn't give back what was written. How the song was before is in {str(before)!r}")
    same = len(old) == len(new)
    return {"song": str(song), "changed": done, "before": str(before), **({"bytes": sum(a != b for a, b in zip(old, new))} if same else {})}


def beside(done, reading):
    """What whoever asked for these changes should know: other tracks with the same channel, and lines that move what was set."""
    tracks = reading.song()["tracks"]
    for one in done:
        if one["set"] == "region":  # it lies on one track only
            continue
        mine = tracks[one["track"] - 1]
        also = [t["track"] for t in tracks if t["channel"] == mine["channel"] and t is not mine]
        moves = {(line["of"], line["knob"]) for line in mine.get("lines", [])}
        one.update({"also": also} if also else {}, **({"automated": True} if one["set"] == "fader" and ("volume", 7) in moves or one["set"] == "pan" and ("strip", 10) in moves else {}))  # that 10 is pan, as in MIDI, is a [guess]


def put(path, data):
    with open(path, "xb") as file:  # x: only if nothing is there
        file.write(data)
        file.flush()
        os.fsync(file.fileno())


# Which copies are ours

def note(keep, folder, *data, **more):
    Path(keep).mkdir(parents=True, exist_ok=True)
    line = {"id": identity(folder), "files": [fingerprint(d) for d in data], "at": round(time.time()), **more}
    with open(Path(keep) / LIST, "a", encoding="utf-8") as file:  # only ever longer
        file.write(json.dumps(line, ensure_ascii=False) + "\n")
        file.flush()
        os.fsync(file.fileno())


def last(keep, song):
    """What the list says about this copy. The last line counts."""
    try:
        lines = (Path(keep) / LIST).read_text("utf-8").splitlines()
    except FileNotFoundError:
        return None
    ours = [one for one in map(json.loads, lines) if one["id"] == identity(song)]
    return ours[-1] if ours else None


def reason(error):
    if isinstance(error, subprocess.CalledProcessError):
        return (error.stderr or b"").decode("utf-8", "replace").strip().splitlines()[-1:][0] if error.stderr else "The song can't be copied"
    return error.strerror or str(error) if isinstance(error, OSError) else str(error)


def run(asked):
    asked = dict(asked)
    job = asked.pop("do", None)
    if job == "copy":
        return copy(**asked)
    if job == "change":
        return change(**asked)
    if job == "rehearse":
        return {"song": asked["song"], "changed": rehearse(**asked)[2]}
    if job == "read":
        reading = load(asked["song"])
        return {"song": asked["song"], "file": fingerprint(reading.data), **reading.song(), "absent": absent(reading), "wrong": misfit(inside(asked["song"]), reading)}
    if job == "compare":
        a, b = load(asked["song"]).song(), load(asked["with"]).song()
        return {"song": asked["song"], "with": asked["with"], "differs": song_reader.compare(a, b), "unknown": sorted({*a["unknown"], *b["unknown"]})}
    raise Refused(f"There is no job called {job!r}")


if __name__ == "__main__":
    try:
        answer = run(json.loads(sys.stdin.readline()))
    except (Refused, Unread) as error:
        answer = {"refused": str(error), **({"at": error.at} if hasattr(error, "at") else {})}
    except Unsure as error:
        answer = {"unknown": str(error)}
    except OSError as error:
        answer = {"refused": f"{error.filename or 'A file'}: {error.strerror}"}
    print(json.dumps(answer, ensure_ascii=False))
