"""What src/mac/slots.py makes of a channel strip and its menus. mac.test.ts runs this; it needs no Mac."""
import os, sys, unittest
from unittest import mock

sys.dont_write_bytecode = True
from cardboard import CardboardMac, header, menu, rail, song, strip
import slots
from windows import Halfway, Refused, Unread, Windows

FRONT = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}
SIDE_CHAIN = "Side Chain pop-up menu. Choose a side chain source."


class Paper(CardboardMac):
    """With buttons whose answer can be an error although they work. AXCancel tells the truth."""
    def perform(self, element, action):
        super().perform(element, action)
        return 0


def button(name, about="", **more):
    return {"AXRole": "AXButton", "AXDescription": name, "AXHelp": about, "AXEnabled": False, **more}


def item(title, *inside, **more):
    return {"AXRole": "AXMenuItem", "AXTitle": title, "AXEnabled": True, "AXChildren": [{"AXRole": "AXMenu", "AXChildren": list(inside)}] if inside else [], **more}


LINE = {"AXRole": "AXMenuItem", "AXTitle": "", "AXEnabled": False, "AXChildren": []}


def with_menu(knob, *items):
    """A press opens the menu, which hangs on the knob. A choice or Cancel closes it."""
    def shut():
        knob["AXChildren"] = []

    def close_too(one):
        does = one.get("does", lambda: None)
        one["does"] = lambda: (shut(), does())
        for menu in one["AXChildren"]:
            for below in menu["AXChildren"]:
                close_too(below)
    for one in items:
        close_too(one)
    menu = {"AXRole": "AXMenu", "AXChildren": list(items), "shuts": shut}
    knob["does"] = lambda: knob.update(AXChildren=[menu])
    return knob


def plug_in(name, menu_button=None, **more):
    return {"AXRole": "AXGroup", "AXDescription": name, "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": "bypass"}, button("open", **more), menu_button or button("list")]}


