"""What helper.py works out by itself. mac.test.ts runs this; it needs no Mac."""
import contextlib, ctypes, io, os, re, struct, subprocess, sys, tempfile, threading, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, area, control_bar, event_list, header, helper, marker_list, menu, rail, region, roll, song, strip
import by_path, dialog, tracks_menu
from menus import menus
from windows import Mac, Refused, Unread, Windows


class Pieces(unittest.TestCase):
    def test_a_sysex_in_pieces_is_one_message_and_the_clock_in_between_is_left_out(self):
        splitter = helper.Splitter()
        self.assertEqual(list(splitter.feed(bytes.fromhex("f0000066"))), [])
        self.assertEqual(list(splitter.feed(bytes.fromhex("14f812f7905e7f5e00"))),
                         [bytes.fromhex("f00000661412f7"), bytes.fromhex("905e7f"), bytes.fromhex("905e00")])

    def test_only_what_is_down_is_let_go_last_first(self):
        held = helper.Held()
        for message in ("903c40", "904040", "903c00", "b0407f", "914040", "814000", "e00000"):
            held.saw(bytes.fromhex(message))
        self.assertEqual([m.hex() for m in held.releases()], ["b04000", "904000"])

    def test_a_late_note_says_when_it_was_meant_for(self):
        # This clock ticks 24 times in a microsecond, as on Apple silicon, and has slept: the two are far apart.
        clock = helper.HostTime(lambda: 24_000_000, lambda: 9_000_000_000, 125, 3)
        self.assertEqual(clock.to_ticks(None), 24_000_000)
        self.assertEqual(clock.to_ticks(8990), 24_000_000 - 240_000)  # 10 ms ago
        self.assertEqual(clock.to_ticks(9500), 24_000_000)  # not yet
        self.assertEqual(clock.to_ticks(1), 24_000_000)  # too long ago to be true
        self.assertEqual(clock.to_ms(24_000_000 - 240_000), 8990)
        self.assertEqual(clock.to_ms(0), 9000)  # a sender that gives no time

    def test_packets_are_read_as_written(self):
        first, second = struct.pack("<IQH3s", 2, 7, 3, b"\x90\x3c\x40"), struct.pack("<QH2s", 8, 2, b"\xd0\x11")
        for arm, data in (True, first + bytes(3) + second), (False, first + second):
            room = ctypes.create_string_buffer(data, len(data) + 16)
            self.assertEqual(list(helper.read_packets(ctypes.addressof(room), arm)), [(7, b"\x90\x3c\x40"), (8, b"\xd0\x11")])
        one = helper.write_packet(5, b"\x90\x3c\x40")
        room = ctypes.create_string_buffer(one, len(one) + 16)
        self.assertEqual(list(helper.read_packets(ctypes.addressof(room), True)), [(5, b"\x90\x3c\x40")])


class Knocking(unittest.TestCase):
    def knock(self, greets_at, runs=True, late=False):
        """What happens, one after another, if Logic greets the opening with this number. `late`: just as we close."""
        done = []

        class Greeted(threading.Event):
            def wait(self, seconds):
                if self.is_set():
                    done.append("known already")
                elif done.count("open") == greets_at:
                    self.set()
                    done.append("greeted")
                else:
                    done.append("silence")
                return self.is_set()

        class Door:
            def open(self):
                done.append("open")

            def close(self):
                done.append("close")
                if late:
                    greeted.set()

        greeted = Greeted()
        helper.knock(Door(), lambda: runs, greeted, sleep=lambda seconds: done.append("pause"))
        return done

    def test_once_if_logic_greets_or_is_not_there(self):
        self.assertEqual(self.knock(greets_at=1), ["open", "greeted"])
        self.assertEqual(self.knock(greets_at=None, runs=False), ["open"])

    def test_twice_if_it_stays_silent_and_never_more(self):
        again = ["open", "silence", "close", "pause", "open"]
        self.assertEqual(self.knock(greets_at=2), [*again, "greeted"])
        self.assertEqual(self.knock(greets_at=None), [*again, "silence"])

    def test_a_greeting_that_comes_as_we_close_does_not_count(self):
        self.assertEqual(self.knock(greets_at=2, late=True)[-1], "greeted")


@unittest.skipUnless(sys.platform == "darwin", "asks macOS")
class Programs(unittest.TestCase):
    def test_which_program_has_a_number(self):
        mac = Mac()
        with subprocess.Popen(["/bin/sleep", "20"]) as child:
            self.assertEqual(mac.program(child.pid), "/bin/sleep")
            self.assertTrue(-1 < mac.age(child.pid) < 15, mac.age(child.pid))
            child.kill()
        self.assertEqual((mac.program(2 ** 31 - 1), mac.age(2 ** 31 - 1)), ("", float("inf")))

    def test_many_attributes_in_one_answer(self):
        """Real objects of macOS, in an answer made up here: no program is asked."""
        mac = Mac()
        error, array = mac.ax.AXValueCreate, mac.cf.CFArrayCreate
        error.restype, error.argtypes = ctypes.c_void_p, [ctypes.c_uint32, ctypes.c_void_p]
        said = [mac.name("Cutoff:"), *(error(5, ctypes.byref(ctypes.c_int32(number))) for number in (-25212, -25200)), ctypes.c_void_p.in_dll(mac.cf, "kCFNull")]
        keeping = ctypes.addressof(ctypes.c_void_p.in_dll(mac.cf, "kCFTypeArrayCallBacks"))

        class Answers:
            def __getattr__(self, name):
                return getattr(real, name)

            def AXUIElementCopyMultipleAttributeValues(self, element, names, options, out):
                out._obj.value = array(None, (ctypes.c_void_p * 4)(*said), 4, keeping)
                return 0
        real, mac.ax = mac.ax, Answers()
        with mac.asking():
            found = mac.many(None, ("AXValue", "AXHelp", "AXMinValue", "AXMaxValue"))
        self.assertIsNone(found["AXMaxValue"])  # macOS may say "nothing" with an object of its own
        self.assertEqual((found["AXValue"], found["AXHelp"]), ("Cutoff:", None))
        self.assertEqual(found["AXMinValue"].error, -25200)


class Condition(unittest.TestCase):
    def test_it_asks_only_macos_and_names_who_is_slow(self):
        mac = CardboardMac()
        self.assertEqual(helper.condition(mac, []), {"running": 1, "greeted": False, "locked": False, "allowed": True, "lowered": ["Logic Pro"], "screen": {"windows": 1, "front": True}})
        mac.slow, mac.locked = [os.getpid()], True
        self.assertEqual(helper.condition(mac, [77]), {"running": 1, "greeted": True, "locked": True, "allowed": True, "lowered": ["logic-mcpl's helper"]})
        self.assertEqual(mac.asked, [])

    def test_which_windows_are_on_the_screen(self):
        mac = CardboardMac()
        mac.numbers = [1, 2, 3]
        mac.logic["AXFrontmost"], mac.other["AXFrontmost"] = False, True
        self.assertEqual(helper.condition(mac, [])["screen"], {"windows": 3, "front": False})
        mac.logic["AXHidden"] = True
        self.assertEqual(helper.condition(mac, [])["screen"], {"windows": 0, "front": False})
        mac.numbers = None
        self.assertNotIn("screen", helper.condition(mac, []))
        mac.pids = []
        self.assertNotIn("screen", helper.condition(mac, []))
        self.assertEqual(mac.asked, [])

    def test_a_greeting_counts_only_while_that_logic_runs(self):
        mac = CardboardMac()
        for running in ([], [78]):
            mac.pids = running
            self.assertIs(helper.condition(mac, [77])["greeted"], False)


HOME = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}


class Orders(unittest.TestCase):
    """Each order as src/mac/wires.ts sends it, with what the client takes for the answer if none comes. Only what may press something has that."""
    # These change nothing in the song: they read, close a plug-in's window, choose what a lane shows, bring a bus's strip into the inspector, bring another program back to the front, or put a sound beside Logic. Whoever adds an order puts it here, or into PRESSES.
    HARMLESS = {"calm", "person", "quiet", "offer", "output", "events", "markers", "check", "front", "tracks", "tempo", "regions", "peaks", "roll", "panes", "views", "drag", "photo", "strip", "knobs", "still", "controls", "menus", "shut", "lane", "sends", "buses", "follow", "back", "modes"}
    LOST = {"'unknown'": "unknown", "{ took: 'unknown' }": {"took": "unknown"}, "{ did: wanted.map(() => 'unknown' as const) }": {"did": ["unknown"]}, "{}": {}}

    def sent(self):
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "mac", "wires.ts")) as file:
            text = file.read()
        found = {do: lost for do, lost in re.findall(r"\(\{ do: '(\w+)'[^{}]*\}(?:, ('unknown'|\{[^{}]*\}))?\)", text)}
        self.assertEqual(sorted(found), sorted(set(re.findall(r"\bdo: '(\w+)'", text))), "an order is written in a way that this test can't read")
        return found

    def test_each_order_that_may_press_is_known_as_such_on_both_sides(self):
        sent = self.sent()
        self.assertEqual({do for do, lost in sent.items() if lost}, set(helper.PRESSES))
        self.assertEqual({do for do, lost in sent.items() if not lost}, self.HARMLESS)

    def test_after_a_mistake_of_ours_no_order_that_may_press_says_that_nothing_happened(self):
        class Broken:
            def __getattr__(self, name):
                raise ValueError("a mistake of ours")
        more = {"seen": {}, "path": ["File", "New"], "slot": {"track": "Bass", "holds": None, "effects": []}, "item": ["ES2"], "track": "Bass", "from": "Marker 3", "knob": {"name": "Cutoff", "row": 1}, "to": 1,
                "drawn": True, "switch": "mute", "on": True, "which": 0, "name": "Mixer", "shown": True, "parameter": "Volume", "place": [5, 1, 1, 1], "bus": "Bus 1", "db": -6,
                "wanted": [{"track": {"number": 1, "name": "Bass"}, "switch": "mute", "on": True}], "regions": []}
        for do, lost in self.sent().items():
            if do in ("back", "person", "quiet"):  # they don't ask the windows, see front_test.py and quiet_test.py
                continue
            with self.subTest(do), contextlib.redirect_stderr(io.StringIO()) as printed:
                said = helper.answer(Broken(), {"do": do, **more, **({"path": "/Users/x/1 Drums.wav"} if do in ("pick", "open", "path") else {})}, None)
                self.assertEqual(said, {"result": self.LOST[lost]} if lost else {"error": "the helper program made a mistake"})
                # "offer" doesn't ask the windows. It stumbles over its missing words, so that no test gets near the real folder.
                self.assertIn("KeyError: 'sound'" if do == "offer" else "ValueError: a mistake of ours", printed.getvalue())


class GivenBack(unittest.TestCase):
    def test_what_is_used_after_its_asking_is_noticed_and_so_is_one_inside_another(self):
        mac = CardboardMac()
        with mac.asking():
            app = mac.app(77)
            bar = mac.get(app, "AXMenuBar")
        for late in (lambda: mac.get(bar, "AXChildren"), lambda: mac.many(app, ["AXWindows"]), lambda: mac.press(bar), lambda: mac.same(bar, {})):
            with self.assertRaisesRegex(AssertionError, "^used after its asking"):
                late()
        with self.assertRaisesRegex(AssertionError, "^one asking.. lies in another"), mac.asking(), mac.asking():
            pass
        with mac.asking():  # read anew, it can be used again
            self.assertTrue(mac.get(mac.get(mac.app(77), "AXMenuBar"), "AXChildren"))


