"""Sounds for Patina Test, put into a folder of this test's own and taken back. mac.test.ts runs this; it needs no Mac."""
import json, os, plistlib, sys, tempfile, unittest
from pathlib import Path

sys.dont_write_bytecode = True
import cardboard  # knows where src/mac is
import presets
from windows import Refused


def preset(**other):
    codes = {key: int.from_bytes(code.encode(), "big") if isinstance(code, str) else code for key, code in {**presets.CODES, **other}.items()}
    return plistlib.dumps({"name": "pad", **codes})


class Sounds(unittest.TestCase):
    def setUp(self):
        room = tempfile.TemporaryDirectory()
        self.addCleanup(room.cleanup)
        self.root = Path(room.name).resolve()
        (self.root / "Presets").mkdir()
        self.place = self.root / "Presets/Sauers/Patina Test"
        self.pad, self.sub = self.root / "Clocks pad.aupreset", self.root / "Clocks sub.aupreset"
        self.pad.write_bytes(preset())
        self.sub.write_bytes(preset() + b"\n")

    def files(self):
        return sorted(str(path.relative_to(self.root / "Presets")) for path in (self.root / "Presets").rglob("*"))

    def test_put_and_taken_back_there_is_no_trace(self):
        self.assertEqual(presets.put([self.pad], [], self.place), [["Clocks pad"]])
        self.assertEqual(presets.put([self.pad, self.sub], ["logic-mcpl", "Clocks"], self.place), [["logic-mcpl", "Clocks", "Clocks pad"], ["logic-mcpl", "Clocks", "Clocks sub"]])
        self.assertEqual((self.place / "logic-mcpl/Clocks/Clocks sub.aupreset").read_bytes(), self.sub.read_bytes())
        self.assertEqual(presets.take_back(self.place), (["Clocks pad.aupreset", "logic-mcpl/Clocks/Clocks pad.aupreset", "logic-mcpl/Clocks/Clocks sub.aupreset"], []))
        self.assertEqual(self.files(), [])

    def test_a_second_time_nothing_happens(self):
        presets.put([self.pad], [], self.place)
        before = (self.place / presets.LIST).read_bytes()
        self.assertEqual(presets.put([self.pad, self.pad], [], self.place), [["Clocks pad"], ["Clocks pad"]])  # two tracks can share a sound
        self.assertEqual((self.place / presets.LIST).read_bytes(), before)

    def test_what_was_there_stays_there(self):
        self.place.mkdir(parents=True)
        (self.place / "Clocks pad.aupreset").write_bytes(self.pad.read_bytes())  # the same, but not from us
        (self.place / "Clocks sub.aupreset").write_bytes(b"somebody's own")
        presets.put([self.pad], [], self.place)
        with self.assertRaisesRegex(Refused, "^There is another file called Clocks sub.aupreset in .*Patina Test, and nothing is ever written over a file there$"):
            presets.put([self.pad, self.sub], [], self.place)
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertEqual(self.files(), ["Sauers", "Sauers/Patina Test", "Sauers/Patina Test/Clocks pad.aupreset", "Sauers/Patina Test/Clocks sub.aupreset"])
        self.assertEqual((self.place / "Clocks sub.aupreset").read_bytes(), b"somebody's own")

    def test_a_newer_sound_takes_the_place_of_our_older_one(self):
        presets.put([self.pad, self.sub], ["logic-mcpl"], self.place)
        self.pad.write_bytes(preset(version=2))
        self.assertEqual(presets.put([self.pad, self.sub], ["logic-mcpl"], self.place), [["logic-mcpl", "Clocks pad"], ["logic-mcpl", "Clocks sub"]])
        self.assertEqual((self.place / "logic-mcpl/Clocks pad.aupreset").read_bytes(), self.pad.read_bytes())
        self.assertEqual(presets.take_back(self.place), (["logic-mcpl/Clocks pad.aupreset", "logic-mcpl/Clocks sub.aupreset"], []))
        self.assertEqual(self.files(), [])

    def test_a_newer_sound_leaves_our_older_one_if_somebody_has_changed_it(self):
        presets.put([self.pad, self.sub], [], self.place)
        (self.place / "Clocks sub.aupreset").write_bytes(b"better now")
        before = (self.place / presets.LIST).read_bytes()
        old = self.pad.read_bytes()
        self.pad.write_bytes(preset(version=2))
        self.sub.write_bytes(preset(version=2))
        with self.assertRaisesRegex(Refused, "^There is another file called Clocks sub.aupreset in "):
            presets.put([self.pad, self.sub], [], self.place)
        self.assertEqual([(self.place / name).read_bytes() for name in ("Clocks pad.aupreset", "Clocks sub.aupreset", presets.LIST)], [old, b"better now", before])

    def test_two_different_sounds_of_one_name_are_refused(self):
        (self.root / "other").mkdir()
        other = self.root / "other/Clocks pad.aupreset"
        other.write_bytes(preset(version=2))
        for there in ([], ["Sauers", "Sauers/Patina Test", f"Sauers/Patina Test/{presets.LIST}", "Sauers/Patina Test/Clocks pad.aupreset"]):
            with self.assertRaisesRegex(Refused, "^Two different sounds are called Clocks pad.aupreset$"):
                presets.put([self.pad, other], [], self.place)
            self.assertEqual(self.files(), there)
            presets.put([self.pad], [], self.place)
        self.assertEqual((self.place / "Clocks pad.aupreset").read_bytes(), self.pad.read_bytes())

    def test_what_somebody_has_changed_is_no_longer_ours(self):
        presets.put([self.pad, self.sub], ["logic-mcpl"], self.place)
        (self.place / "logic-mcpl/Clocks pad.aupreset").write_bytes(b"better now")
        self.assertEqual(presets.take_back(self.place), (["logic-mcpl/Clocks sub.aupreset"], ["logic-mcpl/Clocks pad.aupreset"]))
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertEqual((self.place / "logic-mcpl/Clocks pad.aupreset").read_bytes(), b"better now")

    def test_nothing_is_copied_if_one_of_them_is_wrong(self):
        self.sub.write_bytes(preset(subtype="Ptna"))
        for wrong, why in ((self.sub, "Clocks sub.aupreset is no sound for Patina Test"), (self.root / "no.aupreset", "no.aupreset can't be read .No such file or directory.")):
            with self.assertRaisesRegex(Refused, f"^{why}$"):
                presets.put([self.pad, wrong], [], self.place)
        for name in ("..", "a/b", "", ".hidden"):
            with self.assertRaisesRegex(Refused, "can't be the name of a folder for sounds$"):
                presets.put([self.pad], ["logic-mcpl", name], self.place)
        self.assertEqual(self.files(), [])

    def test_a_list_that_names_other_places_deletes_nothing_there(self):
        presets.put([self.pad], [], self.place)
        mark = presets.fingerprint(self.pad.read_bytes())
        (self.root / "empty").mkdir()
        (self.place / presets.LIST).write_text(json.dumps({"files": {"../../../Clocks pad.aupreset": mark, str(self.pad): mark}, "folders": ["../../../empty"]}))
        self.assertEqual(presets.take_back(self.place), ([], []))
        self.assertTrue(self.pad.exists() and (self.root / "empty").exists())

    def test_without_a_readable_list_nothing_is_done(self):
        presets.put([self.pad], [], self.place)
        (self.place / presets.LIST).write_text("{")
        for step in (lambda: presets.put([self.sub], [], self.place), lambda: presets.take_back(self.place)):
            with self.assertRaisesRegex(Refused, "can't be read, so nobody knows which are ours$"):
                step()
        self.assertFalse((self.place / "Clocks sub.aupreset").exists())

    def test_it_is_the_one_folder_that_we_may_use(self):
        self.assertEqual(presets.PLACE.relative_to(Path.home()).as_posix(), "Library/Audio/Presets/Sauers/Patina Test")

    @unittest.skipIf(os.geteuid() == 0, "root may write everywhere")
    def test_a_disk_that_refuses_is_a_reason_and_no_mistake_of_ours(self):
        (self.root / "Presets").chmod(0o555)
        self.addCleanup((self.root / "Presets").chmod, 0o755)
        with self.assertRaisesRegex(Refused, "^Clocks pad.aupreset can't be put into .*Patina Test .Permission denied.$"):
            presets.offer(str(self.pad), "Patina Test", ["logic-mcpl"], self.place)


if __name__ == "__main__":
    unittest.main()
