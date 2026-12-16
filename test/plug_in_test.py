"""What src/mac/plug_in.py reads from a plug-in's window. mac.test.ts runs this; it needs no Mac.

The rows are cut out of a printout of Retro Synth's list in Logic 13.0.1."""
import sys, unittest
from unittest import mock

sys.dont_write_bytecode = True
from cardboard import song
import plug_in
from slots_test import FRONT, Paper, button, item, plug_in as filled, with_menu
from windows import Refused, Unread, Windows

SLOT = {"track": "Lead", "holds": "RetroSyn"}


def text(what):
    return {"AXRole": "AXStaticText", "AXValue": what}


def row(name, *controls):
    return {"AXRole": "AXRow", "AXChildren": [{"AXRole": "AXCell", "AXChildren": [text(name), *controls]}]}


def slider(value, words, high=100.0, **more):
    return {"AXRole": "AXSlider", "AXValue": value, "AXValueDescription": words, "AXMinValue": 0.0, "AXMaxValue": high, "AXEnabled": True, **more}


def number(*first, **more):
    """The first of the two sliders, with its words. It is in a group that says little when it is asked."""
    unread = Unread("no", -25200)
    return {"AXRole": "AXGroup", "AXTitle": unread, "AXDescription": unread, "AXMinValue": unread, "AXValue": first[1], "AXChildren": [slider(*first, **more)]}


def dial(value, words, high=100.0):
    """A knob as Logic lists it: twice."""
    return number(value, words, high), slider(value, None, high, AXChildren=[{"AXRole": "AXValueIndicator", "AXValue": value}])


def menu(shows):
    return {"AXRole": "AXPopUpButton", "AXValue": shows, "AXEnabled": True}


def radio(word, on):
    return {"AXRole": "AXRadioButton", "AXTitle": word, "AXValue": on, "AXEnabled": True}


EMPTY = {"AXRole": "AXRow", "AXChildren": [{"AXRole": "AXCell", "AXChildren": []}]}