class AboveTheTracks(unittest.TestCase):
    """In the background the Edit menu of the menu bar is short, and the one above the tracks has to do."""
    CUT = ["Edit", "Cut/Insert Time", "Cut Section Between Locators"]

    def setUp(self):
        self.mac, self.time = CardboardMac(), 0.0
        self.windows = Windows(self.mac, lambda: False, self.pass_time, lambda: self.time)
        self.mac.logic.update(AXFrontmost=False)
        self.mac.logic["AXMenuBar"]["AXChildren"].append(menu("Edit", {"AXTitle": "Select All", "AXEnabled": False}))
        self.item = {"AXTitle": self.CUT[-1], "AXEnabled": True, "does": self.close}
        self.time_menu = {"AXTitle": "Cut/Insert Time", "AXEnabled": True, "AXChildren": [{"AXRole": "AXMenu", "AXChildren": [self.item]}]}
        self.edit = {"AXRole": "AXMenuButton", "AXDescription": "Edit", "does": self.open}
        self.bar = {"AXRole": "AXGroup", "AXChildren": [self.edit, {"AXRole": "AXMenuButton", "AXDescription": "Functions"}]}
        mixers = {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXMenuButton", "AXDescription": "Edit"}, {"AXRole": "AXMenuButton", "AXDescription": "Options"}]}
        named = lambda name, *inside: {"AXRole": "AXGroup", "AXDescription": name, "AXChildren": list(inside)}
        self.mac.logic["AXWindows"][0]["AXChildren"] += [named("Tracks", named("Tracks", self.bar)), named("Mixer", named("Mixer", mixers))]

    def pass_time(self, seconds):
        self.time += seconds

    def open(self):
        self.edit["AXChildren"] = [{"AXRole": "AXMenu", "shuts": self.close, "AXChildren": [{"AXTitle": ""}, self.time_menu]}]

    def close(self):
        self.edit.pop("AXChildren")

    def refused(self, why, path=CUT):
        with self.assertRaisesRegex(Refused, why):
            tracks_menu.press(self.windows, path, HOME)

    def test_a_section_goes_through_it_in_the_background_only(self):
        self.assertEqual(tracks_menu.press(self.windows, self.CUT, HOME), "pressed")
        self.assertEqual(self.mac.pressed, ["Edit", self.CUT[-1]])
        self.mac.pressed.clear()
        self.mac.logic["AXFrontmost"] = True
        self.refused("no menu item Edit > Cut/Insert Time$")
        self.assertEqual(self.mac.pressed, [])

    def test_what_may_belong_to_an_editor_is_not_looked_for_there(self):
        self.refused("no menu item Edit > Transpose$", ["Edit", "Transpose", "+1 Semitone"])
        self.refused("Select All is greyed out while Logic is in the background", ["Edit", "Select All"])
        self.assertEqual(self.mac.pressed, [])

    def test_without_that_menu_nothing_is_pressed(self):
        self.bar["AXChildren"].remove(self.edit)  # the Mixer's is still there
        self.refused("shows 0 of them$")
        self.assertEqual(self.mac.pressed, [])

    def test_what_it_does_not_offer_closes_it_again(self):
        self.refused("^The menu Edit above the tracks offers no 'Cut/Insert Time > Burn Section'$", [*self.CUT[:2], "Burn Section"])
        self.refused("offers no 'Select'$", ["Edit", "Select", "Deselect All"])
        self.item["AXEnabled"] = False
        self.refused("has 'Cut/Insert Time > Cut Section Between Locators' greyed out$")
        self.time_menu["AXChildren"] = []
        self.refused("shows nothing in 'Cut/Insert Time'$")
        self.assertEqual(self.mac.pressed, ["Edit", "AXCancel"] * 4)
        self.assertNotIn("AXChildren", self.edit)


class Looking(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.gone = CardboardMac(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)

    def pass_time(self, seconds):
        self.time += seconds

    def refused(self, why, path=("File", "New"), seen=HOME):
        with self.assertRaisesRegex((Refused, Unread), why):
            self.windows.menu(list(path), seen)
        self.assertEqual(self.mac.pressed, [])

    def test_a_song_in_front(self):
        self.assertEqual(self.windows.front(), HOME)
        self.mac.logic["AXWindows"] = [song("Two words - Tracks", "file:///Users/me/Two%20words.logicx/")]
        self.assertEqual(self.windows.front()["project"], "/Users/me/Two words.logicx/")

    def test_nothing_else_is_read_while_someone_types(self):
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        self.assertEqual(self.windows.front(), {"typing": True})
        self.assertEqual(self.mac.asked, ["AXFocusedUIElement", "AXRole"])
        self.refused("Someone is typing")

    def test_someone_who_begins_to_type_while_we_wait_is_noticed(self):
        self.windows.sleep = lambda seconds: (self.pass_time(seconds), self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}))
        self.assertEqual(self.windows.front(), {"typing": True})
        self.assertNotIn("AXWindows", self.mac.asked)

    def test_logic_is_not_asked_while_windows_come_and_go(self):
        self.windows.sleep = lambda seconds: (self.pass_time(seconds), self.mac.numbers.append(len(self.mac.numbers) + 1))
        self.assertEqual(self.windows.front(), {"typing": False})
        self.assertNotIn("AXWindows", self.mac.asked)

    def test_only_a_changed_set_of_windows_is_waited_for(self):
        self.windows.front()
        waited = self.time
        self.assertGreater(waited, 1)
        self.windows.front()
        self.assertEqual(self.time, waited)
        self.mac.numbers.append(2)
        self.windows.front()
        self.assertGreater(self.time, waited + 1)

    def test_what_a_dialog_says(self):
        texts = [{"AXRole": "AXStaticText", "AXValue": text} for text in ("Save the changes?", "They get lost.")]
        self.mac.logic["AXWindows"][0]["AXChildren"] = [{"AXRole": "AXSheet", "AXChildren": [{"AXRole": "AXGroup", "AXChildren": texts}]}]
        self.assertEqual(self.windows.front()["dialog"], "Save the changes? They get lost.")
        self.refused("not what was seen before .dialog")
        self.refused("A dialog is open", seen=self.windows.front())
        alert = {"AXSubrole": "AXDialog", "AXMain": True, "AXTitle": "Oh no"}
        self.mac.logic["AXWindows"] = [alert, song()]
        self.assertEqual(self.windows.front()["dialog"], "Oh no")

    def test_a_help_tag_is_no_dialog(self):
        before = self.windows.front()
        self.mac.logic["AXWindows"].insert(0, {"AXRole": "AXHelpTag"})
        self.assertEqual(self.windows.front(), before)
        self.assertIsNone(before["dialog"])
        self.mac.logic["AXWindows"][0] = {"AXRole": "AXWindow"}  # any other window that doesn't say what it is
        self.assertNotIn("dialog", self.windows.front())

    def plug_in(self, *more, **how):
        """As Logic 13.0.1 shows one: it carries the track's name."""
        return {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXTitle": "Bass", "AXChildren": [
            {"AXRole": "AXCheckBox", "AXDescription": "bypass"}, {"AXRole": "AXMenuButton", "AXDescription": "View", "AXTitle": "100%"}, *more], **how}

    def test_an_open_plug_in_is_no_dialog_and_the_song_is_still_found(self):
        mine = song("Mine - Tracks", "file:///Users/me/Mine.logicx/")
        self.mac.logic["AXWindows"] = [mine]
        before = self.windows.front()
        self.mac.logic["AXWindows"] = [self.plug_in(), mine]
        self.assertEqual(self.windows.front(), before)
        self.mac.logic["AXWindows"] = [self.plug_in(AXMain=True), {**mine, "AXMain": False}]
        self.assertEqual(self.windows.front(), {**before, "plugIn": True})  # Logic's Edit menu is another one then
        self.assertEqual(self.windows.menu(["File", "New"], before), "pressed")

    def test_a_question_still_stops_us_while_a_plug_in_is_open(self):
        text = {"AXRole": "AXStaticText", "AXValue": "Save the changes?"}
        for asks in ([{"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": True, "AXMain": True, "AXChildren": [text]}, self.plug_in(), {**song(), "AXMain": False}],
                     [{"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": False, "AXMain": True, "AXChildren": [text]}, self.plug_in(), {**song(), "AXMain": False}],
                     [self.plug_in({"AXRole": "AXSheet", "AXChildren": [text]}), song()],
                     [self.plug_in(), {**song(), "AXChildren": [{"AXRole": "AXSheet", "AXChildren": [text]}]}],
                     [self.plug_in(text, AXModal=True), song()]):
            self.mac.logic["AXWindows"] = asks
            self.assertIn("Save the changes?", self.windows.front()["dialog"])
            self.refused("not what was seen before .(dialog|project|title)")
            self.refused("A dialog is open|not what was seen before", seen=self.windows.front())

    def test_a_window_is_a_plug_ins_only_with_its_view_menu_and_its_bypass(self):
        whole = self.plug_in()["AXChildren"]
        for some in ([], whole[:1], whole[1:], [{**whole[1], "AXRole": "AXButton"}, whole[0]]):
            self.mac.logic["AXWindows"] = [self.plug_in(AXChildren=some), song()]
            self.assertEqual(self.windows.front()["dialog"], "Bass")
        self.mac.logic["AXWindows"] = [self.plug_in(AXModal=None), song()]  # it doesn't say
        self.assertEqual(self.windows.front()["dialog"], "Bass")

    def test_with_a_plug_in_in_front_of_two_songs_nobody_knows_which_is_meant(self):
        one, two = ({**song(title), "AXMain": False} for title in ("One - Tracks", "Two - Tracks"))
        self.mac.logic["AXWindows"] = [self.plug_in(AXMain=True), one, two]
        self.assertEqual(self.windows.front(), {"typing": False, "dialog": None, "plugIn": True})
        self.refused("not what was seen before", seen={**HOME, "title": "One - Tracks"})
        self.mac.logic["AXWindows"] = [self.plug_in(), one, {**two, "AXMain": True}]
        self.assertEqual(self.windows.front()["title"], "Two - Tracks")

    def test_a_cursor_in_a_plug_ins_field_is_someone_typing(self):
        field = {"AXRole": "AXTextField"}
        self.mac.logic.update(AXWindows=[self.plug_in(field, AXMain=True), {**song(), "AXMain": False}], AXFocusedUIElement=field)
        self.assertEqual(self.windows.front(), {"typing": True})
        self.refused("Someone is typing")
        field["AXWindow"] = self.mac.logic["AXWindows"][0]
        with self.assertRaisesRegex(Unread, "Someone is typing"):
            dialog.controls(self.windows)

    def test_what_cannot_be_read_is_left_out(self):
        self.mac.logic["AXWindows"] = Unread("no")
        self.assertEqual(self.windows.front(), {"typing": False})
        self.mac.logic["AXFocusedUIElement"], self.mac.last_key = None, 0
        self.assertEqual(self.windows.front(), {})
        self.refused("can't be seen whether someone is typing")

    def test_when_logic_does_not_know_who_has_the_keyboard_the_keyboard_itself_tells(self):
        for answer in (None, Unread("no", -25200)):
            self.mac.logic.update(AXFocusedUIElement=answer)
            self.mac.last_key, self.mac.asked = 2.9, []  # a key went down a moment ago
            self.assertEqual(self.windows.front(), {})
            self.assertNotIn("AXWindows", self.mac.asked)
            self.refused("can't be seen whether someone is typing in Logic. and keys go down again and again. Try again in a moment")
            with self.assertRaisesRegex(Unread, "can't be seen whether"):
                dialog.controls(self.windows)
            self.mac.last_key, self.mac.quiet = 3, 0  # the mouse still moves, and that isn't typing
            self.assertEqual(self.windows.front(), HOME)
            self.assertIsNone(dialog.controls(self.windows))
            self.mac.touched = 0.9  # but whoever has just clicked may have opened a field
            self.windows.sleep = lambda seconds: (self.pass_time(seconds), setattr(self.mac, "touched", self.mac.touched + seconds))
            self.assertEqual(self.windows.front(), HOME)
            self.mac.touched, self.windows.sleep = 60.0, self.pass_time

    def test_whoever_types_is_waited_for_and_then_it_is_pressed(self):
        nobody, field = self.mac.logic["AXFocusedUIElement"], {"AXRole": "AXTextField"}
        self.mac.touched = 0.2
        self.mac.logic["AXFocusedUIElement"] = lambda: field if self.time < 6 else nobody
        self.assertEqual(self.windows.menu(["File", "New"], HOME), "pressed")
        self.assertGreaterEqual(self.time, 6)

    def test_nothing_but_the_keyboard_is_looked_at_while_they_type_and_it_is_never_typed_over(self):
        self.mac.touched, self.mac.logic["AXFocusedUIElement"] = 0.2, {"AXRole": "AXTextField"}  # they go on and on
        self.refused("Someone is typing")
        self.assertEqual(set(self.mac.asked), {"AXFocusedUIElement", "AXRole"})
        self.assertLess(self.time, 11)

    def test_nobody_waits_for_a_field_that_was_left_open_or_with_a_menu_of_ours_open(self):
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        for touched, menu in ((10, False), (0.2, True)):
            self.mac.touched, self.mac.menu_open = touched, menu
            self.refused("Someone is typing")
            self.assertEqual(self.time, 0)

    def test_a_quiet_keyboard_does_not_outvote_what_logic_says(self):
        self.mac.quiet = 3600
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}  # a name left half typed
        self.refused("Someone is typing")
        # Logic didn't answer in time, or we don't know why; or something has the keyboard and doesn't say what it is.
        for unclear in (Unread("no", -25204), Unread("no"), {"AXHelp": "nothing more"}, {"AXRole": Unread("no", -25200)}):
            self.mac.logic["AXFocusedUIElement"] = unclear
            self.assertEqual(self.windows.front(), {})
        self.mac.logic.update(AXFocusedUIElement=Unread("no", -25200), AXFrontmost=False)  # an error says nothing about who types
        self.mac.last_key = 0
        self.assertEqual(self.windows.front(), {})

    def test_a_logic_that_stands_still_says_nothing_at_all(self):
        self.mac.logic.update(AXFocusedUIElement=Unread("no", -25204), AXWindows=Unread("no", -25204))  # it waits for a window of macOS
        self.assertEqual(self.windows.front(), {"silent": True})
        self.refused("Logic doesn't answer: it is busy, or it waits for a window of macOS")
        self.mac.logic["AXWindows"] = Unread("no", -25200)  # an answer, though not a good one
        self.assertEqual(self.windows.front(), {})

    def test_behind_another_program_nobody_types_in_logic(self):
        self.mac.logic.update(AXFocusedUIElement=None, AXFrontmost=False)
        self.assertEqual(self.windows.front(), {**HOME, "background": True})
        self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"})  # a name left half typed
        self.assertEqual(self.windows.front(), {"typing": True})

    def test_a_locked_screen_is_never_an_empty_logic(self):
        self.windows.front()
        self.mac.locked, self.mac.logic["AXWindows"] = True, [{"AXTitle": "Logic Pro"}]
        with self.assertRaisesRegex(Unread, "screen is locked"):
            self.windows.front()
        self.mac.locked = False  # and if the lock itself went unnoticed: no word about dialogs
        self.assertEqual(self.windows.front(), {"typing": False})

    def test_no_song_open(self):
        self.mac.logic["AXWindows"] = []
        nothing = {"typing": False, "project": None, "title": "", "dialog": None}
        self.assertEqual(self.windows.front(), nothing)
        self.assertEqual(self.windows.menu(["File", "New"], nothing), "pressed")

    def test_a_menu_item_is_pressed_once_and_no_answer_is_unknown(self):
        self.assertEqual(self.windows.menu(["File", "New"], HOME), "pressed")
        self.mac.error = -25204
        self.assertEqual(self.windows.menu(["File", "New"], HOME), "unknown")
        for self.mac.error in (-25200, -25202, -25205):  # who knows
            self.assertEqual(self.windows.menu(["File", "New"], HOME), "unknown")
        self.assertEqual(self.mac.pressed, ["New"] * 5)
        self.mac.pressed.clear()
        self.mac.error = -25211
        with self.assertRaisesRegex(Refused, "would not press"):
            self.windows.menu(["File", "New"], HOME)

    def test_why_nothing_is_pressed(self):
        self.refused("greyed out", ("File", "Save"))
        self.refused("no menu item File > Burn$", ("File", "Burn"))
        self.refused("no menu item Fire$", ("Fire", "New"))
        self.refused("not what was seen before .title", seen={**HOME, "title": "Mine - Tracks"})
        self.refused("not what was seen before .project", seen={"typing": False, "title": HOME["title"], "dialog": None})
        self.mac.logic["AXMenuBar"]["AXChildren"] *= 2
        self.refused("more than one menu item File")
        self.mac.locked = True
        self.refused("screen is locked")
        self.mac.locked, self.mac.pids = False, []
        self.refused("isn't running")
        self.mac.pids = [1, 2]
        self.refused("More than one Logic")

    def test_an_item_that_is_grey_in_the_background_stays_so(self):
        self.mac.logic["AXFrontmost"], self.mac.other["AXFrontmost"], self.mac.quiet = False, True, 3600
        self.assertEqual(self.windows.menu(["File", "New"], HOME), "pressed")  # it isn't grey
        self.assertEqual(self.mac.pressed, ["New"])
        self.mac.pressed.clear()
        self.refused("Save is greyed out while Logic is in the background, and it isn't brought to the front for that$", ("File", "Save"))
        self.assertEqual((self.mac.active(), self.windows.front()["background"]), (5, True))

    def test_another_song_that_comes_up_while_the_item_is_looked_for(self):
        other = lambda: self.mac.logic.update(AXWindows=[song("Mine - Tracks")]) or True
        self.mac.logic["AXMenuBar"]["AXChildren"][0]["AXChildren"][0]["AXChildren"][0]["AXEnabled"] = other
        self.refused("not what was seen before .title")

    def test_a_picture_is_only_of_the_window_in_front_and_only_if_the_person_allows_it(self):
        self.assertEqual(self.windows.photo(HOME), 1)
        self.mac.logic["AXWindows"][0]["number"] = 5  # somebody else's
        with self.assertRaisesRegex(Unread, "doesn't say which window"):
            self.windows.photo(HOME)
        self.mac.sees = False
        with self.assertRaisesRegex(Refused, "Screen & System Audio Recording"):
            self.windows.photo(HOME)
        with self.assertRaisesRegex(Refused, "not what was seen before .title"):
            self.windows.photo({**HOME, "title": "Mine - Tracks"})

    def test_a_client_that_has_left_presses_nothing(self):
        self.gone = True
        self.refused("client has left")

    def test_a_song_is_handed_over_once_and_on_the_same_terms(self):
        with tempfile.TemporaryDirectory() as folder:
            song, letter = f"{folder}/Night Bus.logicx", f"{folder}/letter.pdf"
            for path in (song, letter):
                open(path, "w").close()
            self.assertEqual(self.windows.open(song, HOME), "pressed")
            self.mac.error = 1
            self.assertEqual(self.windows.open(song, HOME), "unknown")
            self.assertEqual(self.mac.pressed, [f"77 gets {song}"] * 2)
            self.mac.pressed.clear()
            for path in (letter, f"{folder}/None.mid", "Night Bus.logicx", "-a", ""):
                with self.assertRaisesRegex(Refused, "not the whole path"):
                    self.windows.open(path, HOME)
            with self.assertRaisesRegex(Refused, "not what was seen before .title"):
                self.windows.open(song, {**HOME, "title": "Mine - Tracks"})
            self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
            with self.assertRaisesRegex(Refused, "Someone is typing"):
                self.windows.open(song, HOME)
            self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXLayoutArea"}
            self.gone = True
            with self.assertRaisesRegex(Refused, "client has left"):
                self.windows.open(song, HOME)
            said = helper.answer(self.windows, {"do": "open", "path": song, "seen": HOME}, None)
            self.assertEqual(said, {"error": "The client has left. Nothing was opened."})
            self.assertEqual(self.mac.pressed, [])


