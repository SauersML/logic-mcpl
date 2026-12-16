"""What src/mac/front.py does while Logic comes to the front by itself. mac.test.ts runs this; it needs no Mac."""
import sys, threading, time, unittest
from unittest import mock

sys.dont_write_bytecode = True
from cardboard import CardboardMac, helper, menu
from front import Front
from windows import Windows

HOME = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}
BOUNCE = "File > Bounce > Project or Section…"
OTHER, LOGIC = 5, 77


class Background(unittest.TestCase):
    """Whatever an order does, the program that a person works in is in front afterwards."""
    def setUp(self):
        self.mac, self.time = CardboardMac(), 100.0
        self.windows = Windows(self.mac, lambda: False, self.pass_time, lambda: self.time)
        self.front = Front(self.mac, lambda: False, self.pass_time, lambda: self.time)
        self.goes()

    def pass_time(self, seconds):
        self.time += seconds

    def comes(self):
        """Logic comes to the front, and not because we have put it there."""
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"] = True, False

    def goes(self):
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"] = False, True

    def ask(self, do, **more):
        return helper.answer(self.windows, {"do": do, "seen": HOME, **more}, None, self.front)

    def item(self, **more):
        """A menu item that brings Logic to the front."""
        self.mac.logic["AXMenuBar"]["AXChildren"][0]["AXChildren"][0]["AXChildren"].append(
            menu("Bounce", {"AXTitle": "Project or Section…", "AXEnabled": True, "does": self.comes, **more}))
        return BOUNCE.split(" > ")

    def test_after_each_order_the_front_program_is_the_one_from_before(self):
        from helper_test import Orders
        does = lambda *_: self.comes() or {"result": None}
        for do in {*helper.PRESSES, *Orders.HARMLESS} - {*helper.NOT_LOGIC}:
            with self.subTest(do), mock.patch.object(helper, "done", does):
                self.ask(do, path=["File", "New"])
                self.assertEqual(self.mac.front_program(), OTHER)

    def test_a_menu_item_that_brings_logic_forward(self):
        path = self.item()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
        self.assertEqual((self.mac.pressed, self.mac.front_program()), (["Project or Section…", "the other to the front"], OTHER))
        self.assertEqual(self.ask("back"), {"result": "Logic came to the front by itself for 0.0 s. The program that was there before is in front again."})
        self.assertEqual(self.ask("back"), {"result": None})  # it is told once

    def test_the_watcher_gives_the_front_back_while_logic_is_still_answering(self):
        self.front = Front(self.mac)
        threading.Thread(target=self.front.watch, daemon=True).start()
        seen = []

        def slow(*_):
            self.comes()
            for _ in range(200):
                time.sleep(0.01)
                if self.mac.front_program() == OTHER:
                    break
            seen.append(self.mac.front_program())
            return {"result": "pressed"}
        with mock.patch.object(helper, "done", slow):
            self.ask("menu", path=["File", "New"])
        self.assertEqual(seen, [OTHER])
        self.assertRegex(self.ask("back")["result"], r"^Logic came to the front by itself for 0\.\d s\.")

    def test_how_long_it_was_there_and_whether_a_key_went_down(self):
        for seconds, keys, says in ((0.2, 0, r"^Logic came to the front by itself for 0\.2 s\. The program that was there before is in front again\.$"),
                                    (0.8, 0, r"^Careful: Logic came to the front by itself for 0\.8 s\. That is longer than it should be\. No key went down meanwhile\.$"),
                                    (0.2, 1, r"^Careful: .* for 0\.2 s, and a key went down meanwhile\. That can have gone into Logic, "), (0.2, 3, "and 3 keys went down")):
            with self.subTest(says):
                self.goes()
                self.front.before("New")
                self.mac.other["comes"] = lambda: None  # macOS takes a while
                self.comes()
                self.front.look()
                self.time += seconds
                self.mac.keys[0] += keys
                self.goes()
                self.front.look()
                self.assertRegex(self.front.back(), says)

    def test_what_brings_logic_forward_waits_for_a_gap(self):
        self.windows.front()  # that takes a while the first time
        at, began = [], self.time
        path = self.item(does=lambda: at.append(self.time) or self.comes())
        self.mac.touched = lambda: self.time - began - 5  # the last key goes down after five seconds
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
        self.assertAlmostEqual(at[0] - began, 8, delta=0.2)
        self.mac.pressed.clear()
        self.mac.touched = 0.5  # somebody types all the time
        self.assertRegex(self.ask("menu", path=path)["error"], r"^File > Bounce > Project or Section… brings Logic to the front for a moment, and in 20 seconds .* A key could have gone into Logic\. Nothing was pressed\.$")
        self.assertEqual(self.mac.pressed, [])
        waited = self.time
        self.assertEqual(self.ask("menu", path=["File", "New"]), {"result": "pressed"})  # this one isn't known to
        self.mac.person = True
        self.comes()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})  # they are in Logic themselves
        self.assertLess(self.time - waited, 2)

    def test_the_button_bounce_needs_only_a_short_pause(self):
        with mock.patch.object(helper, "done", lambda *_: self.comes() or {"result": "unknown"}):
            self.mac.touched = 0.6
            self.assertEqual((self.ask("bounce"), self.mac.front_program()), ({"result": "unknown"}, OTHER))
            self.mac.touched = 0.1
            self.assertRegex(self.ask("bounce")["error"], r'^The button "bounce" brings Logic to the front for a moment, and in 20 seconds .* for 0\.5 s\. A key could have gone into Logic\. Nothing was pressed\.$')

    def test_what_did_it_once_is_known_from_then_on(self):
        self.ask("menu", path=["File", "New"])
        self.assertNotIn("File > New", self.front.comes)
        self.time += 1
        self.ask("front")  # the server looks what came of it
        self.comes()
        self.front.look()
        self.assertIn("File > New", self.front.comes)
        self.goes()
        self.ask("pane", name="Mixer", shown=True)
        self.time += 10
        self.comes()
        self.front.look()
        self.assertNotIn("Mixer", self.front.comes)  # too long ago

    def test_a_window_that_comes_later_is_seen_as_well(self):
        self.mac.other["AXFocusedWindow"] = {"AXTitle": "a letter"}
        self.front.before()
        self.time += 15  # a song takes a while to open
        self.comes()
        self.front.look()
        self.assertEqual((self.mac.pressed, self.mac.front_program()), (["the other to the front", "AXRaise"], OTHER))
        self.time += 6  # by now it isn't because of us
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.front_program(), LOGIC)

    def test_a_song_that_opens_is_watched_for_longer(self):
        with mock.patch.object(helper, "done", lambda *_: {"result": "pressed"}):
            self.ask("open", path="/Users/x/Porch.logicx")
            self.ask("front")  # that doesn't make it shorter
        self.time += 50
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.front_program(), OTHER)

    def test_a_logic_that_is_only_starting_is_watched_as_well(self):
        """It comes about 12 seconds after its start, for up to 5 seconds, although `open -g` was to leave it behind [measured]."""
        nobody = lambda: self.mac.other.update(AXFrontmost=False)  # the person has started Logic: it is the one in front, and has no window yet
        for what, running, prepare, ends in (("just started", 5, self.goes, OTHER), ("it ran before", 3600, self.goes, LOGIC), ("the person started it", 5, nobody, LOGIC)):
            with self.subTest(what):
                turns = iter((False, True))
                self.front = Front(self.mac, lambda: next(turns), self.pass_time, lambda: self.time)
                self.goes()
                prepare()
                self.mac.running = running
                self.front.starts()
                self.front.watch()  # once round
                self.time += 40
                self.comes()
                self.front.look()
                self.assertEqual(self.mac.front_program(), ends)

    def test_who_chooses_logic_has_it(self):
        self.front.before("New")
        self.mac.person = True
        self.comes()
        self.front.look()
        self.assertEqual((self.mac.pressed, self.mac.front_program()), ([], LOGIC))
        self.assertNotIn("New", self.front.comes)  # that was them, not the menu item
        self.assertRegex(self.ask("back")["result"], r"^Logic is in front now\. Someone clicked or pressed a key just as it came up, so it was left there\.$")
        self.mac.person = False
        self.ask("front")  # they are in Logic now, and stay there
        self.assertEqual((self.mac.pressed, self.mac.front_program(), self.ask("back")), ([], LOGIC, {"result": None}))

    def test_it_is_put_back_twice_and_never_again_and_again(self):
        self.front.before("New")
        self.mac.other["comes"] = lambda: None  # it doesn't come back
        self.comes()
        for _ in range(100):
            self.front.look()
            self.time += 0.1
        self.assertEqual((self.mac.pressed, self.mac.front_program()), (["the other to the front"] * 2, LOGIC))
        self.assertRegex(self.front.back(), "^Logic came to the front by itself and is still there: ")

    def test_who_was_in_logic_from_the_start_stays_there(self):
        path = self.item()
        self.comes()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
        self.assertEqual((self.mac.pressed, self.ask("back"), self.front.watching()), (["Project or Section…"], {"result": None}, False))

    def test_whether_a_person_is_at_work_in_logic(self):
        person = lambda: self.ask("person")["result"]
        self.assertIs(person(), False)  # they are elsewhere
        self.front.before("New")
        self.mac.other["comes"] = lambda: None
        self.comes()
        self.front.look()
        self.assertIs(person(), False)  # it came by itself, and they were typing elsewhere
        self.time += 60
        self.assertIs(person(), True)
        self.mac.quiet = 6
        self.assertIs(person(), False)  # it is in front, but nobody is there
        self.assertEqual(self.mac.pressed, ["the other to the front"])

    def test_a_mistake_of_the_guard_costs_nobody_their_answer(self):
        self.mac.on_top = lambda: 1 / 0
        with mock.patch("traceback.print_exc") as printed:
            self.assertEqual(self.ask("menu", path=["File", "New"]), {"result": "pressed"})
        self.assertGreater(printed.call_count, 0)


if __name__ == "__main__":
    unittest.main()