class Knobs(unittest.TestCase):
    def setUp(self):
        self.mac = Paper()
        self.windows = Windows(self.mac, sleep=lambda _: None)
        self.windows.steady = [1]
        self.rows = [row("Global"), row("Tune:", *dial(50.0, " 0 c")), row("Mono Mode Bend Range:", number(48.0, "48 semi", 9.223372036854776e+18, AXEnabled=False)), EMPTY,
                     row("Filter"), row("Filter State:", radio("Bypass", 1.0), radio("Active", 0.0)), row("Filter Type:", menu("LP 24dB Lush")), row("Cutoff:", *dial(242.0, "0.484", 500.0)), EMPTY,
                     row(" ADSR - Filter"), row("LFO Sync:", {"AXRole": "AXCheckBox", "AXValue": 0.0, "AXEnabled": True}), row("Wavetable Action:", menu(""))]
        self.view = with_menu({"AXRole": "AXMenuButton", "AXTitle": "100%", "AXDescription": "view"}, item("Controls", does=lambda: self.show(True)), item("Editor", does=lambda: self.show(False)), item("50%"))
        self.window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXTitle": "Lead", "AXCloseButton": {**button("close"), "does": self.close}}
        self.show(False)
        self.synth = filled("RetroSyn", does=self.open)
        strip = {"AXRole": "AXLayoutItem", "AXHelp": "Left inspector channel strip.", "AXChildren": [
            {"AXRole": "AXTextField", "AXDescription": "name", "AXValue": "Lead"}, button("audio plug-in", "Audio Effect slot."), filled("Chroma"), filled("Comp", does=self.open),
            self.synth, button("MIDI plug-in", "MIDI Effect slot.")]}
        self.song = {**song(), "AXChildren": [{"AXRole": "AXGroup", "AXDescription": "Inspector", "AXChildren": [strip]}]}
        self.close()

    def show(self, as_list):
        drawn = {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXTable", "AXChildren": self.rows}] if as_list else []}
        self.listed = as_list
        self.window["AXChildren"] = [self.view, {"AXRole": "AXCheckBox", "AXDescription": "bypass"}, drawn]

    def open(self):
        self.mac.logic["AXWindows"] = [self.song, self.window]

    def close(self):
        self.mac.logic["AXWindows"] = [self.song]

    def read(self, only=None, **slot):
        return plug_in.knobs(self.windows, FRONT, {**SLOT, **slot}, only)

    def test_every_knob_with_its_name_and_what_logic_shows(self):
        self.assertEqual(self.read(), {"missing": 0, "knobs": [
            {"name": "Tune", "row": 1, "under": "Global", "kind": "Slider", "value": 50.0, "shows": "0 c", "low": 0.0, "high": 100.0, "enabled": True},
            {"name": "Mono Mode Bend Range", "row": 2, "under": "Global", "kind": "Slider", "value": 48.0, "shows": "48 semi", "low": 0.0, "high": 9.223372036854776e+18, "enabled": False},
            {"name": "Filter State", "row": 5, "under": "Filter", "kind": "RadioButton", "value": "Bypass", "shows": "Bypass", "choices": ["Bypass", "Active"], "enabled": True},
            {"name": "Filter Type", "row": 6, "under": "Filter", "kind": "PopUpButton", "value": "LP 24dB Lush", "shows": "LP 24dB Lush", "enabled": True},
            {"name": "Cutoff", "row": 7, "under": "Filter", "kind": "Slider", "value": 242.0, "shows": "0.484", "low": 0.0, "high": 500.0, "enabled": True},
            {"name": "LFO Sync", "row": 10, "under": "ADSR - Filter", "kind": "CheckBox", "value": False, "enabled": True},
            {"name": "Wavetable Action", "row": 11, "under": "ADSR - Filter", "kind": "PopUpButton", "enabled": True}]})

    def test_the_window_is_opened_and_everything_put_back(self):
        self.read()
        self.assertEqual(self.mac.pressed, ["open", "100%", "Controls", "100%", "Editor", "close"])
        self.assertFalse(self.listed)

    def test_who_likes_the_list_keeps_it(self):
        self.show(True)
        self.assertEqual(len(self.read()["knobs"]), 7)
        self.assertEqual(self.mac.pressed, ["open", "close"])

    def test_an_effect(self):
        self.assertEqual(len(self.read(effect=0, holds="Comp")["knobs"]), 7)
        with self.assertRaisesRegex(Refused, "Effect 1 is 'Comp', not 'Chroma'"):
            self.read(effect=0, holds="Chroma")
        with self.assertRaisesRegex(Refused, "Effect 3 is None"):
            self.read(effect=2, holds="Comp")

    def test_what_cannot_be_read_is_counted_and_not_forgotten(self):
        failed = Unread("no", -25200)
        self.rows[:] = [row("Cutoff:", number(242.0, "0.484", 500.0, AXMinValue=failed)), row(failed, slider(0, "0")), row("", slider(0, "0")), {"AXRole": "AXRow", "AXChildren": failed}]
        found = self.read()
        self.assertEqual(found["missing"], 3)
        self.assertEqual(found["knobs"], [{"name": "Cutoff", "row": 0, "kind": "Slider", "value": 242.0, "shows": "0.484", "high": 500.0, "enabled": True}])

    def test_two_controls_that_are_not_clearly_one_knob(self):
        one, other = number(242.0, "0.484", 500.0), slider(242.0, None, 500.0)
        self.rows[:] = [row("Fine:", one, other), row("Another value:", one, slider(241.0, None, 500.0)), row("Another range:", one, slider(242.0, None, 1000.0)), row("Three:", one, other, other),
                        row("No words:", other, other), row("Mixed:", one, menu("Hz")), row("None is on:", radio("A", 0.0), radio("B", 0.0)), row("Both are on:", radio("A", 1.0), radio("B", 1.0)),
                        row("No word:", radio("A", 1.0), radio(None, 0.0))]
        found = self.read()
        self.assertEqual(([knob["name"] for knob in found["knobs"]], found["missing"]), (["Fine"], 8))

    def test_empty_places_in_12_3(self):
        self.rows[:] = [row("-", *dial(0.0, "-")), row("Gain:", *dial(5.0, "5 dB"))]
        found = self.read()
        self.assertEqual(([knob["name"] for knob in found["knobs"]], found["missing"]), (["Gain"], 0))

    def test_many_rows_take_few_questions(self):
        self.rows[:] = [row(f"Knob {i}:", *dial(50.0, "0.50")) for i in range(117)]
        self.mac.asked.clear()
        self.assertEqual(len(self.read()["knobs"]), 117)
        self.assertLess(self.mac.questions + len(self.mac.asked), 117 * 8)  # six parts in each row

    def test_one_knob_by_name(self):
        self.rows.append(row("Cutoff:", *dial(3.0, "0.03")))
        self.assertEqual([(knob["row"], knob["shows"]) for knob in self.read({"name": "Cutoff"})["knobs"]], [(7, "0.484"), (12, "0.03")])
        self.assertEqual(self.read({"name": "Cut"}), {"knobs": [], "missing": 0})

    def test_a_knob_that_was_read_before_takes_only_its_row(self):
        self.rows[:] = [row(f"Knob {i}:", *dial(float(i), f"{i} %", 200.0)) for i in range(117)]
        self.show(True)
        questions = {}
        for only in (None, {"name": "Knob 90", "row": 90}):
            self.mac.asked.clear()
            before = self.mac.questions
            found = self.read(only)
            questions[bool(only)] = self.mac.questions - before + len(self.mac.asked)
        self.assertEqual([(knob["name"], knob["shows"]) for knob in found["knobs"]], [("Knob 90", "90 %")])
        self.assertLess(questions[True] + 400, questions[False])

    def test_a_knob_that_has_moved_to_another_row(self):
        for at in (0, 3, 5, 99):
            self.assertEqual([knob["row"] for knob in self.read({"name": "LFO Sync", "row": at})["knobs"]], [10])

    def test_someone_types_when_the_window_is_open(self):
        def open_and_type():
            self.open()
            self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        self.synth["AXChildren"][1]["does"] = open_and_type
        with self.assertRaisesRegex((Refused, Unread), "typing"):
            self.read()
        self.assertNotIn("100%", self.mac.pressed)

    def test_someone_begins_to_type_while_we_read(self):
        """Then the questions stop, and the View menu stays shut."""
        cell = self.rows[1]["AXChildren"]

        def read_and_type():
            if self.listed:
                self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
            return cell
        self.rows[1]["AXChildren"] = read_and_type
        with self.assertRaisesRegex(Unread, "began to type"):
            self.read()
        self.assertEqual(self.mac.pressed, ["open", "100%", "Controls", "close"])
        self.assertTrue(self.listed)

    def test_a_table_that_the_plug_in_draws_is_not_the_list(self):
        zones = {"AXRole": "AXTable", "AXChildren": [row("Zone 1"), row("Name", {"AXRole": "AXTextField", "AXValue": "Kick"})]}
        show = self.show

        def with_zones(as_list):
            show(as_list)
            if not as_list:
                self.window["AXChildren"].append(zones)
        self.show = with_zones
        self.show(False)
        self.assertEqual(len(self.read()["knobs"]), 7)
        self.assertEqual(self.mac.pressed, ["open", "100%", "Controls", "100%", "Editor", "close"])

    def test_a_row_with_something_unknown_is_counted(self):
        self.rows[:] = [row("Cutoff:", *dial(242.0, "0.484", 500.0)), row("Name:", {"AXRole": "AXTextField", "AXValue": "Lead"})]
        found = self.read()
        self.assertEqual(([knob["name"] for knob in found["knobs"]], found["missing"]), (["Cutoff"], 1))

    def test_a_list_that_goes_away_before_it_is_read(self):
        looks = []

        def once(mac, window, the_list=plug_in.the_list):
            looks.append(the_list(mac, window))
            return looks[-1] if len(looks) < 3 else None  # there after the menu, gone right after
        with mock.patch.object(plug_in, "the_list", once), self.assertRaisesRegex(Unread, "went away"):
            self.read()
        self.assertEqual(self.mac.pressed, ["open", "100%", "Controls", "100%", "Editor", "close"])

    def test_a_list_that_never_comes(self):
        self.view["AXChildren"], self.show = [], lambda as_list: None
        with self.assertRaisesRegex(Unread, "doesn't show its list"):
            self.read()
        self.assertEqual(self.mac.pressed[-1], "close")

    def test_another_instrument_than_the_one_meant(self):
        with self.assertRaisesRegex(Refused, "shows 'RetroSyn', not 'Alchemy'"):
            self.read(holds="Alchemy")
        self.assertEqual(self.mac.pressed, [])


if __name__ == "__main__":
    unittest.main()
