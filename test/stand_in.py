"""A stand-in for a person at the Mac: it does in Logic, with the real mouse and the real keyboard, what somebody does who works in a song, while our tools
change that same song. Only for trials, only in the throwaway song SONG, and only when nobody is at the Mac. No tool of ours uses it.

    python3 -I test/stand_in.py check                               clicks nothing: looks whether it could work, and says where it would click
    python3 -I test/stand_in.py "track 2" "drag 2 1 +1 hold 8"      these steps, one after the other
    python3 -I test/stand_in.py -                                   one step per line from its input, until that ends

    track 2 | region 2 1 [more] | drag 2 1 +1 [hold 8] | playhead 5 | play | stop | space | record 2 | undo | around 20 | wait 3 | check

"region 2 1" is the first region from the left on track 2, "more" adds it to the others as Shift does, "hold 8" keeps still for 8 seconds halfway, with the button down.
It says what happens in lines of JSON, "t" is time.time(). Whatever isn't as it should be ends it, and it says why.

A real person always wins. macOS counts the events of the devices by themselves, and those of the whole session. What is posted here counts only in the
session, so any new event of the devices is a real hand; and an event of the session that isn't from here is another program or a shared screen. Both end it,
within a few milliseconds, with no button and no key held down. Only numbers of events are read, never which key it was. That the two are counted apart is looked
at again before each run, with a move of the pointer to where it is already. While the button is down, only macOS is asked and never Logic, which can take seconds
to answer. And if this program itself dies or gets stuck, another one, its guard, lets go of the button.
"""
import ctypes, fcntl, json, math, os, random, re, select, signal, subprocess, sys, time
from collections import Counter
from contextlib import contextmanager
from ctypes import POINTER, byref, c_double, c_int32, c_int64, c_uint32, c_void_p
from pathlib import Path
from urllib.parse import unquote, urlparse

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src" / "mac"))
import playhead, song_reader
from windows import AREA, FOCUS, HEADER, REGION, SWITCHES, Mac, Point, Refused, Unread, Windows

SONG = "logic-mcpl live edit"
PLACE = Path.home() / "Music" / "Logic" / f"{SONG}.logicx"
LONGEST = 20 * 60  # seconds
ALONE = 60  # so many seconds nobody may have touched the Mac before it begins
SESSION, DEVICES = 0, 1  # the tables of macOS: everything in this session, and what comes from the devices themselves
DOWN, UP, MOVED, DRAGGED, KEY_DOWN, KEY_UP, FLAGS = 1, 2, 5, 6, 10, 11, 12
OF_HANDS = (1, 2, 3, 4, 5, 6, 7, 10, 11, 22, 25, 26, 27)  # buttons, moves, keys and the wheel. The others also come from macOS itself
KEYS, SHIFT, COMMAND = {"space": 49, "z": 6}, 0x20000, 0x100000
SAME_KEYS = ("com.apple.keylayout.US", "com.apple.keylayout.ABC", "com.apple.keylayout.British", "com.apple.keylayout.Australian")  # where that key is a Z
STEP, BLINK = 0.012, 0.004  # seconds between two moves of the pointer, and between two looks for a real hand
CONTROLS = ("AXButton", "AXCheckBox", "AXRadioButton", "AXSlider", "AXValueIndicator", "AXPopUpButton", "AXMenuButton", "AXTextField", "AXTextArea", "AXComboBox", "AXHandle",
            "AXSplitter", "AXDisclosureTriangle", "AXScrollBar", "AXLayoutItem")
WHOLE = re.compile(r"(\d+) bars?\s*")
WORDS = {"track": r"(\d+)", "region": r"(\d+) (\d+)( more)?", "drag": r"(\d+) (\d+) ([+-]\d+)(?: hold (\d+(?:\.\d+)?))?", "playhead": r"(\d+)", "play": "", "stop": "", "space": "",
         "check": "", "record": r"(\d+)", "undo": "", "around": r"(\d+)", "wait": r"(\d+(?:\.\d+)?)"}


class Ended(Exception):
    """Why it stops, without a full stop. After this nothing is clicked any more."""


