"""What src/mac/song_copy.py, song_file.py and song_reader.py do with saved songs. mac.test.ts runs this; it needs no Mac and no Logic. All songs are made up."""
import json, os, plistlib, subprocess, sys, tempfile, unittest
from pathlib import Path

sys.dont_write_bytecode = True
SOURCE = Path(__file__).resolve().parent.parent / "src/mac"
sys.path[:0] = [str(Path(__file__).resolve().parent), str(SOURCE)]
import song_copy, song_file, song_reader
from paper_song import BAND, BAR, LOGIC_13, OLDER, lay, paper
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
        self.assertEqual(said, {"copy": str(self.songs / "Made up (copy).logicx"), "of": str(song), "savedBy": "an older Logic", "tracks": 3, "canChange": True})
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

    def test_a_song_that_would_lose_tracks_isnt_copied(self):
        song = lay(self.songs, says=2)
        self.assertIn("lies in", self.refused("Logic would lose some", song_copy.copy, str(song), str(self.keep)))
        self.assertFalse((self.songs / "Made up (copy).logicx").exists())
        self.assertFalse((self.keep / "copies.jsonl").exists())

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
        self.change(song, {"set": "name", "track": 2, "to": "Tiefer Baß"}, {"set": "mute", "track": 2, "to": False}, {"set": "pan", "track": 3, "to": -64}, {"set": "fader", "track": 4, "to": None})
        self.change(song, {"set": "fader", "track": 2, "called": "Tiefer Baß", "to": 6})
        t = song_copy.load(str(song)).song()["tracks"]
        self.assertEqual((t[1]["name"], t[1]["muted"], t[1]["faderDb"], t[2]["pan"], t[3]["faderDb"]), ("Tiefer Baß", False, 5.98, -64, None))
        self.assertEqual([r["notes"] for r in t[1]["regions"]], [[[0, 36, 110, 1920]]])

    def test_a_line_that_moves_the_fader_is_told(self):
        song = self.copied()
        said = self.change(song, {"set": "fader", "track": 1, "to": 0}, {"set": "fader", "track": 2, "to": 0}, {"set": "mute", "track": 2, "to": False})["changed"]
        self.assertEqual([one.get("automated") for one in said], [None, True, None])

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
        sizes = [(p.kind, i, len(p.body)) for i, p in enumerate(song_file.SongFile(paper()).pieces)]
        for kind, i, size in sizes:
            for at in {0, size // 2, size - 1}:
                def spoil(file): file.pieces[i].body[at] ^= 1
                self.assertIn("nobody wanted to change", self.why(spoil, {"set": "fader", "track": 1, "to": -4}) or f"not found: {kind} {at}")

    def test_the_right_place_with_a_wrong_value(self):
        def spoil(file): self.body(file, "AuCO")[85] = 40
        self.assertIn("faderDb of 'Keys'", self.why(spoil, {"set": "fader", "track": 1, "to": -4}))

    def test_the_wrong_track(self):
        file = song_file.SongFile(paper())
        done = file.change({"set": "pan", "track": 2, "to": 5})
        self.assertIn("nobody wanted to change", song_reader.why_not(paper(), file.data(), [{**done, "track": 1}]))

    def test_a_part_that_is_gone(self):
        self.assertIn("came or went", self.why(lambda f: f.pieces.pop(), {"set": "fader", "track": 1, "to": -4}))


class Reading(unittest.TestCase):
    def song(self, *args, **more): return song_reader.Reading(paper(*args, **more)).song()

    def test_all_that_is_in_it_whoever_saved_it(self):
        old, new = self.song(OLDER), self.song(LOGIC_13)
        self.assertEqual((old.pop("savedBy"), new.pop("savedBy")), ("an older Logic", "Logic 13"))
        self.assertEqual(old, new)
        keys, bass, voice, main = old["tracks"]
        self.assertEqual({k: keys[k] for k in ("track", "name", "kind", "faderDb", "pan", "muted")}, {"track": 1, "name": "Keys", "kind": "instrument", "faderDb": -0.9, "pan": -10, "muted": False})
        self.assertEqual((keys["instrument"]["name"], keys["instrument"]["values"], [(e["slot"], e["name"], e["values"]) for e in keys["effects"]]), ("Synth", [1.0, 0.5], [(1, "Echo", [0.25])]))
        self.assertEqual(keys["sends"], [{"send": 1, "bus": 2, "db": -6.9}])
        self.assertEqual([(r["at"], r["ticks"], r["notes"]) for r in keys["regions"]], [(0, BAR, [[0, 60, 100, 480], [960, 64, 90, 480]]), (2 * BAR, BAR, [[0, 67, 80, 960]])])
        self.assertEqual((bass["muted"], [(e["of"], e["knob"], e["points"]) for e in bass["lines"]]), (True, [("volume", 7, 2)]))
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
        self.assertEqual([(d["what"], d["was"]["points"], d["now"]["points"]) for d in song_reader.compare(self.song(), self.song(band=later))], [("automation", 2, 2)])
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
        self.assertEqual(self.ask(do="read", song=copy)["tracks"][0]["pan"], 10)
        self.assertIn("isn't a copy", self.ask(do="change", song=song, keep=str(self.keep), changes=[{"set": "pan", "track": 1, "to": 1}])["refused"])
        self.assertIn("no saved song", self.ask(do="read", song=str(self.songs / "None.logicx"))["refused"])


if __name__ == "__main__":
    unittest.main()
