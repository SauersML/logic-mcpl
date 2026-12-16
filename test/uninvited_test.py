"""What src/mac/uninvited.py does when Logic opens a plug-in's window by itself. mac.test.ts runs this; it needs no Mac."""
import sys, threading, time, unittest
from unittest import mock

sys.dont_write_bytecode = True
from cardboard import CardboardMac, helper
from front import Front
from uninvited import Uninvited
from windows import Windows

HOME = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}
NEW_TRACK = "Track > New Software Instrument Track"


class Guard(unittest.TestCase):
    def setUp(self):
        self.mac, self.time = CardboardMac(), 100.0
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"] = False, True  # the person works elsewhere
        self.guard = Uninvited(self.mac, lambda: False, self.pass_time, lambda: self.time)

    def pass_time(self, seconds):
        self.time += seconds

    def comes(self, number, stays=False, parts=("View", "bypass")):
        """A window over the song's, as a plug-in's looks in Logic 13.0.1."""
        role = {"View": "AXMenuButton"}
        window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXTitle": "Nylon", "number": number,
                  "AXChildren": [{"AXRole": role.get(name, "AXCheckBox"), "AXDescription": name} for name in parts]}
        window["AXCloseButton"] = {"AXTitle": f"close {number}", "does": lambda: stays or self.goes(window)}
        self.mac.logic["AXWindows"].insert(0, window)
        self.mac.numbers.append(number)
        return window

    def goes(self, window):
        self.mac.logic["AXWindows"][:] = [one for one in self.mac.logic["AXWindows"] if one is not window]
        self.mac.numbers.remove(window["number"])

    def looks(self, seconds):
        for _ in range(round(seconds * 10)):
            self.time += 0.1
            self.guard.look()

    def test_a_new_one_is_closed_and_no_other(self):
        self.comes(7)  # the person has this one open
        self.guard.before("insert")
        self.looks(2)
        self.assertEqual(self.mac.asked, [])  # Logic isn't asked as long as nothing comes
        self.comes(8)
        self.looks(1)
        self.assertEqual((self.mac.pressed, self.mac.numbers), (["close 8"], [1, 7]))
        self.assertRegex(self.guard.back(), r"^Logic opened a plug-in's window by itself, and it was closed again after 0\.\d s\.$")
        self.assertIsNone(self.guard.back())  # it is told once

    def test_it_can_come_long_after_the_order(self):
        for name in ("insert", "add", NEW_TRACK, "open"):
            with self.subTest(name):
                self.mac.pressed.clear()
                self.guard.before(name)
                self.time += 20  # a long menu
                self.guard.after(name)
                self.looks(25)
                self.comes(8)
                self.looks(2)
                self.assertEqual((self.mac.pressed, self.mac.numbers), (["close 8"], [1]))
                self.guard.back()
                self.time += 100

    def test_two_of_them(self):
        self.guard.before("open")
        self.comes(8), self.comes(9)
        self.looks(5)
        self.assertEqual((sorted(self.mac.pressed), self.mac.numbers), (["close 8", "close 9"], [1]))
        self.assertRegex(self.guard.back(), r"^Logic opened 2 plug-in windows by itself, and each was closed again, after \d\.\d s at most\.$")

    def test_logic_is_not_asked_while_something_opens(self):
        self.guard.before("insert")
        self.mac.up = [{}]  # the slot's menu
        self.comes(8)
        self.looks(3)
        self.mac.up = []
        for number in range(20, 30):  # one after the other
            self.mac.numbers.append(number)
            self.looks(0.2)
        self.assertEqual((self.mac.asked, self.mac.pressed), ([], []))
        self.looks(1)
        self.assertEqual(self.mac.pressed, ["close 8"])

    def test_after_other_orders_nothing_is_closed(self):
        for name in ("track", "rename", "File > New", "front"):
            self.guard.before(name)
            self.guard.after(name)
        self.comes(8)
        self.looks(5)
        self.assertEqual((self.mac.asked, self.mac.pressed, self.guard.back()), ([], [], None))
        self.guard.before("insert")
        self.time += 31  # too late to be ours
        self.comes(9)
        self.looks(5)
        self.assertEqual(self.mac.pressed, [])

    def test_who_opens_one_themselves_keeps_it(self):
        self.guard.before("insert")
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"], self.mac.touched = True, False, 0.2
        self.comes(8)
        self.looks(1)
        self.assertEqual((self.mac.pressed, self.mac.numbers), ([], [1, 8]))
        self.assertEqual(self.guard.back(), "A plug-in's window came up in Logic just as someone clicked there, so it was left open.")
        self.mac.touched = 60.0
        self.looks(5)
        self.assertEqual(self.mac.pressed, [])

    def test_a_click_in_another_program_opens_none_in_logic(self):
        self.guard.before("insert")
        self.mac.touched = 0.2
        self.comes(8)
        self.looks(1)
        self.assertEqual(self.mac.pressed, ["close 8"])

    def test_who_types_in_logic_is_not_disturbed(self):
        self.guard.before("insert")
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        self.comes(8)
        self.looks(3)
        self.assertEqual((self.mac.pressed, "AXWindows" in self.mac.asked), ([], False))
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
        self.looks(1)
        self.assertEqual(self.mac.pressed, ["close 8"])

    def test_the_last_window_is_never_closed(self):
        """With its last window, Logic closes the song."""
        home = self.mac.logic["AXWindows"].pop()
        self.guard.before("open")
        self.comes(8)
        self.looks(4)
        self.assertEqual(self.mac.pressed, [])
        self.mac.logic["AXWindows"].append(home)
        self.looks(2)
        self.assertEqual(self.mac.pressed, ["close 8"])

    def test_it_is_told_to_close_once(self):
        self.guard.before("insert")
        self.comes(8, stays=True)
        self.looks(1)
        self.assertEqual(self.guard.back(), "Logic opened a plug-in's window by itself. It was told to close once and is still open, so the person may have to close it.")
        self.looks(20)
        self.assertEqual((self.mac.pressed, self.guard.back()), (["close 8"], None))

    def test_what_is_no_plug_in_is_left_alone(self):
        self.guard.before("insert")
        self.comes(8, parts=("OK", "Cancel"))
        self.looks(10)
        self.assertEqual((self.mac.pressed, self.guard.back()), ([], None))
        asked = len(self.mac.asked)
        self.looks(5)
        self.assertEqual(len(self.mac.asked), asked)  # after a while Logic isn't asked about it any more

    def test_who_needs_the_window_is_not_robbed_of_it(self):
        for name in ("load", "knobs"):
            with self.subTest(name):
                self.guard.before("insert")
                self.guard.before(name)
                window = self.comes(8)
                self.looks(5)
                self.assertEqual(self.mac.pressed, [])
                self.goes(window)

    def test_it_closes_while_the_order_is_still_under_way(self):
        self.guard, windows = Uninvited(self.mac), Windows(self.mac)
        threading.Thread(target=self.guard.watch, daemon=True).start()
        there = []

        def slow(*_):
            self.comes(8)
            for _ in range(300):
                time.sleep(0.01)
                if self.mac.numbers == [1]:
                    break
            there.append(list(self.mac.numbers))
            return {"result": "pressed"}
        with mock.patch.object(helper, "done", slow):
            ask = lambda do: helper.answer(windows, {"do": do, "seen": HOME}, None, Front(self.mac), self.guard)
            self.assertEqual(ask("insert"), {"result": "pressed"})
            self.assertEqual(there, [[1]])
            self.assertRegex(ask("back")["result"], r"^Logic opened a plug-in's window by itself, and it was closed again after \d\.\d s\.$")
            self.assertEqual(ask("back"), {"result": None})

    def test_a_mistake_of_the_guard_costs_nobody_their_answer(self):
        self.mac.layers = lambda pid: 1 / 0
        with mock.patch("traceback.print_exc") as printed, mock.patch.object(helper, "done", lambda *_: {"result": "pressed"}):
            self.assertEqual(helper.answer(Windows(self.mac), {"do": "insert", "seen": HOME}, None, Front(self.mac), self.guard), {"result": "pressed"})
        self.assertGreater(printed.call_count, 0)


if __name__ == "__main__":
    unittest.main()