class Hand(Mac):
    """Mac, and what it takes to have a hand: events of the mouse and the keyboard."""
    def __init__(self):
        super().__init__()
        for name, result, *arguments in (
            ("CGEventCreateMouseEvent", c_void_p, c_void_p, c_uint32, Point, c_uint32), ("CGEventPost", None, c_uint32, c_void_p), ("CGEventSetType", None, c_void_p, c_uint32),
            ("CGEventSetIntegerValueField", None, c_void_p, c_uint32, c_int64), ("AXUIElementCreateSystemWide", c_void_p), ("AXUIElementGetPid", c_int32, c_void_p, POINTER(c_int32)),
            ("CGEventSourceSetLocalEventsSuppressionInterval", None, c_void_p, c_double), ("CGEventSourceGetLocalEventsSuppressionInterval", c_double, c_void_p),
            ("CGEventSourceSetLocalEventsFilterDuringSuppressionState", None, c_void_p, c_uint32, c_uint32), ("CGEventSourceGetLocalEventsFilterDuringSuppressionState", c_uint32, c_void_p, c_uint32),
        ):
            function = getattr(self.ax, name)
            function.restype, function.argtypes = result, arguments
        # After an event of a program macOS holds back real ones for a quarter of a second, and all through a drag [read from it]. Then no person could win.
        self.source = self.ax.CGEventSourceCreate(SESSION)
        self.ax.CGEventSourceSetLocalEventsSuppressionInterval(self.source, 0.0)
        for when in (0, 1):  # after an event, during a drag
            self.ax.CGEventSourceSetLocalEventsFilterDuringSuppressionState(self.source, 7, when)  # 7: mouse, keys and what the system sends
        self.everywhere = self.ax.AXUIElementCreateSystemWide()
        self.ax.AXUIElementSetMessagingTimeout(self.everywhere, 3.0)

    @contextmanager
    def asking(self):
        """As in Mac, but one inside another leaves what the outer one still needs."""
        kept = len(self.ours)
        try:
            yield
        finally:
            while len(self.ours) > kept:
                self.cf.CFRelease(self.ours.pop())

    def lets_people_through(self):
        return bool(self.source) and self.ax.CGEventSourceGetLocalEventsSuppressionInterval(self.source) == 0 \
            and all(self.ax.CGEventSourceGetLocalEventsFilterDuringSuppressionState(self.source, when) == 7 for when in (0, 1))

    def mouse(self, kind, x, y, flags=0):
        event = self.ax.CGEventCreateMouseEvent(self.source, kind, Point(x, y), 0)
        self.ax.CGEventSetIntegerValueField(event, 1, 0 if kind == MOVED else 1)  # it is always a single click, however fast the next one comes
        self.post(event, flags)

    def finger(self, key, down, flags=0):
        self.post(self.ax.CGEventCreateKeyboardEvent(self.source, key, down), flags)

    def no_flags(self):
        """Says that Shift, Command and the like are up."""
        event = self.ax.CGEventCreate(self.source)
        self.ax.CGEventSetType(event, FLAGS)
        self.post(event, 0)

    def post(self, event, flags):
        self.ax.CGEventSetFlags(event, flags)
        self.ax.CGEventPost(1, event)  # into the session, behind the devices
        self.cf.CFRelease(event)

    def counts(self, table):
        """How many events of each kind there were since the Mac started."""
        return [self.ax.CGEventSourceCounterForEventType(table, kind) for kind in range(32)]

    def since(self, table):
        """Seconds since any event."""
        return self.ax.CGEventSourceSecondsSinceLastEventType(table, 0xFFFFFFFF)

    def button_down(self, table):
        return self.ax.CGEventSourceButtonState(table, 0)

    def key_down(self, table, key):
        return self.ax.CGEventSourceKeyState(table, key)

    def flags(self, table):
        return self.ax.CGEventSourceFlagsState(table) & 0x1E0000  # Shift, Control, Option, Command

    def frame(self, element):
        """x, y, width and height on the screen, or None."""
        found = []
        for attribute, kind in (("AXPosition", 1), ("AXSize", 2)):
            pair, value = (c_double * 2)(), self.get(element, attribute)
            if not value or not self.ax.AXValueGetValue(value, kind, byref(pair)):
                return None
            found += pair
        return tuple(found)

    def hit(self, x, y):
        """Whose thing takes a click there, whatever program it is, and the thing."""
        out, pid = c_void_p(), c_int32()
        if self.ax.AXUIElementCopyElementAtPosition(self.everywhere, x, y, byref(out)) or not out.value:
            return None, None
        thing = self.own(out.value)
        return (None if self.ax.AXUIElementGetPid(thing, byref(pid)) else pid.value), thing

    def layout(self):
        carbon = ctypes.CDLL("/System/Library/Frameworks/Carbon.framework/Carbon")
        carbon.TISCopyCurrentKeyboardLayoutInputSource.restype = carbon.TISGetInputSourceProperty.restype = c_void_p
        carbon.TISGetInputSourceProperty.argtypes = c_void_p, c_void_p
        return self.value(carbon.TISGetInputSourceProperty(self.own(carbon.TISCopyCurrentKeyboardLayoutInputSource()), c_void_p.in_dll(carbon, "kTISPropertyInputSourceID")))


def let_go(mac, sleep=time.sleep, doubt=False):
    """No button and no key stays down that only an artificial event holds. What a person holds is theirs. `doubt`: something was pressed that macOS may not show yet."""
    ours = doubt
    for _ in range(30 if doubt else 1):
        with mac.asking():
            button = mac.button_down(SESSION) and (ours or not mac.button_down(DEVICES))
            keys = [key for key in KEYS.values() if mac.key_down(SESSION, key) and not mac.key_down(DEVICES, key)]
            flags = mac.flags(SESSION) & ~mac.flags(DEVICES)
            if button:
                at = mac.pointer()
                mac.mouse(UP, at.x, at.y)
                ours = False
            for key in keys:
                mac.finger(key, False)
            if flags:
                mac.no_flags()
        if doubt or button or keys or flags:
            sleep(0.01)


