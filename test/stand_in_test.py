"""The stand-in person of stand_in.py in a Logic of paper: what it clicks there, and above all what ends it. mac.test.ts runs this; it needs no Mac, and no event leaves it."""
import os, random, sys, tempfile, unittest
from contextlib import contextmanager
from pathlib import Path

sys.dont_write_bytecode = True
from cardboard import CardboardMac, menu, song
import stand_in
from paper_song import AUDIO, INSTRUMENT, OUTPUT, Made, paper
from stand_in import DEVICES, DOWN, DRAGGED, FLAGS, KEY_DOWN, KEY_UP, MOVED, SESSION, UP, Ended, Person
from windows import Unread

NAMES, LEFT, WIDE = ("Keys", "Bass", "Pad", "Take", "Stereo Out"), 310, 60  # its tracks, and bar 1 and the width of a bar on the screen
LETTING_GO = (UP, KEY_UP, FLAGS)
MOMENTS = int(os.environ.get("MOMENTS", 90))  # at so many a real hand comes; 0: at every single one, which takes minutes


def part(role, name=None, frame=None, *inside, **more):
    return {"AXRole": role, "AXDescription": name, "frame": frame, "AXChildren": list(inside), **more}


class Paper(CardboardMac):
    """A Mac with a clock, a mouse and a keyboard, and a Logic that does what one clicks. An event takes two milliseconds to arrive."""
    def __init__(self, place):
        super().__init__()
        self.t, self.asks, self.happens, self.later = 1000.0, 0, {}, []  # `happens`: {after so many questions: what}, `later`: [(when, what)]
        self.table, self.last, self.at = {SESSION: [50] * 32, DEVICES: [40] * 32}, {SESSION: 0.0, DEVICES: 0.0}, (900.0, 700.0)
        self.down, self.keys_down, self.flag, self.log, self.in_drag, self.over, self.through, self.keyboard = {SESSION: False, DEVICES: False}, set(), 0, [], 0, None, True, "com.apple.keylayout.US"
        self.selected, self.playing, self.recording, self.bar, self.grab, self.dragged = 0, False, False, 1, None, 0.0
        self.undos, self.counts_as_devices, self.sticks, self.arrives, self.obeys = ["Undo Move", "Undo Volume"], False, False, True, True
        self.pieces = {1: [self.piece("Keys", 1, 3), self.piece("Keys 2", 6, 8)], 2: [self.piece("Bass", 2, 4)], 3: [self.piece("Pad", 1, 5)], 4: [self.piece("Take", 9, 11, "Audio")], 5: []}
        self.heads = [self.head(i, name) for i, name in enumerate(NAMES, 1)]
        for i, lane in self.pieces.items():
            for one in lane:
                self.put(one, i)
        lit = lambda name, x, on: part("AXCheckBox", name, (x, 40, 30, 24), AXValue=lambda: float(on()))
        self.play, self.record = lit("Play", 700, lambda: self.playing), lit("Record", 740, lambda: self.recording)
        self.stop = part("AXButton", None, (660, 40, 30, 24), does=self.stands)
        self.stop["AXDescription"] = lambda: "Stop   0" if self.playing or self.recording else "Go to Beginning   ↩"
        shows = part("AXGroup", "Playhead Position", (800, 40, 100, 24), *[part("AXSlider", name, (800, 40, 40, 24), AXValue=(lambda: float(self.bar)) if name == "bar" else 1.0) for name in ("bar", "beat")])
        self.tool = part("AXMenuButton", "Left Click Tool, Pointer Tool", (400, 90, 40, 20))
        self.cycle = part("AXLayoutItem", "cycle region", (LEFT, 120, 240, 14))
        self.ruler = part("AXLayoutArea", "Tracks time ruler", (300, 120, 1080, 36), self.cycle)
        self.lanes = [part("AXLayoutArea", f"Track {i} “{name}”", (300, 60 + 100 * i, 1080, 100), *self.pieces[i]) for i, name in enumerate(NAMES, 1)]
        self.window = {**song("logic-mcpl live edit - Tracks", place.as_uri()), "frame": (0, 30, 1400, 800), "AXChildren": [
            part("AXToolbar", "Control Bar", (0, 30, 1400, 50), part("AXGroup", None, None, self.stop, self.play, self.record, shows)),
            part("AXGroup", "Tracks", (0, 80, 1400, 640), self.tool, part("AXScrollArea", None, (300, 120, 1080, 36), self.ruler),
                 part("AXScrollArea", None, (0, 160, 300, 500), part("AXGroup", "Tracks header", (0, 160, 300, 500), *self.heads, AXSelectedChildren=lambda: self.heads[self.selected:self.selected + 1])),
                 part("AXScrollArea", None, (300, 160, 1080, 500), part("AXGroup", "Tracks contents", (300, 160, 1080, 500), *self.lanes)))]}
        self.tie(self.window)
        self.edit = [{"AXTitle": lambda: self.undos[-1] if self.undos else "Can’t Undo", "AXEnabled": lambda: bool(self.undos)}]
        self.logic.update(AXWindows=[self.window], AXMenuBar={"AXChildren": [menu("Edit", *self.edit)]})

    def tie(self, element):
        for one in element.get("AXChildren", []):
            one["AXParent"] = lambda element=element: element
            self.tie(one)

    @staticmethod
    def head(number, name):
        y = 60 + 100 * number
        boxes = [] if name == "Stereo Out" else [part("AXCheckBox", word, (60 + 25 * i, y + 40, 20, 20), AXValue=0.0) for i, word in enumerate(("Mute", "Solo", "Record Enable") + (("Input Monitoring",) if name == "Take" else ()))]
        return part("AXLayoutItem", f"Track {number} “{name}”", (0, y, 300, 100), part("AXRadioButton", "Has Focus", (2, y + 2, 296, 96)), *boxes, part("AXTextField", name, (60, y + 10, 120, 20)),
                    part("AXSlider", "Volume", (60, y + 70, 200, 20)))

    @staticmethod
    def piece(name, first, last, kind="MIDI"):
        return part("AXLayoutItem", name, None, part("AXHandle", "move left border"), first=first, last=last, AXSelected=False, kind=kind)

    @staticmethod
    def put(one, lane):
        """Where it lies on the screen, and what Logic says of it."""
        x, y = LEFT + (one["first"] - 1) * WIDE, 65 + 100 * lane
        one["frame"], one["AXChildren"][0]["frame"] = (x, y, (one["last"] - one["first"]) * WIDE, 90), (x, y + 60, 6, 30)
        one["AXHelp"] = f"Region starts at {one['first']} bar{'s' * (one['first'] > 1)}  and ends at {one['last']} bars , {one['kind']} region. An editable object."

    # The clock, and what happens meanwhile

    def pass_time(self, seconds):
        self.t += max(seconds, 1e-4)
        for one in sorted((one for one in self.later if one[0] <= self.t), key=lambda one: one[0]):
            self.later.remove(one)
            one[1]()

    def asked_again(self):
        self.asks += 1
        self.happens.pop(self.asks, lambda: None)()

    def hand(self, kind=MOVED, tables=(SESSION, DEVICES)):
        """A real one."""
        for table in tables:
            self.table[table][kind] += 1
            self.last[table] = self.t
        self.seen_at = len(self.log)

    # What stand_in.Hand does on a Mac

    @contextmanager
    def asking(self):
        """One inside another leaves what the outer one still needs."""
        if not self.inside:
            with super().asking():
                yield
            return
        kept = set(self.lent)
        try:
            yield
        finally:
            for one in [one for one in self.lent if one not in kept]:
                self.gone[one] = self.lent.pop(one)

    def mouse(self, kind, x, y, flags=0):
        self.post(kind, (x, y), flags, lambda: self.moved(kind, x, y, flags))

    def finger(self, key, down, flags=0):
        self.post(KEY_DOWN if down else KEY_UP, key, flags, lambda: self.typed(key, down, flags))

    def no_flags(self):
        self.post(FLAGS, None, 0, lambda: setattr(self, "flag", 0))

    def post(self, kind, what, flags, does):
        self.log.append((kind, what, flags, self.t))
        def arrives():
            for table in (SESSION, DEVICES) if self.counts_as_devices else (SESSION,):
                self.table[table][kind] += 1
                self.last[table] = self.t
            if self.sticks:
                self.flag = flags
            does()
        if self.arrives:
            self.later.append((self.t + 0.002, arrives))

    def counts(self, table):
        self.asked_again()
        return list(self.table[table])

    def since(self, table):
        return self.t - self.last[table]

    def button_down(self, table):
        return self.down[table]

    def key_down(self, table, key):
        return table == SESSION and key in self.keys_down

    def flags(self, table):
        return self.flag if table == SESSION else 0

    def pointer(self):
        self.asked_again()
        return stand_in.Point(*self.at)

    def active(self):
        self.asked_again()
        return super().active()

    def lets_people_through(self):
        return self.through

    def layout(self):
        return self.keyboard

    def frame(self, element):
        return element.get("frame")

    def get(self, element, attribute):
        self.asked_again()
        self.in_drag += self.down[SESSION]  # Logic may take seconds to answer
        return super().get(element, attribute)

    def hit(self, x, y):
        if self.over and stand_in.inside((x, y), self.over[0], 0):
            return self.over[1:]
        def deepest(one):
            for child in reversed(one.get("AXChildren", [])):
                if (child.get("frame") is None or stand_in.inside((x, y), child["frame"], 0)) and (found := deepest(child)):
                    return found
            return one if one.get("frame") else None
        return 77, deepest(self.window)

    # What Logic does

    def moved(self, kind, x, y, flags):
        self.at, thing = (x, y), self.hit(x, y)[1]
        if kind == DOWN:
            self.down[SESSION], self.pushed = True, thing
            for i, head in enumerate(self.heads):
                if thing is head or thing is head["AXChildren"][0]:
                    self.selected = i
            regions = [one for lane in self.pieces.values() for one in lane]
            if any(thing is one for one in regions):
                for one in regions if not flags & stand_in.SHIFT else []:
                    one["AXSelected"] = False
                thing["AXSelected"], self.grab = True, (thing, x)
            if thing is self.ruler:
                self.bar = int((x - LEFT) // WIDE) + 1
        if kind == DRAGGED and self.grab:
            self.dragged = x - self.grab[1]
        if kind == UP:
            self.down[SESSION] = False
            if self.grab:
                one, bars = self.grab[0], round(self.dragged / WIDE)
                one["first"], one["last"] = one["first"] + bars, one["last"] + bars
                self.put(one, next(i for i, lane in self.pieces.items() if any(one is other for other in lane)))
                self.grab, self.dragged = None, 0.0
            if thing is getattr(self, "pushed", None) and self.obeys:
                if thing is self.play:
                    self.playing = True
                if thing is self.record:
                    self.playing = self.recording = True
                if thing is self.stop:
                    self.stands()

    def stands(self):
        self.playing = self.recording = False

    def typed(self, key, down, flags):
        (self.keys_down.add if down else self.keys_down.discard)(key)
        if down and key == 49:
            self.playing, self.recording = not self.playing, False
        if down and key == 6 and flags == stand_in.COMMAND:
            self.undos.pop()


class Watch:
    """The guard, as the stand-in sees it."""
    def __init__(self):
        self.told, self.living = [], True

    def tell(self, word):
        self.told.append(word)

    def lives(self):
        return self.living


class StandIn(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.place = Path(os.path.realpath(cls.folder.name)) / "logic-mcpl live edit.logicx"
        (cls.place / "Alternatives/000").mkdir(parents=True)

    def setUp(self):
        self.saved()
        self.new()

    def saved(self, output=0, **more):
        band = [Made(name, AUDIO if name == "Take" else INSTRUMENT, 90) for name in NAMES[:4]] + [Made("Stereo Out", OUTPUT, output, **more)]
        (self.place / "Alternatives/000/ProjectData").write_bytes(paper(band=band))

    def new(self):
        self.mac, self.guard, self.said = Paper(self.place), Watch(), []
        self.person = Person(self.mac, self.guard, self.said.append, self.place, lambda: self.mac.t, self.mac.pass_time)

    def run_steps(self, *steps):
        code = stand_in.run(self.person, steps)
        self.mac.pass_time(0.01)  # what was posted last arrives
        self.assertFalse(self.mac.down[SESSION] or self.mac.keys_down or self.mac.flag, "something stays held down")
        self.assertFalse(self.mac.playing or self.mac.recording, "Logic still plays")
        self.assertEqual(self.mac.in_drag, 0, "Logic was asked something with the button down")
        self.assertEqual(code, 1 if "why" in self.said[-1] else 0)
        return self.said[-1].get("why")

    def kinds(self, *which):
        return [one for one in self.mac.log if one[0] in which]

    def ends(self, why, *steps, clicks=None):
        self.assertRegex(self.run_steps(*steps) or "it went through", why)
        if clicks is not None:
            self.assertEqual(len(self.kinds(DOWN, KEY_DOWN)), clicks)

    def done(self, i=-2):
        return {key: value for key, value in self.said[i].items() if key not in ("step", "is")}

    # What it does

    def test_every_step_does_what_a_person_would(self):
        self.assertIsNone(self.run_steps("track 2"))
        self.assertEqual((self.mac.selected, self.done()), (1, {"selected tracks": [2]}))
        self.new()
        self.assertIsNone(self.run_steps("region 1 2", "region 2 1 more"))
        self.assertEqual([one["AXSelected"] for one in self.mac.pieces[1] + self.mac.pieces[2]], [False, True, True])
        self.new()
        self.assertIsNone(self.run_steps("drag 1 2 +1", "drag 2 1 -1"))
        self.assertEqual([(one["first"], one["last"]) for one in self.mac.pieces[1] + self.mac.pieces[2]], [(1, 3), (7, 9), (1, 3)])
        self.assertEqual(self.done(), {"from": 2, "to": 1, "arrived": True})
        self.new()
        self.assertIsNone(self.run_steps("playhead 5"))
        self.assertEqual((self.mac.bar, self.done()), (5, {"playhead": [5, 1]}))
        self.new()
        self.assertIsNone(self.run_steps("play", "wait 3", "play", "stop", "stop", "space", "space"))
        self.assertEqual([line.get("note", "")[:13] for line in self.said if line["is"] == "done"], ["", "", "it played alr", "", "it stood stil", "", ""])
        self.new()
        self.assertIsNone(self.run_steps("record 3", "wait 2", "stop", "undo"))
        self.assertEqual((self.mac.selected, self.done()), (2, {"undid": "Undo Volume", "next": "Undo Move"}))

    def test_check_says_where_it_would_click_and_clicks_nothing(self):
        self.mac.pieces[3][0]["AXHelp"] = "A region"
        self.mac.heads[1]["AXChildren"][1]["frame"] = (0, 260, 300, 100)
        self.mac.tool["AXDescription"] = "Left Click Tool, Eraser Tool"
        self.assertIsNone(self.run_steps("check"))
        told = self.done()
        self.assertEqual([one[0] for one in self.mac.log], [MOVED])  # onto its own place, as at every beginning
        self.assertEqual((told["tracks"][4], told["bar 1 and the width of a bar"]), (["Take", {"mute": 0, "solo": 0, "armed": 0, "monitor": 0}], (LEFT, WIDE)))
        self.assertEqual((told["places"]["region 1 2"], told["places"]["playhead 2"], told["places"]["play"]), ([664, 201], [371, 151], [715, 52]))
        self.assertEqual((told["places"]["track 2"], told["pointer tool"][:3], told["output"], told["undo"]), ("no: The header of track 2 has no free place to click", "no:", "all the way down", "Undo Volume"))
        self.assertNotIn("region 3 1", told["places"])
        self.new()
        self.mac.later.append((self.mac.t + 0.35, self.mac.hand))
        self.ends("Somebody has touched", "check", "wait 1", clicks=0)

    def test_it_says_when_the_button_is_down_and_keeps_still_for_so_long(self):
        self.assertIsNone(self.run_steps("drag 1 2 +1 hold 8"))
        self.assertEqual([line["is"] for line in self.said], ["ready", "begun", "holding", "going on", "done", "ended"])
        times = [one[3] for one in self.kinds(DOWN, DRAGGED, UP)]
        self.assertAlmostEqual(max(b - a for a, b in zip(times, times[1:])), 8, delta=0.1)
        self.assertEqual(len(self.kinds(DOWN)), 1)

    def test_it_clicks_around_and_never_twice_at_once(self):
        self.assertIsNone(self.run_steps("around 30"))
        times = [one[3] for one in self.kinds(DOWN)]
        self.assertGreater(len(times), 8)
        self.assertGreater(min(b - a for a, b in zip(times, times[1:])), 0.5)
        self.assertTrue(all(count > 0 for count in self.done()["clicks"].values()) and len(self.done()["clicks"]) == 3)

    def test_if_something_goes_wrong_while_it_plays_logic_stops(self):
        self.ends("no track 9", "play", "track 9", clicks=1)
        self.new()
        self.ends("no track 9", "record 1", "track 9")
        self.new()
        self.assertIsNone(self.run_steps("play"))  # and also when all is done

    def test_no_shift_and_no_command_stays(self):
        self.mac.sticks = True
        self.assertIsNone(self.run_steps("region 1 2 more", "undo", "track 1"))
        self.assertTrue(self.kinds(FLAGS))

    # A real person always wins

    def test_a_real_hand_ends_it_at_any_moment(self):
        asks, dice = self.moments(), random.Random(5)
        for i in sorted(dice.sample(range(1, asks), MOMENTS or asks - 1)):
            for kind in (MOVED, dice.choice((DOWN, KEY_DOWN, 22, 29))):  # also the wheel, and two fingers
                with self.subTest(moment=i, kind=kind):
                    self.touched_at(i, kind, asks)

    STEPS = "drag 1 2 +1 hold 0.1", "region 2 1 more", "play", "undo", "stop", "playhead 3"

    def moments(self):
        """Between so many questions a hand can come."""
        self.assertIsNone(self.run_steps(*self.STEPS))
        return self.mac.asks

    def touched_at(self, i, kind, asks):
        self.new()
        self.mac.happens[i] = lambda: self.mac.hand(kind)
        why = self.run_steps(*self.STEPS)
        more = [one for one in self.mac.log[self.mac.seen_at:] if one[0] not in LETTING_GO]
        if why is None:  # all was done
            self.assertEqual((more, i > asks - 30), ([], True))
        else:
            self.assertRegex(why, "Somebody has touched")
            self.assertLessEqual(len(more), 1)  # the one that was on its way

    def test_what_a_person_holds_down_stays_theirs(self):
        def grabs():
            self.mac.hand(DOWN)
            self.mac.down = {SESSION: True, DEVICES: True}
        self.mac.later.append((self.mac.t + 2, grabs))
        stand_in.run(self.person, ["wait 9"])
        self.assertEqual((self.said[-1]["why"], self.kinds(UP)), ("Somebody has touched the mouse or the keyboard", []))

    def test_if_it_cant_tell_itself_from_a_person_it_isnt_used(self):
        self.mac.counts_as_devices = True
        self.ends("perhaps it can't tell itself from a person", "track 1", clicks=0)
        self.new()
        self.mac.arrives = False
        self.ends("didn't arrive.*isn't used", "track 1", clicks=0)
        self.new()
        self.mac.through = False
        self.ends("would hold back a real hand", "track 1", clicks=0)
        self.assertEqual(self.mac.log, [])

    # What else ends it

    def test_it_doesnt_begin_unless_everything_is_right(self):
        dialog = lambda: self.mac.logic["AXWindows"].append(part("AXWindow", None, None, part("AXStaticText", None, None, AXValue="Save changes?"), AXSubrole="AXDialog", AXModal=True))
        for why, before in {
            "The screen is locked": lambda: setattr(self.mac, "locked", True),
            "touched this Mac 5 seconds ago": lambda: self.mac.last.update({DEVICES: self.mac.t - 5}),
            "is down": lambda: setattr(self.mac, "hold", True),
            "Logic isn't in front": lambda: (self.mac.logic.update(AXFrontmost=False), self.mac.other.update(AXFrontmost=True)),
            "isn't the one of": lambda: self.mac.window.update(AXTitle="Night Bus - Tracks"),
            "isn't the one of “": lambda: self.mac.window.update(AXDocument="file:///tmp/logic-mcpl%20live%20edit.logicx"),
            "Save changes": dialog,
            "to type into": lambda: self.mac.logic.update(AXFocusedUIElement={"AXRole": "AXTextField"}),
            "More than one Logic": lambda: setattr(self.mac, "pids", [77, 78]),
        }.items():
            with self.subTest(why):
                self.new()
                before()
                self.ends(why, "track 1", clicks=0)
                self.assertEqual(self.mac.log, [])

    def test_whatever_comes_up_in_the_middle_of_a_drag_ends_it_and_lets_go(self):
        for why, what in {
            "Logic isn't in front": lambda: (self.mac.logic.update(AXFrontmost=False), self.mac.other.update(AXFrontmost=True)),
            "The screen is locked": lambda: setattr(self.mac, "locked", True),
            "shares the screen": lambda: self.mac.hand(MOVED, (SESSION,)),
            "where it was left": lambda: setattr(self.mac, "at", (10.0, 10.0)),
            "Its guard is gone": lambda: setattr(self.guard, "living", False),
            "KeyboardInterrupt": lambda: (_ for _ in ()).throw(KeyboardInterrupt()),
        }.items():
            with self.subTest(why):
                self.new()
                was = self.person.say
                self.person.say = lambda line: (was(line), self.mac.later.append((self.mac.t + 1, what)) if line["is"] == "holding" else None)
                self.ends(why, "drag 1 2 +1 hold 8", clicks=1)
                self.assertLess(self.mac.t, 1010)

    def test_its_time_ends(self):
        self.ends("Its time is over", "play", *["wait 100"] * 20)
        self.assertLess(self.mac.t, 1000 + stand_in.LONGEST + 5)

    def test_it_doesnt_click_where_something_else_lies(self):
        notice = {"AXRole": "AXGroup"}
        self.mac.over = (0, 200, 300, 200), 5, notice
        self.ends("Something else lies over Logic", "track 2", clicks=0)
        self.new()
        self.mac.over = (0, 200, 300, 200), 77, notice
        self.ends("Another window of Logic", "track 2", clicks=0)
        self.new()
        self.mac.cycle["frame"] = self.mac.ruler["frame"]
        self.ends("something else: AXLayoutItem cycle region", "playhead 2", clicks=0)
        self.new()
        self.mac.heads[1]["AXChildren"][1]["frame"] = (0, 260, 300, 100)
        self.ends("no free place", "track 2", clicks=0)
        self.new()
        self.mac.tool["AXDescription"] = "Left Click Tool, Eraser Tool"
        self.ends("Pointer tool", "region 1 1", clicks=0)
        self.new()
        self.mac.window["AXTitle"] = lambda: "logic-mcpl live edit - Tracks" if self.mac.at == (900.0, 700.0) else "Night Bus - Tracks"
        self.ends("isn't the one of", "track 2", clicks=0)

    def test_it_never_hits_a_switch_of_a_track(self):
        for number in range(1, 6):
            head = self.mac.heads[number - 1]
            self.person.pid = 77
            _, x, y = self.person.header(number)
            self.assertTrue(stand_in.inside((x, y), head["frame"], 5))
            self.assertFalse([one["AXDescription"] for one in head["AXChildren"][1:] if stand_in.inside((x, y), one["frame"], -3)])

    def test_it_drags_only_where_there_is_room(self):
        self.ends("Another region lies where", "drag 1 1 +4", clicks=0)
        self.new()
        self.ends("before bar 1", "drag 2 1 -2", clicks=0)
        self.new()
        self.ends("isn't in sight", "drag 4 1 +30", clicks=0)
        self.new()
        self.mac.pieces[2][0]["AXHelp"] = self.mac.pieces[2][0]["AXHelp"].replace("2 bars ", "2 bars 3 beats ")
        self.ends("whole bars", "drag 2 1 +1", clicks=0)

    def test_nothing_is_recorded_from_a_microphone(self):
        box = lambda name: next(one for one in self.mac.heads[3]["AXChildren"] if one["AXDescription"] == name)
        self.ends("isn't an instrument", "record 4", clicks=0)
        for name in ("Record Enable", "Input Monitoring"):
            self.new()
            box(name)["AXValue"] = 1.0
            self.ends("Track 4 might record from the microphone", "record 1", clicks=1)  # the one that selects track 1
            self.new()
            self.mac.heads[3]["AXChildren"].remove(box(name))  # hidden in the header
            self.ends("Track 4 might record from the microphone", "record 1", clicks=1)
        self.new()
        self.mac.heads[1]["AXDescription"] = "Track 2 “Something new”"
        self.ends("Track 2 might record", "record 1", clicks=1)
        self.new()
        self.mac.heads[0]["AXDescription"] = "Track 1 “Something new”"
        self.ends("Track 1 might record", "record 1", clicks=1)

    def test_nothing_sounds_unless_the_output_is_all_the_way_down(self):
        for step in ("play", "space", "record 1"):
            with self.subTest(step):
                self.saved(output=20)
                self.new()
                self.ends("Stereo Out isn't all the way down", step, clicks=0)
                self.saved(points=((0, 90),))
                self.new()
                self.ends("Stereo Out isn't all the way down", step, clicks=0)
        (self.place / "Alternatives/000/ProjectData").write_bytes(b"nothing")
        self.new()
        self.ends("The song's file can't be read", "play", clicks=0)

    def test_undo_only_where_the_key_is_known(self):
        self.mac.keyboard = "com.apple.keylayout.German"  # there it is a Y
        self.ends("another key", "undo", clicks=0)
        self.new()
        self.mac.undos = []
        self.ends("nothing to undo", "undo", clicks=0)

    def test_it_says_so_if_logic_doesnt_do_it_or_doesnt_answer(self):
        self.mac.obeys = False
        self.ends("Logic doesn't play", "play", clicks=1)
        self.new()
        self.mac.ruler["AXDescription"] = Unread("Logic did not say what AXDescription is (error -25204)", -25204)
        self.ends("error -25204", "playhead 3", clicks=0)
        for step in ("dance", "track", "drag 1 1 0 hold", "track 1; undo", "wait -1"):
            self.new()
            self.ends("doesn't know the step", step, clicks=0)

    # Its input, and its guard

    def test_it_takes_its_steps_from_its_input_and_looks_out_meanwhile(self):
        out, into = os.pipe()
        os.write(into, b"track 2\n\ntrack")
        self.mac.later.append((1005, lambda: (os.write(into, b" 3\n"), os.close(into))))
        self.assertEqual(stand_in.run(self.person, stand_in.lines(self.person, out)), 0)
        self.assertEqual((self.mac.selected, len(self.kinds(DOWN))), (2, 2))
        self.new()
        self.mac.later.append((1003, self.mac.hand))
        other, _ = os.pipe()
        stand_in.run(self.person, stand_in.lines(self.person, other))
        self.assertRegex(self.said[-1]["why"], "Somebody has touched")

    def watched(self, *words, ends=True, takes=0.3):
        """What the guard does after these words, if the other program is gone then, or only silent."""
        out, into = os.pipe()
        os.write(into, b"".join(word + b"\n" for word in words))
        if ends:
            os.close(into)
        stopped, clock = [], iter(range(0, 10_000))
        stand_in.guard(self.mac, out, stopped.append, lambda: next(clock) * takes)
        self.mac.pass_time(0.01)
        return len(stopped)

    def test_its_guard_lets_go_when_it_is_gone(self):
        self.mac.down[SESSION] = True
        self.assertEqual((self.watched(b"plays", b"down"), self.mac.down[SESSION]), (1, False))
        self.mac.down[SESSION] = True
        self.assertEqual((self.watched(b"down", b"here", ends=False), self.mac.down[SESSION]), (0, False))  # stuck
        self.mac.keys_down.add(49)
        self.assertEqual((self.watched(b"plays", b"stands"), self.mac.keys_down), (0, set()))
        self.mac.log.clear()
        self.assertEqual((self.watched(b"plays", b"down", b"up", b"fine"), self.mac.log), (0, []))

    def test_logic_is_stopped_without_the_mouse(self):
        self.mac.playing = True
        stand_in.stop_logic(self.person.windows)
        self.assertEqual((self.mac.playing, self.mac.log), (False, []))
        self.mac.pressed.clear()
        stand_in.stop_logic(self.person.windows)
        self.assertEqual(self.mac.pressed, [])


if __name__ == "__main__":
    unittest.main()