class Headers(unittest.TestCase):
    def setUp(self):
        self.mac = CardboardMac()
        self.windows = Windows(self.mac, sleep=self.pass_time, now=lambda: self.time)
        self.time = 0.0

    def pass_time(self, seconds):
        self.time += seconds

    def show(self, *headers, **more):
        self.mac.logic["AXWindows"] = [{"AXRole": "AXWindow", "AXModal": False, "AXMain": False}, {**song(), "AXChildren": [rail(*headers, **more)]}]
        return self.windows.tracks(HOME)

    def test_number_name_and_switches(self):
        read = self.show(header(1, "Drums"), header(2, "Say “Track 9” twice", mute=1), header(3, "Größe\n2", armed=1), selected=1)
        off = {"mute": False, "solo": False, "armed": False, "monitor": False, "selected": False}
        self.assertEqual(read, {"all": True, "shut": [], "tracks": [
            {**off, "number": 1, "name": "Drums"},
            {**off, "number": 2, "name": "Say “Track 9” twice", "mute": True, "selected": True},
            {**off, "number": 3, "name": "Größe\n2", "armed": True},
        ]})

    def test_what_stands_behind_the_name_is_no_part_of_it(self):
        one, two = header(1, "Drums", mute=1, solo=1), header(2, "Bass, mute", solo=1)
        self.assertEqual([one["AXDescription"], two["AXDescription"]], ["Track 1 “Drums”, mute, solo", "Track 2 “Bass, mute”, solo"])
        self.assertEqual([(track["name"], track.get("mute"), track["solo"]) for track in self.show(one, two)["tracks"]], [("Drums", True, True), ("Bass, mute", None, True)])  # a solo hides that it isn't muted
        self.assertEqual(self.windows.track(HOME, {"number": 1, "name": "Drums"}), "pressed")

    def test_one_header_that_cannot_be_read_does_not_hide_the_others(self):
        odd = {**header(2, "Bass"), "AXDescription": "Track two “Bass”"}
        read = self.show(header(1, "Drums"), odd, header(3, "Keys", stack=0), selected=2)
        self.assertEqual([(track["number"], track["name"], track["selected"]) for track in read["tracks"]], [(1, "Drums", False), (3, "Keys", True)])
        self.assertEqual((read["all"], read["odd"], read["shut"]), (False, [2], [3]))
        with self.assertRaisesRegex(Refused, "no header of track 2"):
            self.windows.track(HOME, {"number": 2, "name": "Bass"})
        self.assertEqual(self.mac.pressed, [])

    def test_what_a_solo_hides_is_left_out(self):
        one, two = self.show(header(1, "Drums", solo=1), header(2, "Bass", mute=-1))["tracks"]
        self.assertNotIn("mute", one)
        self.assertNotIn("mute", two)
        self.assertIs(one["solo"], True)

    def test_a_switch_that_is_not_shown_is_left_out(self):
        bare = header(1, "Drums")
        bare["AXChildren"] = [child for child in bare["AXChildren"] if child.get("AXDescription") != "Record Enable"]
        self.assertNotIn("armed", self.show(bare)["tracks"][0])

    def test_closed_stacks_are_named(self):
        read = self.show(header(1, "Strings", stack=1), header(2, "Cello"), header(3, "Brass", stack=0), header(9, "Choir", stack=0))
        self.assertEqual(read["shut"], [3, 9])
        self.assertEqual([track["number"] for track in read["tracks"]], [1, 2, 3, 9])

    def test_a_list_may_go_on_unless_the_window_shows_its_end(self):
        ten = [header(number, "Long") for number in range(1, 11)]
        for claim, more, headers, view in (
            ("eight that end in sight, a little scrolled, as measured", None, ten[2:], {"scrolled": 30}),
            ("the last one goes to the edge", True, ten[:4], {"high": 452}),
            ("the last one is cut by the edge", True, ten[:4], {"high": 400}),
            ("one below the edge is listed", None, ten, {"high": 400}),
            ("one above the edge is listed", None, ten[:5], {"high": 400, "scrolled": 120}),
            ("no tracks", None, [], {}),
        ):
            with self.subTest(claim):
                self.assertEqual(self.show(*headers, **view).get("more"), more)
        ten[-1]["AXDescription"] = lambda: ten[-1].update(height=None) or "Track 10 “Long”"  # its place can't be read
        self.assertIs(self.show(*ten)["more"], True)

    def test_a_last_track_at_the_edge_is_the_end_while_all_are_kept_in_sight(self):
        zoom, four = {"AXRole": "AXCheckBox", "AXHelp": "Vertical Auto Zoom"}, [header(number, "Long") for number in range(1, 5)]
        for on, high, more in ((1.0, 452, None), (1.0, 451.5, None), (1.0, 400, True), (0.0, 452, True), (2.0, 452, True)):
            with self.subTest(on=on, high=high):
                self.show(*four, high=high)
                self.mac.logic["AXWindows"][1]["AXChildren"].append({**zoom, "AXValue": on})
                self.assertEqual(self.windows.tracks(HOME).get("more"), more)

    def test_it_stops_when_someone_types_or_a_window_opens(self):
        for happens in (lambda: self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}), lambda: self.mac.numbers.append(2)):
            self.setUp()
            first = header(1, "Drums")
            children = first["AXChildren"]
            first["AXChildren"] = lambda: happens() or children
            read = self.show(first, header(2, "Bass"))
            self.assertEqual(([track["name"] for track in read["tracks"]], read["all"]), (["Drums"], False))

    def test_tracks_that_move_meanwhile_are_not_mixed_up(self):
        one, two = header(1, "Drums"), header(2, "Bass")
        children = two["AXChildren"]
        names = iter("ABCDEFGH")
        two["AXChildren"] = lambda: one.update(AXDescription=f"Track 1 “{next(names)}”") or children  # again and again
        with self.assertRaisesRegex(Unread, "changed while they were read"):
            self.show(one, two)
        self.assertEqual(next(names), "D")  # it was read three times

    def test_tracks_that_moved_once_are_read_again(self):
        one, two = header(1, "Drums"), header(2, "Bass")
        children = two["AXChildren"]
        two["AXChildren"] = lambda: one.update(AXDescription="Track 1 “Kick”") or children
        read = self.show(one, two)
        self.assertEqual(([track["name"] for track in read["tracks"]], read["all"]), (["Kick", "Bass"], True))

    def test_somebody_who_types_a_name_meanwhile_is_waited_for_and_then_all_is_read(self):
        one, two = header(1, "Drums"), header(2, "Bass")
        children, began = one["AXChildren"], []

        def types():
            if not began:
                began.append(self.mac.logic["AXFocusedUIElement"])
                self.mac.touched = 0.2
                self.mac.logic["AXFocusedUIElement"] = lambda: {"AXRole": "AXTextField"} if self.time < ends else began[0]
            return children

        one["AXChildren"], ends = types, 6
        read = self.show(one, two)
        self.assertEqual(([track["name"] for track in read["tracks"]], read["all"]), (["Drums", "Bass"], True))
        self.assertGreaterEqual(self.time, ends)

    def test_tracks_of_one_name_that_change_places_are_noticed_by_the_selection(self):
        one, two = header(1, "Deluxe Classic"), header(2, "Deluxe Classic", armed=1)
        children = two["AXChildren"]

        def dragged():
            group = self.mac.logic["AXWindows"][1]["AXChildren"][0]
            while group.get("AXDescription") != "Tracks header":
                group = group["AXChildren"][-1]
            group["AXSelectedChildren"] = [one if group["AXSelectedChildren"] == [two] else two]  # back and forth
            return children

        two["AXChildren"] = dragged
        with self.assertRaisesRegex(Unread, "changed while they were read"):
            self.show(one, two)

    def test_which_track_a_question_means(self):
        asks = {"AXRole": "AXSheet", "AXChildren": [{"AXRole": "AXStaticText", "AXValue": "Delete Track and Regions?"}]}
        self.show(header(1, "Drums"), header(2, "Bass"), selected=1)
        self.mac.logic["AXWindows"][1]["AXChildren"].insert(0, asks)
        question = {**HOME, "dialog": "Delete Track and Regions?"}
        read = self.windows.tracks(question, behind=True)
        self.assertEqual([track["name"] for track in read["tracks"] if track["selected"]], ["Bass"])
        for other in (HOME, {**HOME, "dialog": "Save the changes?"}):
            with self.assertRaisesRegex(Refused, "seen before .dialog"):
                self.windows.tracks(other, behind=True)
        with self.assertRaisesRegex(Refused, "A dialog is open"):
            self.windows.tracks(question)

    def test_without_a_selection_none_is_claimed(self):
        self.assertNotIn("selected", self.show(header(1, "Drums"), selected=5)["tracks"][0])

    def test_no_list_is_never_an_empty_list(self):
        self.assertEqual(self.show(), {"tracks": [], "all": True, "shut": []})
        for windows, why in (([song()], "no track headers"), ([], "not what was seen before")):
            self.mac.logic["AXWindows"] = windows
            with self.assertRaisesRegex((Unread, Refused), why):
                self.windows.tracks(HOME)
        with self.assertRaisesRegex(Unread, "as expected"):
            self.show({"AXRole": "AXLayoutItem", "AXDescription": "Spur 1 „Bass“"})


def item(title, on=True, **more):
    return {"AXTitle": title, "AXEnabled": on, **more}


