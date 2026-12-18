"""What LOGIC_MCPL_QUIET=60 does: nothing is pressed before the Mac has been left alone for so long, and nothing at all while a person has Logic. mac.test.ts runs this; it needs no Mac."""
import contextlib, copy, io, json, os, subprocess, sys, threading, unittest
from pathlib import Path

sys.dont_write_bytecode = True
from cardboard import CardboardMac, control_bar, helper, song
from front import Front
from uninvited import Uninvited
from windows import Windows

HOME = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}
OTHER, LOGIC = 5, 77


class Quiet(unittest.TestCase):
    """A person works in another program. `touch`: when they touched a key last."""
    def setUp(self):
        self.mac, self.time, self.gone, self.touch, self.at, self.then = CardboardMac(), 1000.0, False, 0.0, [], {}
        self.mac.touched = lambda: self.time - self.touch
        self.goes()
        eyes = copy.copy(self.mac)  # the same Logic, looked at by another thread
        eyes.lent, eyes.gone = {}, {}
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)
        self.front = Front(eyes, lambda: self.gone, self.pass_time, lambda: self.time, quiet=60)
        self.front.guard(self.mac)
        self.new = self.mac.logic["AXMenuBar"]["AXChildren"][0]["AXChildren"][0]["AXChildren"][0]
        self.new["does"] = self.happens

    def pass_time(self, seconds):
        """`then`: what somebody does, and when."""
        self.time += seconds
        for when in [when for when in self.then if when <= self.time]:
            self.then.pop(when)()
        self.front.look()  # as its own thread does all the time

    def types(self):
        self.touch = self.time

    def happens(self):
        self.at.append(self.time)

    def comes(self):
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"] = True, False

    def goes(self):
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"] = False, True

    def ask(self, do="menu", **more):
        return helper.answer(self.windows, {"do": do, "seen": HOME, **({"path": ["File", "New"]} if do == "menu" else {}), **more}, None, self.front)

    def test_a_press_waits_until_nobody_has_touched_anything_for_so_long(self):
        self.assertEqual(self.ask(), {"result": "pressed"})
        self.assertLess(self.at[0], 1002)  # that was long ago
        self.touch = self.time
        self.then = {1050: self.types}
        self.assertEqual(self.ask(), {"result": "pressed"})
        self.assertAlmostEqual(self.at[1], 1110, delta=0.5)

    def test_what_only_reads_never_waits(self):
        self.touch = self.time
        self.ask("front"), self.ask("tracks")
        self.assertLess(self.time, 1002)

    def test_nothing_is_pressed_while_logic_is_in_front(self):
        self.comes()
        said = self.ask()
        self.assertEqual(said, {"error": "Logic is in front now, and somebody may be at work in it. Nothing was pressed."})
        self.assertEqual((self.mac.pressed, self.mac.active()), ([], LOGIC))

    def test_whoever_goes_to_logic_while_we_wait_keeps_it(self):
        for way in ("a click on its window", "nobody can tell how"):
            with self.subTest(way):
                self.goes()
                self.pass_time(100)
                self.touch = self.time

                def comes():
                    if way.startswith("a click"):
                        self.front.under, self.front.mac.clicked = LOGIC, self.front.mac.clicked + 1
                    self.types(), self.comes()
                self.then = {self.time + 20: comes}
                self.assertRegex(self.ask()["error"], r"^Logic is in front now, .* Nothing was pressed\.$")
                self.assertEqual((self.mac.pressed, self.mac.active()), ([], LOGIC))

    def test_what_our_last_press_has_brought_forward_goes_back_and_is_no_person(self):
        self.new["does"] = lambda: self.happens() or self.comes()
        self.assertEqual(self.ask(), {"result": "pressed"})
        self.assertEqual(self.mac.active(), OTHER)
        self.touch = self.time
        self.then = {self.time + 1: self.comes}  # a window that comes late
        self.assertEqual(self.ask(), {"result": "pressed"})
        self.assertEqual(len(self.at), 2)

    def test_what_comes_forward_by_itself_during_a_long_bounce_goes_back(self):
        self.ask()
        self.touch = float("inf")  # somebody types elsewhere all the time
        for _ in range(40):
            self.pass_time(1)
            self.ask("front")
        self.comes()
        self.front.look()
        self.assertEqual(self.mac.active(), OTHER)

    def test_between_two_presses_of_one_order_it_waits_as_well(self):
        bar = control_bar()
        tempo = bar[0]["AXChildren"][0]["AXChildren"][2]

        def takes(number):
            """One step nearer, and somebody types just then."""
            self.happens()
            tempo["AXValue"] += 1
            self.types()
        tempo["takes"] = takes
        self.mac.logic["AXWindows"] = [{**song(), "AXChildren": bar}]
        self.assertEqual(self.ask("faster", to=142), {"result": "pressed"})
        self.assertEqual(len(self.at), 2)
        self.assertGreaterEqual(self.at[1] - self.at[0], 60)

    def dialog(self):
        """A dialog with a menu. Whoever opens it finds three items."""
        kind = {"AXRole": "AXPopUpButton", "AXTitle": "File Type:", "AXValue": "AIFF", "AXEnabled": True}

        def shut(**more):
            kind.update(AXChildren=None, **more)

        def opens():
            self.happens()  # whether the list of the windows has it while Logic is hidden, nobody knows, so it hasn't here
            kind["AXChildren"] = [{"AXRole": "AXMenu", "shuts": shut, "AXChildren": [
                {"AXTitle": item, "AXEnabled": True, "does": lambda item=item: shut(AXValue=item)} for item in ("AIFF", "WAVE", "CAF")]}]
        kind["does"] = opens
        self.mac.logic["AXWindows"] = [{"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": True, "AXTitle": "Bounce", "AXChildren": [kind]}, song()]
        return kind, opens

    def test_an_open_menu_is_closed_at_once_and_the_order_begins_anew(self):
        kind, opens = self.dialog()
        seen = self.ask("controls")["result"]

        def disturbed():
            opens()
            self.types()
            kind["does"] = opens  # only this once
        kind["does"] = disturbed
        self.assertEqual(self.ask("change", seen=seen, which=0, to="WAVE"), {"result": "pressed"})
        self.assertEqual((self.mac.pressed, kind["AXValue"]), (["File Type:", "AXCancel", "File Type:", "WAVE"], "WAVE"))
        self.assertGreaterEqual(self.at[1] - self.at[0], 60)

    def test_with_a_menu_open_nobody_is_kept_waiting_for_it_to_close(self):
        kind, opens = self.dialog()
        seen, shut = self.ask("controls")["result"], []

        def disturbed():
            opens()
            self.types(), self.comes()  # they go to Logic themselves
            self.front.theirs = True
            menu, began = kind["AXChildren"][0], self.time
            shuts = menu["shuts"]
            menu["shuts"] = lambda: shut.append(self.time - began) or shuts()
        kind["does"] = disturbed
        self.assertRegex(self.ask("change", seen=seen, which=0, to="WAVE")["error"], r"^Logic is in front now, .* Nothing was changed\.$")
        self.assertEqual((self.mac.pressed, kind["AXValue"], len(shut)), (["File Type:", "AXCancel"], "AIFF", 1))
        self.assertLess(shut[0], 1)

    def test_after_half_an_hour_it_gives_up(self):
        self.touch = float("inf")  # somebody types all the time
        self.assertEqual(self.ask()["error"], "In 30 minutes nobody left the keyboard and the mouse alone for 60 seconds. Nothing was pressed.")
        self.assertAlmostEqual(self.time, 2800, delta=1)
        self.assertEqual(self.mac.pressed, [])

    def test_once_the_client_has_left_nobody_waits_any_more(self):
        self.touch = self.time
        self.then = {1010: lambda: setattr(self, "gone", True)}
        self.assertEqual(self.ask(), {"error": "The client has left. Nothing was pressed."})
        self.assertLess(self.time, 1012)

    def test_once_the_call_is_cancelled_nobody_waits_for_it_any_more(self):
        self.front.order = 7
        self.touch = self.time
        self.then = {1010: lambda: self.front.called_off.add(7)}
        self.assertEqual(self.ask(), {"error": "The call was cancelled. Nothing was pressed."})
        self.assertLess(self.time, 1012)
        self.touch = self.time - 60  # what needs no wait still comes: a song that was closed for saving is opened again
        self.assertEqual(self.ask(), {"result": "pressed"})

    def test_nor_if_that_comes_in_the_moment_the_waiting_is_over(self):
        self.front.order = 7
        self.touch = self.time
        self.then = {1060: lambda: self.front.called_off.add(7)}
        self.assertEqual(self.ask(), {"error": "The call was cancelled. Nothing was pressed."})
        self.assertAlmostEqual(self.time, 1060, delta=0.5)

    def test_while_a_press_waits_the_whole_helper_still_answers_a_check(self):
        path, env = Path(__file__).with_name("cardboard.py"), {**os.environ, "CARDBOARD": "typing", "LOGIC_MCPL_QUIET": "60"}
        with subprocess.Popen([sys.executable, "-B", path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env) as child:
            late = threading.Timer(10, child.kill)
            late.start()
            said = lambda: next((json.loads(line) for line in iter(child.stdout.readline, b"") if line.startswith(b'{"id"')), None)

            def tell(**what):
                child.stdin.write(json.dumps(what).encode() + b"\n")
                child.stdin.flush()

            try:
                tell(id=1, do="menu", path=["File", "New"], seen=HOME)
                tell(id=2, do="check")
                answer = said()
                self.assertEqual((answer or {}).get("id"), 2)
                self.assertEqual(answer["result"]["running"], 1)
                tell(callOff=1)
                self.assertEqual(said(), {"id": 1, "error": "The call was cancelled. Nothing was pressed."})
            finally:
                late.cancel()
                child.stdin.close()

    def test_the_desk_can_ask_without_waiting(self):
        self.assertEqual(self.ask("quiet", most=0), {"result": False})
        self.touch = self.time
        self.assertIn("error", self.ask("quiet", most=0))
        self.assertLess(self.time, 1002)

    def test_the_desk_can_ask_for_the_same(self):
        self.assertEqual(self.ask("quiet"), {"result": False})  # it didn't have to wait
        self.touch = self.time
        self.assertEqual(self.ask("quiet"), {"result": True})
        self.assertAlmostEqual(self.time, 1060, delta=0.5)
        self.comes()
        self.assertEqual(self.ask("quiet"), {"error": "Logic is in front now, and somebody may be at work in it"})
        self.assertEqual(self.mac.pressed, [])

    def test_a_plug_in_window_that_nobody_asked_for_stays_until_then(self):
        window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXTitle": "Nylon", "number": 8, "AXChildren": [
            {"AXRole": "AXMenuButton", "AXDescription": "View"}, {"AXRole": "AXCheckBox", "AXDescription": "bypass"}]}

        def goes():
            self.happens()
            self.mac.logic["AXWindows"].remove(window)
            self.mac.numbers.remove(8)
        window["AXCloseButton"] = {"AXTitle": "close 8", "does": goes}
        uninvited = Uninvited(self.mac, lambda: False, self.pass_time, lambda: self.time, quiet=60)
        uninvited.before("insert")
        self.touch = self.time
        self.mac.logic["AXWindows"].insert(0, window)
        self.mac.numbers.append(8)
        for _ in range(700):
            self.pass_time(0.1)
            uninvited.look()
        self.assertEqual(self.mac.pressed, ["close 8"])
        self.assertAlmostEqual(self.at[0], 1060, delta=1)

    def test_after_a_mistake_of_ours_nothing_is_pressed(self):
        def broken():
            raise ValueError("a mistake of ours")
        self.mac.touched = self.front.mac.touched = broken
        with contextlib.redirect_stderr(io.StringIO()) as printed:
            self.assertEqual(self.ask("quiet"), {"error": "the helper program made a mistake"})
            self.assertEqual(self.ask(), {"result": "unknown"})
        self.assertIn("ValueError: a mistake of ours", printed.getvalue())
        self.assertEqual(self.mac.pressed, [])

    def test_without_the_setting_nothing_waits(self):
        self.front.quiet = 0
        self.touch = self.time
        self.assertEqual((self.ask(), self.ask("quiet")), ({"result": "pressed"}, {"result": False}))
        self.assertLess(self.at[0], 1002)


if __name__ == "__main__":
    unittest.main()
