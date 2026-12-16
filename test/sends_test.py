"""What src/mac/sends.py makes of the sends in a channel strip. mac.test.ts runs this; it needs no Mac.
The free slot and its menu are as printed from Logic 13.0.1. A send in use is as others have described it, and a guess in how its knob moves."""
import sys, unittest

sys.dont_write_bytecode = True
from cardboard import song
from slots_test import FRONT, LINE, Paper, button, item, plug_in, with_menu
import sends, slots
from windows import Refused, Unread, Windows


def knob(at=0.0, by=None, top=200.0):
    """From -∞ to 6 dB. Without `by` it goes where it is told, else by so much in that direction."""
    def takes(number):
        one["AXValue"] = number if by is None else one["AXValue"] + by * ((number > one["AXValue"]) - (number < one["AXValue"]))
    one = {"AXRole": "AXSlider", "AXDescription": "send knob", "AXHelp": "Send Level knob. Drag vertically to set the level.", "AXValue": at, "AXMinValue": 0.0, "AXMaxValue": top, "takes": takes,
           "AXValueDescription": lambda: f"{-60 + 66 * one['AXValue'] / top:.1f} dB" if one["AXValue"] else "-∞"}
    return one


def send(name, its_knob=None):
    return [{"AXRole": "AXGroup", "AXDescription": name, "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": "bypass"}, button("list")]}, its_knob or knob()]


def named(name):
    return {"AXRole": "AXTextField", "AXDescription": "name", "AXValue": name}