class MenuBar(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.gone = CardboardMac(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)

    def pass_time(self, seconds):
        self.time += seconds

    def read(self, *bar):
        self.mac.logic["AXMenuBar"] = {"AXChildren": list(bar)}
        return menus(self.windows, HOME)

    def paths(self, *bar):
        return [" > ".join(one["path"]) for one in self.read(*bar)["items"]]

    def test_paths_grey_ones_marks_and_shortcuts(self):
        read = self.read(menu("File", item("Save", False, AXMenuItemCmdChar="S", AXMenuItemCmdModifiers=0.0), item(""), menu("Bounce", item("Regions in Place…", AXMenuItemCmdChar="B", AXMenuItemCmdModifiers=4.0))),
                         menu("View", item("Mixer", AXMenuItemMarkChar="✓", AXMenuItemCmdChar="X", AXMenuItemCmdModifiers=8.0), item("Zoom", AXMenuItemCmdChar="Z", AXMenuItemCmdModifiers=7.0)))
        self.assertEqual(read, {"all": True, "empty": [], "items": [
            {"path": ["File", "Save"], "on": False, "keys": "⌘S"}, {"path": ["File", "Bounce", "Regions in Place…"], "on": True, "keys": "⌃⌘B"},
            {"path": ["View", "Mixer"], "on": True, "mark": "✓", "keys": "X"}, {"path": ["View", "Zoom"], "on": True, "keys": "⌃⌥⇧⌘Z"}]})

    def test_only_what_says_so_can_be_chosen(self):
        grey = {**menu("Export", item("All Tracks…")), "AXEnabled": False}
        self.assertEqual([one["on"] for one in self.read(menu("File", item("New", None), grey))["items"]], [False, False])

    def test_names_of_files_and_other_programs_stay_out(self):
        self.mac.logic["AXWindows"].append(song("Lullaby for Two - Tracks"))
        found = self.paths(menu("Apple", item("Shut Down…"), menu("Recent Items", item("Letter.txt"))), menu("Logic Pro", menu("Services", item("Send")), item("About Logic Pro")),
                           menu("File", item("New"), menu("Open Recent", item("Secret Wedding Song.logicx"))), menu("Window", item("Bring All to Front"), item("Untitled - Tracks"), item("Lullaby for Two - Tracks")))
        self.assertEqual(found, ["Logic Pro > About Logic Pro", "File > New", "Window > Bring All to Front"])

    def test_a_window_called_like_a_command_hides_it_nowhere_else(self):
        self.mac.logic["AXWindows"] += [song("Mixer"), song("Snare")]
        self.assertEqual(self.paths(menu("File"), menu("View", item("Mixer"), menu("Show", item("Snare"))), menu("Window", item("Open Mixer"), item("Mixer"), menu("Screensets", item("Snare")))),
                         ["View > Mixer", "View > Show > Snare", "Window > Open Mixer"])

    def test_a_submenu_that_shows_nothing_while_closed_is_named(self):
        read = self.read(menu("File", item("New"), menu("Open Recent"), menu("Import")), menu("Window", menu("Screensets")))
        self.assertEqual(read, {"all": True, "empty": [["File", "Import"], ["Window", "Screensets"]], "items": [{"path": ["File", "New"], "on": True}]})

    def test_it_stops_when_someone_types_a_menu_opens_or_the_client_leaves(self):
        def types(): self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        def opens(): self.mac.numbers = [1, 2]
        def leaves(): self.gone = True
        for what in (types, opens, leaves):
            self.setUp()
            first = {"AXTitle": "New", "AXEnabled": lambda: what() or True}
            self.assertEqual(self.read(menu("File", first), menu("Edit", item("Undo"))), {"all": False, "empty": [], "items": [{"path": ["File", "New"], "on": True}]}, what)

    def test_only_the_menus_that_were_asked_for(self):
        self.mac.logic["AXMenuBar"] = {"AXChildren": [menu("File", item("New")), menu("Edit", item("Undo Cut")), menu("View", item("Zoom"))]}
        self.assertEqual([one["path"] for one in menus(self.windows, HOME, ["Edit", "Help"])["items"]], [["Edit", "Undo Cut"]])

    def test_nothing_is_pressed_and_nothing_read_without_need(self):
        self.read(menu("File", item("New")))
        self.assertEqual(self.mac.pressed, [])
        self.mac.asked.clear()
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField"}
        with self.assertRaisesRegex(Refused, "typing"):
            self.read(menu("File", item("New")))
        self.assertNotIn("AXMenuBar", self.mac.asked)

    def test_in_another_language_the_private_ones_could_not_be_told_apart(self):
        with self.assertRaisesRegex(Unread, "isn't in English"):
            self.read(menu("Ablage", menu("Benutzte Dokumente", item("Secret Wedding Song.logicx"))))


class Dialogs(unittest.TestCase):
    def setUp(self):
        self.mac, self.time, self.gone = CardboardMac(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)
        self.project = {"AXRole": "AXCheckBox", "AXTitle": "Add to Project", "AXValue": 1, "AXEnabled": True}
        self.kind = {"AXRole": "AXPopUpButton", "AXTitle": "File Type:", "AXValue": "AIFF", "AXEnabled": True, "does": self.open_menu}
        self.bounce = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": True, "AXTitle": "Bounce", "AXIdentifier": "_NS:1217", "AXChildren": [
            {"AXRole": "AXScrollArea", "AXChildren": [{"AXRole": "AXTable", "AXChildren": [{"AXRole": "AXRow", "AXChildren": [
                {"AXRole": "AXCheckBox", "AXDescription": "Uncompressed", "AXIdentifier": "_NS:12", "AXValue": 1.0, "AXEnabled": True}]}]}]},
            {"AXRole": "AXGroup", "AXChildren": [self.kind, self.project, {"AXRole": "AXStaticText", "AXValue": "End:"}]},
            {"AXRole": "AXButton", "AXTitle": "OK", "AXEnabled": True}, {"AXRole": "AXButton", "AXTitle": "Later", "AXEnabled": False}]}
        self.name = {"AXRole": "AXTextField", "AXIdentifier": "saveAsNameTextField", "AXValue": "Untitled", "AXEnabled": True}
        self.save = {"AXRole": "AXWindow", "AXModal": True, "AXChildren": [{"AXRole": "AXSplitGroup", "AXChildren": [
            self.name, {"AXRole": "AXOutline", "AXChildren": [{"AXRole": "AXStaticText", "AXValue": "letter to my lawyer.pdf"}]}]}]}
        self.mac.logic["AXWindows"] = [self.bounce, song()]

    def pass_time(self, seconds):
        self.time += seconds

    def open_menu(self, *items):
        self.kind["AXChildren"] = [{"AXRole": "AXMenu", "shuts": lambda: self.kind.update(AXChildren=None), "AXChildren": [
            {"AXTitle": item, "AXEnabled": True, "does": lambda item=item: self.kind.update(AXValue=item, AXChildren=None)} for item in items or ("AIFF", "WAVE", "CAF")]}]

    def refused(self, why, do, *more):
        with self.assertRaisesRegex((Refused, Unread), why):
            do(self.windows, *more)

    def test_what_is_in_it_from_the_top(self):
        self.assertEqual(dialog.controls(self.windows), [
            {"kind": "CheckBox", "name": "Uncompressed", "value": True, "enabled": True},
            {"kind": "PopUpButton", "name": "File Type:", "value": "AIFF", "enabled": True},
            {"kind": "CheckBox", "name": "Add to Project", "value": True, "enabled": True},
            {"kind": "StaticText", "value": "End:"},
            {"kind": "Button", "name": "OK", "enabled": True}, {"kind": "Button", "name": "Later", "enabled": False}])
        self.assertEqual(self.mac.pressed, [])
        self.mac.logic["AXWindows"] = [song()]
        self.assertIsNone(dialog.controls(self.windows))
        self.mac.logic["AXWindows"] = [self.bounce, self.save]
        self.refused("More than one dialog", dialog.controls)
        self.mac.locked = True
        self.refused("screen is locked", dialog.controls)

    def test_the_real_bounce_window(self):
        """As printed from Logic 13.0.1, shortened."""
        box = lambda name, text, on: {"AXRole": "AXRow", "AXChildren": [
            {"AXRole": "AXCell", "AXChildren": [{"AXRole": "AXCheckBox", "AXDescription": name, "AXIdentifier": "enable", "AXValue": on, "AXEnabled": True}]},
            {"AXRole": "AXCell", "AXChildren": [{"AXRole": "AXStaticText", "AXIdentifier": "_NS:9", "AXValue": text}]}]}
        place = "\t71\t1\t1\t1"
        label = {"AXRole": "AXStaticText", "AXIdentifier": "_NS:951", "AXValue": "Format:"}
        self.bounce["AXChildren"] = [
            {"AXRole": "AXScrollArea", "AXChildren": [{"AXRole": "AXTable", "AXChildren": [box("MP3", "MP3", 0.0), box("M4A", "M4A: AAC", 1.0), {"AXRole": "AXColumn"}]}]},
            {"AXRole": "AXGroup", "AXChildren": [label, {"AXRole": "AXPopUpButton", "AXTitleUIElement": label, "AXValue": "Interleaved", "AXEnabled": True}]},
            {"AXRole": "AXStaticText", "AXValue": "End:"},
            {"AXRole": "AXGroup", "AXDescription": place, "AXValue": place, "AXIdentifier": Unread("error -25200"),
             "AXChildren": [{"AXRole": "AXSlider", "AXDescription": "Segment 0", "AXValue": 1319413953331200.0}]}]
        self.assertEqual(dialog.controls(self.windows), [
            {"kind": "CheckBox", "name": "MP3", "id": "enable", "value": False, "enabled": True}, {"kind": "StaticText", "value": "MP3"},
            {"kind": "CheckBox", "name": "M4A", "id": "enable", "value": True, "enabled": True}, {"kind": "StaticText", "value": "M4A: AAC"},
            {"kind": "StaticText", "value": "Format:"}, {"kind": "PopUpButton", "name": "Format:", "value": "Interleaved", "enabled": True},
            {"kind": "StaticText", "value": "End:"}, {"kind": "Group", "value": place}])

    def test_a_table_in_a_window_for_files_is_not_read(self):
        self.save.update(AXIdentifier="save-panel", AXChildren=[self.name, {"AXRole": "AXTable", "AXChildren": [{"AXRole": "AXRow", "AXChildren": [
            {"AXRole": "AXStaticText", "AXValue": "letter to my lawyer.pdf"}]}]}])
        self.mac.logic["AXWindows"] = [self.save, song()]
        for known in ("save-panel", "open-panel", None, Unread("error -25200")):  # if nobody knows which window it is, it could be one
            self.save["AXIdentifier"] = known
            self.assertEqual([what["id"] for what in dialog.controls(self.windows)], ["saveAsNameTextField"])

    def test_a_name_is_used_that_stands_beside_it(self):
        self.kind.update(AXTitle="", AXTitleUIElement={"AXRole": "AXStaticText", "AXValue": "File Type:"})
        self.assertEqual(dialog.controls(self.windows)[1]["name"], "File Type:")

    def test_of_several_round_buttons_one_is_chosen(self):
        self.project.update(AXRole="AXRadioButton", AXValue=0)
        seen = dialog.controls(self.windows)
        self.assertEqual(seen[2]["value"], False)
        self.assertEqual(dialog.change(self.windows, seen, 2, True), "pressed")
        self.refused("can't be set to that", dialog.change, dialog.controls(self.windows), 2, False)

    def test_a_checkbox_is_pressed_once_and_only_if_it_has_to_change(self):
        seen = dialog.controls(self.windows)
        self.assertEqual(dialog.change(self.windows, seen, 2, True), "pressed")
        self.assertEqual(self.mac.pressed, [])
        self.assertEqual(dialog.change(self.windows, seen, 2, False), "pressed")
        self.assertEqual(self.mac.pressed, ["Add to Project"])
        self.mac.error = -25204
        self.assertEqual(dialog.change(self.windows, seen, 2, False), "unknown")
        self.mac.error = -25211
        self.refused("macOS would not touch Add to Project", dialog.change, seen, 2, False)

    def test_a_pop_up_opens_and_one_item_is_chosen(self):
        seen = dialog.controls(self.windows)
        self.assertEqual(dialog.change(self.windows, seen, 1, "WAVE"), "pressed")
        self.assertEqual((self.mac.pressed, self.kind["AXValue"]), (["File Type:", "WAVE"], "WAVE"))

    def test_a_pop_up_that_closes_by_itself_in_the_background_is_read_at_once(self):
        opened = []

        def pass_time(seconds):
            self.pass_time(seconds)
            if opened and self.time - opened[0] > 0.6:
                self.kind["AXChildren"] = None
            elif opened and self.time - opened[0] > 0.03:
                self.open_menu()
        self.kind["does"] = lambda: opened.append(self.time)
        self.windows.sleep = pass_time
        self.assertEqual(dialog.change(self.windows, dialog.controls(self.windows), 1, "WAVE"), "pressed")
        self.assertEqual((self.mac.pressed, self.kind["AXValue"]), (["File Type:", "WAVE"], "WAVE"))
        self.assertLess(self.time - opened[0], 0.1)

    def test_a_pop_up_without_that_item_is_closed_again(self):
        self.refused("File Type: offers no 'MP3'", dialog.change, dialog.controls(self.windows), 1, "MP3")
        self.assertEqual((self.mac.pressed, self.kind["AXValue"]), (["File Type:", "AXCancel"], "AIFF"))
        self.kind["does"] = lambda: self.open_menu("WAVE", "WAVE")
        self.kind["AXChildren"] = None
        self.refused("more than one", dialog.change, dialog.controls(self.windows), 1, "WAVE")

    def test_a_menu_that_never_opens_is_unknown(self):
        self.kind["does"] = lambda: None
        self.assertEqual(dialog.change(self.windows, dialog.controls(self.windows), 1, "WAVE"), "unknown")
        self.assertEqual(self.mac.pressed, ["File Type:"])

    def test_a_menu_that_cannot_be_read_is_closed_and_unknown(self):
        slow = lambda: self.kind.update(AXChildren=[{"AXRole": "AXMenu", "AXChildren": Unread("Logic is slow")}])
        half = lambda: self.kind.update(AXChildren=[{"AXRole": "AXMenu", "AXChildren": [{"AXTitle": "WAVE", "AXEnabled": True}, {"AXTitle": Unread("Logic is slow")}]}])
        for opens in (slow, half):
            self.kind.update(does=opens, AXChildren=None)
            self.mac.pressed.clear()
            self.assertEqual(dialog.change(self.windows, dialog.controls(self.windows), 1, "WAVE"), "unknown")
            self.assertEqual(self.mac.pressed, ["File Type:", "AXCancel"])
        self.kind.update(does=lambda: self.kind.update(AXChildren=Unread("Logic is slow")), AXChildren=None)
        self.mac.pressed.clear()
        self.assertEqual(dialog.change(self.windows, dialog.controls(self.windows), 1, "WAVE"), "unknown")
        self.assertEqual(self.mac.pressed, ["File Type:"])  # no menu was seen, so there is none to close

    def test_a_menu_that_does_not_close_is_unknown(self):
        self.mac.perform = lambda element, action: -25204
        self.assertEqual(dialog.change(self.windows, dialog.controls(self.windows), 1, "MP3"), "unknown")

    def test_nothing_is_done_if_anything_has_changed(self):
        seen = dialog.controls(self.windows)
        self.project["AXValue"] = 0  # a person
        for do, more in ((dialog.push, (4,)), (dialog.change, (1, "WAVE"))):
            self.refused("not what was seen before", do, seen, *more)
        seen = dialog.controls(self.windows)
        self.refused("greyed out", dialog.push, seen, 5)
        self.refused("not a button", dialog.push, seen, 1)
        self.refused("can't be set to that", dialog.change, seen, 2, "off")
        self.refused("not what was seen before", dialog.push, seen, -1)
        self.gone = True
        self.refused("client has left", dialog.push, seen, 4)
        self.assertEqual(self.mac.pressed, [])

    def test_a_cursor_in_the_dialog_is_fine_and_anywhere_else_it_is_not(self):
        self.mac.logic["AXWindows"] = [self.save, song()]
        self.name["AXWindow"] = self.save
        self.mac.logic["AXFocusedUIElement"] = self.name
        seen = dialog.controls(self.windows)
        self.assertEqual(seen, [{"kind": "TextField", "id": "saveAsNameTextField", "value": "Untitled", "enabled": True}])  # and none of the person's files
        self.assertEqual(dialog.change(self.windows, seen, 0, "Porch Light"), "pressed")
        self.assertEqual(self.mac.pressed, ["AXValue = Porch Light"])
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField", "AXWindow": self.mac.logic["AXWindows"][1]}
        self.refused("Someone is typing", dialog.controls)
        self.mac.logic["AXFocusedUIElement"], self.mac.last_key = None, 0
        self.refused("can't be seen whether", dialog.controls)
        self.mac.logic["AXFrontmost"] = False
        self.assertEqual(len(dialog.controls(self.windows)), 1)

    def test_the_name_in_a_save_window_counts_though_it_names_no_window(self):
        self.mac.logic.update(AXWindows=[self.save, song()], AXFocusedUIElement=self.name)
        seen = dialog.controls(self.windows)
        self.assertEqual([what["id"] for what in seen], ["saveAsNameTextField"])
        self.assertEqual(dialog.change(self.windows, seen, 0, "Porch Light"), "pressed")
        self.assertEqual(self.mac.pressed, ["AXValue = Porch Light"])
        self.mac.logic["AXFocusedUIElement"] = {**self.name}  # another one just like it, but not in this window
        self.refused("Someone is typing", dialog.controls)
        self.mac.logic["AXWindows"] = [song()]
        self.refused("Someone is typing", dialog.controls)
        self.mac.logic.update(AXWindows=[self.save, song()], AXFocusedUIElement=self.name)
        self.name["AXWindow"] = self.mac.logic["AXWindows"][1]  # it says itself that it belongs elsewhere
        self.refused("Someone is typing", dialog.controls)

    def test_another_field_that_names_no_window_is_someone_typing(self):
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField", "AXIdentifier": "search"}
        self.refused("Someone is typing", dialog.controls)
        self.assertNotIn("AXWindows", self.mac.asked)

    def test_while_someone_types_outside_a_dialog_no_window_is_asked(self):
        window = song()
        rename = {"AXRole": "AXTextField", "AXWindow": window}
        self.mac.logic.update(AXWindows=[window], AXFocusedUIElement=rename)
        self.refused("Someone is typing", dialog.controls)
        self.assertNotIn("AXWindows", self.mac.asked)
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXGroup"}
        self.windows.steady = None
        self.windows.sleep = lambda seconds: (self.pass_time(seconds), self.mac.logic.update(AXFocusedUIElement=rename))  # while we wait for the windows
        self.refused("Someone is typing", dialog.controls)
        self.assertNotIn("AXWindows", self.mac.asked)
        self.mac.logic["AXFocusedUIElement"] = {"AXHelp": "Logic doesn't say what it is"}
        self.refused("can't be seen whether", dialog.controls)


