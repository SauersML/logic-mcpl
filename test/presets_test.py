"""Sounds for Patina Test, put into a folder of this test's own and taken back. mac.test.ts runs this; it needs no Mac."""
import json, plistlib, sys, tempfile, unittest
from pathlib import Path

sys.dont_write_bytecode = True
import cardboard  # knows where src/mac is
import presets
from windows import Refused


def preset(**other):
    codes = {key: int.from_bytes(code.encode(), "big") if isinstance(code, str) else code for key, code in {**presets.CODES, **other}.items()}
    return plistlib.dumps({"name": "pad", **codes})


class Sounds(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        room = tempfile.TemporaryDirectory()
        self.addCleanup(room.cleanup)
        self.root = Path(room.name).resolve()
        (self.root / "Presets").mkdir()
        self.place, self.older = self.root / "Presets/Sauers/Patina Test", self.root / "ours/older sounds"
        self.pad, self.sub = self.root / "Clocks pad.aupreset", self.root / "Clocks sub.aupreset"
        self.pad.write_bytes(preset())
        self.sub.write_bytes(preset() + b"\n")

    def put(self, files, inside=()):
        ways, self.moved = presets.put(files, inside, self.place, self.older)
        return ways

    def files(self):
        return sorted(str(path.relative_to(self.root / "Presets")) for path in (self.root / "Presets").rglob("*"))

    def test_put_and_taken_back_there_is_no_trace(self):
        self.assertEqual(self.put([self.pad], []), [["Clocks pad"]])
        self.assertEqual(self.put([self.pad, self.sub], ["logic-mcpl", "Clocks"]), [["logic-mcpl", "Clocks", "Clocks pad"], ["logic-mcpl", "Clocks", "Clocks sub"]])
        self.assertEqual((self.place / "logic-mcpl/Clocks/Clocks sub.aupreset").read_bytes(), self.sub.read_bytes())
        self.assertEqual(presets.take_back(self.place), (["Clocks pad.aupreset", "logic-mcpl/Clocks/Clocks pad.aupreset", "logic-mcpl/Clocks/Clocks sub.aupreset"], []))
        self.assertEqual(self.files(), [])

    def test_a_second_time_nothing_happens(self):
        self.put([self.pad], [])
        before = (self.place / presets.LIST).read_bytes()
        self.assertEqual(self.put([self.pad, self.pad], []), [["Clocks pad"], ["Clocks pad"]])  # two tracks can share a sound
        self.assertEqual((self.place / presets.LIST).read_bytes(), before)

    def test_what_was_there_stays_there(self):
        self.place.mkdir(parents=True)
        (self.place / "Clocks pad.aupreset").write_bytes(self.pad.read_bytes())  # the same, but not from us
        (self.place / "Clocks sub.aupreset").write_bytes(b"somebody's own")
        self.put([self.pad], [])
        with self.assertRaisesRegex(Refused, "^There is another file called Clocks sub.aupreset in .*Patina Test, and nothing is ever written over a file there$"):
            self.put([self.pad, self.sub], [])
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertEqual(self.files(), ["Sauers", "Sauers/Patina Test", "Sauers/Patina Test/Clocks pad.aupreset", "Sauers/Patina Test/Clocks sub.aupreset"])
        self.assertEqual((self.place / "Clocks sub.aupreset").read_bytes(), b"somebody's own")

    def test_a_newer_sound_takes_the_place_of_our_older_one(self):
        self.put([self.pad, self.sub], ["logic-mcpl"])
        self.assertEqual(self.moved, {})
        old = self.pad.read_bytes()
        self.pad.write_bytes(preset(version=2))
        self.assertEqual(self.put([self.pad, self.sub], ["logic-mcpl"]), [["logic-mcpl", "Clocks pad"], ["logic-mcpl", "Clocks sub"]])
        kept = self.older / f"Clocks pad {presets.fingerprint(old)[:8]}.aupreset"
        self.assertEqual((self.moved, kept.read_bytes()), ({"logic-mcpl/Clocks pad": str(kept)}, old))
        self.assertEqual((self.place / "logic-mcpl/Clocks pad.aupreset").read_bytes(), self.pad.read_bytes())
        self.assertEqual(presets.take_back(self.place), (["logic-mcpl/Clocks pad.aupreset", "logic-mcpl/Clocks sub.aupreset"], []))
        self.assertEqual((self.files(), kept.read_bytes()), ([], old))

    def test_the_same_older_sound_a_second_time_is_kept_once(self):
        old, new = self.pad.read_bytes(), preset(version=2)
        for data in (old, new, old, new):
            self.pad.write_bytes(data)
            self.put([self.pad])
        self.assertEqual(sorted(path.read_bytes() for path in self.older.iterdir()), sorted([old, new]))
        self.assertEqual((self.place / "Clocks pad.aupreset").read_bytes(), new)

    def test_if_the_older_one_cannot_be_kept_it_is_not_replaced(self):
        self.put([self.pad, self.sub])
        old = [self.pad.read_bytes(), self.sub.read_bytes()]
        for file in (self.pad, self.sub):
            file.write_bytes(preset(version=2))
        self.older.mkdir(parents=True)
        other = self.older / f"Clocks sub {presets.fingerprint(old[1])[:8]}.aupreset"
        other.write_bytes(b"somebody's own")
        with self.assertRaisesRegex(Refused, "^Our older Clocks sub.aupreset can't be kept as .*, because another file is there, so it wasn't replaced. Clocks pad was replaced before that, and the older one is .*Clocks pad [0-9a-f]{8}.aupreset now$"):
            self.put([self.pad, self.sub])
        self.assertEqual([(self.place / "Clocks sub.aupreset").read_bytes(), other.read_bytes()], [old[1], b"somebody's own"])
        self.older = self.pad / "no folder"
        with self.assertRaisesRegex(Refused, "^Our older Clocks sub.aupreset can't be moved to .* .Not a directory., so it wasn't replaced$"):
            self.put([self.sub])
        self.assertEqual((self.place / "Clocks sub.aupreset").read_bytes(), old[1])
        self.assertEqual(presets.take_back(self.place), (["Clocks pad.aupreset", "Clocks sub.aupreset"], []))

    def test_a_newer_sound_leaves_our_older_one_if_somebody_has_changed_it(self):
        self.put([self.pad, self.sub], [])
        (self.place / "Clocks sub.aupreset").write_bytes(b"better now")
        before = (self.place / presets.LIST).read_bytes()
        old = self.pad.read_bytes()
        self.pad.write_bytes(preset(version=2))
        self.sub.write_bytes(preset(version=2))
        with self.assertRaisesRegex(Refused, "^There is another file called Clocks sub.aupreset in "):
            self.put([self.pad, self.sub], [])
        self.assertEqual([(self.place / name).read_bytes() for name in ("Clocks pad.aupreset", "Clocks sub.aupreset", presets.LIST)], [old, b"better now", before])

    def test_two_different_sounds_of_one_name_are_refused(self):
        (self.root / "other").mkdir()
        other = self.root / "other/Clocks pad.aupreset"
        other.write_bytes(preset(version=2))
        for there in ([], ["Sauers", "Sauers/Patina Test", f"Sauers/Patina Test/{presets.LIST}", "Sauers/Patina Test/Clocks pad.aupreset"]):
            with self.assertRaisesRegex(Refused, "^Two different sounds are called Clocks pad.aupreset$"):
                self.put([self.pad, other], [])
            self.assertEqual(self.files(), there)
            self.put([self.pad], [])
        self.assertEqual((self.place / "Clocks pad.aupreset").read_bytes(), self.pad.read_bytes())

    def test_what_somebody_has_changed_is_no_longer_ours(self):
        self.put([self.pad, self.sub], ["logic-mcpl"])
        (self.place / "logic-mcpl/Clocks pad.aupreset").write_bytes(b"better now")
        self.assertEqual(presets.take_back(self.place), (["logic-mcpl/Clocks sub.aupreset"], ["logic-mcpl/Clocks pad.aupreset"]))
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertEqual((self.place / "logic-mcpl/Clocks pad.aupreset").read_bytes(), b"better now")

    def test_nothing_is_copied_if_one_of_them_is_wrong(self):
        self.sub.write_bytes(preset(subtype="Ptna"))
        for wrong, why in ((self.sub, "Clocks sub.aupreset is no sound for Patina Test"), (self.root / "no.aupreset", "no.aupreset can't be read .No such file or directory.")):
            with self.assertRaisesRegex(Refused, f"^{why}$"):
                self.put([self.pad, wrong], [])
        for name in ("..", "a/b", "", ".hidden"):
            with self.assertRaisesRegex(Refused, "can't be the name of a folder for sounds$"):
                self.put([self.pad], ["logic-mcpl", name])
        self.assertEqual(self.files(), [])

    def test_a_list_that_names_other_places_deletes_nothing_there(self):
        self.put([self.pad], [])
        mark = presets.fingerprint(self.pad.read_bytes())
        (self.root / "empty").mkdir()
        (self.place / presets.LIST).write_text(json.dumps({"files": {"../../../Clocks pad.aupreset": mark, str(self.pad): mark}, "folders": ["../../../empty"]}))
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertTrue(self.pad.exists() and (self.root / "empty").exists())

    def test_without_a_readable_list_nothing_is_done(self):
        self.put([self.pad], [])
        (self.place / presets.LIST).write_text("{")
        for step in (lambda: self.put([self.sub], []), lambda: presets.take_back(self.place)):
            with self.assertRaisesRegex(Refused, "can't be read, so nobody knows which are ours$"):
                step()
        self.assertFalse((self.place / "Clocks sub.aupreset").exists())

    def test_it_is_the_one_folder_that_we_may_use(self):
        self.assertEqual(presets.PLACE.relative_to(Path.home()).as_posix(), "Library/Audio/Presets/Sauers/Patina Test")
        self.assertEqual(presets.OLDER.relative_to(Path.home()).as_posix(), "Library/Application Support/logic-mcpl/older sounds")

    def test_a_disk_that_refuses_is_a_reason_and_no_mistake_of_ours(self):
        (self.root / "Presets").chmod(0o555)
        self.addCleanup((self.root / "Presets").chmod, 0o755)
        try:
            (self.root / "Presets/may we").mkdir()
        except PermissionError:
            pass
        else:  # as root, and in some containers under any name
            self.skipTest("here we may write everywhere")
        with self.assertRaisesRegex(Refused, "^Clocks pad.aupreset can't be put into .*Patina Test .Permission denied.$"):
            presets.offer(str(self.pad), "Patina Test", ["logic-mcpl"], self.place, self.older)


if __name__ == "__main__":
    unittest.main()
