"""What helper.py works out by itself. mac.test.ts runs this; it needs no Mac."""
import ctypes, os, struct, sys, threading, unittest

sys.dont_write_bytecode = True
from cardboard import CardboardMac, area, control_bar, header, helper, rail, region, song
from windows import Refused, Unread, Windows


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


class Condition(unittest.TestCase):
    def test_it_asks_only_macos_and_names_who_is_slow(self):
        mac = CardboardMac()
        self.assertEqual(helper.condition(mac, []), {"running": 1, "greeted": False, "locked": False, "allowed": True, "lowered": ["Logic Pro"]})
        mac.slow, mac.locked = [os.getpid()], True
        self.assertEqual(helper.condition(mac, [77]), {"running": 1, "greeted": True, "locked": True, "allowed": True, "lowered": ["logic-mcpl's helper"]})
        self.assertEqual(mac.asked, [])

    def test_a_greeting_counts_only_while_that_logic_runs(self):
        mac = CardboardMac()
        for running in ([], [78]):
            mac.pids = running
            self.assertIs(helper.condition(mac, [77])["greeted"], False)


HOME = {"typing": False, "project": None, "title": "Untitled - Tracks", "dialog": None}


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

    def test_what_cannot_be_read_is_left_out(self):
        self.mac.logic["AXWindows"] = Unread("no")
        self.assertEqual(self.windows.front(), {"typing": False})
        self.mac.logic["AXFocusedUIElement"] = None
        self.assertEqual(self.windows.front(), {})
        self.refused("can't be seen whether someone is typing")

    def test_behind_another_program_nobody_types_in_logic(self):
        self.mac.logic.update(AXFocusedUIElement=None, AXFrontmost=False)
        self.assertEqual(self.windows.front(), HOME)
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

    def test_another_song_that_comes_up_while_the_item_is_looked_for(self):
        other = lambda: self.mac.logic.update(AXWindows=[song("Mine - Tracks")]) or True
        self.mac.logic["AXMenuBar"]["AXChildren"][0]["AXChildren"][0]["AXChildren"][0]["AXEnabled"] = other
        self.refused("not what was seen before .title")

    def test_a_client_that_has_left_presses_nothing(self):
        self.gone = True
        self.refused("client has left")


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
        off = {"mute": False, "solo": False, "armed": False, "selected": False}
        self.assertEqual(read, {"all": True, "shut": [], "tracks": [
            {**off, "number": 1, "name": "Drums"},
            {**off, "number": 2, "name": "Say “Track 9” twice", "mute": True, "selected": True},
            {**off, "number": 3, "name": "Größe\n2", "armed": True},
        ]})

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
        two["AXChildren"] = lambda: one.update(AXDescription="Track 1 “Bass”") or children
        with self.assertRaisesRegex(Unread, "changed while they were read"):
            self.show(one, two)

    def test_tracks_of_one_name_that_change_places_are_noticed_by_the_selection(self):
        one, two = header(1, "Deluxe Classic"), header(2, "Deluxe Classic", armed=1)
        children = two["AXChildren"]

        def dragged():
            group = self.mac.logic["AXWindows"][1]["AXChildren"][0]
            while group.get("AXDescription") != "Tracks header":
                group = group["AXChildren"][-1]
            group["AXSelectedChildren"] = [two]
            return children

        two["AXChildren"] = dragged
        with self.assertRaisesRegex(Unread, "changed while they were read"):
            self.show(one, two)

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


class Song(unittest.TestCase):
    """The tempo and the regions."""
    def setUp(self):
        self.mac, self.time, self.gone = CardboardMac(), 0.0, False
        self.windows = Windows(self.mac, lambda: self.gone, self.pass_time, lambda: self.time)

    def pass_time(self, seconds):
        self.time += seconds

    def window(self, *inside):
        self.mac.logic["AXWindows"] = [{"AXRole": "AXWindow", "AXModal": False, "AXMain": False}, {**song(), "AXChildren": list(inside)}]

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
            self.assertLessEqual(self.mac.asked.count("AXHelp"), 10)

    def test_regions_that_come_or_go_meanwhile_are_noticed(self):
        one = region("one")
        song = area(("Drums", [one]), ("Bass", []))
        drums, bass = song["AXChildren"][0]["AXChildren"][:2]
        for happens in (lambda: drums["AXChildren"].append(region("two")), lambda: bass.update(AXDescription="Track 2 “Piano”")):
            one["AXHelp"] = lambda: happens() or region("one")["AXHelp"]
            self.window(song)
            self.fails(self.windows.regions, "changed while they were read")

    def test_nothing_is_read_from_another_song_or_behind_a_dialog(self):
        for look in (self.windows.tempo, self.windows.regions):
            with self.assertRaisesRegex(Refused, "seen before"):
                look({**HOME, "title": "Mine - Tracks"})
        self.assertNotIn("AXHelp", self.mac.asked)


if __name__ == "__main__":
    unittest.main()