class Files(unittest.TestCase):
    """The window that Logic 13.0.1 opens for an audio file, as far as we saw it."""
    def setUp(self):
        self.mac, self.gone = CardboardMac(), False
        self.windows = Windows(self.mac, lambda: self.gone, self.meanwhile, lambda: 0.0)
        self.windows.steady = self.mac.window_numbers(77)
        self.later = lambda: None
        self.list = {"AXRole": "AXOutline", "AXIdentifier": "ListView", "AXChildren": [
            {"AXRole": "AXColumn"}, *(self.row(name) for name in ("letter to my lawyer.pdf", "1 Drums.wav", "2 Sub.wav"))]}
        self.where = {"AXRole": "AXPopUpButton", "AXIdentifier": "where popup", "AXValue": "Stems", "AXEnabled": True}
        self.button = {"AXRole": "AXButton", "AXTitle": "Open", "AXIdentifier": "OKButton", "AXEnabled": True}
        self.window = {"AXRole": "AXWindow", "AXSubrole": "AXDialog", "AXModal": True, "AXTitle": "Open File", "AXIdentifier": "open-panel", "AXChildren": [
            {"AXRole": "AXButton", "AXTitle": "Options", "AXEnabled": False}, self.where,
            {"AXRole": "AXSplitGroup", "AXChildren": [{"AXRole": "AXOutline", "AXIdentifier": "sidebar"}, {"AXRole": "AXScrollArea", "AXChildren": [self.list]}]}, self.button]}
        self.mac.logic.update(AXWindows=[self.window, song()], AXFocusedUIElement=self.list)

    def row(self, name, **more):
        return {"AXRole": "AXRow", "AXSelected": False, "AXChildren": [{"AXRole": "AXCell", "AXChildren": [{"AXRole": "AXTextField", "AXValue": name}]}], **more}

    def meanwhile(self, seconds):
        self.later()

    def refused(self, why, path="/Users/x/Stems/1 Drums.wav", pressed=()):
        with self.assertRaisesRegex((Refused, Unread), why) as caught:
            dialog.pick(self.windows, dialog.controls(self.windows), path)
        self.assertNotIn("lawyer", str(caught.exception))
        self.assertEqual(self.mac.pressed, list(pressed))
        self.mac.pressed = []

    def test_one_file_is_selected_and_opened_and_no_other_is_told(self):
        seen = dialog.controls(self.windows)
        self.assertNotIn("lawyer", str(seen))
        self.assertEqual(dialog.pick(self.windows, seen, "/Users/x/Stems/1 Drums.wav"), "pressed")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"])
        self.assertEqual([row.get("AXSelected") for row in self.list["AXChildren"]], [False, False, True, False])

    def test_a_letter_written_in_two_ways_is_the_same(self):
        self.list["AXChildren"].append(self.row("Cafe\u0301.wav"))
        self.where["AXValue"] = "Me\u0301lodie"
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), "/Users/x/M\u00e9lodie/Caf\u00e9.wav"), "pressed")

    def test_nothing_is_selected_if_it_is_not_that_file(self):
        growl = "/Users/x/Stems/3 Growl.wav"
        self.refused("no '3 Growl.wav'", growl)
        self.refused("doesn't show the folder 'Bounces', nor one above it", "/Users/x/Bounces/1 Drums.wav")
        for path in ("Stems/1 Drums.wav", "/1 Drums.wav", "/Users/x/Stems/", "", "/Users//Stems/1 Drums.wav", "/Users/x/Stems/../1 Drums.wav"):
            self.refused("not the whole path", path)
        self.list["AXChildren"].append(self.row("3 Growl.wav", AXDisclosureLevel=1))  # in a folder that is open further down
        self.refused("no '3 Growl.wav'", growl)
        self.list["AXChildren"].append(self.row("1 Drums.wav"))
        self.refused("more than one '1 Drums.wav'")
        self.list["AXIdentifier"] = "IconView"
        self.refused("doesn't show its files as a list")
        self.window["AXIdentifier"] = "save-panel"
        self.refused("No window for opening a file")

    def group(self, *files):
        """The same files as Logic's window shows them when they are grouped by date: a heading, and each file one level down."""
        heading = {"AXRole": "AXRow", "AXSelected": False, "AXDisclosureLevel": 0, "AXChildren": [{"AXRole": "AXCell", "AXChildren": [{"AXRole": "AXStaticText", "AXValue": "Today"}]}]}
        return [heading, *(self.row(name, AXDisclosureLevel=1) for name in files)]

    def test_a_file_below_a_heading_is_found_and_one_in_an_open_folder_is_not(self):
        self.list["AXChildren"] = [{"AXRole": "AXColumn"}, *self.group("letter to my lawyer.pdf", "1 Drums.wav"), *self.group("2 Sub.wav")]
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), "/Users/x/Stems/1 Drums.wav"), "pressed")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"])
        self.assertEqual([row.get("AXSelected") for row in self.list["AXChildren"]], [False, False, False, True, False, False])
        self.mac.pressed = []
        growl = "/Users/x/Stems/3 Growl.wav"
        self.list["AXChildren"].append(self.row("3 Growl.wav", AXDisclosureLevel=2))  # in the folder "2 Sub.wav", so to speak
        self.refused("no '3 Growl.wav'", growl)
        self.list["AXChildren"] = [self.row("3 Growl.wav", AXDisclosureLevel=1)]  # nobody can tell what it lies in
        self.refused("no '3 Growl.wav'", growl)

    def test_the_way_down_goes_through_grouped_folders(self):
        self.stand_in("Music", "Logic", "Stems")
        self.list["AXChildren"] = self.group("private.txt", "Logic")
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), "/Users/x/Music/Logic/Stems/1 Drums.wav"), "pressed")

    def test_nothing_is_selected_if_someone_is_here_or_something_has_changed(self):
        seen = dialog.controls(self.windows)
        self.where["AXEnabled"] = False
        with self.assertRaisesRegex(Refused, "not what was seen"):
            dialog.pick(self.windows, seen, "/Users/x/Stems/1 Drums.wav")
        self.mac.logic["AXFocusedUIElement"] = {"AXRole": "AXTextField", "AXSubrole": "AXSearchField", "AXWindow": self.window}
        self.refused("Someone is typing")

    def test_the_button_is_only_pressed_for_what_is_selected_then(self):
        one = ["1 selected"]
        self.later = lambda: self.list["AXChildren"][3].update(AXSelected=True)  # a person adds one
        self.refused("should be selected, and nothing else", pressed=one)
        self.later = lambda: [row.update(AXSelected=row is self.list["AXChildren"][3]) for row in self.list["AXChildren"]]  # or takes another
        self.refused("should be selected, and nothing else", pressed=one)
        self.later = lambda: self.where.update(AXValue="Desktop")
        self.refused("doesn't show the folder", pressed=one)
        self.where["AXValue"] = "Stems"
        self.later = lambda: self.button.update(AXTitle="Delete")
        self.refused("has another name", pressed=one)
        self.button["AXTitle"] = "Open"
        self.later = lambda: self.button.update(AXEnabled=False)
        self.refused("can't be pressed", pressed=one)
        self.button["AXEnabled"] = True
        self.later = lambda: setattr(self, "gone", True)
        self.refused("client has left", pressed=one)

    def stand_in(self, *way):
        """The window stands in a folder above. "Open" goes one folder down, as seen in Logic."""
        inside, way = self.list["AXChildren"], list(way)
        def show():
            self.where["AXValue"] = way.pop(0)
            self.list["AXChildren"] = [self.row("private.txt"), self.row(way[0])] if way else inside
        def go_in():
            if way:
                show()
        show()
        self.button["does"] = go_in

    DEEP = "/Users/x/Logic/Mine/Stems/1 Drums.wav"

    def test_from_a_folder_above_it_goes_down_first(self):
        self.stand_in("Logic", "Mine", "Stems")
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), self.DEEP), "pressed")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"] * 3)
        self.assertEqual([row.get("AXSelected") for row in self.list["AXChildren"]], [False, False, True, False])

    def test_on_the_way_down_it_stops_at_the_first_thing_that_is_wrong(self):
        one = ["1 selected", "Open"]
        self.stand_in("Logic", "Mine", "Stems")
        self.list["AXChildren"].pop()
        self.refused("no 'Mine'", self.DEEP)
        files = self.list["AXChildren"] = [{"AXRole": "AXColumn"}, self.row("1 Drums.wav")]
        self.stand_in("Mine", "Stems")
        files.pop()
        self.refused("no '1 Drums.wav'", self.DEEP, pressed=one)
        self.stand_in("Mine", "Stems")
        self.button["does"] = lambda: None  # it doesn't go in
        self.refused("doesn't show the folder 'Stems'", self.DEEP, pressed=one)
        self.stand_in("Mine", "Stems")
        self.button["does"] = lambda: self.where.update(AXValue="Desktop")
        self.refused("doesn't show the folder 'Stems'", self.DEEP, pressed=one)

    def test_a_folder_that_shows_its_files_late_is_waited_for(self):
        files, looks = self.list["AXChildren"], []
        self.stand_in("Mine", "Stems")
        def slowly():
            self.where["AXValue"], self.list["AXChildren"] = "Stems", []
            self.later = lambda: looks.append(1) or len(looks) == 4 and self.list.update(AXChildren=files)
        self.button["does"] = lambda: self.where["AXValue"] == "Mine" and slowly()
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), self.DEEP), "pressed")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"] * 2)

    def test_if_the_window_goes_away_with_a_folder_nobody_knows_what_happened(self):
        self.stand_in("Mine", "Stems")
        self.button["does"] = lambda: self.mac.logic.update(AXWindows=[song()], AXFocusedUIElement={"AXRole": "AXLayoutArea"})
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), self.DEEP), "unknown")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"])

    def test_no_answer_after_the_press_is_unknown(self):
        self.later = lambda: setattr(self.mac, "error", -25204)
        self.assertEqual(dialog.pick(self.windows, dialog.controls(self.windows), "/Users/x/Stems/1 Drums.wav"), "unknown")
        self.assertEqual(self.mac.pressed, ["1 selected", "Open"])