class Person:
    """`say`: gets each line as a dict. `guard`: tell(word) and lives()."""
    def __init__(self, mac, guard, say, place=PLACE, now=time.monotonic, sleep=time.sleep):
        self.mac, self.guard, self.say, self.song, self.now, self.sleep = mac, guard, say, place, now, sleep
        self.windows = Windows(mac, sleep=self.pause, now=now)  # it, too, waits only as long as no real hand moves
        self.posted, self.at, self.began, self.button, self.stopper = Counter(), None, None, False, None
        self.beat = -math.inf

    # A real person always wins

    def look_out(self):
        """Before every event, and every few milliseconds in between. It asks macOS alone, in less than half a millisecond [measured one by one]."""
        with self.mac.asking():
            self.must_be_alone(self.mac, self.now())

    def must_be_alone(self, mac, now):
        if now > self.began + LONGEST:
            raise Ended("Its time is over")
        session = mac.counts(SESSION)  # before the devices, so that a hand that comes between the two is taken for one
        if mac.counts(DEVICES) != self.devices or mac.since(DEVICES) < now - self.began - 0.02:
            raise Ended("Somebody has touched the mouse or the keyboard")
        if any(session[kind] - self.session[kind] > self.posted[kind] for kind in OF_HANDS):
            raise Ended("Another program, or somebody who shares the screen, moves the mouse or presses keys")
        if self.at and math.dist(self.at, self.pointer()) > 1.5:
            raise Ended("The pointer isn't where it was left")
        if mac.active() != self.pid:
            raise Ended("Logic isn't in front")
        if mac.screen_locked():
            raise Ended("The screen is locked")
        if not self.guard.lives():
            raise Ended("Its guard is gone")
        if now - self.beat > 0.5:
            self.beat = now
            self.guard.tell("here")

    def pointer(self):
        at = self.mac.pointer()
        return at.x, at.y

    def pause(self, seconds):
        end = self.now() + seconds
        self.look_out()
        while (rest := end - self.now()) > 0:
            self.sleep(min(rest, BLINK))
            self.look_out()

    def move(self, kind, x, y, flags=0):
        """One event of the mouse, and it has to arrive."""
        self.look_out()
        self.posted[kind] += 1
        self.at = None  # until it is there
        self.mac.mouse(kind, x, y, flags)
        end = self.now() + 0.5
        while self.mac.counts(SESSION)[kind] - self.session[kind] < self.posted[kind] or math.dist(self.pointer(), (x, y)) > 1.5:
            self.look_out()
            if self.now() > end:
                raise Ended("An event of its own didn't arrive")
            self.sleep(0.001)
        self.at = x, y
        self.look_out()

    # What has to be so before a click

    def begin(self):
        """Raises Ended if it can't be used now. Nothing is clicked."""
        mac = self.mac
        if not mac.allowed() or not mac.may_press_keys():
            raise Ended("macOS doesn't allow it to use the mouse and the keyboard")
        if not mac.lets_people_through():
            raise Ended("macOS would hold back a real hand while it works, so it isn't used")
        with mac.asking():
            if mac.screen_locked():
                raise Ended("The screen is locked")
            if mac.held() or mac.flags(SESSION):
                raise Ended("A button of the mouse or a key is down")
            self.devices, self.session, self.began = mac.counts(DEVICES), mac.counts(SESSION), self.now()
            if (ago := mac.since(DEVICES)) < ALONE:  # after the counting, so that no hand falls between the two
                raise Ended(f"Somebody has touched this Mac {ago:.0f} seconds ago. It begins when nobody has for {ALONE} seconds")
            try:
                self.pid = self.windows.logic()
                self.look_out()
                self.in_front()
                try:
                    self.move(MOVED, *self.pointer())
                    self.pause(0.3)
                except Ended as why:
                    raise Ended(f"{why}. That happened while it moved the pointer onto its own place, so perhaps it can't tell itself from a person, and it isn't used") from None
            except (Unread, Refused) as why:
                raise Ended(str(why)) from None

    def in_front(self):
        """The song's own window, and nothing that asks or is being typed into."""
        front = self.windows.look(self.pid)
        if front.get("typing") is not False:
            raise Ended("Something in Logic has the keyboard to type into, or that can't be read")
        if front.get("dialog", "?") is not None:
            raise Ended(f"Logic shows a dialog: {front['dialog']}" if "dialog" in front else "Logic's windows can't be read")
        if front.get("background") or front.get("plugIn"):
            raise Ended("The window in front isn't the song's")
        if front.get("title") not in (f"{SONG} - Tracks", f"{SONG}.logicx - Tracks") or (front.get("project") or "").rstrip("/") != str(self.song):
            raise Ended(f"The window in front isn't the one of “{SONG}”")

    def certain(self, find, there=True):
        """Where to click for this thing. `find` gives it and the point, and is asked anew each time. `there`: whether the pointer is there already, so that
        nothing else may lie over it. Before that a help tag may, of the place that the pointer leaves."""
        self.look_out()
        self.in_front()
        thing, x, y = find()
        main = self.windows.main(self.mac.app(self.pid))
        if not inside((x, y), self.mac.frame(main)):
            raise Ended("That place isn't in the song's window")
        if there:
            self.nothing_over(thing, x, y, main)
        self.look_out()
        return x, y

    def nothing_over(self, thing, x, y, main):
        get, (pid, first) = self.mac.get, self.mac.hit(x, y)
        if pid != self.pid:
            raise Ended("Something else lies over Logic at that place")
        part = first
        for _ in range(40):
            if part is None or self.mac.same(part, main):
                break
            part = get(part, "AXParent")
        if part is None or not self.mac.same(part, main):
            raise Ended("Another window of Logic lies over that place")
        role, name = get(first, "AXRole"), get(first, "AXDescription") or get(first, "AXTitle") or ""
        if not self.mac.same(first, thing) and (role is None or role in CONTROLS) and name != FOCUS:
            raise Ended(f"At that place lies something else: {role} {name}".strip())

    def go_to(self, find):
        """Moves the pointer there as a hand does, and looks again."""
        with self.mac.asking():
            x, y = self.certain(find, there=False)
            a, b = self.pointer()
            steps = max(2, min(40, round(math.dist((a, b), (x, y)) / 25)))
            for i in range(1, steps + 1):
                f = (1 - math.cos(math.pi * i / steps)) / 2
                self.move(MOVED, a + (x - a) * f, b + (y - b) * f)
                self.pause(STEP)
            if math.dist(self.certain(find), (x, y)) > 1.5:
                raise Ended("What it wanted to click has moved")
        return x, y

    def click(self, find, flags=0):
        x, y = self.go_to(find)
        self.press(x, y, flags)
        self.pause(0.06)
        self.release(x, y, flags)
        let_go(self.mac, self.sleep)  # a Shift that would stay
        self.pause(0.5)  # also so that two clicks at one place are never a double click

    def press(self, x, y, flags=0):
        self.look_out()
        self.guard.tell("down")
        self.button = True
        self.move(DOWN, x, y, flags)

    def release(self, x, y, flags=0):
        self.move(UP, x, y, flags)
        self.button = False
        self.guard.tell("up")

    def key(self, name, flags=0):
        with self.mac.asking():
            self.look_out()
            self.in_front()
            self.look_out()
            self.guard.tell("down")
            self.button = True
            for kind, down in ((KEY_DOWN, True), (KEY_UP, False)):
                self.look_out()
                self.posted[kind] += 1
                self.mac.finger(KEYS[name], down, flags)
                self.pause(0.03)
            let_go(self.mac, self.sleep)  # a Command that would stay
            self.button = False
            self.guard.tell("up")

    # What there is in the window

    def within(self, element, *boxes):
        """The part of the element that can be seen: inside the boxes, and inside each scroll area around it."""
        x, y, w, h = self.mac.frame(element) or (0, 0, 0, 0)
        for box in boxes:
            x, y, w, h = common((x, y, w, h), box)
        around = element
        for _ in range(40):
            around = self.mac.get(around, "AXParent")
            role = around and self.mac.get(around, "AXRole")
            if not role or role == "AXWindow":
                break
            if role == "AXScrollArea":
                x, y, w, h = common((x, y, w, h), self.mac.frame(around) or (0, 0, 0, 0))
        return x, y, w, h

    def headers(self):
        """{number: (its header, its name, {switch: on})}"""
        found = {}
        for (number, name), headers in self.windows.headers(self.pid).items():
            if number in found or len(headers) != 1:
                raise Ended(f"Logic shows two tracks {number}")
            boxes = [part for part in self.mac.get(headers[0], "AXChildren") or [] if self.mac.get(part, "AXRole") == "AXCheckBox"]
            found[number] = headers[0], name, {SWITCHES.get(self.mac.get(box, "AXDescription")): self.mac.get(box, "AXValue") for box in boxes}
        return found

    def selected(self):
        return [one["number"] for one in self.windows.choices(self.pid)]

    def header(self, number):
        """A place in the header where nothing but the track itself is."""
        if number not in (headers := self.headers()):
            raise Ended(f"Logic shows no track {number}")
        header, get = headers[number][0], self.mac.get
        x, y, w, h = self.within(header)
        parts = [part for part in get(header, "AXChildren") or [] if get(part, "AXDescription") != FOCUS and get(part, "AXTitle") != FOCUS]
        taken = [frame for part in parts if (frame := self.mac.frame(part))]
        room, a, b = max(((min([away((a, b), frame) for frame in taken] + [20]), a, b) for a in range(math.ceil(x) + 6, int(x + w) - 5, 4) for b in range(math.ceil(y) + 6, int(y + h) - 5, 4)), default=(0, 0, 0))
        if room < 4:
            raise Ended(f"The header of track {number} has no free place to click")
        return header, a, b

    def lane(self, number):
        """The regions of a track from the left: [{"thing", "name", "frame", "from": bar, "to": bar}], a bar is None if it isn't a whole one."""
        get, out = self.mac.get, []
        area = self.windows.group(self.mac.app(self.pid), AREA, "no tracks area")
        lanes = [lane for lane in get(area, "AXChildren") or [] if (says := HEADER.fullmatch(self.windows.row(lane) or "")) and int(says[1]) == number]
        if len(lanes) != 1:
            raise Ended(f"The tracks area has no row for track {number}")
        for item in get(lanes[0], "AXChildren") or []:
            if get(item, "AXRole") == "AXLayoutItem" and (says := REGION.match(get(item, "AXHelp") or "")) and (frame := self.mac.frame(item)):
                first, last = (int(whole[1]) if (whole := WHOLE.fullmatch(one)) else None for one in says.groups())
                out.append({"thing": item, "name": get(item, "AXDescription"), "frame": frame, "from": first, "to": last})
        return sorted(out, key=lambda one: one["frame"][0])

    def scale(self):
        """Where bar 1 lies on the screen, and how wide a bar is: from the edges of the regions, of which Logic says both."""
        edges = [(bar, x) for number in self.headers() for one in self.lane(number) for bar, x in ((one["from"], one["frame"][0]), (one["to"], one["frame"][0] + one["frame"][2])) if bar]
        (a, x), (b, y) = min(edges, default=(0, 0)), max(edges, default=(0, 0))
        if b <= a or y - x < 4 * (b - a):
            raise Ended("Logic doesn't show how wide a bar is")
        wide = (y - x) / (b - a)
        if any(abs(x + (bar - a) * wide - at) > 3 for bar, at in edges):
            raise Ended("The bars aren't equally wide")
        return x - (a - 1) * wide, wide

    def region(self, number, which):
        """The middle of the region, a little above it: the edges and the lower half do other things."""
        lane = self.lane(number)
        if not 1 <= which <= len(lane):
            raise Ended(f"Track {number} has {len(lane)} regions")
        x, y, w, h = self.within(lane[which - 1]["thing"])
        if w < 40 or h < 16:
            raise Ended("That region is too small on the screen to be clicked safely")
        return lane[which - 1]["thing"], x + 0.45 * w, y + 0.4 * h

    def on_the_ruler(self, bar):
        left, wide = self.scale()
        rulers = [part for part in self.below(self.windows.main(self.mac.app(self.pid))) if self.mac.get(part, "AXDescription") == "Tracks time ruler"]
        if len(rulers) != 1:
            raise Ended("Logic shows no ruler over the tracks")
        x, y, w, h = self.within(rulers[0])
        at = left + (bar - 1) * wide + 1
        if not x < at < x + w or h < 12:
            raise Ended(f"Bar {bar} isn't in sight")
        return rulers[0], at, y + h - 5  # in its lower part a click puts the playhead, in the upper one it is about the cycle [manual]

    def next_undo(self):
        """What the Edit menu would undo, and whether it can."""
        get = self.mac.get
        edit = next((one for one in get(get(self.mac.app(self.pid), "AXMenuBar"), "AXChildren") or [] if get(one, "AXTitle") == "Edit"), None)
        items = [item for menu in get(edit, "AXChildren") or [] for item in get(menu, "AXChildren") or []] if edit else []
        return next(((title, bool(get(item, "AXEnabled"))) for item in items if (title := get(item, "AXTitle") or "").startswith(("Undo", "Can’t Undo", "Can't Undo"))), ("", False))

    def in_bar(self, role, name):
        """A button of the control bar. What Stop is called has a key behind it."""
        get = self.mac.get
        for one in self.windows.bar(self.mac.app(self.pid)):
            says = [str(get(one, word) or "") for word in ("AXDescription", "AXTitle")] if get(one, "AXRole") == role else []
            if any(it == name or (role == "AXButton" and it.startswith(name + " ")) for it in says) and (frame := self.mac.frame(one)) and min(frame[2:]) > 4:
                return one, frame[0] + frame[2] / 2, frame[1] + frame[3] / 2
        raise Ended(f"Logic's control bar has no button {name}")

    def shows(self, name):
        """Whether the button is lit: Play, Record."""
        value = self.mac.get(self.in_bar("AXCheckBox", name)[0], "AXValue")
        if value not in (0, 1):
            raise Ended(f"Logic doesn't say whether {name} is on")
        return value == 1

    def until(self, seconds, so):
        end = self.now() + seconds
        while not (is_so := so()) and self.now() < end:
            self.pause(0.05)
        return is_so

    # The steps

    def do(self, line):
        word, _, rest = line.strip().partition(" ")
        fits = re.fullmatch(WORDS[word], rest) if word in WORDS else None
        if not fits:
            raise Ended(f"It doesn't know the step {line!r}")
        self.say({"step": line, "is": "begun"})
        try:
            told = getattr(self, "do_" + word)(*fits.groups()) or {}
        except (Unread, Refused) as why:
            raise Ended(str(why)) from None
        self.say({"step": line, "is": "done", **told})

    def do_check(self):
        """Where it would click for each thing, and what lies there, or why it wouldn't. It clicks nothing."""
        def place(find):
            thing, x, y = find()
            self.nothing_over(thing, x, y, self.windows.main(self.mac.app(self.pid)))
            return [round(x), round(y)]
        def said(find):
            try:
                self.look_out()
                return find()
            except (Unread, Refused) as why:
                return f"no: {why}"
            except Ended as why:
                self.look_out()  # if that was a real hand, it ends here
                return f"no: {why}"
        with self.mac.asking():
            headers = said(self.headers)
            numbers = list(headers) if isinstance(headers, dict) else []
            lanes = {number: said(lambda: self.lane(number)) for number in numbers}
            regions = {f"region {number} {i}": said(lambda: place(lambda: self.region(number, i))) for number, lane in lanes.items() if isinstance(lane, list) for i in range(1, len(lane) + 1)}
            return {"tracks": {number: [headers[number][1], headers[number][2]] for number in numbers} or headers, "bar 1 and the width of a bar": said(self.scale),
                    "places": {**{f"track {number}": said(lambda: place(lambda: self.header(number))) for number in numbers}, **regions,
                               "playhead 2": said(lambda: place(lambda: self.on_the_ruler(2))), "play": said(lambda: place(lambda: self.in_bar("AXCheckBox", "Play"))),
                               "record": said(lambda: place(lambda: self.in_bar("AXCheckBox", "Record")))},
                    "pointer tool": said(lambda: self.with_the_pointer() or "yes"), "output": said(lambda: self.silent() or "all the way down"), "undo": said(lambda: self.next_undo()[0])}

    def do_wait(self, seconds):
        self.pause(float(seconds))

    def do_track(self, number):
        self.click(lambda: self.header(int(number)))
        with self.mac.asking():
            self.until(1, lambda: self.selected() == [int(number)])
            return {"selected tracks": self.selected()}

    def with_the_pointer(self):
        """Another tool would cut or delete what it clicks."""
        with self.mac.asking():
            tools = [name for part in self.below(self.windows.main(self.mac.app(self.pid))) if self.mac.get(part, "AXRole") == "AXMenuButton"
                     and (name := self.mac.get(part, "AXDescription") or self.mac.get(part, "AXTitle") or "").startswith("Left Click Tool")]
            if tools != ["Left Click Tool, Pointer Tool"]:
                raise Ended("The mouse doesn't have the Pointer tool above the tracks, or Logic doesn't say so")

    def do_region(self, number, which, more):
        self.with_the_pointer()
        self.click(lambda: self.region(int(number), int(which)), SHIFT if more else 0)
        with self.mac.asking():
            chosen = lambda: self.mac.get(self.lane(int(number))[int(which) - 1]["thing"], "AXSelected")
            self.until(1, chosen)
            return {"selected": chosen()}

    def do_playhead(self, bar):
        self.click(lambda: self.on_the_ruler(int(bar)))
        with self.mac.asking():
            return {"playhead": [playhead.number(self.mac, slider) for slider in playhead.numbers(self.windows, self.pid).values()]}

    def below(self, window):
        """What is in the window, level by level, without what lies in headers, regions and lists."""
        level, left = [window], 3000
        while level and left > 0:
            left -= len(level)
            yield from level
            level = [part for one in level if self.mac.get(one, "AXRole") not in ("AXLayoutItem", "AXTable", "AXOutline", "AXBrowser", "AXToolbar") for part in self.mac.get(one, "AXChildren") or []]

    def do_play(self):
        return self.start(lambda: self.click(lambda: self.in_bar("AXCheckBox", "Play")))

    def do_stop(self):
        return self.halt(lambda: self.click(lambda: self.in_bar("AXButton", "Stop")))

    def do_space(self):
        with self.mac.asking():
            plays = self.shows("Play")
        return (self.halt if plays else self.start)(lambda: self.key("space"))

    def start(self, press):
        with self.mac.asking():
            if self.shows("Play"):
                return {"note": "it played already, so nothing was pressed"}
            self.silent()
        self.may_play()
        press()
        with self.mac.asking():
            if not self.until(2, lambda: self.shows("Play")):
                raise Ended("Logic doesn't play")

    def may_play(self):
        """From now on whatever ends this also stops Logic."""
        self.stopper = True
        self.guard.tell("plays")

    def halt(self, press):
        with self.mac.asking():
            if not self.shows("Play") and not self.shows("Record"):
                return {"note": "it stood still already, so nothing was pressed"}
        press()
        with self.mac.asking():
            if not self.until(2, lambda: not self.shows("Play") and not self.shows("Record")):
                raise Ended("Logic doesn't stop")
        self.stopper = None
        self.guard.tell("stands")

    def saved(self):
        """The song as it was saved, from its file."""
        try:
            return song_reader.Reading((self.song / "Alternatives" / "000" / "ProjectData").read_bytes())
        except (OSError, song_reader.Unread) as why:
            raise Ended(f"The song's file can't be read: {why}") from None

    def silent(self):
        """Nobody should hear any of it: the output is all the way down in the song's file. That nothing has turned it up since, the file doesn't say."""
        reading = self.saved()
        outputs = [one for channel in reading.channels if (one := reading.channel(channel, {})).get("name") == "Stereo Out" and one.get("kind") == "output"]
        moves = [line for track in reading.song()["tracks"] if track.get("kind") == "output" for line in track.get("lines", []) if line["of"] == "volume"]
        if len(outputs) != 1 or outputs[0]["faderDb"] is not None or moves:
            raise Ended("Stereo Out isn't all the way down in the song's file, so nothing is played")

    def do_record(self, number):
        """Only on an instrument, and only if no track of recordings could take part: nothing is ever recorded from a microphone."""
        number = int(number)
        with self.mac.asking():
            self.silent()
            saved = {track["track"]: track for track in self.saved().song()["tracks"]}
            if saved.get(number, {}).get("kind") != "instrument":
                raise Ended(f"Track {number} isn't an instrument in the song's file, so nothing is recorded")
            if self.shows("Play") or self.shows("Record"):
                raise Ended("Logic plays already")
        self.do_track(number)
        def no_microphone():
            headers = self.headers()
            for one, (_, name, switches) in headers.items():
                track = saved.get(one, {})
                kind = track.get("kind") if track.get("name") == name else "audio"  # what the file doesn't know could be one
                off = [switches.get(switch) == 0 for switch in ("armed", "monitor")] if kind in ("audio", "input", None) else [switches.get(switch) != 1 for switch in ("armed", "monitor")]
                if kind != "instrument" and not all(off):
                    raise Ended(f"Track {one} might record from the microphone, or its header doesn't say so, so nothing is recorded")
            if number not in headers or headers[number][1] != saved[number].get("name") or self.selected() != [number]:
                raise Ended(f"Track {number} isn't the one that is selected, so nothing is recorded")
        def find():
            no_microphone()
            return self.in_bar("AXCheckBox", "Record")
        self.may_play()
        self.click(find)
        with self.mac.asking():
            no_microphone()
            if not self.until(3, lambda: self.shows("Record")):
                raise Ended("Logic doesn't record")

    def do_undo(self):
        """What the Edit menu says before and after tells whose change it was."""
        if (layout := self.mac.layout()) not in SAME_KEYS:
            raise Ended(f"On the keyboard {layout} Command-Z may be another key")
        with self.mac.asking():
            title, can = self.next_undo()
        if not can:
            raise Ended("Logic's Edit menu has nothing to undo")
        self.key("z", COMMAND)
        self.pause(0.7)
        with self.mac.asking():
            return {"undid": title, "next": self.next_undo()[0]}

    def do_around(self, seconds):
        """Clicks tracks, regions and the ruler as somebody does who looks for something. The same clicks each time."""
        end, dice, clicks = self.now() + int(seconds), random.Random(1), Counter()
        with self.mac.asking():
            numbers = list(self.headers())
            pieces = [(number, i) for number in numbers for i, one in enumerate(self.lane(number), 1) if one["frame"][2] >= 40]
            last = max((one["to"] or 1 for number in numbers for one in self.lane(number)), default=1)
        while self.now() < end:
            what = dice.choice(["track", "region", "region", "playhead"] if pieces else ["track"])
            if what == "track":
                self.do_track(dice.choice(numbers))
            elif what == "region":
                self.do_region(*dice.choice(pieces), None)
            else:
                self.do_playhead(dice.randint(1, max(1, last - 1)))
            clicks[what] += 1
            self.pause(dice.uniform(0.2, 1.0))
        return {"clicks": dict(clicks)}

    def do_drag(self, number, which, bars, hold):
        number, which, bars = int(number), int(which), int(bars)
        self.with_the_pointer()
        with self.mac.asking():
            lane = self.lane(number)
            if not 1 <= which <= len(lane) or not bars:
                raise Ended(f"Track {number} has {len(lane)} regions, and none is dragged by {bars} bars")
            one, others = lane[which - 1], [other for i, other in enumerate(lane, 1) if i != which]
            if not one["from"] or not one["to"] or one["from"] + bars < 1:
                raise Ended("That region doesn't begin and end on whole bars, or it would go to before bar 1")
            if any(not other["from"] or not other["to"] or (other["from"] < one["to"] + bars and other["to"] > one["from"] + bars) for other in others):
                raise Ended("Another region lies where that one would go")
            far = bars * self.scale()[1]
            area = self.within(self.windows.group(self.mac.app(self.pid), AREA, "no tracks area"))
        x, y = self.go_to(lambda: self.region(number, which))
        if not area[0] + 20 < x + far < area[0] + area[2] - 20:
            raise Ended("The place where that region would go isn't in sight")
        steps = max(24, round(abs(far) / 4))
        self.press(x, y)
        self.pause(0.15)
        for i in range(1, steps + 1):
            self.move(DRAGGED, x + far * (1 - math.cos(math.pi * i / steps)) / 2, y)
            self.pause(STEP)
            if i == steps // 2 and hold:
                self.say({"step": "drag", "is": "holding", "until": time.time() + float(hold)})
                self.pause(float(hold))
                self.say({"step": "drag", "is": "going on"})
        self.pause(0.25)
        self.release(x + far, y)
        self.pause(0.5)
        with self.mac.asking():
            self.in_front()
            there = [other["from"] for other in self.lane(number) if other["name"] == one["name"]]
            return {"from": one["from"], "to": one["from"] + bars, "arrived": one["from"] + bars in there}

    def end(self):
        """Everything let go, and Logic stopped if it was started from here. Without a click or a key: a person may be at work already, perhaps in another program."""
        let_go(self.mac, self.sleep, doubt=self.button)
        self.button = False
        if self.stopper:
            stop_logic(self.windows)
            self.stopper = None
        self.guard.tell("fine")


