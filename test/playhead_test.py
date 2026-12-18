"""What src/mac/playhead.py and tempo.py do with the numbers in Logic's control bar. mac.test.ts runs this; it needs no Mac."""
import sys, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, helper, song
import playhead, tempo
from windows import Halfway, Refused, Unread, Windows

FRONT = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}


class Paper(CardboardMac):
    """Its sliders know what AXIncrement is."""
    def perform(self, element, action):
        self.pressed.append(action)
        element["steps"](10 if action == "AXIncrement" else -10)
        return self.error


class Playhead(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.leaves = Paper(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.leaves, self.pass_time, lambda: self.time)
        self.at, self.beats = [1, 1, 1, 1], lambda bar: 4
        self.moves = self.move
        self.sliders = [self.slider(i, name) for i, name in enumerate(playhead.PARTS)]
        self.display = {"AXRole": "AXGroup", "AXDescription": "Playhead Position", "AXChildren": self.sliders}
        clock = {"AXRole": "AXGroup", "AXDescription": "Playhead Position", "AXChildren": [{"AXRole": "AXSlider", "AXDescription": name, "AXValue": 0.0} for name in ("hour", "minute", "second")]}
        self.mac.logic["AXWindows"][0]["AXChildren"][0]["AXChildren"] += [clock, self.display]

    def pass_time(self, seconds):
        self.time += seconds

    def slider(self, i, name):
        by = lambda step: self.moves(i, step)
        return {"AXRole": "AXSlider", "AXDescription": name, "AXValue": lambda: float(self.at[i]), "steps": by, "takes": lambda to: by((to > self.at[i]) - (to < self.at[i]))}

    def move(self, i, step):
        """A beat too many is the first one of the next bar, and a bar with fewer beats does the same to the beat [guess]."""
        self.at[i] = max(1, self.at[i] + step)
        while self.at[1] > self.beats(self.at[0]):
            self.at[:2] = [self.at[0] + 1, self.at[1] - self.beats(self.at[0])]

    def go(self, *place):
        self.mac.pressed.clear()
        return playhead.go(self.windows, FRONT, list(place))

    def halfway(self, why, *place):
        with self.assertRaisesRegex(Halfway, why):
            self.go(*place)

    def refused(self, why, *place):
        before = list(self.at)
        with self.assertRaisesRegex((Refused, Unread), why) as caught:
            self.go(*(place or (5, 1, 1, 1)))
        self.assertNotIsInstance(caught.exception, Halfway)
        self.assertEqual(self.at, before)

    def test_it_goes_ten_bars_at_once_and_then_one_by_one(self):
        self.assertEqual((self.go(24, 3, 1, 1), self.at), ("pressed", [24, 3, 1, 1]))
        self.assertEqual(self.mac.pressed, ["AXIncrement"] * 2 + ["AXValue = 24"] * 3 + ["AXValue = 3"] * 2)
        self.assertEqual((self.go(24, 3, 1, 1), self.mac.pressed), ("pressed", []))  # it is there already
        self.assertEqual((self.go(12, 3, 1, 1), self.at), ("pressed", [12, 3, 1, 1]))
        self.assertEqual(self.mac.pressed, ["AXValue = 1"] * 2 + ["AXDecrement"] + ["AXValue = 12"] * 2 + ["AXValue = 3"] * 2)

    def test_every_place_is_reached_from_every_other_also_where_a_bar_has_fewer_beats(self):
        self.beats = lambda bar: 2 if bar % 5 == 0 else 7 if bar % 3 == 0 else 4
        for place in ((9, 7, 1, 1), (10, 1, 1, 1), (31, 3, 1, 76), (5, 2, 4, 240), (1, 1, 1, 1), (148, 4, 2, 120), (998, 1, 1, 1), (10, 2, 1, 1)):
            with self.subTest(place=place):
                self.assertEqual((self.go(*place), self.at), ("pressed", list(place)))

    def test_logic_stays_behind_other_programs(self):
        self.mac.logic.update(AXFrontmost=False, AXFocusedUIElement=None)
        self.assertEqual((self.go(5, 1, 1, 1), self.at, self.mac.logic["AXFrontmost"]), ("pressed", [5, 1, 1, 1], False))

    def test_a_beat_that_the_bar_does_not_have_is_told_with_where_the_playhead_stands(self):
        self.halfway(r"^The beat in Logic's control bar doesn't go to 7: from 4 it went to 1\. The playhead stands at 4 1 1 1 now\.$", 3, 7, 1, 1)

    def test_a_number_that_stays_is_tried_once(self):
        self.moves = lambda i, step: None
        self.halfway(r"^The bar in Logic's control bar stays at 1 and doesn't go to 5\. The playhead stands at 1 1 1 1 now\.$", 5, 1, 1, 1)
        self.assertEqual(self.mac.pressed, ["AXValue = 5"])

    def test_an_error_counts_only_if_macos_did_not_try(self):
        self.mac.error = -25204
        self.assertEqual((self.go(5, 1, 1, 1), self.at), ("pressed", [5, 1, 1, 1]))
        self.moves, self.mac.error = lambda i, step: None, -25211
        self.refused(r"^macOS would not touch the bar in Logic's control bar \(error -25211\)$", 6, 1, 1, 1)
        self.assertEqual(len(self.mac.pressed), 1)

    def test_without_bars_and_beats_in_the_display_nothing_is_touched(self):
        self.sliders[2:] = []
        self.assertEqual((self.go(3, 2, 1, 1), self.at), ("pressed", [3, 2, 1, 1]))
        self.refused("doesn't show the division and the tick of the playhead. The display mode “Beats & Time” does$", 3, 2, 2, 5)
        self.display["AXChildren"] = []
        self.refused("doesn't show the playhead in bars and beats. The display mode “Beats & Time” does$")
        self.assertEqual(self.mac.pressed, [])

    def test_while_a_person_types_or_with_another_song_in_front_nothing_is_touched(self):
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        self.refused("^Someone is typing in Logic")
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
        self.mac.logic["AXWindows"] = [song("Mine - Tracks")]
        self.refused("not what was seen before")
        self.assertEqual(self.mac.pressed, [])

    def test_for_a_client_that_has_left_it_stops(self):
        self.leaves = True
        self.refused("^The client has left$")
        self.leaves = False
        self.moves = lambda i, step: (self.move(i, step), setattr(self, "leaves", self.at[0] == 3))
        self.halfway(r"^The client has left\. The playhead stands at 3 1 1 1 now\.$", 5, 1, 1, 1)

    def test_a_number_that_cannot_be_read_any_more(self):
        def gone(i, step):
            self.move(i, step)
            self.sliders[0]["AXValue"] = None
        self.moves = gone
        self.halfway(r"^Logic's control bar shows a place that can't be read\. The playhead may stand anywhere now\.$", 5, 1, 1, 1)

    def test_what_the_helper_answers(self):
        ask = lambda *place: helper.answer(self.windows, {"do": "playhead", "seen": FRONT, "place": list(place)}, [])
        self.assertEqual(ask(5, 1, 1, 1), {"result": "pressed"})
        self.assertRegex(ask(3, 5, 1, 1)["error"], r"The playhead stands at 4 1 1 1 now\.$")
        self.display["AXChildren"] = []
        self.assertRegex(ask(6, 1, 1, 1)["error"], r"“Beats & Time” does\. Nothing was pressed\.$")


class Tempo(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.leaves = Paper(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.leaves, self.pass_time, lambda: self.time)
        self.bpm, self.takes = 120.0, lambda to: to
        slider = {"AXRole": "AXSlider", "AXDescription": "Tempo", "AXValue": lambda: self.bpm, "takes": self.take}
        self.mac.logic["AXWindows"][0]["AXChildren"][0]["AXChildren"] += [slider]

    def pass_time(self, seconds):
        self.time += seconds

    def take(self, to):
        self.bpm = self.takes(to)

    def turn(self, to):
        self.mac.pressed.clear()
        return tempo.turn(self.windows, FRONT, to)

    def test_it_goes_there_at_once_or_step_by_step(self):
        self.assertEqual((self.turn(92.5), self.bpm, len(self.mac.pressed)), ("pressed", 92.5, 1))
        self.assertEqual((self.turn(92.5), self.mac.pressed), ("pressed", []))
        self.takes = lambda to: self.bpm + max(-1, min(1, to - self.bpm))  # as the sliders of the playhead do it
        self.assertEqual((self.turn(100), self.bpm, len(self.mac.pressed)), ("pressed", 100, 8))

    def test_where_it_stops_is_told(self):
        self.takes = lambda to: self.bpm - 1  # whole steps, and it goes past
        with self.assertRaisesRegex(Halfway, r"^The tempo in Logic's control bar doesn't go to 117\.5: from 118 it went to 117\. The tempo is 117 now\.$"):
            self.turn(117.5)
        self.takes = lambda to: self.bpm
        with self.assertRaisesRegex(Halfway, r"stays at 117 and doesn't go to 90\. The tempo is 117 now\.$"):
            self.turn(90)

    def test_nothing_is_touched_if_it_cannot_be_read_or_the_client_has_left(self):
        self.leaves = True
        with self.assertRaisesRegex(Refused, "The client has left"):
            self.turn(90)
        self.bpm = "fast"
        with self.assertRaisesRegex(Unread, "a tempo that can't be read"):
            self.turn(90)
        self.assertEqual(self.mac.pressed, [])

    def test_the_helper_passes_it_on(self):
        self.assertEqual(helper.answer(self.windows, {"do": "faster", "seen": FRONT, "to": 90}, []), {"result": "pressed"})
        self.assertEqual(self.bpm, 90)


if __name__ == "__main__":
    unittest.main()
