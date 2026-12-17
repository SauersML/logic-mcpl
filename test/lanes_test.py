"""What src/mac/lanes.py makes of a track's automation lane and its menu. mac.test.ts runs this; it needs no Mac.

The header is as printed from Logic 13.0.1. Nobody has seen the menu yet: how it writes its entries is a guess."""
import sys, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, area, header, rail, song
import lanes
from slots_test import FRONT, LINE, item
from windows import Refused, Unread, Windows


class Paper(CardboardMac):
    """Its menus stand on the screen, and hang below nothing."""
    def perform(self, element, action):
        self.pressed.append(action)
        element.get({"AXShowMenu": "pops", "AXCancel": "shuts"}[action], lambda: None)()
        return self.error


class Lanes(unittest.TestCase):
    def setUp(self):
        self.mac, self.gone = Paper(), False
        self.windows = Windows(self.mac, lambda: self.gone, sleep=lambda _: None)
        self.windows.steady = [1]
        self.knob = {"AXRole": "AXPopUpButton", "AXDescription": "Automation Parameter", "AXValueDescription": "Main: 7 = Volume", "pops": self.pop,
                     "AXHelp": "Automation Parameter pop-up menu. Choose the channel strip, Smart Control, or plug-in parameter that you want "}
        self.about = {"AXRole": "AXButton", "AXDescription": "Track", "AXHelp": "Automation button. Switch between track automation and region automation. "}
        self.lane = [self.about, {"AXRole": "AXButton", "AXHelp": "Automation lane disclosure arrow. Show or hide automation lanes. "}, {"AXRole": "AXButton", "AXDescription": "Automation Value"},
                     {"AXRole": "AXPopUpButton", "AXDescription": "Automation Mode", "AXValueDescription": "Read"}, self.knob]
        self.bass = header(2, "Bass")
        self.plain = self.bass["AXChildren"]
        self.switch = {"AXRole": "AXCheckBox", "AXHelp": "Show/Hide Automation   A", "AXValue": 0.0, "does": self.appear}
        self.mac.logic["AXWindows"] = [{**song(), "AXChildren": [
            {"AXRole": "AXGroup", "AXChildren": [self.switch]}, rail(header(1, "Drums"), self.bass, selected=1), area(("Drums", []), ("Bass", []))]}]
        self.appear()
        self.entries = [
            self.choice("Display off", "Display off"), LINE, item("Main", self.choice("Volume", "Main: 7 = Volume"), self.choice("Pan", "Main: 10 = Pan"), item("Solo", AXEnabled=False)),
            item("Ch. 1", self.choice("Volume", "Ch. 1: 7 = Volume")), item("Retro Synth", self.choice("Cutoff", "Retro Synth: 12 = Cutoff"), self.choice("Volume", "Retro Synth: 3 = Volume"))]

    def appear(self):
        self.switch["AXValue"], self.bass["AXChildren"] = 1.0, [*self.plain, *self.lane]

    def hide(self):
        self.switch["AXValue"], self.bass["AXChildren"] = 0.0, self.plain

    def pop(self):
        self.mac.up[:] = [{"AXRole": "AXMenu", "AXChildren": self.entries, "shuts": self.mac.up.clear}]

    def choice(self, title, shows):
        return item(title, does=lambda: (self.mac.up.clear(), self.knob.update(AXValueDescription=shows)))

    def show(self, *asked):
        return lanes.show(self.windows, FRONT, *asked)

    def refuses(self, why, *asked, pressed=()):
        self.mac.pressed.clear()
        with self.assertRaisesRegex((Refused, Unread), why):
            self.show(*asked)
        self.assertEqual(self.mac.pressed, list(pressed))

    def test_what_it_shows_already_is_not_chosen_again(self):
        self.assertEqual(self.show("Volume"), "Volume")
        self.assertEqual(self.mac.pressed, [])

    def test_the_fader_and_a_knob_of_that_name_are_told_apart(self):
        for asked, writes in ((("Pan",), "Main: 10 = Pan"), (("Volume", "Retro Synth"), "Retro Synth: 3 = Volume"), (("Volume",), "Main: 7 = Volume")):
            self.mac.pressed.clear()
            self.assertEqual(self.show(*asked), asked[0])
            self.assertEqual((self.mac.pressed, self.knob["AXValueDescription"], self.mac.up), (["AXShowMenu", asked[0]], writes, []))

    def test_a_plug_in_is_known_by_what_its_slot_shows(self):
        """The slot is too narrow for the whole name. That the lane and its menu write all of it is a guess."""
        self.entries += [item("Patina", self.choice("Filter Cutoff", "Patina: 14 = Filter Cutoff")), item("Patina Test", self.choice("Filter Cutoff", "Patina Test: 14 = Filter Cutoff"))]
        self.assertEqual(self.show("Filter Cutoff", "Patina Tes"), "Filter Cutoff")
        self.assertEqual(self.knob["AXValueDescription"], "Patina Test: 14 = Filter Cutoff")
        self.mac.pressed.clear()
        self.assertEqual((self.show("Filter Cutoff", "Patina Tes"), self.mac.pressed), ("Filter Cutoff", []), "it is there already")
        self.assertEqual(self.show("Filter Cutoff", "Patina"), "Filter Cutoff")
        self.assertEqual(self.knob["AXValueDescription"], "Patina: 14 = Filter Cutoff")
        self.assertEqual(self.show("Cutoff", "RetroSyn"), "Cutoff")
        for short, name, same in (("Patina Tes", "Patina Test", True), ("Patina", "Patina Test", False), ("Patina Test", "Patina", False), ("Tape Dly", "Tape Delay", True), ("Main", "Patina Test", False), ("P", "Pan", False)):
            self.assertIs(lanes.shortens(short, name), same, (short, name))

    def test_a_midi_controller_is_not_the_fader(self):
        self.knob["AXValueDescription"] = "Ch. 1: 7 = Volume"
        self.assertEqual(self.show("Volume"), "Volume")
        self.assertEqual(self.knob["AXValueDescription"], "Main: 7 = Volume")

    def test_hidden_automation_is_shown_first(self):
        self.hide()
        self.assertEqual(self.show("Volume"), "Volume")
        self.assertEqual(self.mac.pressed, [None])  # the switch has no name
        self.hide()
        self.switch["does"] = lambda: None
        self.refuses("should be shown now", "Volume", pressed=[None])
        self.switch["AXHelp"] = "Show/Hide Flex   F"
        self.refuses("no switch for Automation", "Volume")

    def test_no_menu_is_opened_if_it_is_not_clear_whose_lane_it_is(self):
        self.refuses("two plug-ins called 'Retro Synth'", "Cutoff", "Retro Synth", 2)
        self.about["AXDescription"] = "Region"
        self.refuses("says Region, not Track", "Volume")
        self.about["AXDescription"] = "Track"
        self.bass["AXChildren"].append({"AXRole": "AXGroup", "AXChildren": [{**self.knob}]})
        self.refuses("several automation lanes", "Pan")
        self.appear()
        with self.mac.asking():
            self.windows.group(self.mac.app(77), "Tracks header", "no track headers")["AXSelectedChildren"] = []
        self.refuses("exactly one track is selected", "Volume")

    def test_nothing_is_pressed_over_a_menu_of_the_persons_or_after_the_client_has_left(self):
        for menu in ({"AXRole": "AXMenu"}, None):  # None: one that can't be read
            self.mac.up[:] = [menu]
            self.refuses("A menu is open", "Pan")
        self.mac.up.clear()
        self.gone = True
        self.refuses("client has left", "Pan")

    def test_what_the_menu_does_not_have_leaves_it_closed_and_says_what_it_has(self):
        closed = ["AXShowMenu", "AXCancel"]
        self.refuses("offers no 'Cutoff' of 'Main'. In it are: Retro Synth > Cutoff$", "Cutoff", pressed=closed)
        self.refuses("offers no 'Drive' of 'Retro Synth'. In it are: Display off; Main > Volume; ", "Drive", "Retro Synth", pressed=closed)
        self.refuses("offers no 'Cutoff' of 'Retro'", "Cutoff", "Retro", pressed=closed)
        self.refuses("has Main > Solo greyed out", "Solo", pressed=closed)
        self.entries.append(item("Retro Synth", self.choice("Cutoff", "")))
        self.refuses("offers more than one 'Cutoff'", "Cutoff", "Retro Synth", pressed=closed)
        self.assertEqual(self.mac.up, [])

    def test_a_menu_that_never_comes_or_never_closes_is_said(self):
        self.knob["pops"] = lambda: None
        self.refuses("didn't open, or Logic didn't answer", "Pan", pressed=["AXShowMenu"])
        self.knob["pops"] = lambda: (self.pop(), self.mac.up[0].update(shuts=lambda: None))
        self.refuses("still open in Logic", "Drive", pressed=["AXShowMenu", "AXCancel"])

    def test_an_error_counts_only_if_the_lane_shows_something_else(self):
        self.mac.error = -25204
        self.assertEqual(self.show("Pan"), "Pan")

    def test_what_is_written_in_another_way_is_told_as_it_stands_there(self):
        self.entries.append(item("Echo", self.choice("Mix", "Mix (Echo)"), self.choice("Time", None)))
        self.assertEqual(self.show("Mix", "Echo"), "Mix (Echo)")
        self.assertIsNone(self.show("Time", "Echo"))


if __name__ == "__main__":
    unittest.main()