class Slots(unittest.TestCase):
    def setUp(self):
        allowed = mock.patch.dict(os.environ, {slots.ALLOWED: "1"})  # most of this needs a plug-in's window
        allowed.start()
        self.addCleanup(allowed.stop)
        self.mac = Paper()
        self.windows = Windows(self.mac, sleep=lambda _: None)
        self.windows.steady = [1]
        self.list = with_menu(  # as printed from Logic 13.0.1, on 16 December 2026, shortened
            button("list"), item("Vintage Electric Piano", item("Stereo")), LINE, item("No Plug-in"), LINE, item("Recent", AXEnabled=False),
            item("Patina", item("Stereo")), item("Vintage Electric Piano", item("Stereo")), LINE,
            item("Synthesizer", item("Alchemy", item("Stereo")), item("Sculpture (Modeling Synth)", item("Stereo", does=lambda: self.took("Sculpture")), item("5.1")),
                 item("ES2 (Synthesizer 2)", item("Mono"), item("5.1"))),
            item("Vintage Keys", item("Vintage Electric Piano", item("Stereo"))), item("Drum Machine Designer"), item("AU Instruments", item("Sauers", item("Alchemy", item("Stereo")), item("Patina", item("Stereo", does=lambda: self.took("Patina"))))))
        self.piano = plug_in("E-Piano", self.list)
        self.strip = {"AXRole": "AXLayoutItem", "AXHelp": "Left inspector channel strip. Control the signal of the selected track.", "AXChildren": [
            {"AXRole": "AXTextField", "AXDescription": "name", "AXValue": "Nylon"},
            {"AXRole": "AXGroup", "AXDescription": "Read, automation enabled", "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": "automation"}, button("list")]},
            button("send button", "Send slot. Route the signal to an aux channel strip."), button("audio plug-in", "Audio Effect slot. Insert an audio effect."),
            plug_in("Chroma"), plug_in("Comp"), self.piano, button("library indicator, E-Piano", "Browser Focus triangle."),
            button("MIDI plug-in", "MIDI Effect slot. Insert a MIDI effect."), button("Deluxe Classic", "Setting button. Load and save channel strip settings.")]}
        right = {**self.strip, "AXHelp": "Right inspector channel strip.", "AXChildren": []}
        self.mac.logic["AXWindows"] = [{**song(), "AXChildren": [{"AXRole": "AXGroup", "AXDescription": "Inspector", "AXChildren": [{"AXRole": "AXGroup", "AXChildren": [right, self.strip]}]}]}]

    def find(self, title):
        """The one below Sculpture."""
        self.list["does"]()
        found = next(one for trail, one, _ in slots.everything(self.mac, self.list["AXChildren"][0]) if trail[-2:] == ("Sculpture (Modeling Synth)", title))
        self.list["AXChildren"] = []
        return found

    def took(self, name):
        self.piano["AXDescription"] = name

    def insert(self, *path, track="Nylon", holds="E-Piano"):
        return slots.insert(self.windows, FRONT, {"track": track, "holds": holds}, list(path))

    def load(self, *path):
        return slots.load(self.windows, FRONT, {"track": "Nylon", "holds": "E-Piano"}, list(path))

    def refuses(self, why, *path, **more):
        with self.assertRaisesRegex((Refused, Unread), why):
            self.insert(*path, **more)

    def test_a_strip_from_the_top(self):
        self.assertEqual(slots.look(self.windows, FRONT), {"name": "Nylon", "instrument": "E-Piano", "effects": ["Comp", "Chroma"]})
        self.assertEqual(self.mac.pressed, [])

    def test_the_output_tells_its_peak_without_the_mixer(self):
        right = self.mac.logic["AXWindows"][0]["AXChildren"][0]["AXChildren"][0]["AXChildren"][0]
        name, meter = strip("Stereo Out", "3.9")["AXChildren"]
        right["AXChildren"] = [name, button("bounce", "Bounce button."), {**meter, "AXValue": "mixed"}]  # as in Logic 13.0.1 on 16 December 2026
        self.assertEqual(slots.output(self.windows, FRONT), {"name": "Stereo Out", "clipped": True, "db": 3.9})
        for other in ([name, meter], [name, button("bounce", "Bounce button.")]):  # a bus, which has no Bounce button; and one without a meter
            right["AXChildren"] = other
            with self.assertRaisesRegex(Unread, "no output"):
                slots.output(self.windows, FRONT)
        self.assertEqual(self.mac.pressed, [])

    def test_the_bounce_window_opens_with_the_button_on_the_stereo_output(self):
        window = self.mac.logic["AXWindows"][0]
        right = window["AXChildren"][0]["AXChildren"][0]["AXChildren"][0]
        parts = lambda name: [strip(name, "3.9")["AXChildren"][0], button("mute"), button("bounce")]  # Logic calls it greyed out behind other programs
        self.mac.error = -25204  # as in Logic 13.0.1 on 16 December 2026: no answer in time, and the window opened
        for name, says in (("Stereo Out", "unknown"), ("Output 3-4", "none")):
            right["AXChildren"] = parts(name)
            self.assertEqual(slots.bounce(self.windows, FRONT), says)
        self.assertEqual(self.mac.pressed, ["bounce"])
        mixer = {"AXRole": "AXGroup", "AXDescription": "Mixer", "AXChildren": [{**right, "AXChildren": parts(name)} for name in ("Output 3-4", "Stereo Out")]}
        for shown in ([*window["AXChildren"], mixer], [mixer]):  # the last: with the inspector closed
            window["AXChildren"] = shown
            self.assertEqual(slots.bounce(self.windows, FRONT), "unknown")
        self.assertEqual(self.mac.pressed, ["bounce"] * 3)
        with self.assertRaisesRegex(Refused, "not what was seen before"):
            slots.bounce(self.windows, {**FRONT, "title": "Porch - Tracks"})
        self.assertEqual(self.mac.pressed, ["bounce"] * 3)

    def test_an_audio_track_has_no_instrument_slot(self):
        self.strip["AXChildren"] = [one for one in self.strip["AXChildren"] if one is not self.piano and one.get("AXDescription") != "MIDI plug-in"]
        self.assertEqual(slots.look(self.windows, FRONT), {"name": "Nylon", "effects": ["Comp", "Chroma"]})
        self.refuses("no instrument slot", "Sculpture")

    def test_an_instrument_goes_in_by_its_plain_name_and_in_stereo(self):
        self.mac.error = -25204  # what the real button answers although its menu opens
        self.assertEqual(self.insert("Sculpture"), "unknown")
        self.mac.error = 0
        self.took("E-Piano")
        self.assertEqual(self.insert("Synthesizer", "Sculpture"), "pressed")
        self.assertEqual(self.mac.pressed, ["list", "Stereo"] * 2)
        self.assertEqual(slots.look(self.windows, FRONT)["instrument"], "Sculpture")

    def test_an_empty_slot_opens_the_menu_itself(self):
        slot = self.strip["AXChildren"][self.strip["AXChildren"].index(self.piano)] = {**self.list, "AXDescription": "instrument", "AXHelp": "Instrument slot. Insert a software instrument plug-in."}
        slot["does"] = lambda: slot.update(AXChildren=[{"AXRole": "AXMenu", "AXChildren": [item("Synthesizer", item("Alchemy", item("Stereo")))]}])
        self.assertIsNone(slots.look(self.windows, FRONT)["instrument"])
        self.assertEqual(self.insert("Alchemy", holds=None), "pressed")

    def effect_menu(self):
        """As printed from Logic 13.0.1, on 16 December 2026, shortened. The free slot is itself the button, and says that it is greyed out."""
        children = self.strip["AXChildren"]
        self.free = next(one for one in children if one.get("AXDescription") == "audio plug-in")
        comes = lambda name: lambda: children.insert(children.index(self.free) + 1, plug_in(name))
        return with_menu(self.free, item("No Plug-in"), LINE, item("Recent", AXEnabled=False), item("ChromaVerb", item("Stereo"), item("Dual Mono")), LINE,
                         item("Distortion", item("Distortion", item("Stereo"))), item("Reverb", item("ChromaVerb", item("Stereo", does=comes("ChromaVerb")), item("Dual Mono")), item("EnVerb", item("Stereo"), item("Dual Mono"))))

    def add(self, *path, track="Nylon", effects=("Comp", "Chroma")):
        return slots.add(self.windows, FRONT, {"track": track, "effects": list(effects)}, list(path))

    def test_an_effect_goes_into_the_free_slot_after_the_others(self):
        self.effect_menu()
        self.assertEqual(self.add("Reverb", "ChromaVerb"), "pressed")
        self.assertEqual(self.mac.pressed, ["audio plug-in", "Stereo"])
        self.assertEqual(slots.look(self.windows, FRONT), {"name": "Nylon", "instrument": "E-Piano", "effects": ["Comp", "Chroma", "ChromaVerb"]})

    def test_of_several_free_slots_the_one_right_below_the_last_effect_is_taken(self):
        self.effect_menu()
        children = self.strip["AXChildren"]
        below, between = (button("audio plug-in", "Audio Effect slot. Insert an audio effect.", does=lambda: self.fail("a gap would be left")) for _ in range(2))
        children.insert(children.index(self.free), below)
        children.insert(children.index(self.free) + 2, between)  # Chroma comes first, then this one, then Comp
        self.assertEqual(self.add("Reverb", "ChromaVerb"), "pressed")
        self.assertEqual(slots.look(self.windows, FRONT)["effects"], ["Comp", "Chroma", "ChromaVerb"])

    def test_an_audio_track_gets_one_too(self):
        self.effect_menu()
        self.strip["AXChildren"].remove(self.piano)
        self.strip["AXChildren"] = [one for one in self.strip["AXChildren"] if one.get("AXDescription") != "MIDI plug-in"]
        self.assertEqual(self.add("Reverb", "EnVerb"), "pressed")

    def test_no_effect_is_added_if_the_strip_is_not_as_it_was_seen(self):
        self.effect_menu()
        for why, more in (("The effects are .*, not \\['Comp'\\]", {"effects": ["Comp"]}), ("The effects are", {"effects": ["Chroma", "Comp"]}), ("The inspector shows 'Nylon', not 'Cello'", {"track": "Cello"})):
            with self.assertRaisesRegex(Refused, why):
                self.add("Reverb", "ChromaVerb", **more)
        self.assertEqual(self.mac.pressed, [])
        self.strip["AXChildren"].remove(self.free)
        with self.assertRaisesRegex(Refused, "shows no free effect slot"):
            self.add("Reverb", "ChromaVerb")
        self.assertEqual(self.mac.pressed, [])

    def test_an_effect_that_is_not_there_leaves_the_menu_closed(self):
        self.effect_menu()
        for path in (("Reverb", "Kazoo"), ("No Plug-in",), ("Reverb",)):
            self.mac.pressed.clear()
            with self.assertRaises(Refused):
                self.add(*path)
            self.assertEqual((self.mac.pressed, self.free["AXChildren"]), (["audio plug-in", "AXCancel"], []), path)

    def effect(self, name, *instead):
        """One that is in its slot. Its menu is a guess, made after the instrument's and the free slot's."""
        def goes():
            self.strip["AXChildren"] = [one for one in self.strip["AXChildren"] if one is not slot]
        slot = plug_in(name, with_menu(button("list"), item(name, item("Stereo")), LINE, *(instead or [item("No Plug-in", does=goes)]), LINE, item("Reverb", item("ChromaVerb", item("Stereo")))))
        return slot

    def with_effects(self, *from_the_top):
        """In place of Comp and Chroma."""
        others = [one for one in self.strip["AXChildren"] if one.get("AXDescription") not in ("Comp", "Chroma")]
        at = next(i for i, one in enumerate(others) if one is self.piano)
        self.strip["AXChildren"] = [*others[:at], *reversed(from_the_top), *others[at:]]

    def remove(self, at, track="Nylon", effects=("Comp", "Echo", "Echo")):
        return slots.remove(self.windows, FRONT, {"track": track, "effects": list(effects), "at": at})

    def test_an_effect_is_taken_out_by_its_place_and_no_other(self):
        first, second = self.effect("Echo"), self.effect("Echo")
        self.with_effects(self.effect("Comp"), first, second)
        self.assertEqual(self.remove(1), "pressed")
        self.assertEqual(self.mac.pressed, ["list", "No Plug-in"])
        self.assertEqual(slots.look(self.windows, FRONT), {"name": "Nylon", "instrument": "E-Piano", "effects": ["Comp", "Echo"]})
        self.assertEqual([one is second for one in self.strip["AXChildren"] if one.get("AXDescription") == "Echo"], [True])
        self.mac.error = -25204  # what the real button answers although its menu opens
        self.assertEqual(self.remove(0, effects=("Comp", "Echo")), "unknown")
        self.assertEqual(slots.look(self.windows, FRONT)["effects"], ["Echo"])

    def test_no_effect_is_taken_out_if_the_strip_is_not_as_it_was_seen(self):
        self.with_effects(self.effect("Comp"), self.effect("Echo"), self.effect("Echo"))
        for why, at, more in (("The effects are", 1, {"effects": ("Comp", "Echo")}), ("The inspector shows 'Nylon', not 'Cello'", 1, {"track": "Cello"}), ("no effect 4", 3, {}), ("no effect 0", -1, {})):
            with self.assertRaisesRegex(Refused, why):
                self.remove(at, **more)
        self.assertEqual(self.mac.pressed, [])

    def test_a_slot_without_no_plug_in_leaves_its_effect_and_the_menu_closed(self):
        for instead in ([item("Bypass")], [item("No Plug-in", AXEnabled=False)], [item("More", item("No Plug-in"))]):
            self.mac.pressed.clear()
            slot = self.effect("Echo", *instead)
            self.with_effects(slot)
            with self.assertRaisesRegex(Refused, "The effect slot's menu offers no 'No Plug-in'"):
                self.remove(0, effects=("Echo",))
            self.assertEqual((self.mac.pressed, slot["AXChildren"][2]["AXChildren"]), (["list", "AXCancel"], []))
            self.assertEqual(slots.look(self.windows, FRONT)["effects"], ["Echo"])
            self.strip["AXChildren"] = [one for one in self.strip["AXChildren"] if one is not slot]

    def rename(self, to, number=2, name="Nylon"):
        return slots.rename(self.windows, FRONT, {"number": number, "name": name}, to)

    def with_tracks(self, *names, selected=0, says=None):
        """As in Logic 13.0.1: Track > Rename Track opens a field with the track's name, and that has the keyboard. AXConfirm names the
        track. What is written into the strip's own field does nothing. `says`: what stands in the field instead."""
        logic, heads = self.mac.logic, [header(i + 1, name) for i, name in enumerate(names)]
        window = logic["AXWindows"][0]
        window["AXChildren"] = [window["AXChildren"][0], rail(*heads, selected=selected)]

        def shut():
            if self.mac.pressed[-1] == "AXConfirm":
                heads[selected]["AXDescription"] = f"Track {selected + 1} “{self.field['AXValue']}”"
            logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
        self.field = {"AXRole": "AXTextField", "AXValue": says or names[selected], "shuts": shut}
        self.opens = {"AXTitle": "Rename Track", "AXEnabled": True, "does": lambda: logic.update(AXFocusedUIElement=self.field)}
        logic["AXMenuBar"] = {"AXChildren": [menu("Track", self.opens)]}

    def names(self):
        return [one["name"] for one in self.windows.tracks(FRONT)["tracks"]]

    def not_named(self, why):
        with self.assertRaisesRegex(Halfway, why):
            self.rename("Melody")
        self.assertEqual(self.names() if self.mac.logic["AXFocusedUIElement"]["AXRole"] == "AXLayoutArea" else ["Nylon", "Nylon"], ["Nylon", "Nylon"])

    def test_a_track_gets_its_name_in_the_field_that_rename_track_opens(self):
        self.with_tracks("Nylon", "Nylon", selected=1)
        self.assertEqual(self.rename("Melody"), "pressed")
        self.assertEqual(self.mac.pressed, ["Rename Track", "AXValue = Melody", "AXConfirm"])
        self.assertEqual(self.names(), ["Nylon", "Melody"])

    def test_a_marker_gets_its_name_in_the_same_way(self):
        logic, field = self.mac.logic, {"AXRole": "AXTextField", "AXValue": "Marker 3", "shuts": lambda: logic.update(AXFocusedUIElement={"AXRole": "AXLayoutArea"})}
        logic["AXMenuBar"] = {"AXChildren": [menu("Navigate", {"AXTitle": "Rename Marker", "AXEnabled": True, "does": lambda: logic.update(AXFocusedUIElement=field)})]}
        self.mac.quiet = 10
        with self.assertRaisesRegex(Halfway, r"^The field that Navigate > Rename Marker opened says 'Marker 3', not 'Marker 2'\. The name wasn't changed\.$"):
            slots.name_marker(self.windows, FRONT, "Marker 2", "Refrain")
        self.assertEqual(self.mac.pressed, ["Rename Marker", "AXCancel"])
        self.mac.pressed.clear()
        self.assertEqual(slots.name_marker(self.windows, FRONT, "Marker 3", "Refrain"), "pressed")
        self.assertEqual(self.mac.pressed, ["Rename Marker", "AXValue = Refrain", "AXConfirm"])

    def test_for_a_name_logic_is_never_brought_to_the_front(self):
        self.with_tracks("Nylon", "Nylon", selected=1)
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"], self.mac.quiet = False, True, 3600
        with self.assertRaisesRegex(Refused, "^A track's name can't be written while Logic is in the background, and it isn't brought to the front for that$"):
            self.rename("Melody")
        self.assertEqual(self.mac.pressed, [])

    def test_a_name_that_does_not_arrive_leaves_no_field_open(self):
        self.with_tracks("Nylon", "Nylon", selected=1)
        self.opens["AXEnabled"] = False
        with self.assertRaisesRegex(Refused, "Rename Track is greyed out"):
            self.rename("Melody")
        self.assertEqual(self.mac.pressed, [])
        self.opens.update(AXEnabled=True, does=lambda: None)
        self.not_named(r"no field for the name opened\. The name wasn't changed\.")

        self.mac.quiet = 10
        self.with_tracks("Nylon", "Nylon", selected=1, says="Cello")
        self.not_named(r"says 'Cello', not 'Nylon'\. The name wasn't changed\.$")
        self.assertEqual(self.mac.pressed[-1], "AXCancel")
        self.field["shuts"] = lambda: None
        self.not_named(r"The name wasn't changed\. The field is still open and has the keyboard\. Esc closes it\.$")

        self.with_tracks("Nylon", "Nylon", selected=1, says="Cello")
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
        self.mac.quiet = 2
        self.mac.pressed.clear()
        self.not_named("Someone is using this Mac, so the field was left to them")
        self.assertEqual(self.mac.pressed, ["Rename Track"])

    def test_a_field_that_takes_no_text_is_closed_and_one_that_goes_away_is_unknown(self):
        self.mac.quiet = 10
        for put, why in ((lambda *_: -25201, "takes no text"), (lambda *_: 0, "didn't take the name")):
            self.with_tracks("Nylon", "Nylon", selected=1)
            with mock.patch.object(self.mac, "put", put):
                self.not_named(why)
            self.assertEqual(self.mac.pressed[-1], "AXCancel")
        self.with_tracks("Nylon", "Nylon", selected=1)
        with mock.patch.object(self.mac, "put", lambda field, *_: field.update(AXValue=Unread("gone", -25202))):
            self.assertEqual(self.rename("Melody"), "unknown")
        self.with_tracks("Nylon", "Nylon", selected=1)
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
        with mock.patch.object(self.mac, "perform", lambda *_: -25200):
            self.assertEqual(self.rename("Melody"), "unknown")

    def test_no_name_is_written_for_a_track_that_is_not_the_selected_one(self):
        self.with_tracks("Nylon", "Nylon", selected=1)
        for more in ({"number": 1}, {"number": 3}, {"name": "Cello"}):
            with self.assertRaisesRegex(Refused, "isn't the one selected track"):
                self.rename("Melody", **more)
        self.assertEqual(self.mac.pressed, [])

    def test_what_the_menu_does_not_have_leaves_it_closed(self):
        for why, *path in (("no 'Kazoo'", "Kazoo"), ("more than one 'Alchemy': Synthesizer > Alchemy; AU Instruments > Sauers > Alchemy", "Alchemy"),
                           ("Synthesizer, but that is no single thing. In it are: Alchemy", "Synthesizer"), ("ES2.*, but that is no single thing. In it are: Mono, 5.1", "ES2")):
            self.mac.pressed.clear()
            self.refuses(why, *path)
            self.assertEqual((self.mac.pressed, self.list["AXChildren"]), (["list", "AXCancel"], []), path)
        self.assertEqual(self.insert("Sauers", "Alchemy"), "pressed")

    def test_what_the_slot_holds_and_the_recent_ones_stand_at_the_top_too(self):
        self.assertEqual(self.insert("Vintage Electric Piano"), "pressed")
        self.assertEqual(self.insert("Patina"), "pressed")
        self.assertEqual(slots.look(self.windows, FRONT)["instrument"], "Patina")

    def test_nothing_is_opened_if_the_strip_is_not_the_one_that_was_seen(self):
        self.refuses("shows 'Nylon', not 'Cello'", "Sculpture", track="Cello")
        self.refuses("shows 'E-Piano', not 'Sculpture'", "Sculpture", holds="Sculpture")
        self.mac.logic["AXWindows"][0]["AXChildren"] = []
        self.refuses("no inspector", "Sculpture")
        self.assertEqual(self.mac.pressed, [])

    def test_a_menu_that_never_shows_or_never_closes_is_unknown(self):
        opens, self.list["does"] = self.list["does"], lambda: None
        self.assertEqual(self.insert("Sculpture"), "unknown")
        self.list["does"] = lambda: (opens(), self.list["AXChildren"][0].update(shuts=lambda: None))
        self.assertEqual(self.insert("Kazoo"), "unknown")

    def window(self, title, *settings):
        """As printed from Logic 13.0.1, shortened."""
        popup = with_menu({"AXRole": "AXPopUpButton", "AXValue": "Default Preset"}, item("Setting", AXEnabled=False), LINE, item("Save As Default"), item("Delete"), LINE, *settings)
        window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXTitle": title}
        window["AXCloseButton"] = {"AXTitle": "close", "does": lambda: self.mac.logic["AXWindows"].remove(window)}
        window["AXChildren"] = [{"AXRole": "AXMenuButton", "AXDescription": "view", "AXTitle": "100%"}, {"AXRole": "AXPopUpButton", "AXValue": "None", "AXHelp": SIDE_CHAIN},
                                {"AXRole": "AXPopUpButton", "AXHelp": "Filter Type pop-up menu. Choose the filter type."},  # in Retro Synth, with four more like it
                                {"AXRole": "AXCheckBox", "AXDescription": "bypass", "AXTitle": " "}, popup, {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXPopUpButton", "AXValue": "Pick"}]}]
        return window, popup

    def test_a_setting_is_loaded_in_the_window_that_comes_out_of_the_slot(self):
        windows = self.mac.logic["AXWindows"]
        namesake, theirs = self.window("Nylon", item("Nylon Fingered Guitar"))  # another track is called the same, and its window is open
        mine, popup = self.window("Nylon", item("Next Setting"), item("08 Plucked Instruments", item("Nylon Fingered Guitar", does=lambda: popup.update(AXValue="Nylon Fingered Guitar")), item("Tiny Plucks")),
                                  item("14 Surround Synth", item("Tiny Plucks")))
        other, _ = self.window("Cello", item("Solo Cello"))
        windows += [other, namesake]
        self.piano["AXChildren"][1]["does"] = lambda: windows.append(mine)
        self.assertEqual(self.load("Plucked Instruments", "Nylon Fingered Guitar"), {"took": "pressed", "shows": "Nylon Fingered Guitar"})
        self.assertEqual(theirs["AXValue"], "Default Preset")
        self.assertEqual([window["AXTitle"] for window in windows], ["Untitled - Tracks", "Cello"])
        with self.assertRaisesRegex(Refused, "more than one 'Tiny Plucks': 08 Plucked Instruments > Tiny Plucks; 14 Surround Synth > Tiny Plucks"):
            self.load("Tiny Plucks")
        self.assertEqual(len(windows), 2)  # closed again all the same

    def test_unless_the_person_allows_it_no_window_is_opened_or_closed(self):
        windows = self.mac.logic["AXWindows"]
        window, _ = self.window("Nylon", item("Solo Cello"))
        theirs, _ = self.window("Nylon")
        windows.append(theirs)
        self.piano["AXChildren"][1]["does"] = lambda: windows.append(window)
        for allowed in ("", "0", "yes"):
            with mock.patch.dict(os.environ, {slots.ALLOWED: allowed}), self.assertRaisesRegex(Refused, r"^That needs the plug-in's own window, and the person hasn't allowed it \(LOGIC_MCPL_PLUGIN_WINDOWS=1\)$"):
                self.load("Solo Cello")
        with mock.patch.dict(os.environ, clear=True):
            with self.assertRaisesRegex(Refused, "hasn't allowed it"):
                self.load("Solo Cello")
            self.assertEqual((self.mac.pressed, len(windows)), ([], 2))
            self.assertEqual(self.insert("Sculpture"), "pressed")  # the instrument alone needs none
        self.assertEqual((self.mac.pressed, len(windows)), (["list", "Stereo"], 2))

    def test_the_whole_path_counts_first(self):
        window, popup = self.window("Nylon", item("Soft Clav", does=lambda: popup.update(AXValue="top")), item("Clavs", item("Soft Clav", does=lambda: popup.update(AXValue="inside"))))
        self.piano["AXChildren"][1]["does"] = lambda: self.mac.logic["AXWindows"].append(window)
        self.assertEqual([self.load("Soft Clav")["shows"], self.load("Clavs", "Soft Clav")["shows"]], ["top", "inside"])

    def test_no_name_of_a_sound_leads_to_a_command(self):
        self.refuses("'No Plug-in', but that is no sound", "No Plug-in")
        self.refuses("'Drum Machine Designer', but that is no sound", "Drum Machine Designer")
        window, popup = self.window("Nylon", item("Solo Cello"), item("Mine", item("Delete", does=lambda: popup.update(AXValue="Delete"))))
        self.piano["AXChildren"][1]["does"] = lambda: self.mac.logic["AXWindows"].append(window)
        with self.assertRaisesRegex(Refused, "'Save As Default', but that is no sound"):
            self.load("Save As Default")
        self.assertEqual(self.load("Mine", "Delete")["shows"], "Delete")
        self.assertEqual(self.mac.pressed.count("Save As Default"), 0)

    def test_no_window_means_no_setting(self):
        with self.assertRaisesRegex(Refused, "did not come"):
            self.load("Solo Cello")


if __name__ == "__main__":
    unittest.main()