def stop_logic(windows):
    """Presses Stop in the control bar through Accessibility, once, if Logic plays. Whatever is in front stays there."""
    get = windows.mac.get
    try:
        with windows.mac.asking():
            parts = [(one, get(one, "AXRole"), str(get(one, "AXDescription") or get(one, "AXTitle") or "")) for one in windows.bar(windows.mac.app(windows.logic()))]
            stop = [one for one, role, name in parts if role == "AXButton" and name.startswith("Stop")]
            if stop and any(role == "AXCheckBox" and name in ("Play", "Record") and get(one, "AXValue") == 1 for one, role, name in parts):
                windows.mac.press(stop[0])
    except (Unread, Refused):
        pass


def common(a, b):
    x, y = max(a[0], b[0]), max(a[1], b[1])
    return x, y, max(0, min(a[0] + a[2], b[0] + b[2]) - x), max(0, min(a[1] + a[3], b[1] + b[3]) - y)


def inside(point, box, edge=2):
    return box is not None and box[0] + edge < point[0] < box[0] + box[2] - edge and box[1] + edge < point[1] < box[1] + box[3] - edge


def away(point, box):
    return math.hypot(max(box[0] - point[0], 0, point[0] - box[0] - box[2]), max(box[1] - point[1], 0, point[1] - box[1] - box[3]))


