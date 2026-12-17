"""What src/mac/modes.py reads of each track's automation. mac.test.ts runs this; it needs no Mac.

Strips and headers are as printed from Logic 13.0.1. Nobody has seen another mode than "Read" there yet."""
import sys, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, area, header, rail, song
import modes
from slots_test import FRONT
from windows import Refused, Unread, Windows

HELP = "Left inspector channel strip. Shows the channel strip of the selected track. "


def strip(name, state="Read, automation enabled", group="group, Group", help=None):
    parts = [{"AXRole": "AXTextField", "AXDescription": "name", "AXValue": name}, {"AXRole": "AXButton", "AXDescription": "mute", "AXValue": "off"},
             {"AXRole": "AXGroup", "AXDescription": state, "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": "automation", "AXValue": True}]},
             {"AXRole": "AXPopUpButton", "AXTitle": group, "AXDescription": "group"}, {"AXRole": "AXButton", "AXDescription": "send button"}]
    return {"AXRole": "AXLayoutItem", "AXDescription": "an old name", "AXChildren": parts, **({"AXHelp": help} if help else {})}


def group(name, *inside):
    return {"AXRole": "AXGroup", "AXDescription": name, "AXChildren": list(inside)}


class Modes(unittest.TestCase):
    def setUp(self):
        self.mac = CardboardMac()
        self.windows = Windows(self.mac, lambda: False, sleep=lambda _: None)
        self.windows.steady = [1]
        self.bass = header(2, "Bass")

    def look(self, *parts):
        self.mac.logic["AXWindows"] = [{**song(), "AXChildren": [*parts, rail(header(1, "Drums"), self.bass, selected=1), area(("Drums", []), ("Bass", []))]}]
        told = modes.look(self.windows, FRONT)
        self.assertEqual(self.mac.pressed, [])
        return told

    def test_the_selected_track_says_it_in_the_inspector(self):
        inspector = group("Inspector", group("", strip("Bass", help=HELP), strip("Stereo Out", "Read, automation disabled")))
        self.assertEqual(self.look(inspector), {"headers": [], "mixer": [], "strip": {"name": "Bass", "mode": "Read", "alone": True}})

    def test_the_mixer_says_it_of_every_strip(self):
        mixer = group("", {"AXRole": "AXLayoutArea", "AXDescription": "Mixer", "AXChildren": [
            strip("Drums", "Touch, automation enabled"), strip("Bass", group="group, 1: Drums"), strip("Master", "Read, automation disabled", "group")]})
        self.assertEqual(self.look(mixer), {"headers": [], "mixer": [
            {"name": "Drums", "mode": "Touch", "alone": True}, {"name": "Bass", "mode": "Read", "alone": False}, {"name": "Master", "mode": "Read", "alone": True}]})

    def test_the_headers_say_it_while_automation_is_shown(self):
        for key in ("AXValue", "AXValueDescription"):
            button = {"AXRole": "AXPopUpButton", "AXDescription": "Automation Mode", key: "Latch"}
            self.bass = header(2, "Bass")
            self.bass["AXChildren"].append(button)
            self.assertEqual(self.look(), {"headers": [{"number": 2, "name": "Bass", "mode": "Latch"}], "mixer": []})

    def test_what_is_worded_in_another_way_is_not_told(self):
        for state in ("Lesen, Automation ein", "automation", ""):
            mixer = group("", {"AXRole": "AXLayoutArea", "AXDescription": "Mixer", "AXChildren": [strip("Bass", state)]})
            self.assertEqual(self.look(mixer), {"headers": [], "mixer": []})

    def test_nothing_is_read_while_a_dialog_is_open(self):
        with self.assertRaises((Refused, Unread)):
            self.mac.logic["AXWindows"] = [song()]
            modes.look(self.windows, {**FRONT, "title": "Other - Tracks"})


if __name__ == "__main__":
    unittest.main()
