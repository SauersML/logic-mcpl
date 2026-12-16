"""What src/mac/playhead.py does with Logic's window for a position. mac.test.ts runs this; it needs no Mac."""
import sys, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, helper, menu, song
import playhead
from windows import Halfway, Refused, Windows

FRONT = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}


class Paper(CardboardMac):
    """Text goes to whatever reads it, and not simply into the attribute."""
    def put(self, element, attribute, text):
        self.pressed.append(f"as text {text!r}")
        element.get("reads", lambda text: None)(text)
        return self.error


class Bars:
    """{from this bar on: (beats, ticks of a beat)}. A division has 240 ticks."""
    def __init__(self, times):
        self.times = times

    def each(self):
        number, start = 1, 0
        while True:
            if number in self.times:
                beats, beat = self.times[number]
            yield number, start, beat, start + beats * beat
            number, start = number + 1, start + beats * beat

    def place(self, tick):
        for number, start, beat, end in self.each():
            if tick < end:
                rest = tick - start
                return number, rest // beat + 1, rest % beat // 240 + 1, rest % beat % 240 + 1

    def tick(self, place):
        for number, start, beat, _ in self.each():
            if number == max(place[0], 1):
                return start + (place[1] - 1) * beat + (place[2] - 1) * 240 + place[3] - 1


