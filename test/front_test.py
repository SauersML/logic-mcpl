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

    def pressed(self, name):
        """Something was pressed, and that is over."""
        self.front.before(name)
        self.front.after()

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
                self.assertEqual(self.mac.active(), OTHER)

    def test_a_menu_item_that_brings_logic_forward(self):
        path = self.item()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
        self.assertEqual((self.mac.pressed, self.mac.active()), (["Project or Section…", "the other to the front"], OTHER))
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
                if self.mac.active() == OTHER:
                    break
            seen.append(self.mac.active())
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
        self.comes()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})  # they are in Logic themselves
        self.assertLess(self.time - waited, 2)

    def test_the_button_bounce_waits_as_well(self):
        with mock.patch.object(helper, "done", lambda *_: self.comes() or {"result": "unknown"}):
            self.assertEqual((self.ask("bounce"), self.mac.active()), ({"result": "unknown"}, OTHER))
            self.mac.touched = 0.6
            self.assertRegex(self.ask("bounce")["error"], r'^The button "bounce" brings Logic to the front for a moment, and in 20 seconds .* for 3 s\. A key could have gone into Logic\. Nothing was pressed\.$')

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
        self.pressed("New")
        self.time += 14
        self.comes()
        self.front.look()
        self.assertEqual((self.mac.pressed, self.mac.active()), (["the other to the front", "AXRaise"], OTHER))
        self.time += 6  # by now it isn't because of us
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.active(), LOGIC)

    def test_after_only_reading_it_looks_for_a_moment(self):
        self.ask("front")
        self.time += 3
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.active(), LOGIC)  # who only reads brings nothing up, so that was somebody else

    def test_a_song_that_opens_is_watched_for_longer(self):
        with mock.patch.object(helper, "done", lambda *_: {"result": "pressed"}):
            self.ask("open", path="/Users/x/Porch.logicx")
            self.ask("front")  # that doesn't make it shorter
        self.time += 50
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.active(), OTHER)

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
                self.assertEqual(self.mac.active(), ends)

    def click(self, below=OTHER, on_icon=False):
        self.mac.below, self.mac.on_icon = below, on_icon
        self.look_later()
        self.mac.clicked += 1

    def tab(self):
        """Command goes down, then Tab. They look at the programs for three seconds, and only then let go of Command."""
        for keys, seconds in (((True, False), 0.1), ((True, True), 0.1), ((True, False), 3), ((False, False), 0.1)):
            self.mac.switcher = keys
            self.look_later(seconds)

    def look_later(self, seconds=0.1):
        self.time += seconds
        self.front.look()

    def test_who_chooses_logic_has_it(self):
        for how, chooses in (("its window", lambda: self.click(LOGIC)), ("its icon", lambda: self.click(on_icon=True)), ("Command-Tab", self.tab)):
            with self.subTest(how):
                self.setUp()
                self.pressed("New")
                chooses()
                self.comes()
                self.look_later()
                self.assertEqual((self.mac.pressed, self.mac.active()), ([], LOGIC))
                self.assertNotIn("New", self.front.comes)  # that was them, not the menu item
                self.assertRegex(self.ask("back")["result"], r"^Logic is in front now\. Someone clicked on it or chose it with Command-Tab, so it was left there\.$")
                self.ask("front")  # they are in Logic now, and stay there
                self.assertEqual((self.mac.pressed, self.mac.active(), self.ask("back")), ([], LOGIC, {"result": None}))
                self.goes()
                self.look_later()
                self.comes()  # they have left it, so this time it is ours again
                self.look_later(2)
                self.assertEqual(self.mac.active(), OTHER)

    def test_what_else_a_person_does_is_no_choice(self):
        """At 16:33 on 16 December Logic stayed in front of somebody, because the Shift of a capital letter was taken for Command-Tab."""
        def held():
            self.mac.switcher = (True, False)  # Command-S, not Command-Tab
            self.look_later()
            self.mac.switcher = (False, False)
        def typed():
            self.mac.touched = 0.1
            self.mac.keys[0] += 1
        for what, does in (("they type", typed), ("they click elsewhere", self.click), ("Command with another key", held), ("a click on Logic a while ago", lambda: self.click(LOGIC) or self.look_later() or self.look_later(1.1))):
            with self.subTest(what):
                self.setUp()
                self.pressed("New")
                does()
                self.comes()
                self.look_later()
                self.assertEqual((self.mac.pressed, self.mac.active()), (["the other to the front"], OTHER))

    def test_the_program_that_gets_it_back_is_the_one_they_are_in_by_then(self):
        letter, others = {"AXFrontmost": False}, self.mac.app
        self.mac.app = lambda pid: letter if pid == 6 else others(pid)
        self.pressed("New")
        self.mac.active = lambda: 6
        self.look_later()
        self.mac.active = lambda: LOGIC
        self.look_later()
        self.assertTrue(letter["AXFrontmost"])

    def test_logic_with_the_keyboard_and_no_window_on_top_is_in_front_too(self):
        """So it is for 10 to 30 ms once "bounce" is pressed [measured]."""
        self.pressed(BOUNCE)
        self.mac.screen = lambda: ([(OTHER, 500), (LOGIC, 1)], OTHER)
        self.comes()
        self.look_later()
        self.assertEqual(self.mac.active(), OTHER)

    def test_it_is_put_back_twelve_times_and_never_again_and_again(self):
        self.front.before("New")
        self.mac.other["comes"] = lambda: None  # it doesn't come back
        self.comes()
        for _ in range(100):
            self.look_later()
        self.assertEqual((self.mac.pressed, self.mac.active()), (["the other to the front"] * 12, LOGIC))
        self.assertRegex(self.front.back(), "^Logic came to the front by itself and is still there: ")

    def shows(self, seconds=0.2):
        """Logic opens a window, and with that it isn't hidden any more [measured]."""
        self.mac.logic["AXHidden"] = False
        self.look_later()
        self.look_later(seconds)
        if self.front.shows.is_set():
            self.front.shows.clear()
            self.front.hide()

    def test_a_logic_that_was_hidden_is_hidden_again(self):
        self.mac.logic["AXHidden"] = True
        self.pressed(BOUNCE)
        for _ in range(3):  # the Bounce window, the one for the name, and the song itself
            self.shows()
            self.assertIs(self.mac.logic["AXHidden"], True)
        self.assertEqual((self.mac.pressed, self.ask("back")), (["Logic hidden"] * 3, {"result": None}))
        self.look_later()
        self.shows(0.01)
        self.assertIs(self.mac.logic["AXHidden"], False)  # a window that is just opening is left alone for a moment
        self.click(on_icon=True)
        self.comes()
        self.look_later()
        self.shows()
        self.assertIs(self.mac.logic["AXHidden"], False)  # a person has brought it up
        self.goes()
        self.pressed("New")
        self.shows()
        self.assertIs(self.mac.logic["AXHidden"], False)  # and may go on looking at it

    def test_a_logic_that_can_be_seen_is_never_hidden(self):
        for name in ("New", "open"):
            self.pressed(name)
            self.shows()
        self.assertEqual(self.mac.pressed, [])

    def test_a_song_that_opens_while_there_was_none_is_hidden_and_that_is_said_once(self):
        numbers, self.mac.numbers = self.mac.numbers, []
        self.pressed("open")
        self.mac.numbers = numbers
        self.shows()
        self.assertEqual(self.mac.pressed, ["Logic hidden"])
        self.assertRegex(self.ask("back")["result"], r"^Logic is hidden, as with Command-H, .* icon in the Dock shows it\.$")
        self.assertEqual(self.ask("back"), {"result": None})

    def test_who_was_in_logic_from_the_start_stays_there(self):
        path = self.item()
        self.comes()
        self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
        self.assertEqual((self.mac.pressed, self.ask("back"), self.front.watching()), (["Project or Section…"], {"result": None}, False))

    def test_if_nobody_has_been_there_for_a_minute_the_program_behind_logic_gets_the_front(self):
        self.comes()
        self.mac.quiet = 59
        self.pressed("New")
        self.assertEqual(self.mac.active(), LOGIC)
        self.mac.quiet = 61
        self.ask("front")  # who only reads leaves everything as it is
        self.assertEqual((self.mac.pressed, self.mac.active()), ([], LOGIC))
        self.pressed("New")
        self.assertEqual((self.mac.pressed, self.mac.active()), (["the other to the front"], OTHER))
        self.comes()
        self.mac.pressed.clear()
        self.front.until, self.mac.on_top = 0, lambda: [LOGIC]
        self.pressed("New")
        self.assertEqual((self.mac.pressed, self.mac.active()), ([], LOGIC))  # there is no other

    def test_logic_that_comes_while_a_press_still_waits_goes_back(self):
        """At 16:59 on 16 December it stood there for 17 s, because nobody looked before the press."""
        for chooses, ends in ((lambda: None, OTHER), (lambda: self.click(on_icon=True), LOGIC)):
            with self.subTest(ends):
                self.setUp()
                path, began, came = self.item(does=lambda: None), self.time, []
                self.mac.touched = lambda: self.time - began - 5  # they type for five seconds

                def sleep(seconds):
                    self.time += seconds
                    if self.time > began + 2 and not came:
                        came.append(self.time)
                        chooses()
                        self.comes()
                self.front.sleep = sleep
                self.assertEqual(self.ask("menu", path=path), {"result": "pressed"})
                self.assertEqual((len(came), self.mac.active()), (1, ends))
                self.assertGreater(self.time - began, 7.9)

    def test_whether_a_person_is_at_work_in_logic(self):
        person = lambda: self.ask("person")["result"]
        self.assertIs(person(), False)  # they are elsewhere
        self.pressed("New")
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
        self.mac.screen = lambda: 1 / 0
        with mock.patch("traceback.print_exc") as printed:
            self.assertEqual(self.ask("menu", path=["File", "New"]), {"result": "pressed"})
        self.assertGreater(printed.call_count, 0)


if __name__ == "__main__":
    unittest.main()
