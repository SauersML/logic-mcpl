"""What src/mac/song_copy.py, song_file.py and song_reader.py do with saved songs. mac.test.ts runs this; it needs no Mac and no Logic. All songs are made up."""
import json, os, plistlib, struct, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
SOURCE = Path(__file__).resolve().parent.parent / "src/mac"
sys.path[:0] = [str(Path(__file__).resolve().parent), str(SOURCE)]
import song_copy, song_file, song_reader
from paper_song import BAND, BAR, BAR_1, LOGIC_13, OLDER, event, lay, paper
from windows import Refused, Unread


def everything(folder):
    """Every file below, with what is in it."""
    return {str(p.relative_to(folder)): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()}


class OnDisk(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory()
        self.addCleanup(box.cleanup)
        self.songs, self.keep = Path(box.name) / "songs", Path(box.name) / "keep"
        self.songs.mkdir()

    def data(self, song): return song / "Alternatives/000/ProjectData"

    def copied(self, **more):
        self.song = lay(self.songs, **more)
        return Path(song_copy.copy(str(self.song), str(self.keep))["copy"])

    def change(self, song, *changes, **more): return song_copy.change(str(song), str(self.keep), list(changes), **more)

    def refused(self, word, do, *args, **more):
        with self.assertRaises(Refused) as caught:
            do(*args, **more)
        self.assertIn(word, str(caught.exception))
        return str(caught.exception)


class Copying(OnDisk):
    def test_a_copy_lies_beside_the_song_and_has_the_same_in_it(self):
        song = lay(self.songs)
        said = song_copy.copy(str(song), str(self.keep))
        self.assertEqual(said, {"copy": str(self.songs / "Made up (copy).logicx"), "of": str(song), "file": song_copy.fingerprint(self.data(song).read_bytes()), "savedBy": "an older Logic", "tracks": 3, "canChange": True, "monitoring": [], "autosave": False})
        self.assertEqual(everything(Path(said["copy"])), everything(song))
        self.assertEqual(sorted(p.name for p in self.songs.iterdir()), ["Made up (copy).logicx", "Made up.logicx"])

    def test_the_next_copy_gets_another_name_and_a_name_that_is_taken_is_refused(self):
        song = lay(self.songs)
        song_copy.copy(str(song), str(self.keep))
        self.assertTrue(song_copy.copy(str(song), str(self.keep))["copy"].endswith("Made up (copy 2).logicx"))
        self.assertTrue(song_copy.copy(str(song), str(self.keep), "Try")["copy"].endswith("/Try.logicx"))
        before = everything(self.songs)
        self.refused("beside it already", song_copy.copy, str(song), str(self.keep), "Try")
        for name in ("", " Try", ".Try", "a/b", "a:b", "a\nb"):
            if name:
                self.refused("can't be the name", song_copy.copy, str(song), str(self.keep), name)
        self.assertEqual(everything(self.songs), before)

    def test_no_microphone_is_heard_in_a_copy(self):
        band = [BAND[0]._replace(monitoring=True), BAND[1], BAND[2]._replace(monitoring=True), BAND[3]]
        song = lay(self.songs, band=band)
        before = everything(song)
        said = song_copy.copy(str(song), str(self.keep))
        self.assertEqual((said["monitoring"], said["canChange"]), ([1, 3], True))
        self.assertEqual(everything(song), before)
        self.assertEqual(self.data(Path(said["copy"])).read_bytes(), paper())  # all other bits of that byte are as they were
        self.assertEqual(sorted(p.name for p in Path(said["copy"]).rglob("*.new")), [])
        differs = song_copy.run({"do": "compare", "song": str(song), "with": said["copy"]})["differs"]
        self.assertEqual([(d["track"], d["what"], d["was"], d["now"]) for d in differs], [(1, "monitoring", True, None), (3, "monitoring", True, None)])
        self.change(Path(said["copy"]), {"set": "fader", "track": 1, "to": 0})

    def test_in_a_file_of_logic_13_it_stays_on_and_is_told(self):
        band = [*BAND[:2], BAND[2]._replace(monitoring=True), BAND[3]]
        song = lay(self.songs, version=LOGIC_13, band=band)
        said = song_copy.copy(str(song), str(self.keep))
        self.assertEqual((said["monitoring"], said["canChange"]), ([3], False))
        self.assertEqual(everything(Path(said["copy"])), everything(song))

    def test_the_check_of_that(self):
        with_it = paper(band=[BAND[0]._replace(monitoring=True), *BAND[1:]])
        self.assertTrue(song_reader.only_without_microphone(with_it, paper()))
        self.assertFalse(song_reader.only_without_microphone(with_it, with_it))
        for at in range(24, len(with_it), 7):
            spoiled = bytearray(paper())
            spoiled[at] ^= 1
            try:
                self.assertFalse(song_reader.only_without_microphone(with_it, bytes(spoiled)), at)
            except Unread:
                pass

    def test_it_can_be_switched_on_again_and_only_that_bit_is(self):
        song = self.copied()
        old = self.data(song).read_bytes()
        said = self.change(song, {"set": "monitor", "track": 3, "to": True}, {"set": "fader", "track": 3, "to": -3})["changed"]
        self.assertEqual([one["was"] for one in said], [False, 0])
        self.assertEqual([t["track"] for t in song_copy.load(str(song)).song()["tracks"] if t.get("monitoring")], [3])
        self.change(song, {"set": "monitor", "track": 3, "to": False}, {"set": "fader", "track": 3, "to": 0})
        self.assertEqual(self.data(song).read_bytes(), old)
        self.refused("monitor is true or false", self.change, song, {"set": "monitor", "track": 3, "to": 1})
        # The check knows whether it is the right bit, and whether it is told rightly.
        def other_bit(file): file.strip(file.channel(3)).body[84] ^= 0x10
        file = song_file.SongFile(old)
        done = file.change({"set": "monitor", "track": 3, "to": True})
        self.assertIsNone(song_reader.why_not(old, file.data(), [done]))
        self.assertIsNotNone(song_reader.why_not(old, file.data(), [{**done, "now": False}]))
        other_bit(file)
        self.assertIn("nobody wanted to change", song_reader.why_not(old, file.data(), [done]))

    def test_a_copy_of_what_was_looked_at_and_of_nothing_else(self):
        song = lay(self.songs, band=[BAND[0]._replace(monitoring=True), *BAND[1:]])
        seen = song_copy.fingerprint(self.data(song).read_bytes())
        self.refused("was changed just now", song_copy.copy, str(song), str(self.keep), "Late", "0" * 64)
        self.assertEqual([p.name for p in self.songs.iterdir()], [song.name])
        said = song_copy.copy(str(song), str(self.keep), "Try", seen)
        self.assertEqual(said["file"], song_copy.fingerprint(self.data(Path(said["copy"])).read_bytes()))
        self.assertNotEqual(said["file"], seen)

    def test_an_autosave_stays_with_the_song(self):
        song = lay(self.songs)
        kept = song / "Alternatives/000/Autosave"
        kept.mkdir()
        (kept / ".dummy").write_bytes(b"")
        said = song_copy.copy(str(song), str(self.keep), "First")
        self.assertEqual((said["autosave"], everything(Path(said["copy"]))), (False, everything(song)))  # there is none in the folder
        (kept / "2026-01-01 00:00:00Z.songData").write_bytes(b"a later state")
        before = everything(song)
        said = song_copy.copy(str(song), str(self.keep), "Try")
        self.assertTrue(said["autosave"])
        self.assertEqual(everything(song), before)
        self.assertEqual(everything(Path(said["copy"])), {name: data for name, data in before.items() if "Autosave" not in name})
        self.assertFalse((Path(said["copy"]) / "Alternatives/000/Autosave").exists())
        # Logic has had our copy open, too, and left one.
        ours = Path(said["copy"]) / "Alternatives/000/Autosave"
        ours.mkdir()
        (ours / "2026-01-01 00:00:01Z.songData").write_bytes(b"another state")
        before = everything(self.songs)
        self.refused("left an autosave in it", self.change, Path(said["copy"]), {"set": "fader", "track": 1, "to": 0})
        self.assertEqual(len(song_copy.rehearse(said["copy"], [{"set": "fader", "track": 1, "to": 0}], str(self.keep))[2]), 1)  # while it is open there may be one
        self.assertEqual(everything(self.songs), before)
        self.change(Path(song_copy.copy(said["copy"], str(self.keep), "Try 2")["copy"]), {"set": "fader", "track": 1, "to": 0})

    def test_a_song_that_would_lose_tracks_isnt_copied(self):
        song = lay(self.songs, says=2)
        self.assertIn("lies in", self.refused("Logic would lose some", song_copy.copy, str(song), str(self.keep)))
        self.assertFalse((self.songs / "Made up (copy).logicx").exists())
        self.assertFalse((self.keep / "copies.jsonl").exists())

    def test_a_song_whose_file_lets_logic_read_too_few_tracks_isnt_copied(self):
        song = lay(self.songs, lets=3)
        self.refused("list 23/4 has 4 rows, but says that it has 3", song_copy.copy, str(song), str(self.keep))
        self.assertFalse((self.songs / "Made up (copy).logicx").exists())

    def test_what_is_no_song_and_what_has_alternatives_is_refused(self):
        song = lay(self.songs)
        self.refused("whole path", song_copy.copy, "Made up.logicx", str(self.keep))
        self.refused("no saved song", song_copy.copy, str(self.songs / "Other.logicx"), str(self.keep))
        (song / "Alternatives/001").mkdir()
        (song / "Alternatives/001/ProjectData").write_bytes(paper())
        self.refused("alternatives", song_copy.copy, str(song), str(self.keep))


class Changing(OnDisk):
    def test_a_fader_and_nothing_else(self):
        song = self.copied()
        original, meta = everything(self.song), (song / "Alternatives/000/MetaData.plist").read_bytes()
        said = self.change(song, {"set": "fader", "track": 1, "called": "Keys", "to": -4})
        self.assertEqual(said["changed"], [{"set": "fader", "track": 1, "called": "Keys", "to": -4, "was": -0.9, "now": -4.0}])
        self.assertLessEqual(said["bytes"], 5)
        self.assertEqual(Path(said["before"]).read_bytes(), paper())
        tracks = song_copy.load(str(song)).song()["tracks"]
        self.assertEqual([t["faderDb"] for t in tracks], [-4.0, -4.37, 0.0, 0.0])
        self.assertEqual(everything(self.song), original)
        self.assertEqual((song / "Alternatives/000/MetaData.plist").read_bytes(), meta)
        self.assertEqual(sorted(p.name for p in (song / "Alternatives/000").iterdir()), ["MetaData.plist", "ProjectData"])

    def test_several_at_once_and_one_after_the_other(self):
        song = self.copied()
        said = self.change(song, {"set": "name", "track": 2, "to": "Tiefer Baß"}, {"set": "mute", "track": 2, "to": False}, {"set": "pan", "track": 3, "to": -64}, {"set": "fader", "track": 4, "to": None})
        self.assertEqual([one["called"] for one in said["changed"][:2]], ["Bass", "Tiefer Baß"])  # each under the name the track had before
        self.change(song, {"set": "fader", "track": 2, "called": "Tiefer Baß", "to": 6})
        t = song_copy.load(str(song)).song()["tracks"]
        self.assertEqual((t[1]["name"], t[1]["muted"], t[1]["faderDb"], t[2]["pan"], t[3]["faderDb"]), ("Tiefer Baß", False, 5.98, -64, None))
        self.assertEqual([r["notes"] for r in t[1]["regions"]], [[[0, 36, 110, 1920]]])

    def test_a_line_that_moves_the_fader_is_told(self):
        song = self.copied()
        said = self.change(song, {"set": "fader", "track": 1, "to": 0}, {"set": "fader", "track": 2, "to": 0}, {"set": "mute", "track": 2, "to": False})["changed"]
        self.assertEqual([one.get("automated") for one in said], [None, True, None])

    def test_a_rehearsal_says_what_would_be_and_writes_nothing(self):
        song = self.copied()
        before, listed = everything(self.songs), (self.keep / song_copy.LIST).read_bytes()
        louder, muter = {"set": "fader", "track": 1, "called": "Keys", "to": 0}, {"set": "mute", "track": 3, "to": True}
        _, new, done = song_copy.rehearse(str(song), [louder, muter], str(self.keep))
        self.assertEqual([one["now"] for one in done], [0, True])
        self.assertEqual((everything(self.songs), (self.keep / song_copy.LIST).read_bytes()), (before, listed))
        self.change(song, louder, muter)
        self.assertEqual(self.data(song).read_bytes(), new)
        # The song itself isn't ours. As if it were, it can be tried all the same.
        self.refused("isn't a copy", song_copy.rehearse, str(self.song), [louder], str(self.keep))
        self.assertEqual(len(song_copy.rehearse(str(self.song), [louder, muter])[2]), 2)

    def test_it_is_told_which_of_several_changes_cant_be_done(self):
        song = self.copied()
        before = everything(self.songs)
        for i, wrong in enumerate(({"set": "pan", "track": 1, "to": 99}, {"set": "fader", "track": 9, "to": 0}, {"set": "name", "track": 1, "called": "Organ", "to": "x"})):
            changes = [{"set": "pan", "track": 2, "to": 1}] * i + [wrong, {"set": "pan", "track": 2, "to": 2}]
            with self.assertRaises(Refused) as caught:
                self.change(song, *changes)
            self.assertEqual(caught.exception.at, i)
        self.assertEqual(everything(self.songs), before)

    def line(self, song, track):
        """The points of its volume."""
        return next((one["points"] for one in song_copy.load(str(song)).song()["tracks"][track - 1]["lines"] if one["of"] == "volume"), [])

    def test_a_line_is_drawn_over_an_old_one_and_the_rest_of_it_stays(self):
        for starts in (0, 960):
            with self.subTest(starts=starts):
                self.setUp()
                song = self.copied(starts=starts)
                seen = song_copy.run({"do": "read", "song": str(song)})["file"]
                self.assertEqual(self.line(song, 2), [[0, 90], [BAR, 45.25]])
                line = {"set": "line", "track": 2, "called": "Bass", "to": {"of": "volume", "from": BAR - 1, "to": None, "points": [[BAR - 1, 45.5], [BAR, 0], [3 * BAR, 90]]}}
                said = self.change(song, line, file=seen)
                self.assertEqual((said["changed"][0]["was"], said["changed"][0]["now"]), ([[BAR, 45.25]], line["to"]["points"]))
                self.assertNotIn("bytes", said)  # the file is longer now
                self.assertEqual(self.line(song, 2), [[0, 90], *line["to"]["points"]])
                self.refused("Look again", self.change, song, line, file=seen)

    def test_the_first_line_on_a_track_two_at_once_and_all_out_again(self):
        song = self.copied()
        def line(first, last, *points): return {"set": "line", "track": 1, "called": "Keys", "to": {"of": "volume", "from": first, "to": last, "points": [list(p) for p in points]}}
        self.change(song, line(0, 10, (0, 90), (10, 1.3)), line(10, 20, (10, 2.6), (20, 127)), {"set": "fader", "track": 1, "to": 0})
        self.assertEqual([[at, round(value, 6)] for at, value in self.line(song, 1)], [[0, 90], [10, 2.6], [20, 127]])
        self.assertEqual(self.line(song, 2), [[0, 90], [BAR, 45.25]])
        said = self.change(song, line(None, None))["changed"][0]
        self.assertEqual((len(said["was"]), said["now"], self.line(song, 1)), (3, [], []))

    def test_a_line_for_pan_leaves_the_one_for_volume_alone(self):
        song = self.copied()
        def lines(): return {one["of"]: (one["knob"], one["points"]) for one in song_copy.load(str(song)).song()["tracks"][1]["lines"]}
        def pan(*points): return {"set": "line", "track": 2, "called": "Bass", "to": {"of": "pan", "from": None, "to": None, "points": [list(p) for p in points]}}
        volume = {"volume": (7, [[0, 90], [BAR, 45.25]])}
        self.assertEqual(lines(), volume)
        said = self.change(song, pan((0, 34), (BAR, 64), (2 * BAR, 94)), {"set": "pan", "track": 2, "to": 0})["changed"]
        self.assertEqual(lines(), {**volume, "pan": (10, [[0, 34], [BAR, 64], [2 * BAR, 94]])})
        self.assertEqual((said[0]["was"], said[1].get("automated")), ([], True))
        self.assertEqual(len(self.change(song, pan())["changed"][0]["was"]), 3)
        self.assertEqual(lines(), volume)

    def test_what_is_no_line(self):
        song = self.copied()
        before = everything(self.songs)
        good = {"of": "volume", "from": 0, "to": 100, "points": [[0, 90]]}
        for word, bad in (("Only volume, pan, send 1", {"of": "Cutoff"}), ("Only volume, pan, send 1", {"of": "send 2"}), ("outside of it", {"points": [[101, 90]]}), ("one after the other", {"points": [[5, 90], [5, 80]]}), ("one after the other", {"points": [[5.5, 90]]}),
                          ("what it can have", {"points": [[0, 127.5]]}), ("what it can have", {"points": [[0, True]]}), ("outside of it", {"from": None, "points": [[-1, 90]]})):
            self.refused(word, self.change, song, {"set": "line", "track": 1, "to": {**good, **bad}})
        self.assertEqual(everything(self.songs), before)

    def test_a_name_of_any_length_moves_nothing(self):
        song = self.copied()
        for name in ("B", "Ba", "A much longer name than before"):
            self.change(song, {"set": "name", "track": 2, "to": name})
        self.change(song, {"set": "name", "track": 2, "to": "Bass"})
        a, b = song_file.SongFile(paper()), song_file.SongFile(self.data(song).read_bytes())
        self.assertEqual([p.body[song_file.NAMED] for p in b.pieces if p.kind == "Envi"], [0, 1, 0, 0])
        a.change({"set": "name", "track": 2, "to": "Bass"})
        self.assertEqual(a.data(), b.data())

    def test_one_that_cant_be_done_stops_all(self):
        song = self.copied()
        before = everything(self.songs), everything(self.keep)
        good = {"set": "fader", "track": 1, "to": -4}
        for word, bad in (("no track 9", {"set": "pan", "track": 9, "to": 0}), ("not 'Voice'", {"set": "pan", "track": 1, "called": "Voice", "to": 0}), ("from -60 to 6", {"set": "fader", "track": 1, "to": 7}),
                          ("from -64", {"set": "pan", "track": 1, "to": 64}), ("true or false", {"set": "mute", "track": 1, "to": 1}), ("one line", {"set": "name", "track": 1, "to": "a\nb"}), ("no change called", {"set": "solo", "track": 1, "to": True})):
            self.refused(word, self.change, song, good, bad)
        self.refused("nothing to change", self.change, song)
        self.assertEqual((everything(self.songs), everything(self.keep)), before)

    def test_only_our_own_copies(self):
        song = self.copied()
        for other in (self.song, lay(self.songs, "Another")):
            before = everything(other)
            self.refused("isn't a copy that was made here", self.change, other, {"set": "fader", "track": 1, "to": 0})
            self.assertEqual(everything(other), before)
        # A copy of our copy, made by somebody else, isn't ours either. Ours stays ours when somebody gives it another name.
        import shutil
        shutil.copytree(song, self.songs / "Theirs.logicx")
        self.refused("isn't a copy that was made here", self.change, self.songs / "Theirs.logicx", {"set": "fader", "track": 1, "to": 0})
        os.rename(song, self.songs / "Renamed.logicx")
        self.assertEqual(self.change(self.songs / "Renamed.logicx", {"set": "fader", "track": 1, "to": 0})["changed"][0]["now"], 0)

    def test_what_somebody_else_has_saved_stays_as_it_is(self):
        song = self.copied()
        self.data(song).write_bytes(paper(starts=960))
        self.refused("saved by somebody", self.change, song, {"set": "fader", "track": 1, "to": 0})
        self.assertEqual(self.data(song).read_bytes(), paper(starts=960))

    def test_logic_13_has_saved_it(self):
        song = self.copied(version=LOGIC_13)
        self.refused("Logic 13 has saved", self.change, song, {"set": "fader", "track": 1, "to": 0})
        self.assertEqual(self.data(song).read_bytes(), paper(LOGIC_13))
        # The way is there, for the day when somebody has seen it work.
        self.change(song, {"set": "fader", "track": 1, "to": -6}, {"set": "name", "track": 1, "to": "Piano"}, writes=(LOGIC_13,))
        self.assertEqual([(t["name"], t["faderDb"]) for t in song_copy.load(str(song)).song()["tracks"]][:2], [("Piano", -6.0), ("Bass", -4.37)])

    def test_the_same_again_writes_nothing(self):
        song = self.copied()
        self.assertEqual(self.change(song, {"set": "mute", "track": 2, "to": True}), {"song": str(song), "changed": [{"set": "mute", "track": 2, "to": True, "called": "Bass", "was": True, "now": True}], "bytes": 0})
        self.assertFalse((self.keep / "before").exists())


class Regions(OnDisk):
    def region(self, song, on, begins, **to):
        return self.change(song, {"set": "region", "track": on, "to": {"from": begins, **to}}, writes=(OLDER, LOGIC_13))["changed"][0]

    def lie(self, song):
        """Where the regions of each track are, and how long."""
        return [[(r["at"], r.get("ticks")) for r in t["regions"]] for t in song_copy.load(str(song)).song()["tracks"]]

    def head(self, song, which):
        reading = song_copy.load(str(song))
        body = reading.names[23, which]
        return lambda at: int.from_bytes(body[song_reader.behind(body, 16) + at:][:4], "little")

    def test_it_begins_somewhere_else_and_has_the_same_in_it(self):
        for version in (OLDER, LOGIC_13):
            for starts in (0, 960):
                with self.subTest(version=version, starts=starts):
                    self.setUp()
                    song = self.copied(version=version, starts=starts)
                    self.assertEqual(self.lie(song), [[(0, BAR), (2 * BAR, BAR)], [(BAR, BAR)], [(3 * BAR, None)], []])
                    said = self.region(song, 1, 0, at=6 * BAR + 240)
                    self.assertEqual((said["was"], said["now"]), ({"track": 1, "at": 0, "ticks": BAR}, {"track": 1, "at": 6 * BAR + 240, "ticks": BAR}))
                    self.assertNotIn("also", said)
                    self.assertEqual(self.lie(song), [[(2 * BAR, BAR), (6 * BAR + 240, BAR)], [(BAR, BAR)], [(3 * BAR, None)], []])
                    keys = song_copy.load(str(song)).song()["tracks"][0]["regions"]
                    self.assertEqual([r["notes"] for r in keys], [[[0, 67, 80, 960]], [[0, 60, 100, 480], [960, 64, 90, 480]]])
                    self.assertEqual(self.head(song, 0x200)(224), 6 * BAR + 240 if version == LOGIC_13 else 0)
                    self.region(song, 1, 6 * BAR + 240, at=0)
                    self.assertEqual(self.data(song).read_bytes(), self.data(self.song).read_bytes())
                    self.assertEqual(self.region(song, 3, 3 * BAR, at=0)["now"], {"track": 3, "at": 0})

    def test_a_shorter_one_keeps_its_notes_and_a_longer_one_has_them_again(self):
        song = self.copied()
        self.assertEqual(self.region(song, 1, 0, ticks=480)["now"]["ticks"], 480)
        one = song_copy.load(str(song)).song()["tracks"][0]["regions"][0]
        self.assertEqual((one["ticks"], one["notes"]), (480, [[0, 60, 100, 480], [960, 64, 90, 480]]))
        self.region(song, 1, 0, ticks=BAR)
        self.assertEqual(self.data(song).read_bytes(), paper())
        self.region(song, 1, 0, at=BAR, ticks=2 * BAR)
        self.assertEqual(self.lie(song)[0], [(BAR, 2 * BAR), (2 * BAR, BAR)])

    def test_onto_another_track(self):
        for version in (OLDER, LOGIC_13):
            with self.subTest(version=version):
                self.setUp()
                song = self.copied(version=version)
                self.assertEqual(self.region(song, 1, 2 * BAR, track=2, called="Bass", at=4 * BAR)["now"], {"track": 2, "at": 4 * BAR, "ticks": BAR})
                self.assertEqual(self.lie(song)[:2], [[(0, BAR)], [(BAR, BAR), (4 * BAR, BAR)]])
                self.assertEqual((self.head(song, 0x204)(204), song_copy.load(str(song)).astray()), (8, None))
                self.region(song, 2, 4 * BAR, track=1, at=2 * BAR)
                self.assertEqual(self.data(song).read_bytes(), paper(version))

    def test_a_recording_onto_another_audio_track(self):
        second = BAND[2]._replace(name="Second", regions=((1, 0, 480),))
        for version in (OLDER, LOGIC_13):
            with self.subTest(version=version):
                self.setUp()
                song = self.copied(version=version, band=[*BAND[:3], second, BAND[3]])
                old = self.data(song).read_bytes()
                self.assertEqual(self.region(song, 3, 3 * BAR, track=4, called="Second", at=BAR)["now"], {"track": 4, "at": BAR})
                voice, other = song_copy.load(str(song)).song()["tracks"][2:4]
                self.assertEqual((voice["regions"], [(r["at"], r["from"], r["samples"]) for r in other["regions"]]), ([], [(0, 0, 480), (BAR, 48000, 96000)]))
                self.region(song, 4, BAR, track=3, at=3 * BAR)
                self.assertEqual(self.data(song).read_bytes(), old)
        mono = second._replace(wide=1)
        self.setUp()
        song = self.copied(band=[*BAND[:3], mono, BAND[3]])
        self.refused("is stereo and track 4 is mono", self.region, song, 3, 3 * BAR, track=4)
        self.assertEqual(self.region(song, 4, 0, track=3)["now"], {"track": 3, "at": 0})

    def test_a_recording_that_stays_on_its_track(self):
        def spoiled(spoil):
            file = song_file.SongFile(paper(band=[*BAND[:3], BAND[2]._replace(name="Second", regions=()), BAND[3]]))
            rows = [bytearray(r) for r in file.events(4)]
            spoil(file, next(r for r in rows if r[0] == 0x24))
            file.write(4, rows)
            before = file.data()
            with self.assertRaises(Refused) as caught:
                file.change({"set": "region", "track": 3, "to": {"from": 3 * BAR, "track": 4}})
            self.assertEqual(file.data(), before)
            return str(caught.exception)
        def marked(file, row):
            row += bytes(80)
            row[87] = 0xAA
            for at in (103, 119, 135, 151):
                row[at] = 0x88
        def listed(file, row): row[32:36] = (0x200).to_bytes(4, "little")
        def lost(file, row): row[44:48] = (400).to_bytes(4, "little")
        def odd(file, row): next(p for p in file.pieces if p.kind == "AuFl").body[10 + 12 + 400] = 6
        for word, spoil in (("has Flex markers", marked), ("list of its own", listed), ("The file of this recording", lost), ("mono or stereo can't be read", odd)):
            self.assertIn(word, spoiled(spoil))

    def test_two_regions_at_once(self):
        song = self.copied()
        self.change(song, {"set": "region", "track": 1, "to": {"from": 0, "at": 8 * BAR}}, {"set": "region", "track": 2, "to": {"from": BAR, "at": 7 * BAR}}, {"set": "fader", "track": 2, "to": 0})
        self.assertEqual(self.lie(song)[:2], [[(2 * BAR, BAR), (8 * BAR, BAR)], [(7 * BAR, BAR)]])
        before = everything(self.songs)
        with self.assertRaises(Unread):
            self.change(song, {"set": "region", "track": 1, "to": {"from": 8 * BAR, "at": 0}}, {"set": "region", "track": 1, "to": {"from": 0, "at": BAR}})
        self.assertEqual(everything(self.songs), before)

    def test_what_cant_be_done_changes_nothing(self):
        song = self.copied(starts=960, band=[BAND[0], BAND[1]._replace(regions=((2, ()), (2, ()))), *BAND[2:]])
        before = everything(self.songs)
        for word, on, begins, to in (
            ("No region begins there", 1, BAR, {"at": 0}), ("2 regions begin there", 2, BAR, {"at": 0}), ("begins there already on track 1", 1, 0, {"at": 2 * BAR}), ("begins there already on track 2", 1, 0, {"at": BAR, "track": 2}), ("before the song does", 1, 0, {"at": -961}), ("before the song does", 1, 0, {"at": 0.5}),
            ("behind the end of the song", 1, 0, {"at": 31 * BAR - 959}), ("behind the end of the song", 1, 0, {"ticks": 32 * BAR - 959}), ("behind the end of the song", 3, 3 * BAR, {"at": 32 * BAR - 960}),
            ("behind its beginning", 1, 0, {"ticks": 0}), ("length of a recording", 3, 3 * BAR, {"ticks": BAR}), ("is no audio track", 3, 3 * BAR, {"track": 1}),
            ("no instrument", 1, 0, {"track": 3}), ("no track 9", 1, 0, {"track": 9}), ("not 'Voice'", 1, 0, {"track": 2, "called": "Voice"})):
            self.refused(word, self.region, song, on, begins, **to)
        self.assertEqual(everything(self.songs), before)
        self.region(song, 1, 0, at=-960)
        self.region(song, 1, -960, at=31 * BAR - 960)  # the song is 32 bars long, and 960 ticks of them come before bar 1
        self.region(song, 1, 2 * BAR, ticks=30 * BAR - 960)

    def test_one_that_lies_before_the_song_may_stay_there(self):
        file = song_file.SongFile(paper())
        rows = [bytearray(r) for r in file.events(4)]
        struct.pack_into("<I", rows[0], 4, 34560 - 240)
        file.write(4, rows)
        self.assertEqual(file.change({"set": "region", "track": 1, "to": {"from": -240, "track": 2}})["now"], {"track": 2, "at": -240, "ticks": BAR})
        with self.assertRaises(Refused) as caught:
            file.change({"set": "region", "track": 2, "to": {"from": -240, "at": -480}})
        self.assertIn("before the song does", str(caught.exception))

    def test_one_that_seems_to_be_looped_keeps_its_length(self):
        file = song_file.SongFile(paper())
        rows = [bytearray(r) for r in file.events(4)]
        rows[0][13] |= 2
        struct.pack_into("<I", rows[0], 28, 4 * BAR)
        file.write(4, rows)
        looped = file.data()
        with self.assertRaises(Refused) as caught:
            file.change({"set": "region", "track": 1, "to": {"from": 0, "ticks": 480}})
        self.assertIn("seems to be looped", str(caught.exception))
        self.assertEqual(file.data(), looped)
        done = file.change({"set": "region", "track": 1, "to": {"from": 0, "at": BAR}})
        self.assertIsNone(song_reader.why_not(looped, file.data(), [done]))


class TheCheck(unittest.TestCase):
    """The second reader finds what the first one does wrong."""
    def why(self, spoil, *changes):
        file = song_file.SongFile(paper())
        done = [file.change(c) for c in changes]
        spoil(file)
        return song_reader.why_not(paper(), file.data(), done)

    def body(self, file, kind, nth=0): return [p for p in file.pieces if p.kind == kind][nth].body

    def test_as_it_should_be(self):
        self.assertIsNone(self.why(lambda f: None, {"set": "fader", "track": 1, "to": -4}, {"set": "name", "track": 1, "to": "Piano"}))

    def test_one_byte_too_many_anywhere(self):
        sizes = [(p.kind, i, len(p.body)) for i, p in enumerate(song_file.SongFile(paper()).pieces) if p.body]
        for kind, i, size in sizes:
            for at in {0, size // 2, size - 1}:
                def spoil(file): file.pieces[i].body[at] ^= 1
                self.assertIn("nobody wanted to change", self.why(spoil, {"set": "fader", "track": 1, "to": -4}) or f"not found: {kind} {at}")

    def test_the_right_place_with_a_wrong_value(self):
        def spoil(file): self.body(file, "AuCO")[85] = 40
        self.assertIn("faderDb of 'Keys'", self.why(spoil, {"set": "fader", "track": 1, "to": -4}))

    def test_a_line_that_isnt_as_it_should_be(self):
        line = {"set": "line", "track": 2, "to": {"of": "volume", "from": BAR, "to": None, "points": [[BAR, 10], [2 * BAR, 20]]}}
        self.assertIsNone(self.why(lambda f: None, line))
        self.assertIsNone(self.why(lambda f: None, {**line, "track": 1}))  # the first one there
        for of in ("pan", "send 1"):
            self.assertIsNone(self.why(lambda f: None, {**line, "to": {**line["to"], "of": of}}), of)
        old, new = range(16), [16 + i for i in (0, *range(4, 14))] + [32 + i for i in (0, *range(4, 14))]
        for at in (*old, *new):
            def spoil(file): file.part("EvSq", 0x104).body[at] ^= 1
            self.assertIsNotNone(self.why(spoil, line), at)
        def twice(file): file.part("EvSq", 0x104).body[:0] = file.part("EvSq", 0x104).body[:16]
        self.assertIn("nobody wanted to change", self.why(twice, line))
        def elsewhere(file): file.part("EvSq", 0x240).body[:0] = file.part("EvSq", 0x104).body[:16]
        self.assertIn("nobody wanted to change", self.why(elsewhere, line))
        def flag(file): file.part("EvSq", 8).body[15] ^= 1  # the first channel has no line
        self.assertIn("nobody wanted to change", self.why(flag, line))

    def test_a_region_that_isnt_as_it_should_be(self):
        change = {"set": "region", "track": 1, "to": {"from": 0, "at": 5 * BAR, "ticks": 480, "track": 2}}
        self.assertIsNone(self.why(lambda f: None, change))
        file = song_file.SongFile(paper())
        for kind, number in (("EvSq", 4), ("MSeq", 0x200)):
            for at in range(len(file.part(kind, number).body)):
                def spoil(file): file.part(kind, number).body[at] ^= 1
                try:
                    self.assertIsNotNone(self.why(spoil, change), (kind, at))
                except Unread:
                    pass  # there is no list any more
        def twice(file): file.write(4, [*file.events(4), file.events(4)[0]])
        self.assertIn("nobody wanted to change", self.why(twice, change))
        def order(file): file.part("EvSq", 4).body[:160] = file.part("EvSq", 4).body[80:160] + file.part("EvSq", 4).body[:80]
        self.assertIn("nobody wanted to change", self.why(order, change))

    def test_the_wrong_track(self):
        file = song_file.SongFile(paper())
        done = file.change({"set": "pan", "track": 2, "to": 5})
        self.assertIn("nobody wanted to change", song_reader.why_not(paper(), file.data(), [{**done, "track": 1}]))

    def test_a_part_that_is_gone(self):
        self.assertIn("came or went", self.why(lambda f: f.pieces.pop(), {"set": "fader", "track": 1, "to": -4}))


class Lists(unittest.TestCase):
    """What changes of notes, regions and automation are made of."""
    def test_what_is_read_and_written_back_is_the_same(self):
        for version in (OLDER, LOGIC_13):
            file = song_file.SongFile(paper(version), writes=(version,))
            for number in [p.number for p in file.pieces if p.kind == "EvSq" and p.group == 23]:
                file.write(number, file.events(number))
            self.assertEqual(file.data(), paper(version))

    def test_events_get_sorted_and_those_on_one_tick_stay_in_order(self):
        file = song_file.SongFile(paper())
        a, b, c = event(960, 67, 90, 480), event(0, 60, 100, 480), event(960, 64, 1)
        file.write(0x200, [a, b, c])
        self.assertEqual(file.events(0x200), [b, a, c])
        self.assertEqual([len(one) for one in file.events(0x200)], [32, 48, 16])

    def test_the_first_events_of_a_list_give_it_its_own_number(self):
        file = song_file.SongFile(paper())
        def own(number):
            body = file.part("MSeq", number).body
            return song_file.u32(body, song_file.after(body, 16) + 172)
        self.assertEqual((own(0x100), own(0x104)), (0, 0x104))  # the automation of Keys is empty, that of Bass isn't
        file.write(0x100, [])
        self.assertEqual((own(0x100), file.data()), (0, paper()))
        file.write(0x100, file.events(0x104))
        self.assertEqual(own(0x100), 0x100)

    def test_an_event_that_isnt_one(self):
        file, note = song_file.SongFile(paper()), event(0, 60, 100, 480)
        for bad in (b"", note[:20], note[16:], note[:16] + note[:16], struct.pack("<IIII", 0xF1, 0x3FFFFFFF, 0, 0)):
            with self.assertRaises(Refused):
                file.write(0x200, [note, bad])
        self.assertEqual(file.data(), paper())

    def test_a_new_list(self):
        file = song_file.SongFile(paper())
        number = file.new_list(0x200, [event(0, 72, 80, 240)], name="Räume", ticks=2 * BAR, channel=8)
        new = song_reader.Reading(file.data())
        self.assertEqual((number, new.length(number), new.notes(number)["notes"]), (0x240 + 4, 2 * BAR, [[0, 72, 80, 240]]))
        body = new.names[23, number]
        end = song_reader.behind(body, 16)
        self.assertEqual((song_reader.said(body, 16), song_reader.number(body, end + 172), song_reader.number(body, end + 204)), ("Räume", number, 8))
        one, other = new.serials()
        self.assertEqual((one, len(set(one)), new.astray()), (other, len(one), None))
        self.assertEqual([p for p in new.all if song_reader.number(p[1], 6) != number], song_reader.Reading(paper()).all)

    def test_no_new_list_in_a_song_of_logic_13(self):
        file = song_file.SongFile(paper(LOGIC_13), writes=(LOGIC_13,))
        with self.assertRaises(Refused) as caught:
            file.new_list(0x200, [event(0, 72, 80, 240)])
        self.assertIn("a table of all its lists", str(caught.exception))
        self.assertEqual(file.data(), paper(LOGIC_13))

    def test_a_list_with_rows_isnt_built_again(self):
        with self.assertRaises(Refused):
            song_file.SongFile(paper()).new_list(4, [])

    def test_one_more_track_and_logic_reads_it(self):
        self.assertEqual([song_reader.Reading(paper(version)).astray() for version in (OLDER, LOGIC_13)], [None, None])
        for version, first in ((OLDER, 0x10000 + 814 + 5 * 60), (LOGIC_13, 0x10400)):
            file = song_file.SongFile(paper(version), writes=(version,))
            last = file.tracks()[-1]
            more = song_file.Piece("Trak", last.head, last.body)
            struct.pack_into("<I", more.head, 14, 4)
            file.add(more, last)
            new = song_reader.Reading(file.data())
            self.assertEqual((len(file.tracks()), len(new.tracks), song_reader.number(new.names[23, 4], 0), new.astray()), (5, 5, first, None))

    def test_each_place_that_says_how_many_rows_there_are(self):
        for version in (OLDER, LOGIC_13):
            for at in (0, 28) if version == OLDER else (28,):  # 28: 10 behind a name without letters
                file = song_file.SongFile(paper(version), writes=(version,))
                body = file.part("MSeq", 4).body
                struct.pack_into("<I", body, at, song_file.u32(body, at) - 60)
                self.assertEqual(song_reader.Reading(file.data()).astray(), "list 23/4 has 4 rows, but says that it has 3")

    def test_a_region_on_another_track_takes_its_list_along(self):
        for version in (OLDER, LOGIC_13):
            file = song_file.SongFile(paper(version), writes=(version,))
            events = [bytearray(e) for e in file.events(4)]
            one = next(e for e in events if song_file.u32(e, 32) == 0x200)
            one[20] = 2
            with_old_row = song_file.SongFile(paper(version), writes=(version,))
            with_old_row.part("EvSq", 4).body[:] = b"".join(map(bytes, events)) + song_file.split(file.part("EvSq", 4).body)[1]
            self.assertEqual(song_reader.Reading(with_old_row.data()).astray(), f"list 23/{0x200} belongs to row 2, but names another one")
            file.write(4, events)
            self.assertIsNone(song_reader.Reading(file.data()).astray())


class ANewKind(unittest.TestCase):
    """How the check takes a kind of change that brings new pieces, here a region of notes."""
    def region(self, spoil=lambda file: None, says_too=True):
        file, old = song_file.SongFile(paper()), song_reader.Reading(paper())
        its = file.new_list(0x200, [event(0, 72, 80, 240)], name="new", ticks=BAR)
        like = bytearray(next(e for e in file.events(4) if song_file.u32(e, 32) == 0x200))
        struct.pack_into("<I", like, 4, song_file.u32(like, 4) + 7 * BAR)
        struct.pack_into("<I", like, 32, its)
        file.write(4, [*file.events(4), like])
        spoil(file)
        place = next(i for i, p in enumerate(old.all) if p[0] == "EvSq" and p[1][2] == 23 and song_reader.number(p[1], 6) == 4)
        def others(body): return b"".join(e for e in song_file.split(body)[0] if song_file.u32(e, 32) != its)
        def says(song, change): song["tracks"][0]["regions"].append(change["now"])
        kind = song_reader.Kind(lambda old, change: {place: others}, says if says_too else lambda song, change: None, lambda old, change: {(k, 23, its) for k in ("MSeq", "Trak", "EvSq")})
        now = {"at": 7 * BAR, "kind": "notes", "name": "new", "ticks": BAR, "notes": [[0, 72, 80, 240]]}
        with patch.dict(song_reader.KINDS, region=kind):
            return song_reader.why_not(paper(), file.data(), [{"set": "region", "track": 1, "now": now}])

    def test_as_it_should_be(self):
        self.assertIsNone(self.region())

    def test_what_is_new_has_to_be_told(self):
        self.assertIn("region of 'Keys'", self.region(says_too=False))

    def test_another_event_is_gone(self):
        self.assertIn("nobody wanted to change", self.region(lambda f: f.write(4, f.events(4)[1:])))

    def test_one_list_too_many(self):
        self.assertIn("came or went", self.region(lambda f: f.new_list(0x200, [])))

    def test_two_lists_with_one_number(self):
        def spoil(file):
            lists = [p for p in file.pieces if p.kind == "MSeq"]
            lists[-1].body[8:12] = lists[0].body[8:12]
        self.assertIn("no number of its own", self.region(spoil))


class Reading(unittest.TestCase):
    def song(self, *args, **more): return song_reader.Reading(paper(*args, **more)).song()

    def test_a_region_that_begins_inside_its_content_and_one_on_the_grid(self):
        plain, notes = [[0, 60, 100, 480], [960, 64, 90, 480]], lambda song: song["tracks"][0]["regions"][0]["notes"]
        for version in (OLDER, LOGIC_13):
            for inside in (0, 960, 20 * BAR):
                for quantised in (False, True):
                    with self.subTest(version=version, inside=inside, quantised=quantised):
                        song = self.song(version, [BAND[0]._replace(inside=inside, quantised=quantised), *BAND[1:]])
                        self.assertEqual(notes(song), [[at - inside, *rest] for at, *rest in plain])
                        self.assertEqual([r.get("quantised") for t in song["tracks"] for r in t["regions"]], [quantised or None] * 2 + [None] * 2)
                        self.assertEqual(song["unknown"], self.song(version)["unknown"])

    def test_places_that_nobody_can_read_are_not_guessed(self):
        for at, value in ((2, 0x1234), (4, -960)):
            file = song_file.SongFile(paper())
            head = file.part("MSeq", 0x200).body
            struct.pack_into("<H" if at == 2 else "<i", head, song_file.after(head, 16) + at, value)
            song = song_reader.Reading(file.data()).song()
            one = song["tracks"][0]["regions"][0]
            self.assertEqual((one["notes"], one["others"]), ([], {"event whose place nobody can read yet": 2}))
            self.assertIn("where the notes of a region lie", song["unknown"])

    def test_a_region_that_is_moved_still_begins_where_it_did_inside(self):
        file = song_file.SongFile(paper(band=[BAND[0]._replace(inside=960, quantised=True), *BAND[1:]]))
        old = file.data()
        done = file.change({"set": "region", "track": 1, "to": {"from": 0, "at": BAR, "ticks": 480}})
        self.assertIsNone(song_reader.why_not(old, file.data(), [done]))
        one = song_reader.Reading(file.data()).song()["tracks"][0]["regions"][0]
        self.assertEqual((one["at"], one["ticks"], one["quantised"], one["notes"]), (BAR, 480, True, [[-960, 60, 100, 480], [0, 64, 90, 480]]))

    def test_all_that_is_in_it_whoever_saved_it(self):
        old, new = self.song(OLDER), self.song(LOGIC_13)
        self.assertEqual((old.pop("savedBy"), new.pop("savedBy")), ("an older Logic", "Logic 13"))
        self.assertEqual(old, new)
        keys, bass, voice, main = old["tracks"]
        self.assertEqual({k: keys[k] for k in ("track", "name", "kind", "faderDb", "pan", "muted")}, {"track": 1, "name": "Keys", "kind": "instrument", "faderDb": -0.9, "pan": -10, "muted": False})
        self.assertEqual((keys["instrument"]["name"], keys["instrument"]["values"], [(e["slot"], e["name"], e["values"]) for e in keys["effects"]]), ("Synth", [1.0, 0.5], [(1, "Echo", [0.25])]))
        self.assertEqual(keys["sends"], [{"send": 1, "bus": 2, "db": -6.9}])
        self.assertEqual([(r["at"], r["ticks"], r["notes"]) for r in keys["regions"]], [(0, BAR, [[0, 60, 100, 480], [960, 64, 90, 480]]), (2 * BAR, BAR, [[0, 67, 80, 960]])])
        self.assertEqual((bass["muted"], [(e["of"], e["knob"], e["points"]) for e in bass["lines"]]), (True, [("volume", 7, [[0, 90], [BAR, 45.25]])]))
        self.assertEqual([(r["kind"], r["at"], r["name"], r["from"], r["samples"]) for r in voice["regions"]], [("audio", 3 * BAR, "a take", 48000, 96000)])
        self.assertEqual([(e["slot"], e["name"]) for e in voice["effects"]], [(1, "Echo")])
        self.assertEqual((main["kind"], main["regions"], old["unknown"]), ("output", [], []))

    def test_bar_1_when_the_song_starts_earlier(self):
        self.assertEqual([r["at"] for t in self.song(starts=960)["tracks"] for r in t["regions"]], [0, 2 * BAR, BAR, 3 * BAR])

    def test_a_file_nobody_knows_or_that_breaks_off(self):
        data = paper()
        for bad in (b"", data[:20], data[:-5], data[:4] + b"\xff\xff" + data[6:], b"MThd" + data[4:4] + bytes(100)):
            with self.assertRaises(Unread):
                song_reader.Reading(bad)

    def test_a_value_that_is_no_number(self):
        band = [BAND[0]._replace(effects=(("Synth", 8, (float("nan"), float("inf"), 2)),)), *BAND[1:]]
        self.assertEqual(self.song(band=band)["tracks"][0]["instrument"]["values"], [None, None, 2])
        file = song_file.SongFile(paper(band=band))
        self.assertIsNone(song_reader.why_not(paper(band=band), file.data(), []))

    def test_an_audio_unit_and_whether_it_is_here(self):
        band = [BAND[0], BAND[1]._replace(effects=(*BAND[1].effects, ("Far Away", 0, (0.5,), "aufx", "Far1", "Some"))), *BAND[2:]]
        for version in (OLDER, LOGIC_13):
            reading = song_reader.Reading(paper(version, band))
            effect = reading.song()["tracks"][1]["effects"][0]
            self.assertEqual((effect["name"], effect["maker"], "values" in effect), ("Far Away", "Some", False))
            self.assertEqual(reading.units(), {("aufx", "Far1", "Some"): "Far Away"})
        with tempfile.TemporaryDirectory() as box:
            def lay_unit(name, info):
                inside = Path(box) / f"{name}.component/Contents"
                inside.mkdir(parents=True)
                (inside / "Info.plist").write_bytes(info)
            missing = [{"name": "Far Away", "maker": "Some"}]
            lay_unit("Broken", b"<plist><dict>")
            lay_unit("Without", plistlib.dumps({}))
            lay_unit("Near", plistlib.dumps({"AudioComponents": [{"type": "aumu", "subtype": "Far1", "manufacturer": "Some"}]}))
            self.assertEqual(song_copy.absent(reading, [Path(box), Path(box) / "none"]), missing)
            lay_unit("Far", plistlib.dumps({"AudioComponents": [{"type": "aufx", "subtype": "Far1", "manufacturer": "Some"}]}))
            self.assertEqual(song_copy.absent(reading, [Path(box)]), [])
        self.assertEqual(song_copy.absent(song_reader.Reading(paper()), []), [])

    def test_controllers_are_told_one_by_one(self):
        band = [BAND[0]._replace(regions=((1, ((0, 64, 127), (0, 60, 100, 480), (480, 64, 0))),)), *BAND[1:]]
        region = self.song(band=band)["tracks"][0]["regions"][0]
        self.assertEqual((region["notes"], region["messages"]), ([[0, 60, 100, 480]], [[0, 0xB0, 64, 127], [480, 0xB0, 64, 0]]))

    def test_two_songs(self):
        other = [BAND[0]._replace(fader=90, sends=()), BAND[1]._replace(name="Sub", regions=()), *BAND[2:]]
        said = [(d["track"], d["what"], d["now"]) for d in song_reader.compare(self.song(), self.song(band=other))]
        self.assertEqual(said, [(1, "faderDb", 0.0), (1, "send 1", None), (2, "name", "Sub"), (2, "region", None)])
        self.assertEqual(song_reader.compare(self.song(), self.song(LOGIC_13)), [])
        later = [BAND[0], BAND[1]._replace(points=((0, 90), (BAR + 1, 45.25))), *BAND[2:]]
        self.assertEqual([(d["what"], len(d["was"]["points"]), len(d["now"]["points"])) for d in song_reader.compare(self.song(), self.song(band=later))], [("automation", 2, 2)])
        swapped = [BAND[1], BAND[0], *BAND[2:]]  # other channels, so nothing is the same
        self.assertIn("name", {d["what"] for d in song_reader.compare(self.song(), self.song(band=swapped))})


class FromOutside(OnDisk):
    """As src/song-file.ts calls it: a line in, a line out."""
    def ask(self, **asked):
        out = subprocess.run([sys.executable, "-E", "-s", "-S", "-B", str(SOURCE / "song_copy.py")], input=json.dumps(asked) + "\n", capture_output=True, text=True)
        self.assertEqual((out.stderr, out.returncode, out.stdout.count("\n")), ("", 0, 1))
        return json.loads(out.stdout)

    def test_all_four_jobs(self):
        song = str(lay(self.songs))
        copy = self.ask(do="copy", song=song, keep=str(self.keep), name="Try")["copy"]
        self.assertEqual(self.ask(do="change", song=copy, keep=str(self.keep), changes=[{"set": "pan", "track": 1, "called": "Keys", "to": 10}])["bytes"], 1)
        self.assertEqual([(d["called"], d["what"], d["was"], d["now"]) for d in self.ask(do="compare", song=song, **{"with": copy})["differs"]], [("Keys", "pan", -10, 10)])
        said = self.ask(do="read", song=copy)
        self.assertEqual((said["tracks"][0]["pan"], said["absent"], said["wrong"]), (10, [], None))
        self.assertIn("has 4 rows, but says that it has 3", self.ask(do="read", song=str(lay(self.songs, "Cut", lets=3)))["wrong"])
        self.assertIn("isn't a copy", self.ask(do="change", song=song, keep=str(self.keep), changes=[{"set": "pan", "track": 1, "to": 1}])["refused"])
        self.assertEqual(self.ask(do="rehearse", song=song, changes=[{"set": "pan", "track": 1, "to": 1}])["changed"][0]["now"], 1)
        self.assertEqual(self.ask(do="rehearse", song=song, changes=[{"set": "pan", "track": 1, "to": 1}, {"set": "pan", "track": 1, "to": 99}])["at"], 1)
        self.assertIn("no saved song", self.ask(do="read", song=str(self.songs / "None.logicx"))["refused"])


if __name__ == "__main__":
    unittest.main()