class Sends(unittest.TestCase):
    def setUp(self):
        self.mac = Paper()
        self.windows = Windows(self.mac, sleep=lambda _: None)
        self.windows.steady = [1]
        self.open = {"Mixer": False, "Editors": True}
        self.free = with_menu(button("send button", "Send slot. Route the signal to an aux channel strip."), item("Post Fader"), LINE, item("No Send"),
                              item("Bus", item("Bus 1", does=lambda: self.comes("B1")), item("Bus 2", does=lambda: self.comes("B2")), item("Bus 3", AXEnabled=False), item("33 - 64", item("Bus 33"))))
        self.strip = {"AXRole": "AXLayoutItem", "AXHelp": "Left inspector channel strip. Control the signal of the selected track."}
        self.has()
        self.mixer = {"AXRole": "AXLayoutArea", "AXDescription": "Mixer", "does": self.selected}
        self.mixed(("Kick", "Input 1"), ("Stereo Out", None))
        bar = {"AXRole": "AXToolbar", "AXChildren": [self.switch("Mixer"), self.switch("Editors")]}
        inspector = {"AXRole": "AXGroup", "AXDescription": "Inspector", "AXChildren": [self.strip]}
        self.mac.logic["AXWindows"] = [{**song(), "AXChildren": lambda: [bar, inspector, *([{"AXRole": "AXGroup", "AXChildren": [self.mixer]}] if self.open["Mixer"] else [])]}]

    def has(self, *from_the_top):
        """These sends, in Logic's order: from the bottom up."""
        self.strip["AXChildren"] = [named("Snare"), {"AXRole": "AXGroup", "AXDescription": "Read, automation enabled", "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": "automation"}, button("list")]},
                                    button("Stereo Out", "Output slot. Set the output."), self.free, *[part for one in reversed(from_the_top) for part in one], button("audio plug-in", "Audio Effect slot. Insert an audio effect."),
                                    plug_in("Comp"), plug_in("Patina"), button("MIDI plug-in", "MIDI Effect slot. Insert a MIDI effect.")]

    def comes(self, name):
        children = self.strip["AXChildren"]
        at = children.index(self.free) + 1
        children[at:at] = send(name)

    def mixed(self, *strips):
        self.mixer["AXChildren"] = [{"AXRole": "AXLayoutItem", "AXDescription": "Deluxe Classic", "AXParent": lambda: self.mixer, "AXChildren": [named(name), *([button(input, "Input slot. Choose the input.")] if input else [])]}
                                    for name, input in strips]

    def selected(self):
        """The inspector follows the Mixer."""
        self.strip["AXChildren"] = [*next(one for one in self.mixer["AXChildren"] if one["AXSelected"])["AXChildren"], button("audio plug-in", "Audio Effect slot. Insert an audio effect."), plug_in("ChromaVerb")]

    def switch(self, name):
        def does():
            self.open[name] = not self.open[name]
            if name == "Mixer" and self.open[name]:
                self.open["Editors"] = False
        return {"AXRole": "AXCheckBox", "AXDescription": name, "AXValue": lambda: float(self.open[name]), "does": does}

    def look(self):
        return sends.look(self.windows, FRONT, "Snare")

    def buses(self):
        return sends.buses(self.windows, FRONT, "Snare")

    def add(self, bus, *there, track="Snare"):
        return sends.add(self.windows, FRONT, {"track": track, "sends": list(there)}, bus)

    def turn(self, db, at=0, bus="Bus 1"):
        return sends.turn(self.windows, FRONT, {"track": "Snare", "at": at, "bus": bus}, db)

    def follow(self, track="Snare"):
        return sends.follow(self.windows, FRONT, {"track": track, "at": 0, "bus": "Bus 1"})

    def test_sends_from_the_top_and_no_effect_among_them(self):
        self.assertEqual(self.look(), [])
        odd = knob()
        odd["AXValueDescription"] = "87"  # no level that a send can have
        self.has(send("B1"), send("Bus 33", knob(100.0)), send("B256", odd))
        self.assertEqual(self.look(), [{"bus": "Bus 1", "db": None}, {"bus": "Bus 33", "db": -27.0}, {"bus": "Bus 256"}])
        self.assertEqual(slots.look(self.windows, FRONT), {"name": "Snare", "instrument": "Patina", "effects": ["Comp"]})
        self.assertEqual(self.mac.pressed, [])

    def test_a_send_that_looks_different_is_not_guessed_at(self):
        for one in (send("Reverb"), send("B1")[:1]):
            self.has(one)
            for ask in (self.look, self.buses, lambda: self.add("Bus 2"), lambda: self.turn(-12), self.follow):
                with self.assertRaisesRegex(Unread, "doesn't look as expected"):
                    ask()
        self.assertEqual(self.mac.pressed, [])

    def test_where_each_bus_leads_and_the_window_as_it_was(self):
        self.mixed(("Snare", None), ("Room", "B1"), ("Echo", "Bus 33"), ("Stereo Out", None))
        self.assertEqual(self.buses(), [{"bus": "Bus 1", "to": "Room"}, {"bus": "Bus 2"}, {"bus": "Bus 3"}, {"bus": "Bus 33", "to": "Echo"}])
        self.assertEqual(self.mac.pressed, ["Mixer", "Mixer", "Editors", "send button", "AXCancel"])
        self.assertEqual((self.open, self.free["AXChildren"], self.look()), ({"Mixer": False, "Editors": True}, [], []))

    def test_a_mixer_that_is_open_stays_open(self):
        self.open.update(Mixer=True, Editors=False)
        self.buses()
        self.assertEqual(self.mac.pressed, ["send button", "AXCancel"])

    def test_the_menu_may_say_where_a_bus_leads(self):
        with_menu(self.free, item("Bus", item("Bus 1 (Aux 1)"), item("Bus 2 → My Room"), item("Bus 12")))
        self.assertEqual(self.buses(), [{"bus": "Bus 1", "to": "Aux 1"}, {"bus": "Bus 2", "to": "My Room"}, {"bus": "Bus 12"}])

    def test_without_the_mixer_no_bus_counts_as_free(self):
        self.mixer["AXChildren"] = []
        with self.assertRaisesRegex(Unread, "shows no channel strips"):
            self.buses()
        self.assertEqual(self.open, {"Mixer": False, "Editors": True})

    def test_a_new_send_goes_below_the_others(self):
        self.assertEqual(self.add("Bus 1"), "pressed")
        self.assertEqual(self.add("Bus 2", "Bus 1"), "pressed")
        self.assertEqual(self.mac.pressed, ["send button", "Bus 1", "send button", "Bus 2"])
        self.assertEqual(self.look(), [{"bus": "Bus 1", "db": None}, {"bus": "Bus 2", "db": None}])

    def test_no_send_is_added_if_something_is_not_as_it_was_seen(self):
        self.has(send("B1"))
        for why, ask in (("The sends are \\['Bus 1'\\], not \\[\\]", lambda: self.add("Bus 2")), ("shows 'Snare', not 'Kick'", lambda: self.add("Bus 2", "Bus 1", track="Kick"))):
            with self.assertRaisesRegex(Refused, why):
                ask()
        self.assertEqual(self.mac.pressed, [])
        for bus in ("Bus 3", "Bus 99"):  # greyed out, and not there
            with self.assertRaisesRegex(Refused, f"offers no '{bus}'"):
                self.add(bus, "Bus 1")
        self.assertEqual((self.free["AXChildren"], self.look()), ([], [{"bus": "Bus 1", "db": None}]))
        self.strip["AXChildren"].remove(self.free)
        with self.assertRaisesRegex(Refused, "no free send slot"):
            self.add("Bus 2", "Bus 1")

    def test_a_knob_that_goes_where_it_is_told(self):
        for one in (knob(), knob(200.0), knob(top=2.0 ** 31)):
            self.has(send("B2"), send("B1", one))
            self.mac.pressed.clear()
            self.assertEqual(self.turn(-12, at=1), {"db": -12.0})
            self.assertLess(len(self.mac.pressed), 25)
        self.assertEqual(self.look(), [{"bus": "Bus 2", "db": None}, {"bus": "Bus 1", "db": -12.0}])
        self.mac.pressed.clear()
        self.assertEqual(self.turn(-12, at=1), {"db": -12.0})
        self.assertEqual(self.mac.pressed, [])

    def test_a_knob_that_takes_one_step_at_a_time_stops_at_the_nearest(self):
        for start in (0.0, 200.0):
            one = knob(start, by=1)
            self.has(send("B1", one))
            self.assertEqual(self.turn(-11.9), {"db": -11.8})
            self.assertEqual(one["AXValue"], 146.0)

    def test_a_knob_that_does_not_move_is_told_once(self):
        self.has(send("B1", knob(100.0, by=0)))
        self.assertEqual(self.turn(-12), {"db": -27.0})
        self.assertEqual(len(self.mac.pressed), 1)

    def test_someone_who_begins_to_type_stops_the_knob_where_it_is(self):
        one = knob(by=1)
        takes = one["takes"]
        one["takes"] = lambda number: (takes(number), self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}) if one["AXValue"] == 5 else None)
        self.has(send("B1", one))
        self.assertEqual(self.turn(-12), {"db": -57.0})
        self.assertLess(len(self.mac.pressed), 11)

    def test_after_the_first_move_nobody_says_that_nothing_was_turned(self):
        for after in (Unread("Logic did not say it"), "something else"):
            one = knob()
            one["takes"] = lambda number, one=one, after=after: one.update(AXValue=number, AXValueDescription=after)
            self.has(send("B1", one))
            self.assertEqual(self.turn(-12), {})

    def test_a_knob_that_can_not_be_read_or_touched_is_left_alone(self):
        odd = knob()
        odd["AXValueDescription"] = "something else"
        self.has(send("B1", odd))
        with self.assertRaisesRegex(Refused, "doesn't say as expected how much"):
            self.turn(-12)
        self.has(send("B1"))
        for why, more in (("There is no send 2", {"at": 1}), ("Send 1 goes to Bus 1, not to Bus 2", {"bus": "Bus 2"})):
            with self.assertRaisesRegex(Refused, why):
                self.turn(-12, **more)
        self.assertEqual(self.mac.pressed, [])
        self.mac.error = -25211
        with self.assertRaisesRegex(Refused, "would not touch the knob"):
            self.turn(-12)

    def test_the_strip_of_a_bus_comes_into_the_inspector(self):
        self.has(send("B1"))
        self.mixed(("Snare", None), ("Aux 1", "B1"), ("Aux 2", "B2"))
        self.assertEqual(self.follow(), {"name": "Aux 1", "effects": ["ChromaVerb"]})
        self.assertEqual(self.mac.pressed, ["Mixer", "1 selected", "Mixer", "Editors"])
        self.assertEqual([one["AXSelected"] for one in self.mixer["AXChildren"]], [False, True, False])

    def test_no_strip_is_selected_if_it_is_not_clear_which(self):
        self.has(send("B1"))
        for why, strips in (("shows no channel strip with Bus 1", [("Aux 2", "B2")]), ("more than one channel strip", [("Aux 1", "B1"), ("Aux 2", "Bus 1")]), ("the same name as the track", [("Snare", "B1")])):
            self.mac.pressed.clear()
            self.mixed(*strips)
            with self.assertRaisesRegex(Refused, why):
                self.follow()
            self.assertEqual((self.mac.pressed, self.open), (["Mixer", "Mixer", "Editors"], {"Mixer": False, "Editors": True}))

    def test_an_inspector_that_does_not_follow_is_told(self):
        self.has(send("B1"))
        self.mixed(("Aux 1", "B1"))
        self.mixer["does"] = lambda: None
        with self.assertRaisesRegex(Unread, "'Aux 1' was selected in the Mixer, but the inspector shows 'Snare'"):
            self.follow()


if __name__ == "__main__":
    unittest.main()