class Guard:
    """The other end of guard()."""
    def __init__(self):
        self.it = subprocess.Popen([sys.executable, "-I", os.path.abspath(__file__), "guard"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
        if not select.select([self.it.stdout], [], [], 10)[0] or self.it.stdout.readline() != b"ready\n":
            raise Ended("Its guard didn't start")

    def tell(self, word):
        try:
            self.it.stdin.write(word.encode() + b"\n")
            self.it.stdin.flush()
        except OSError:
            pass  # lives() says so

    def lives(self):
        return self.it.poll() is None


def guard(mac, source, stop=stop_logic, now=time.monotonic):
    """A program of its own, so that it is still there if the other one dies, however that happens. It listens to it, and once the other is gone, silent for too long or
    over its time, it lets go of everything. Then it ends, and without it the other one does nothing more."""
    end, heard, down, plays, rest = now() + LONGEST + 5, now(), False, False, b""
    while now() < end and now() - heard < (2 if down else 30):  # with the button down nothing takes long there
        if not select.select([source], [], [], 0.2)[0]:
            continue
        said = os.read(source, 4096)
        if not said:
            break
        heard, (*words, rest) = now(), (rest + said).split(b"\n")
        for word in words:
            if word == b"fine":
                return
            down = {b"down": True, b"up": False}.get(word, down)
            plays = {b"plays": True, b"stands": False}.get(word, plays)
    let_go(mac, doubt=down)
    if plays:
        stop(Windows(mac))


def lines(person, source):
    """Its input, line by line. While it waits for one, it looks out for a real hand."""
    rest = b""
    while True:
        while b"\n" not in rest:
            if select.select([source], [], [], 0)[0]:
                said = os.read(source, 4096)
                if not said:
                    return
                rest += said
            else:
                person.pause(0.02)
        line, _, rest = rest.partition(b"\n")
        if line.strip():
            yield line.decode("utf-8", "replace")


def run(person, steps):
    """0 if all of it was done. Whatever happens, at the end nothing is held down."""
    why = None
    try:
        person.begin()
        person.say({"is": "ready"})
        for step in steps:
            person.do(step)
    except Ended as reason:
        why = str(reason)
    except BaseException as error:  # also Ctrl-C and a signal
        why = f"{type(error).__name__}: {error}"
    finally:
        person.end()
        person.say({"is": "ended", **({"why": why} if why else {})})
    return 1 if why else 0


def main(arguments):
    if arguments == ["guard"]:
        for name in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
            signal.signal(name, signal.SIG_IGN)
        mac = Hand()
        print("ready", flush=True)
        return guard(mac, 0)
    if not arguments:
        sys.exit(__doc__)
    told = (signal.SIGINT, signal.SIGHUP, signal.SIGTERM)
    def stopped(number, _):
        for name in told:
            signal.signal(name, signal.SIG_IGN)  # a second one would come into the middle of letting go
        raise Ended(f"It was told to stop (signal {number})")
    for name in told:
        signal.signal(name, stopped)
    alone = open(__file__, "rb")
    try:
        fcntl.flock(alone, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        sys.exit("Another one is at work already")
    say = lambda line: print(json.dumps({"t": round(time.time(), 3), **line}, ensure_ascii=False), flush=True)
    person = Person(Hand(), Guard(), say)
    return run(person, lines(person, 0) if arguments == ["-"] else arguments)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