class ByPath(unittest.TestCase):
    """The same window, and Cmd+Shift+G in it. What that opens is pieced together from what others say, not seen by us."""
    row, group, meanwhile = Files.row, Files.group, Files.meanwhile
    PATH, ASKS = "/Users/x/Music/Stems/1 Drums.wav", "key 5 with 0x120000"

    def setUp(self):
        Files.setUp(self)
        self.sheet = {"AXRole": "AXSheet", "AXParent": self.window}
        self.field = {"AXRole": "AXTextField", "AXValue": "/old", "AXParent": {"AXRole": "AXGroup", "AXParent": self.sheet}}
        self.mac.logic["AXFocusedWindow"] = self.window
        self.mac.keyed = self.keyed
        self.there = {"/Users/x/Music/Stems": self.list["AXChildren"]}  # what the window shows once it is in a folder
        self.esc = True

    def keyed(self, key, flags):
        self.mac.keys[1] += 1  # the session counts ours, and the devices don't
        if (key, flags) == (by_path.G, by_path.COMMAND | by_path.SHIFT):
            self.mac.logic["AXFocusedUIElement"] = self.field
        elif key == by_path.RETURN:
            self.arrive()
        elif key == by_path.ESCAPE and self.esc:
            self.mac.logic["AXFocusedUIElement"] = self.list

    def arrive(self):
        folder, _, name = self.field["AXValue"].rpartition("/")
        self.mac.logic["AXFocusedUIElement"] = self.list
        self.where["AXValue"], self.list["AXChildren"] = folder.rpartition("/")[2], self.there[folder]
        for row in self.list["AXChildren"]:
            row["AXSelected"] = name in dialog.names_in(dict.get, row)

    def pick(self, path=PATH):
        return by_path.pick(self.windows, dialog.controls(self.windows), path)

    def test_how_the_window_sorts_and_what_it_shows_does_not_matter(self):
        files = ("letter to my lawyer.pdf", "1 Drums.wav", "2 Sub.wav")
        for why, folder, now, then in (
            ("grouped by date", "Stems", self.group(*files), self.group(*files)),
            ("sorted another way, with the heading out of sight", "Stems", [self.row(name, AXDisclosureLevel=1) for name in files[::-1]], [self.row(name, AXDisclosureLevel=1) for name in files[::-1]]),
            ("the file is out of sight", "Stems", [self.row(files[0])], [self.row(name) for name in files]),
            ("another folder, with none of ours above it", "Private", [self.row("diary.txt")], [self.row(name) for name in files]),
        ):
            with self.subTest(why):
                self.setUp()
                self.where["AXValue"], self.list["AXChildren"], self.there["/Users/x/Music/Stems"] = folder, now, then
                if why != "grouped by date":
                    with self.assertRaises(Refused):
                        dialog.pick(self.windows, dialog.controls(self.windows), self.PATH)  # the list alone doesn't find it
                self.mac.pressed = []
                self.assertEqual(self.pick(), "pressed")
                self.assertEqual(self.mac.pressed, [self.ASKS, f"AXValue = {self.PATH}", "key 36", "Open"])

    def test_a_field_that_can_be_confirmed_needs_no_return(self):
        self.field.update(actions=["AXConfirm", "AXShowMenu"], shuts=self.arrive)
        self.assertEqual(self.pick(), "pressed")
        self.assertEqual(self.mac.pressed, [self.ASKS, f"AXValue = {self.PATH}", "AXConfirm", "Open"])

    def test_no_key_is_pressed_unless_logic_is_in_front_and_nobody_types(self):
        for why, change in (
            ("Logic stands behind another program", lambda: self.mac.logic.update(AXFrontmost=False)),
            ("another window of Logic is in front", lambda: self.mac.logic.update(AXFocusedWindow=self.mac.logic["AXWindows"][1])),
            ("nobody knows which window is", lambda: self.mac.logic.update(AXFocusedWindow=None)),
            ("somebody looks for a file", lambda: self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField", "AXWindow": self.window})),
            ("a key went down just now", lambda: setattr(self.mac, "last_key", 0.5)),
            ("macOS doesn't allow it", lambda: setattr(self.mac, "may_type", False)),
            ("the client has left", lambda: setattr(self, "gone", True)),
        ):
            with self.subTest(why):
                self.setUp()
                change()
                self.assertEqual(self.pick(), "no")
                self.assertEqual(self.mac.pressed, [])

    def test_if_something_else_opens_it_is_closed_and_the_list_is_left(self):
        self.mac.keyed = lambda key, flags: None
        self.assertEqual((self.pick(), self.mac.pressed), ("no", [self.ASKS]))
        for why, change, then in (
            ("not in a sheet", lambda: self.field.update(AXParent=self.window), ["key 53"]),
            ("a search, where Esc could close the whole window", lambda: self.field.update(AXSubrole="AXSearchField"), []),
        ):
            with self.subTest(why):
                self.setUp()
                change()
                self.assertEqual((self.pick(), self.mac.pressed), ("no", [self.ASKS, *then]))
        self.setUp()
        self.mac.put = lambda element, attribute, text: 0  # the field keeps what it had
        self.assertEqual((self.pick(), self.mac.pressed), ("no", [self.ASKS, "key 53"]))
        self.setUp()
        self.arrive = lambda: None  # Return does nothing
        self.assertEqual((self.pick(), self.mac.pressed[2:]), ("no", ["key 36", "key 53"]))
        self.setUp()
        self.arrive, self.esc = lambda: None, False
        with self.assertRaisesRegex(Refused, "still open"):
            self.pick()

    def test_the_wrong_file_is_never_opened(self):
        for why, change in (
            ("another one is selected", lambda: self.list["AXChildren"][3].update(AXSelected=True)),
            ("two are", lambda: [row.update(AXSelected=True) for row in self.list["AXChildren"][2:]]),
            ("none is", lambda: self.list["AXChildren"][2].update(AXSelected=False)),
            ("it is another folder", lambda: self.where.update(AXValue="Music")),
        ):
            with self.subTest(why):
                self.setUp()
                there = type(self).arrive.__get__(self)
                self.arrive = lambda there=there, change=change, why=why: (there(), why.startswith("another one") and self.list["AXChildren"][2].update(AXSelected=False), change())
                self.assertEqual(self.pick(), "no")
                self.assertNotIn("Open", self.mac.pressed)

    def test_afterwards_the_keyboard_may_be_in_another_field_of_the_window(self):
        for search in ({"AXSubrole": "AXSearchField"}, {}):
            with self.subTest(search):
                self.setUp()
                there = self.arrive
                self.arrive = lambda there=there, search=search: (there(), self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField", "AXWindow": self.window, **search}))
                self.assertEqual(self.pick(), "pressed")
                self.assertEqual(self.mac.pressed, [self.ASKS, f"AXValue = {self.PATH}", "key 36", "Open"])  # and no Esc

    def test_a_list_that_never_renews_itself(self):
        """As Logic's own does. Whether the path leads to a file that isn't in it, nobody knows yet."""
        path = "/Users/x/Stems/3 New.wav"
        with self.assertRaisesRegex(Refused, "no '3 New.wav'. It never shows a file that is newer"):
            dialog.pick(self.windows, dialog.controls(self.windows), path)
        self.there["/Users/x/Stems"] = self.list["AXChildren"]
        self.assertEqual(self.pick(path), "no")
        self.assertNotIn("Open", self.mac.pressed)
        self.there["/Users/x/Stems"] = [*self.list["AXChildren"], self.row("3 New.wav")]
        self.assertEqual(self.pick(path), "pressed")

    def test_if_a_person_types_we_stop_and_leave_the_field_to_them(self):
        for source in (0, 1):  # on the keyboard itself, or from another Mac
            with self.subTest(source):
                self.setUp()

                def types(source=source):
                    self.mac.keys[source] += 2
                    self.later = lambda: None
                self.later = types
                with self.assertRaisesRegex(Refused, "Someone has typed meanwhile.*Esc closes it"):
                    self.pick()
                self.assertEqual(self.mac.pressed, [self.ASKS, f"AXValue = {self.PATH}"])

    def test_only_a_whole_path_will_do(self):
        for path in ("Stems/1 Drums.wav", "/1 Drums.wav", "/Users/x/Stems/", "", "/Users/x/Stems/../1 Drums.wav"):
            with self.assertRaisesRegex(Refused, "not the whole path"):
                self.pick(path)
        self.assertEqual(self.mac.pressed, [])


class Song(unittest.TestCase):
    """The tempo and the regions."""
    def setUp(self):
        self.mac, self.time, self.gone = CardboardMac(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)

    def pass_time(self, seconds):
        self.time += seconds

    def window(self, *inside):
        self.mac.logic["AXWindows"] = [{"AXRole": "AXWindow", "AXModal": False, "AXMain": False}, {**song(), "AXChildren": list(inside)}]

    def headers(self):
        """What holds the track headers, read as the helper has to read it."""
        with self.mac.asking():
            return self.windows.group(self.mac.app(77), "Tracks header", "no track headers")

    def fails(self, look, why):
        with self.assertRaisesRegex((Unread, Refused), why):
            look(HOME)
        self.assertEqual(self.mac.pressed, [])

    def test_the_tempo_comes_from_the_bar_that_people_see(self):
        for tempo in (140.0, 87.5):
            toolbar, unseen = control_bar(tempo=tempo)
            for order in ((toolbar, unseen), (unseen, toolbar)):
                self.window(*order)
                self.assertEqual(self.windows.tempo(HOME), tempo)

    def test_a_tempo_that_is_not_shown_is_never_a_number(self):
        self.window(*control_bar("Beats & Time (Large)", None))
        self.fails(self.windows.tempo, "no tempo in the display mode “Beats & Time \\(Large\\)”; “Beats & Project” shows it$")
        self.window(control_bar()[1])
        self.fails(self.windows.tempo, "shows no tempo$")
        for odd in ("140", None, True, 0.0, float("nan")):
            self.window({"AXRole": "AXToolbar", "AXChildren": [{"AXRole": "AXSlider", "AXDescription": "Tempo", "AXValue": odd}]})
            self.fails(self.windows.tempo, "can't be read")

    def test_regions_with_their_places_and_tracks(self):
        self.window(area(("Audio 2", [region("1 Drums")]), ("Keys", []), ("Keys", [region("Größe, “2” ", "1 bar 3 beats ", "9 bars, 2 beats ", "MIDI"), region("", "9 bars ", "11 bars ")])))
        self.assertEqual(self.windows.regions(HOME), [
            {"name": "1 Drums", "start": "1 bar", "end": "71 bars", "track": 1},
            {"name": "Größe, “2” ", "start": "1 bar 3 beats", "end": "9 bars, 2 beats", "track": 3},
            {"name": "", "start": "9 bars", "end": "11 bars", "track": 3},
        ])

    def test_the_regions_of_a_muted_track_belong_to_it(self):
        lanes = area(("Bass", [region("one", "130 bars 3 beats ", "147 bars ", "MIDI")]), ("Keys", [region("two")]))
        lanes["AXChildren"][0]["AXChildren"][0]["AXDescription"] += ", mute"
        self.window(lanes)
        self.assertEqual(self.windows.regions(HOME), [{"name": "one", "start": "130 bars 3 beats", "end": "147 bars", "track": 1}, {"name": "two", "start": "1 bar", "end": "71 bars", "track": 2}])
        self.assertEqual([found["name"] for found in self.windows.regions(HOME, 1)], ["one"])
        self.assertEqual(self.windows.choose(HOME, self.windows.regions(HOME)[0]), "pressed")

    def test_which_regions_are_selected(self):
        self.window(area(("Bass", [{**region("one"), "AXSelected": True}, {**region("two"), "AXSelected": False}, region("three")])))
        self.assertEqual([found.get("selected") for found in self.windows.regions(HOME)], [True, False, None])

    def test_the_regions_of_one_track(self):
        self.window(area(("Bass", [region("one")]), ("Keys", []), ("Bass", [region("two"), region("three")])))
        names = lambda number: [found["name"] for found in self.windows.regions(HOME, number)]
        self.assertEqual([names(1), names(2), names(3)], [["one"], [], ["two", "three"]])
        self.fails(lambda seen: self.windows.regions(seen, 4), "no row for track 4$")

    def test_a_region_of_another_track_that_cannot_be_read_does_not_matter(self):
        self.window(area(("Bass", [region("one")]), ("Keys", [{**region("odd"), "AXHelp": None}])))
        self.assertEqual([found["name"] for found in self.windows.regions(HOME, 1)], ["one"])
        self.fails(lambda seen: self.windows.regions(seen, 2), "as expected")

    def test_a_region_in_a_lane_without_a_track_is_still_told(self):
        lanes = area(("Bass", []))
        lanes["AXChildren"][0]["AXChildren"][-1]["AXChildren"] = [region("lost")]
        self.window(lanes)
        self.assertEqual(self.windows.regions(HOME), [{"name": "lost", "start": "1 bar", "end": "71 bars"}])

    def test_the_space_below_the_last_track_may_fail_to_say_a_name(self):
        lanes = area(("Bass", [region("one")]), ("Keys", []))
        below = lanes["AXChildren"][0]["AXChildren"][-1]
        below.update(AXDescription=Unread("Logic did not say it", -25201), AXChildren=None)
        self.window(lanes)
        for number, names in ((None, ["one"]), (1, ["one"]), (2, [])):
            self.assertEqual([found["name"] for found in self.windows.regions(HOME, number)], names)
        self.assertEqual(self.windows.choose(HOME, self.windows.regions(HOME)[0]), "pressed")
        self.mac.pressed.clear()
        below["AXChildren"] = [region("lost")]
        self.fails(self.windows.regions, "did not say it")
        below.update(AXDescription=Unread("Logic did not say it", -25204), AXChildren=None)
        self.fails(self.windows.regions, "did not say it")

    def test_no_regions_is_said_only_of_an_empty_tracks_area(self):
        self.window(area(("Bass", [])))
        self.assertEqual(self.windows.regions(HOME), [])
        self.window(*control_bar())
        self.fails(self.windows.regions, "no tracks area")
        blank = area()
        blank["AXChildren"][0]["AXChildren"] = None
        self.window(blank)
        self.fails(self.windows.regions, "didn't say what is in the tracks area")
        for odd in ({"AXHelp": None}, {"AXHelp": "Region beginnt bei 1 Takt"}, {"AXDescription": None}):
            self.window(area(("Bass", [region("one"), {**region("two"), **odd}])))
            self.fails(self.windows.regions, "as expected")

    def test_it_reads_no_further_when_someone_types_or_a_window_opens(self):
        def types(): self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"})
        def opens(): self.mac.numbers.append(2)
        def leaves(): self.gone = True
        for happens in (types, opens, leaves):
            self.setUp()
            many = [region(str(n)) for n in range(40)]
            many[3]["AXHelp"] = lambda: happens() or region("3")["AXHelp"]
            self.window(area(("Bass", many)))
            self.fails(self.windows.regions, "while the regions were read")
            self.assertLessEqual(self.mac.asked.count("AXHelp"), 10 * (3 if happens is opens else 1))  # a window that comes: it is read again

    def test_regions_that_come_or_go_meanwhile_are_noticed(self):
        one = region("one")
        song = area(("Drums", [one]), ("Bass", []))
        drums, bass = song["AXChildren"][0]["AXChildren"][:2]
        for happens in (lambda: drums["AXChildren"].append(region("two")), lambda: bass.update(AXDescription=bass["AXDescription"] + "!")):
            one["AXHelp"] = lambda: happens() or region("one")["AXHelp"]
            self.window(song)
            self.fails(self.windows.regions, "changed while they were read")

    def mixer(self, *strips):
        """With the inspector, which shows two strips of its own."""
        group = lambda name, *inside: {"AXRole": "AXGroup", "AXDescription": name, "AXChildren": list(inside)}
        self.window(group("Inspector", group("", strip("Bass", "-9.9"), strip("Stereo Out", "-9.9"))), area(("Bass", [region("one")])),
                    group("", {"AXRole": "AXLayoutArea", "AXDescription": "Mixer", "AXChildren": list(strips)}))

    def test_the_peak_of_every_strip_in_the_mixer(self):
        self.mixer(strip("Bass", "-3.4"), strip("Bass"), strip("Größe", "+2.1", "on"), strip("Stereo Out", "-1.0"))
        self.assertEqual(self.windows.peaks(HOME), [
            {"name": "Bass", "clipped": False, "db": -3.4},
            {"name": "Bass", "clipped": False},
            {"name": "Größe", "clipped": True, "db": 2.1},
            {"name": "Stereo Out", "clipped": False, "db": -1.0},
        ])

    def test_an_output_that_went_over_on_one_side_says_mixed(self):
        output = strip("Stereo Out", "3.9")
        output["AXChildren"][-1]["AXValue"] = "mixed"  # as in Logic 13.0.1 on 16 December 2026, while the track itself said "on"
        self.mixer(strip("Talker", "3.9", "on"), output)
        self.assertEqual(self.windows.peaks(HOME), [{"name": "Talker", "clipped": True, "db": 3.9}, {"name": "Stereo Out", "clipped": True, "db": 3.9}])

    def test_silence_is_only_said_of_a_meter_that_says_it(self):
        self.mixer()
        self.assertEqual(self.windows.peaks(HOME), [])
        nameless = strip("Bass")
        nameless["AXChildren"].pop(0)
        self.mixer(nameless)
        self.fails(self.windows.peaks, "as expected")
        for odd in ({"AXTitle": None}, {"AXTitle": "peak level meter, laut"}, {"AXValue": None}, {"AXValue": "signal clipping vielleicht"}):
            other = strip("Bass")
            other["AXChildren"][-1].update(odd)
            self.mixer(strip("Drums", "-6.0"), other)
            self.fails(self.windows.peaks, "as expected")

    def test_the_meters_are_left_alone_when_someone_types(self):
        first, *rest = [strip(str(n)) for n in range(30)]
        first["AXRole"] = lambda: self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}) or "AXLayoutItem"
        self.mixer(first, *rest)
        self.fails(self.windows.peaks, "while the window was read")

    def test_the_notes_in_the_piano_roll(self):
        self.window(area(("Nylon Fingered Guitar", [region("Eight notes")])), roll("Note at 1 bar 3 ticks , E1", "Note at 1 bar 2 beats 3 ticks , B1", "Note at 2 bars , F♯7", "Note at 12 bars 3 beats , B♭-1",
                                                                                 "Note at 3 bars , C18,446,744,073,709,551,614", "Note at 3 bars , G8"))
        self.assertEqual(self.windows.roll(HOME), {"region": "Eight notes", "track": "Nylon Fingered Guitar", "notes": [
            {"at": "1 bar 3 ticks", "pitch": 40}, {"at": "1 bar 2 beats 3 ticks", "pitch": 47}, {"at": "2 bars", "pitch": 114}, {"at": "12 bars 3 beats", "pitch": 22}, {"at": "3 bars", "pitch": 0}, {"at": "3 bars", "pitch": 127}]})
        self.window(area(("Keys", [])))
        self.assertIsNone(self.windows.roll(HOME))

    def test_a_piano_roll_that_speaks_differently_is_not_guessed_at(self):
        for odd in ("Note at 1 bar", "Note at 1 bar , H1", "Note at 1 bar , A9", "Control at 1 bar , C1", None):
            self.window(roll("Note at 1 bar , E1", odd))
            self.fails(self.windows.roll, "place and its pitch as expected")
        for legend in ((), ("3 regions",), ("Eight notes", "Nylon")):
            self.window(roll("Note at 1 bar , E1", legend=legend))
            self.fails(self.windows.roll, "which region it shows")

    def test_the_event_list_row_by_row(self):
        rows = [("1 1 1 1", "Control", 64, "64", 127, "64 = Sustain"), ("1 1 1 3", "Note", 40, "E1", 84, "0 0 3 218"), ("12 3 4 239", "Note", 127, "G8", 1, "3 1 0 0"), ("13 1 1 1", "Pitch Bend", 0, "0", 64, "")]
        self.window(area(("Keys", [])), event_list(*rows))
        self.assertEqual(self.windows.events(HOME), {"list": "Event", "region": "Eight notes", "count": 4, "hidden": [], "rows": [
            {"kind": "Control", "at": [1, 1, 1, 1], "channel": 1, "number": 64, "value": 127},
            {"kind": "Note", "at": [1, 1, 1, 3], "channel": 1, "number": 40, "value": 84, "length": [0, 0, 3, 218]},
            {"kind": "Note", "at": [12, 3, 4, 239], "channel": 1, "number": 127, "value": 1, "length": [3, 1, 0, 0]},
            {"kind": "Pitch Bend", "at": [13, 1, 1, 1]}]})
        self.window(event_list(*rows[:2], items="1,741 Events", off=("Notes", "Pitch Bend")))
        found = self.windows.events(HOME)
        self.assertEqual((found["count"], len(found["rows"]), found["hidden"]), (1741, 2, ["Notes", "Pitch Bend"]))
        # A bend, with the whole number beside its two parts, or with another, or with its fine part written as a pitch: 70 * 128 + 5 is 773 above the middle.
        bends = [("1 1 1 1", "Pitch Bend", 5, "5", 70, "773"), ("1 1 1 2", "Pitch Bend", 0, "0", 0, "-8192"), ("1 1 1 3", "Pitch Bend", 5, "5", 70, "774"), ("1 1 1 4", "Pitch Bend", 5, "F-2", 70, "773")]
        self.window(event_list(*bends))
        self.assertEqual([(row.get("number"), row.get("value")) for row in self.windows.events(HOME)["rows"]], [(5, 70), (0, 0), (None, None), (5, 70)])
        self.window(event_list(*rows, muted=(1, 3)))
        self.assertEqual([row.get("muted") for row in self.windows.events(HOME)["rows"]], [None, True, None, True])
        self.window(event_list(*rows, front="Marker"))
        self.assertEqual(self.windows.events(HOME), {"list": "Marker", "region": "", "count": 0, "rows": [], "hidden": []})
        self.window(area(("Keys", [])), roll("Note at 1 bar , E1"))
        self.assertIsNone(self.windows.events(HOME))

    def test_a_piece_of_a_long_list_asks_only_its_own_rows(self):
        rows = [(f"{1 + i // 16} {1 + i // 4 % 4} {1 + i % 4} 1", "Note", 60, "C3", 1 + i % 127, "0 0 1 0") for i in range(400)]
        def asked(some, piece):
            self.window(event_list(*some))
            self.mac.asked.clear()
            return self.windows.events(HOME, piece), len(self.mac.asked)
        whole, _ = asked(rows, None)
        for start, most in ((0, 100), (99, 101), (390, 50), (400, 5), (7, 0)):
            piece, _ = asked(rows, {"from": start, "most": most})
            self.assertEqual(piece, {**whole, "rows": whole["rows"][start:start + most]})
        self.assertEqual(asked(rows, {"from": 5, "most": 20})[1], asked(rows[:40], {"from": 5, "most": 20})[1])
        said = helper.answer(self.windows, {"do": "events", "seen": HOME, "piece": {"from": 1, "most": 2}}, None)
        self.assertEqual(said["result"]["rows"], whole["rows"][1:3])

    def test_what_is_no_row_is_not_passed_over(self):
        pane = event_list(*[("1 1 1 1", "Note", 60, "C3", 90, "0 1 0 0")] * 3)
        table = pane["AXChildren"][1]["AXChildren"][0]["AXChildren"][-1]["AXChildren"][0]["AXChildren"][0]
        table["AXChildren"][1]["AXRole"] = "AXGroup"
        self.window(pane)
        self.fails(self.windows.events, "something else between its rows")
        table["AXChildren"].sort(key=lambda one: one["AXRole"] == "AXRow")  # the columns first: another Logic than the one we know
        self.fails(self.windows.events, "other columns than expected")

    def test_an_event_list_that_speaks_differently_is_not_guessed_at(self):
        note = ("1 1 1 3", "Note", 40, "E1", 84, "0 0 3 218")
        for odd, why in ((("1 1 3", *note[1:]), "'1 1 3' under 'Position', not four numbers"), (("01:00:00:00.00 1 1 1", *note[1:]), "not four numbers"),
                         ((*note[:5], "long"), "'long' under 'Length'"), ((note[0], None, *note[2:]), "of what kind")):
            self.window(event_list(note, odd))
            self.fails(self.windows.events, why)
        def broken(change):
            pane = event_list(note)
            table = pane["AXChildren"][1]["AXChildren"][0]["AXChildren"][-1]["AXChildren"][0]["AXChildren"][0]["AXChildren"]
            change(table)
            self.window(pane)
        for change, why in ((lambda table: table[0]["AXChildren"].pop(), "other cells"), (lambda table: table.pop(3), "other columns"),
                            (lambda table: table[0]["AXChildren"][5]["AXChildren"].clear(), "nothing under 'Num'"),
                            (lambda table: table[0]["AXChildren"][6]["AXChildren"][0].update(AXValueDescription="loud"), "'loud' under 'Val', not a number"),
                            (lambda table: table[0]["AXChildren"][2].update(AXChildren=Unread("Logic did not say", -25200)), "Logic did not say"),
                            (lambda table: table[0]["AXChildren"][1].update(AXChildren=Unread("Logic did not answer", -25204)), "Logic did not answer")):
            broken(change)
            self.fails(self.windows.events, why)
        for items in ("", "many Events", None):
            pane = event_list(note)
            pane["AXChildren"][1]["AXChildren"][0]["AXChildren"][-2]["AXValue"] = items
            self.window(pane)
            self.fails(self.windows.events, "how many events")

    def test_the_event_list_is_left_alone_when_someone_types(self):
        pane = event_list(*[("1 1 1 1", "Note", 60, "C3", 90, "0 1 0 0")] * 30)
        table = pane["AXChildren"][1]["AXChildren"][0]["AXChildren"][-1]["AXChildren"][0]["AXChildren"][0]
        table["AXChildren"][4]["AXRole"] = lambda: self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}) or "AXRow"
        self.window(pane)
        self.fails(self.windows.events, "while the window was read")

    def test_the_marker_list_row_by_row(self):
        rows = [("1 1 1 1", "Verse"), ("9 1 1 1", "Lift, zweimal – così"), ("16 4 3 120", "9 1 1 1")]
        told = {"list": "Marker", "markers": [{"at": [1, 1, 1, 1], "name": "Verse"}, {"at": [9, 1, 1, 1], "name": "Lift, zweimal – così"}, {"at": [16, 4, 3, 120], "name": "9 1 1 1"}]}
        self.window(area(("Keys", [])), marker_list(*rows))
        self.assertEqual(helper.answer(self.windows, {"do": "markers", "seen": HOME}, None), {"result": told})
        self.window(marker_list())
        self.assertEqual(self.windows.markers(HOME), {"list": "Marker", "markers": []})
        self.window(marker_list(("5 1 1 1", "")))
        self.assertEqual(self.windows.markers(HOME)["markers"], [{"at": [5, 1, 1, 1], "name": ""}])
        self.window(marker_list(*rows, front="Tempo"))
        self.assertEqual(self.windows.markers(HOME), {"list": "Tempo", "markers": []})
        self.window(area(("Keys", [])))
        self.assertIsNone(self.windows.markers(HOME))
        self.assertEqual(self.mac.pressed, [])

    def test_a_marker_list_that_is_built_differently_says_how(self):
        row = ("9 1 1 1", "Lift")
        for columns in (("Position", "Text"), ("Start", "Marker Name"), ("Position", "Marker Name", "Set Name")):
            self.window(marker_list(row, columns=columns))
            self.fails(self.windows.markers, f"other columns than expected: {', '.join(columns)}$")
        for odd, why in ((("01:00:08:00.00", "Lift"), "^a marker says '01:00:08:00.00' under 'Position', not four numbers$"), (("9 1 1 1", None), "what it is called")):
            self.window(marker_list(row, odd))
            self.fails(self.windows.markers, why)

    def test_another_list_comes_to_the_front(self):
        self.window(event_list(front="Marker"))
        self.assertEqual([self.windows.tab(HOME, "Event"), self.windows.tab(HOME, "Marker")], ["pressed", "pressed"])
        self.assertEqual(self.mac.pressed, ["Event"])
        self.mac.pressed.clear()
        self.fails(lambda seen: self.windows.tab(seen, "Mixer"), "no list 'Mixer'")
        self.window(roll("Note at 1 bar , E1"))
        self.fails(lambda seen: self.windows.tab(seen, "Event"), "aren't open")

    def test_one_region_is_selected_and_only_the_one_that_was_seen(self):
        self.window(area(("Keys", [region("Verse", "1 bar", "5 bars", "MIDI"), region("Verse", "5 bars", "9 bars", "MIDI")]), ("Bass", [region("Verse", "5 bars", "9 bars", "MIDI")])))
        third = self.windows.regions(HOME)[2]
        self.assertEqual(third, {"name": "Verse", "start": "5 bars", "end": "9 bars", "track": 2})
        self.assertEqual(self.windows.choose(HOME, third), "pressed")
        self.assertEqual([one.get("selected") for one in self.windows.regions(HOME)], [None, None, True])
        self.assertEqual(self.mac.pressed, ["Verse selected"])
        self.mac.pressed.clear()
        for other in ({"start": "9 bars"}, {"name": "Chorus"}, {"track": 3}, {"track": None}):
            self.fails(lambda seen: self.windows.choose(seen, {**third, **other}), "No region is where")
        self.window(area(("Keys", [region("Verse", "1 bar", "5 bars", "MIDI")] * 2)))
        self.fails(lambda seen: self.windows.choose(seen, {"name": "Verse", "start": "1 bar", "end": "5 bars", "track": 1}), "More than one")
        self.gone = True
        self.window(area(("Keys", [region("Verse", "1 bar", "5 bars", "MIDI")])))
        self.fails(lambda seen: self.windows.choose(seen, {"name": "Verse", "start": "1 bar", "end": "5 bars", "track": 1}), "client has left")

    def test_a_selection_of_regions_is_given_back_as_it_was(self):
        marked = lambda name, on: {**region(name), "AXSelected": on}
        self.window(area(("Bass", [marked("one", True), marked("two", True)]), ("Keys", [marked("three", False), marked("four", False)])))
        two, three = [one for one in self.windows.regions(HOME) if one["name"] in ("two", "three")]
        self.assertEqual(self.windows.repick(HOME, [two, three]), "pressed")
        self.assertEqual([one["selected"] for one in self.windows.regions(HOME)], [False, True, True, False])
        self.assertEqual(self.mac.pressed, ["one let go", "three selected"])
        self.mac.pressed.clear()
        self.assertEqual(self.windows.repick(HOME, [two, three]), "pressed")
        self.assertEqual(self.mac.pressed, [], "what stands right isn't touched")
        self.fails(lambda seen: self.windows.repick(seen, [two, {**three, "track": 1}]), "isn't where it was")
        self.assertEqual(self.windows.repick(HOME, []), "pressed")
        self.assertEqual([one["selected"] for one in self.windows.regions(HOME)], [False] * 4)
        self.assertEqual(self.mac.pressed, ["two let go", "three let go"])
        self.mac.pressed.clear()
        self.window(area(("Bass", [marked("one", True), marked("one", False)])))
        self.fails(lambda seen: self.windows.repick(seen, [{"name": "one", "start": "1 bar", "end": "71 bars", "track": 1}]), "two of it")

    def test_a_track_is_selected_by_its_header_and_the_number_tells_twins_apart(self):
        headers = [header(1, "GM Device 1"), *[header(number, "Deluxe Classic") for number in (2, 3, 4)], header(5, "GM Device 1")]
        self.window(rail(*headers))
        inside = self.headers()
        for one in headers:
            one["AXChildren"][0]["does"] = lambda one=one: inside.update(AXSelectedChildren=[one])
        for number, name in ((3, "Deluxe Classic"), (5, "GM Device 1")):
            self.assertEqual(self.windows.track(HOME, {"number": number, "name": name}), "pressed")
            self.assertEqual([track["number"] for track in self.windows.tracks(HOME)["tracks"] if track["selected"]], [number])
        self.assertEqual(self.mac.pressed, ["Has Focus"] * 2)
        self.mac.pressed.clear()
        for number, name in ((6, "GM Device 1"), (3, "Kick"), (3, "Deluxe")):
            self.fails(lambda seen: self.windows.track(seen, {"number": number, "name": name}), f"no header of track {number}")
        headers[1]["AXChildren"].pop(0)
        self.fails(lambda seen: self.windows.track(seen, {"number": 2, "name": "Deluxe Classic"}), "has 0 buttons 'Has Focus'")
        self.gone = True
        self.fails(lambda seen: self.windows.track(seen, {"number": 3, "name": "Deluxe Classic"}), "client has left")

    def switches(self, **shown):
        """The control bar with these switches. In the bar that nobody sees they say nothing true."""
        boxes = lambda values: [{"AXRole": "AXCheckBox", "AXDescription": name.replace("_", " "), "AXValue": value} for name, value in values.items()]
        seen, unseen = control_bar()
        seen["AXChildren"][0]["AXChildren"] += boxes({"Library": 1.0, **shown})
        unseen["AXChildren"] += boxes({name: 0.0 for name in shown})
        self.window(unseen, seen)
        return seen["AXChildren"][0]["AXChildren"][-len(shown):]

    def test_which_parts_of_the_window_are_open(self):
        self.switches(Mixer=0.0, Editors=1.0)
        self.assertEqual(self.windows.panes(HOME), {"Mixer": False, "Editors": True})
        for odd in (None, "on", 2.0):
            self.switches(Mixer=odd)
            self.fails(self.windows.panes, "doesn't say whether Mixer is open")
        self.window(*control_bar())
        self.assertEqual(self.windows.panes(HOME), {})

    def lines(self, value, *more):
        """The bar above the tracks, with the switch for their automation. It has no name there, as in Logic 13.0.1, only a help text."""
        segment = lambda help_, value: {"AXRole": "AXCheckBox", "AXSubrole": "AXSegment", "AXHelp": help_, "AXValue": value}
        switches = {"AXRole": "AXGroup", "AXChildren": [segment("Show/Hide Automation   A", value), segment("Show/Hide Flex   F", 0.0)]}
        tracks = area(("Keys", [region("one")]))
        if value == 1.0:  # then Logic doesn't say what is in it [measured]
            tracks["AXChildren"][0]["AXChildren"] = Unread("Logic did not say what AXChildren is (error -25200)")
        self.window(*control_bar(), {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXMenuButton", "AXDescription": "Edit"}, switches]}, tracks]}, *more)

    def test_regions_hidden_by_automation_are_not_taken_for_none(self):
        self.lines(0.0)
        self.assertEqual([found["name"] for found in self.windows.regions(HOME)], ["one"])
        self.lines(1.0)
        self.fails(self.windows.regions, "Automation is shown over the tracks")
        self.lines(0.0)
        self.mac.logic["AXWindows"][1]["AXChildren"][-1]["AXChildren"][-1]["AXChildren"][0]["AXChildren"] = Unread("Logic did not say what AXChildren is (error -25204)")
        self.fails(self.windows.regions, "error -25204")  # something else, in Logic's own words

    def flip(self, seen, track, switch, on):
        """Only one."""
        told = self.windows.flip(seen, [{"track": track, "switch": switch, "on": on}])
        self.assertEqual(list(told), ["did"])
        return told["did"][0]

    def test_many_switches_go_in_one_order_and_each_is_pressed_once(self):
        headers = [header(n, "Voice", monitor=int(n % 2)) for n in range(1, 9)]
        headers[6]["AXChildren"].pop(4)
        self.window(rail(*headers))
        for one in headers:
            for box in one["AXChildren"][1:5]:
                box["does"] = lambda box=box: box.update(AXValue=1 - box["AXValue"])
        wanted = [{"track": {"number": n, "name": "Voice"}, "switch": "monitor", "on": False} for n in range(1, 9)]
        self.assertEqual(self.windows.flip(HOME, wanted), {"did": ["pressed", "already", "pressed", "already", "pressed", "already", "none", "already"]})
        self.assertEqual(self.mac.pressed, ["Input Monitoring"] * 3)

    def test_if_somebody_comes_in_between_it_ends_there_and_tells_how_far_it_got(self):
        headers = [header(n, "Voice", monitor=1) for n in (1, 2, 3)]
        self.window(rail(*headers))
        def renames():
            headers[1]["AXDescription"] = "Track 2 “Choir”"
        headers[0]["AXChildren"][4]["does"] = renames
        wanted = [{"track": {"number": n, "name": "Voice"}, "switch": "monitor", "on": False} for n in (1, 2, 3)]
        told = self.windows.flip(HOME, wanted)
        self.assertEqual((told["did"], self.mac.pressed), (["pressed"], ["Input Monitoring"]))
        self.assertIn("The tracks have just changed", told["why"])

    def test_a_switch_is_set_in_the_header_of_its_own_track_and_nothing_gets_selected(self):
        headers = [header(1, "Kick"), header(2, "Deluxe Classic"), header(3, "Deluxe Classic", mute=1)]
        self.window(rail(*headers))
        for one in headers:
            for box in one["AXChildren"][1:5]:
                box["does"] = lambda box=box: box.update(AXValue=1 - box["AXValue"])
        twin = {"number": 3, "name": "Deluxe Classic"}
        for switch, on in (("armed", True), ("monitor", True), ("solo", True), ("solo", False), ("mute", False)):
            self.assertEqual(self.flip(HOME, twin, switch, on), "pressed")
            self.assertEqual(self.flip(HOME, twin, switch, on), "already")
        self.assertEqual(self.mac.pressed, ["Record Enable", "Input Monitoring", "Solo", "Solo", "Mute"])
        read = self.windows.tracks(HOME)["tracks"]
        self.assertEqual([[track[name] for name in ("mute", "solo", "armed", "monitor")] for track in read], [[False] * 4, [False] * 4, [False, False, True, True]])
        self.assertEqual([track["number"] for track in read if track["selected"]], [1])

    def test_no_switch_is_pressed_that_is_not_surely_the_right_one(self):
        headers = [header(1, "Kick", mute=-1), header(2, "Bass")]
        self.window(rail(*headers))
        flip = lambda number, name, switch="mute": lambda seen: self.flip(seen, {"number": number, "name": name}, switch, True)
        self.fails(flip(1, "Kick"), "doesn't tell now whether Mute is on")
        for number, name in ((3, "Bass"), (2, "Bas")):
            self.assertEqual(flip(number, name)(HOME), "none")
        headers[1]["AXChildren"].pop(4)
        self.assertEqual(flip(2, "Bass", "monitor")(HOME), "none")
        self.window(rail(headers[1], headers[1]))
        self.fails(flip(2, "Bass"), "more than one header")
        self.assertEqual(self.mac.pressed, [])

    def test_nothing_is_pressed_in_the_middle_of_a_drag(self):
        self.window(rail(header(1, "Kick")))
        start = self.time
        self.mac.hold = lambda: self.time < start + 3
        self.assertEqual(self.flip(HOME, {"number": 1, "name": "Kick"}, "mute", True), "pressed")
        self.assertGreaterEqual(self.time, start + 3)
        self.mac.pressed.clear()
        self.mac.hold = True
        self.fails(lambda seen: self.flip(seen, {"number": 1, "name": "Kick"}, "solo", True), "held a button of the mouse or a key for 10 seconds")
        self.assertEqual(self.mac.pressed, [])

    def rail_with_a_choice(self, number):
        """Three tracks of which this one is selected, and what selects another one."""
        headers = [header(at, name) for at, name in ((1, "Kick"), (2, "Bass"), (3, "Choir"))]
        self.window(rail(*headers))
        inside = self.headers()
        choose = lambda which: inside.update(AXSelectedChildren=[headers[which - 1]])
        choose(number)
        self.windows.front()  # the first look at the windows takes a second
        return choose

    def test_a_click_that_logic_does_not_show_yet_is_waited_for_and_wins(self):
        bass, kick = {"number": 2, "name": "Bass"}, [{"number": 1, "name": "Kick"}]
        for select in (lambda seen: self.windows.track(seen, bass, kick), lambda seen: self.windows.calm(seen, kick)):
            choose, clicked = self.rail_with_a_choice(1), self.time
            def chose(keys):
                if self.time >= clicked + 0.3:  # only now the window shows what was clicked
                    choose(3)
                return self.time - clicked
            self.mac.chose = chose
            self.fails(select, "Somebody has just selected another track")
            self.assertGreaterEqual(self.time, clicked + 0.3)
            self.assertEqual(self.mac.pressed, [])

    def test_a_click_somewhere_else_only_costs_half_a_second(self):
        self.rail_with_a_choice(1)
        clicked = self.time
        self.mac.chose = lambda keys: self.time - clicked
        self.assertEqual(self.windows.track(HOME, {"number": 2, "name": "Bass"}, [{"number": 1, "name": "Kick"}]), "pressed")
        self.assertGreaterEqual(self.time - clicked, 0.5)
        self.assertLess(self.time - clicked, 1)
        self.assertEqual(self.mac.pressed, ["Has Focus"])

    def test_a_header_that_becomes_another_track_while_we_wait_is_not_pressed(self):
        self.rail_with_a_choice(1)
        bass = self.headers()["AXChildren"][1]
        def chose(keys):
            bass["AXDescription"] = "Track 2 “Snare”"
            return 60.0
        self.mac.chose = chose
        self.fails(lambda seen: self.windows.track(seen, {"number": 2, "name": "Bass"}, [{"number": 1, "name": "Kick"}]), "The tracks have just changed")
        self.assertEqual(self.mac.pressed, [])

    def test_who_clicks_on_and_on_is_left_alone(self):
        self.rail_with_a_choice(1)
        self.mac.chose = 0.1
        self.fails(lambda seen: self.windows.track(seen, {"number": 2, "name": "Bass"}, [{"number": 1, "name": "Kick"}]), "clicked again and again for 10 seconds")
        self.assertEqual(self.mac.pressed, [])

    def test_keys_only_count_while_logic_has_the_keyboard(self):
        asked = []
        self.mac.chose = lambda keys: asked.append(keys) or 60.0
        self.rail_with_a_choice(1)
        self.windows.calm(HOME, [{"number": 1, "name": "Kick"}])
        self.assertEqual(set(asked), {self.mac.active() == self.mac.pids[0]})

    def test_a_track_that_moves_while_we_wait_is_not_taken_for_another(self):
        one = header(1, "Kick")
        self.window(rail(one))
        def lets_go():
            one["AXDescription"] = "Track 1 “Snare”"
            return False
        self.mac.hold = lets_go
        self.fails(lambda seen: self.flip(seen, {"number": 1, "name": "Kick"}, "mute", True), "The tracks have just changed")
        self.assertEqual(self.mac.pressed, [])

    def test_the_track_headers_are_found_behind_regions_that_cannot_be_read(self):
        deeper = lambda *inside: {"AXRole": "AXGroup", "AXChildren": list(inside)}
        self.lines(1.0, deeper(deeper(deeper({"AXRole": "AXGroup", "AXDescription": "Tracks header", "AXChildren": []}))))
        self.assertEqual(self.headers()["AXChildren"], [])

    def test_the_tracks_automation_is_told_from_the_piano_rolls(self):
        self.lines(0.0)
        self.assertEqual(self.windows.views(HOME), {"Automation": False})
        self.lines(1.0, roll("Note at 1 bar , E1"))
        self.assertEqual(self.windows.views(HOME), {"Automation": True, "Piano Roll": True})
        self.lines(0.0, roll(shows="Score"))
        self.assertEqual(self.windows.views(HOME), {"Automation": False, "Piano Roll": False})
        self.window(roll())  # its own switch says nothing about the tracks
        self.assertEqual(self.windows.views(HOME), {"Piano Roll": True})
        self.lines(0.0, {"AXRole": "AXCheckBox", "AXDescription": "Show/Hide Automation", "AXValue": 1.0})
        self.assertEqual(self.windows.views(HOME), {})
        self.lines(None)
        self.fails(self.windows.views, "doesn't say whether Automation is showing")

    def test_whether_all_tracks_are_kept_in_sight_is_told_only_if_it_is_plain(self):
        """The name is from Apple's guide. Nobody has seen yet how the real one says it."""
        zoom = lambda value, **more: {"AXRole": "AXCheckBox", "AXHelp": "Vertical Auto Zoom", "AXValue": value, **more}
        own = roll()
        own["AXChildren"].append(zoom(1.0))
        for told, *buttons in ((False, zoom(0.0)), (True, zoom(1.0)), (True, zoom(1.0, AXHelp=None, AXDescription="Vertical Auto Zoom")), (False, zoom(0.0), own),
                               (None, own), (None, zoom(2.0)), (None, zoom(0.0), zoom(1.0)), (None, zoom(0.0, AXHelp="Vertical Zoom")), (None, zoom(0.0, AXRole="AXSlider"))):
            with self.subTest(buttons):
                self.lines(0.0, *buttons)
                self.assertEqual(self.windows.views(HOME).get("Vertical Auto Zoom"), told)
                self.assertIs(self.windows.views(HOME)["Automation"], False)
        self.lines(0.0, zoom(0.0))
        self.assertEqual([self.windows.pane(HOME, "Vertical Auto Zoom", shown) for shown in (False, True)], ["pressed"] * 2)
        self.assertEqual(self.mac.pressed, [None])  # once, because it was off already; and it has no name

    def test_the_drag_mode_counts_only_from_a_menu_that_says_it_is_the_one(self):
        """How the real one looks nobody has seen yet."""
        popup = lambda name, value, **more: {"AXRole": "AXPopUpButton", "AXDescription": name, "AXValue": value, **more}

        def above(*menus):
            self.window(*control_bar(), {"AXRole": "AXGroup", "AXDescription": "Tracks", "AXChildren": [
                {"AXRole": "AXGroup", "AXChildren": [popup("Snap", "Smart"), *menus]}, area(("Keys", [region("Overlap")]))]})
            return self.windows.drag(HOME)

        for mode in ("Overlap", "No Overlap", "X-Fade", "Shuffle L", "Shuffle R"):
            self.assertEqual(above(popup("Drag", mode)), mode)
        self.assertEqual(above(popup(None, "Overlap", AXHelp="Drag Mode")), "Overlap")
        drag = popup("Drag", "Overlap")
        for menus in ((), (popup(None, "Overlap"),), (popup("Snap", "Overlap"),), (popup("Drag and Drop", "Overlap"),), ({**drag, "AXRole": "AXStaticText"},),
                      (drag, drag), (drag, popup("Drag", "Shuffle L")), *((popup("Drag", odd),) for odd in (None, "", "overlap", "Overlap, No Overlap", "Sovrapponi", 1.0))):
            with self.subTest(menus):
                self.assertIsNone(above(*menus))
        self.assertEqual(self.mac.pressed, [])

    def test_a_view_is_pressed_like_a_part(self):
        self.lines(0.0, roll(shows="Score"))
        self.assertEqual([self.windows.pane(HOME, name, True) for name in ("Automation", "Piano Roll")], ["pressed"] * 2)
        self.assertEqual(self.windows.pane(HOME, "Automation", False), "pressed")  # it is so already
        self.assertEqual(self.mac.pressed, [None, "Piano Roll"])  # the first has no name
        self.window(roll())
        with self.assertRaisesRegex(Refused, "no switch for Automation"):
            self.windows.pane(HOME, "Automation", True)

    def test_a_part_is_opened_or_closed_once_and_only_if_it_has_to_be(self):
        self.switches(Mixer=0.0, Editors=1.0)
        self.assertEqual(self.windows.pane(HOME, "Mixer", True), "pressed")
        self.assertEqual(self.windows.pane(HOME, "Editors", True), "pressed")
        self.assertEqual(self.mac.pressed, ["Mixer"])
        self.assertEqual(self.windows.pane(HOME, "Editors", False), "pressed")
        self.mac.error = -25204
        self.assertEqual(self.windows.pane(HOME, "Mixer", True), "unknown")
        self.assertEqual(self.mac.pressed, ["Mixer", "Editors", "Mixer"])
        self.mac.pressed.clear()
        with self.assertRaisesRegex(Refused, "no switch for Smart Controls"):
            self.windows.pane(HOME, "Smart Controls", True)
        self.gone = True
        self.fails(lambda seen: self.windows.pane(seen, "Mixer", True), "client has left")

    def test_nothing_is_read_from_another_song_or_behind_a_dialog(self):
        for look in (self.windows.tempo, self.windows.regions, self.windows.peaks, self.windows.panes, self.windows.views, self.windows.drag, self.windows.roll, self.windows.events, self.windows.markers):
            with self.assertRaisesRegex(Refused, "seen before"):
                look({**HOME, "title": "Mine - Tracks"})
        self.assertNotIn("AXHelp", self.mac.asked)


if __name__ == "__main__":
    unittest.main()