class Playhead(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.leaves = Paper(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.leaves, self.pass_time, lambda: self.time)
        self.song, self.at = Bars({1: (4, 960)}), (1, 1, 1, 1)
        self.sliders = "exact"  # or "one step", or "stuck"
        self.item = {"AXTitle": "Position…", "AXEnabled": True, "does": self.open}
        self.mac.logic["AXMenuBar"]["AXChildren"].append(menu("Navigate", menu("Go To", self.item)))
        self.shown = 0  # what the window shows, in ticks from bar 1
        text = lambda: "\t" + "\t".join(map(str, self.song.place(self.shown)))
        self.field = {"AXRole": "AXGroup", "AXDescription": text, "AXValue": text, "AXChildren": [
            {"AXRole": "AXSlider", "AXDescription": f"Segment {i}", "AXValue": lambda: float((38400 + self.shown) * 2 ** 32), "takes": lambda number, i=i: self.take(i, number)} for i in range(4)]}
        self.ok = {"AXRole": "AXButton", "AXTitle": "OK", "AXEnabled": True, "does": self.confirm}
        self.no = {"AXRole": "AXButton", "AXTitle": "Cancel", "AXEnabled": True, "does": self.close}
        self.window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": True, "AXTitle": "Go to Position", "AXChildren": [
            {"AXRole": "AXStaticText", "AXValue": "Position:"}, self.field, self.no, self.ok]}

    def pass_time(self, seconds):
        self.time += seconds

    def open(self):
        self.shown = self.song.tick(self.at)
        self.mac.logic["AXWindows"].insert(0, self.window)
        self.mac.numbers.append(2)

    def close(self):
        self.mac.logic["AXWindows"] = [one for one in self.mac.logic["AXWindows"] if one is not self.window]
        self.mac.numbers.remove(2)

    def confirm(self):
        self.at = self.song.place(self.shown)
        self.close()

    def take(self, which, number):
        to = round(number / 2 ** 32) - 38400
        if self.sliders == "exact":
            self.shown = max(to, 0)
        elif self.sliders == "one step":
            place = list(self.song.place(self.shown))
            place[which] += (to > self.shown) - (to < self.shown)
            self.shown = max(self.song.tick(place), 0)

    def go(self, *place):
        self.mac.pressed.clear()
        return playhead.go(self.windows, FRONT, list(place))

    def buttons(self):
        """What was pressed, without the numbers and texts that went into the window."""
        return [one for one in self.mac.pressed if not one.startswith(("AXValue = ", "as text "))]

    def halfway(self, why, *place):
        with self.assertRaisesRegex(Halfway, why):
            self.go(*(place or (5, 1, 1, 1)))
        self.assertEqual(self.at, (1, 1, 1, 1))

    def is_closed(self):
        return len(self.mac.logic["AXWindows"]) == 1

    def test_in_4_4_one_number_is_enough(self):
        self.assertEqual(self.go(5, 1, 1, 1), "pressed")
        self.assertEqual((self.at, self.buttons(), len(self.mac.pressed)), ((5, 1, 1, 1), ["Position…", "OK"], 3))
        self.assertTrue(self.is_closed())
        self.assertEqual(self.go(5, 1, 1, 1), "pressed")  # it opens where the playhead is
        self.assertEqual(self.mac.pressed, ["Position…", "OK"])

    def test_every_place_is_found_whatever_time_the_song_is_in(self):
        for times in ({1: (4, 960)}, {1: (7, 960)}, {1: (6, 480)}, {1: (2, 960)}, {1: (4, 960), 5: (7, 960), 9: (3, 480), 20: (5, 960)}):
            for self.sliders, most in (("exact", 40), ("one step", 400)):
                self.song, self.at = Bars(times), (1, 1, 1, 1)
                for place in ((5, 1, 1, 1), (47, 1, 1, 1), (1, 1, 1, 1), (12, 2, 1, 1), (11, 2, 2, 120), (2, 1, 1, 240), (1, 1, 1, 1)):
                    with self.subTest(times=times, sliders=self.sliders, place=place):
                        self.assertEqual(self.go(*place), "pressed")
                        self.assertEqual((self.at, self.buttons()), (place, ["Position…", "OK"]))
                        self.assertLess(len(self.mac.pressed), most)

    def test_where_no_slider_moves_it_the_group_gets_its_text(self):
        self.sliders = "stuck"
        self.field["reads"] = lambda text: setattr(self, "shown", self.song.tick(list(map(int, text.split()))))
        self.assertEqual((self.go(6, 2, 3, 120), self.at), ("pressed", (6, 2, 3, 120)))
        self.assertIn("as text '\\t6\\t2\\t3\\t120'", self.mac.pressed)

    def test_a_plain_text_field_gets_the_text_and_may_have_the_keyboard(self):
        self.field.update(AXRole="AXTextField", AXChildren=[], AXWindow=self.window, reads=lambda text: setattr(self, "shown", self.song.tick(list(map(int, text.split())))))
        self.item["does"] = lambda: (self.open(), self.mac.logic.update(AXFocusedUIElement=self.field))
        self.no["does"] = self.ok["does"] = lambda: (self.confirm(), self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXLayoutArea"}))
        self.assertEqual((self.go(6, 2, 3, 120), self.at), ("pressed", (6, 2, 3, 120)))
        self.assertEqual(self.mac.pressed, ["Position…", "as text '6 2 3 120'", "OK"])

    def test_a_place_that_the_song_does_not_have_is_never_confirmed(self):
        self.halfway(r"^Logic doesn't take the place 3 5 1 1\. OK was not pressed in Logic's window for the position, and that is closed again\.$", 3, 5, 1, 1)
        self.assertEqual(self.buttons(), ["Position…", "Cancel"])
        self.assertTrue(self.is_closed())

    def test_two_things_that_show_a_place_are_one_too_many(self):
        self.window["AXChildren"].append({"AXRole": "AXTextField", "AXValue": "9 1 1 1"})
        self.halfway("^Logic doesn't take the place .* is closed again")
        self.assertEqual(self.mac.pressed, ["Position…", "Cancel"])

    def test_a_window_that_stays_open_is_told(self):
        still = r"may still be open: then nothing else works in Logic until someone presses Cancel there\.$"
        self.no["does"] = lambda: None
        self.halfway(f"^Logic doesn't take the place 3 5 1 1.* OK was not pressed .*{still}", 3, 5, 1, 1)
        self.assertEqual(self.buttons(), ["Position…", "Cancel"])  # once
        self.close()
        self.ok["does"] = lambda: None
        self.halfway(f"^The window didn't close. OK was pressed once .*{still}")
        self.assertEqual(self.buttons(), ["Position…", "OK", "Cancel"])
        self.close()
        self.window["AXChildren"].remove(self.no)
        self.halfway(f"^The window didn't close. OK was pressed once .*{still}")
        self.assertEqual(self.buttons(), ["Position…", "OK"])

    def test_an_ok_that_did_not_close_it_is_unknown_once_cancel_has(self):
        self.ok["does"] = lambda: None
        self.assertEqual(self.go(5, 1, 1, 1), "unknown")
        self.assertEqual((self.buttons(), self.is_closed()), (["Position…", "OK", "Cancel"], True))

    def test_an_ok_without_an_answer_is_unknown(self):
        self.ok["does"] = lambda: (self.confirm(), setattr(self.mac, "error", -25204))
        self.assertEqual((self.go(5, 1, 1, 1), self.buttons()), ("unknown", ["Position…", "OK"]))

    def test_an_ok_that_macos_would_not_press_or_that_is_greyed_out(self):
        self.ok["does"] = lambda: setattr(self.mac, "error", -25211)
        self.halfway(r"^macOS would not press OK \(error -25211\)\. OK was not pressed .* is closed again")
        self.mac.error = 0
        self.ok["AXEnabled"] = False
        self.halfway("has no OK that can be pressed, or more than one. OK was not pressed .* is closed again")
        self.assertEqual(self.buttons(), ["Position…", "Cancel"])

    def test_no_window_or_one_that_was_there_before_is_not_ours(self):
        self.mac.logic["AXWindows"].append({**song("Mixer"), "AXMain": False, "AXChildren": [self.field, self.ok, self.no]})
        self.item["does"] = lambda: self.mac.logic["AXWindows"].insert(0, {"AXRole": "AXHelpTag"})
        self.halfway("^Logic was asked once where to go, and no window for that can be seen. OK was not pressed .* may still be open")
        self.assertEqual(self.mac.pressed, ["Position…"])

    def test_while_a_person_types_in_the_song_nothing_more_is_pressed(self):
        name = {"AXRole": "AXTextField", "AXWindow": self.mac.logic["AXWindows"][0]}
        self.item["does"] = lambda: (self.open(), self.mac.logic.update(AXFocusedUIElement=name))
        self.halfway("^Someone is typing in Logic. OK was not pressed .* may still be open")
        self.assertEqual(self.mac.pressed, ["Position…"])

    def test_for_a_client_that_has_left_the_window_is_closed_and_nothing_else(self):
        self.item["does"] = lambda: (self.open(), setattr(self, "leaves", True))
        self.halfway("^The client has left. OK was not pressed .* is closed again")
        self.assertEqual(self.mac.pressed, ["Position…", "Cancel"])

    def test_what_the_helper_answers(self):
        ask = lambda *place: helper.answer(self.windows, {"do": "playhead", "seen": FRONT, "place": list(place)}, [])
        self.assertEqual(ask(5, 1, 1, 1), {"result": "pressed"})
        self.assertRegex(ask(3, 5, 1, 1)["error"], r"and that is closed again\.$")
        self.item["AXEnabled"] = False
        self.assertEqual(ask(6, 1, 1, 1), {"error": "The menu item Navigate > Go To > Position… is greyed out. Nothing was pressed."})
        with self.assertRaises(Refused) as why:
            self.go(6, 1, 1, 1)
        self.assertNotIsInstance(why.exception, Halfway)
        self.assertEqual(self.mac.pressed, [])

    def test_logic_stays_behind_other_programs(self):
        logic = self.mac.logic
        logic.update(AXFrontmost=False, AXFocusedUIElement=None)
        self.mac.quiet = 3600  # nobody is here, and still
        self.assertEqual((self.go(5, 1, 1, 1), self.at, logic["AXFrontmost"]), ("pressed", (5, 1, 1, 1), False))
        self.item["AXEnabled"] = lambda: logic["AXFrontmost"] is True
        with self.assertRaisesRegex(Refused, "Position… is greyed out while Logic is in the background, and it isn't brought to the front for that$"):
            self.go(6, 1, 1, 1)
        self.assertEqual((self.mac.pressed, logic["AXFrontmost"]), ([], False))


if __name__ == "__main__":
    unittest.main()
