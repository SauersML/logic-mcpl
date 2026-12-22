"""Logic's windows and menus, through macOS Accessibility. helper.py uses this.

Looking can do harm: asked about its windows while a person renames a track, Logic can take the keyboard away from
them, and once it crashed when it was asked while a window was opening. So the keyboard focus is read first, nothing
more if someone is typing, and never while windows come and go. Nothing here runs on a timer.
"""
import ctypes, re, struct, subprocess, time
from contextlib import contextmanager
from ctypes import POINTER, byref, c_bool, c_char_p, c_double, c_float, c_int32, c_long, c_uint16, c_uint32, c_uint64, c_void_p
from os.path import exists
from urllib.parse import unquote, urlparse

TEXT_FIELDS = ("AXTextField", "AXTextArea", "AXComboBox")
DIALOGS = ("AXDialog", "AXSystemDialog")
MENU = 101  # the layer in which macOS shows menus [measured]
# A track's header is an AXLayoutItem that says 'Track 3 "Bass"', with curly quotes, and once the track is muted or on solo
# 'Track 3 "Bass", mute' or '…, solo' [measured in 13.0.1]. That both can stand there, and other such words, is a [guess]. The row
# in the tracks area is called the same. Its switches are checkboxes, and a stack has a triangle: others have measured this in
# Logic 12.3 and 13.0 (MongLong0214/logic-pro-mcp, docs/observations). In other languages Logic uses other words, and then nothing is found.
RAIL, HEADER = "Tracks header", re.compile(r"Track (\d+) “(.*)”(?:, [a-z][a-z ]*)*", re.DOTALL)
SWITCHES = {"Mute": "mute", "Solo": "solo", "Record Enable": "armed", "Input Monitoring": "monitor"}
# The button in a header that selects its track and what lies on it. In 13.0.1 it picked track 3 although track 1 had the same name [measured].
FOCUS = "Has Focus"
# The tracks area holds an AXLayoutArea for each track, called like its header, and one more. A region is an AXLayoutItem in
# it. Only its help text says where it is: 'Region starts at 1 bar  and ends at 71 bars , Audio region. An editable ...'
# [measured in 13.0.1, with audio regions].
# Parts of the main window with a switch in the control bar. All are called so in 13.0.1, and pressing "Mixer" opened it [measured].
PANES = ("Mixer", "Editors", "List Editors", "Smart Controls")
# The piano roll has a switch of this name [measured]. That the tracks area has one too is a guess, so it only counts if exactly one is left outside the editors.
AUTOMATION = "Show/Hide Automation"
# In the same bar. While it is on, all tracks are in sight, "with no blank space" [manual]. That it is a switch like that one, and says its name, is a [guess].
AUTO_ZOOM = "Vertical Auto Zoom"

# The Drag menu in the bar above the tracks, and all that it can say [manual]. That it is a pop-up which says its name itself,
# and has the mode as its value, like "Display Mode" in the control bar, is a [guess]: nobody has read it yet.
DRAG, DRAG_MODES = re.compile(r"Drag(?: Mode| Menu)?:?", re.IGNORECASE), ("Overlap", "No Overlap", "X-Fade", "Shuffle L", "Shuffle R")

# What a channel strip says about its meter [measured in 13.0.1]. "mixed" stood on the stereo output at +3.9 dB: one side of the two went over, we take it.
METER, PEAK, CLIPS = "peak level meter", re.compile(r"peak level meter(?:, ([+-]?\d+(?:\.\d+)?) dB)?"), {"signal clipping on": True, "mixed": True, "signal clipping off": False}

# A note in the piano roll, as in "Note at 1 bar 2 beats 3 ticks , B1" [measured in 13.0.1]. Below C0 Logic slips: "C18,446,744,073,709,551,614" is C-2.
NOTE, STEPS = re.compile(r"Note at (.+?)\s*, ([A-G])([♯♭]?)(-?\d[\d,]*)", re.DOTALL), {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11, "♯": 1, "♭": -1, "": 0}

# The List Editors [all measured]. Its cells are known by the names of their columns; what the buttons hide isn't in the list.
LISTS, COUNT = {"Event", "Marker", "Tempo", "Signature"}, re.compile(r"(\d[\d,. ]*) \w+")
KINDS = ("Notes", "Progr. Change", "Pitch Bend", "Controller", "Aftertouch", "Poly Aftertouch", "Syst. Exclusive")
COLUMNS, MUTED = ("Position", "Status", "Ch", "Num", "Val", "Length"), "Muted"
AREA, REGION = "Tracks contents", re.compile(r"Region starts at (.+?)\s+and ends at (.+?)\s*,[^,.]* region\.", re.DOTALL)
# With these errors macOS never handed the press to Logic: a bad argument, Accessibility not allowed. No other error says
# so for sure: a pop-up button answered -25205, "no such attribute", and opened [measured].
NOT_PRESSED = (-25201, -25211)
# "It went wrong", without a reason. Logic 13.0.1 says so about its keyboard after a region was cut, until somebody clicks [measured].
FAILED = -25200
NO_ANSWER = -25204
# Between two switches, in seconds. With 0.15 a script set 18 of them in the real Logic, and one needed three presses [measured]. Shorter is a [guess].
BREATH = 0.15
# In seconds. A person and an agent work in the same Logic, so we take turns with them by the moment, not by the minute. Only keys are
# typing: whoever moves the mouse, scrolls or turns something isn't. Who types a name presses a key more often than PAUSE, and who has just
# clicked may have opened a field [all guesses].
PAUSE, CLICKED = 3, 1
# So long we wait for somebody to finish typing before we say that they do, and so often we look at the keyboard focus meanwhile, and at nothing else.
TURN, LOOK = 10, 0.25
# A field that has had no key and no click for so long was left open. That may take minutes, so nobody waits for it.
QUIET = 10
# So often something is read again if a person has changed it, or has begun to type, while it was read.
READS = 3
# Logic stays behind the program that a person works in, so nothing here ever brings it to the front. Behind another program, Logic 13.0.1
# shows Save, Save As… and much of Edit as grey, whatever there is to save [measured]. What Save and Save As… do if they are pressed all the same
# isn't known. File > Close Project closes the song there [seen twice more on 2026-12-17].
BEHIND = "while Logic is in the background, and it isn't brought to the front for that"
# So many seconds after a click on it, or Command-Tab, it was the person who chose the program in front [guess].
CHOSE = 1.0
# So many seconds we wait for a person to let go of the mouse or a key [guess]. Whoever drags a region longer than that is told so.
HOLD = 10
CHOICE = 0.5  # seconds after which Logic shows what somebody has chosen with a click or a key [estimated, not measured in the real Logic]
CAPS_LOCK = 57  # it may count as held for as long as its light is on [guess]
STILL = "Logic doesn't answer: it is busy, or it waits for a window of macOS"
UNSEEN = "It can't be seen whether someone is typing in Logic, and keys go down again and again. Try again in a moment"


class Unread(Exception):
    """Why something could not be read, without a full stop. `error` is the one from macOS, if there was one."""
    def __init__(self, why, error=None):
        super().__init__(why)
        self.error = error


class Interrupted(Unread):
    """A person did something while we read. Nothing is wrong: it can be read again at once."""


class Refused(Exception):
    """Why nothing was pressed, without a full stop."""


class Again(Refused):
    """Somebody has touched the Mac while a menu of ours was open. It is closed again and nothing has changed, so the order can begin anew."""


class Halfway(Refused):
    """Something was pressed, but not what it was all for. Whole sentences: they say what became of it."""


class Mac:
    """What we ask macOS for. Objects live until the end of `asking()`, so that a helper that runs all day doesn't grow."""
    menu_open = False  # whether dialog.choose() has a menu open now. front.py asks for it
    def __init__(self):
        frameworks = "/System/Library/Frameworks/"
        self.cf = cf = ctypes.CDLL(frameworks + "CoreFoundation.framework/CoreFoundation")
        self.ax = ax = ctypes.CDLL(frameworks + "ApplicationServices.framework/ApplicationServices")
        self.hi = hi = ctypes.CDLL(frameworks + "ApplicationServices.framework/Frameworks/HIServices.framework/HIServices")
        self.system, self.dock = ctypes.CDLL(None), None
        for lib, name, result, *arguments in (
            (cf, "CFStringCreateWithCString", c_void_p, c_void_p, c_char_p, c_uint32),
            (cf, "CFStringGetCString", c_bool, c_void_p, c_void_p, c_long, c_uint32),
            (cf, "CFStringGetLength", c_long, c_void_p), (cf, "CFGetTypeID", c_long, c_void_p),
            (cf, "CFBooleanGetValue", c_bool, c_void_p), (cf, "CFArrayGetCount", c_long, c_void_p),
            (cf, "CFArrayCreate", c_void_p, c_void_p, c_void_p, c_long, c_void_p),
            (cf, "CFArrayGetValueAtIndex", c_void_p, c_void_p, c_long),
            (cf, "CFNumberGetValue", c_bool, c_void_p, c_long, c_void_p), (cf, "CFNumberCreate", c_void_p, c_void_p, c_long, c_void_p),
            (cf, "CFDictionaryGetValue", c_void_p, c_void_p, c_void_p), (cf, "CFRelease", None, c_void_p),
            (cf, "CFEqual", c_bool, c_void_p, c_void_p),
            (ax, "AXIsProcessTrusted", c_bool), (ax, "AXUIElementCreateApplication", c_void_p, c_int32),
            (ax, "AXUIElementCopyAttributeValue", c_int32, c_void_p, c_void_p, POINTER(c_void_p)),
            (ax, "AXUIElementPerformAction", c_int32, c_void_p, c_void_p),
            (ax, "AXUIElementSetAttributeValue", c_int32, c_void_p, c_void_p, c_void_p),
            (ax, "AXUIElementSetMessagingTimeout", c_int32, c_void_p, c_float),
            (ax, "AXValueGetValue", c_bool, c_void_p, c_uint32, c_void_p), (ax, "AXValueGetTypeID", c_long), (ax, "AXValueGetType", c_uint32, c_void_p),
            (ax, "AXUIElementCopyMultipleAttributeValues", c_int32, c_void_p, c_void_p, c_uint32, POINTER(c_void_p)),
            (ax, "CGSessionCopyCurrentDictionary", c_void_p), (ax, "CGPreflightScreenCaptureAccess", c_bool),
            (ax, "CGWindowListCopyWindowInfo", c_void_p, c_uint32, c_uint32), (ax, "CGRectMakeWithDictionaryRepresentation", c_bool, c_void_p, c_void_p),
            (ax, "AXUIElementCopyElementAtPosition", c_int32, c_void_p, c_float, c_float, POINTER(c_void_p)),
            (ax, "CGEventSourceSecondsSinceLastEventType", c_double, c_int32, c_uint32),
            (ax, "CGEventCreate", c_void_p, c_void_p), (ax, "CGEventGetLocation", Point, c_void_p),
            (ax, "CGEventSourceCounterForEventType", c_uint32, c_int32, c_uint32), (ax, "CGPreflightPostEventAccess", c_bool),
            (ax, "CGEventSourceFlagsState", c_uint64, c_int32), (ax, "CGEventSourceKeyState", c_bool, c_int32, c_uint16),
            (ax, "CGEventSourceButtonState", c_bool, c_int32, c_uint32),
            (hi, "GetFrontProcess", c_int32, c_void_p), (hi, "GetProcessPID", c_int32, c_void_p, POINTER(c_int32)),
            (ax, "CGEventSourceCreate", c_void_p, c_int32), (ax, "CGEventCreateKeyboardEvent", c_void_p, c_void_p, c_uint16, c_bool),
            (ax, "CGEventSetFlags", None, c_void_p, c_uint64), (ax, "CGEventPostToPid", None, c_int32, c_void_p),
            (ax, "AXUIElementCopyActionNames", c_int32, c_void_p, POINTER(c_void_p)),
        ):
            function = getattr(lib, name)
            function.restype, function.argtypes = result, arguments
        self.types = {}
        for kind in ("String", "Boolean", "Array", "Number", "Null"):
            get_id = getattr(cf, f"CF{kind}GetTypeID")
            get_id.restype = c_long
            self.types[get_id()] = kind
        self.names, self.ours = {}, []

    @contextmanager
    def asking(self):
        try:
            yield
        finally:
            while self.ours:
                self.cf.CFRelease(self.ours.pop())

    def own(self, ref):
        if ref:
            self.ours.append(ref)
        return ref

    def name(self, text):
        """One of our own few words as a CFString. These are kept."""
        if text not in self.names:
            self.names[text] = self.cf.CFStringCreateWithCString(None, text.encode(), 0x08000100)
        return self.names[text]

    def value(self, ref):
        """A CF object as a Python value; windows, buttons and the like stay references."""
        kind = self.types.get(self.cf.CFGetTypeID(ref)) if ref else None
        if kind == "String":
            room = self.cf.CFStringGetLength(ref) * 4 + 1
            buffer = ctypes.create_string_buffer(room)
            self.cf.CFStringGetCString(ref, buffer, room, 0x08000100)
            return buffer.value.decode("utf-8", "replace")
        if kind == "Boolean":
            return bool(self.cf.CFBooleanGetValue(ref))
        if kind == "Number":
            number = c_double()
            self.cf.CFNumberGetValue(ref, 13, byref(number))
            return number.value
        if kind == "Array":
            return [self.value(self.cf.CFArrayGetValueAtIndex(ref, i)) for i in range(self.cf.CFArrayGetCount(ref))]
        return None if kind == "Null" else ref

    def get(self, element, attribute):
        """One attribute, or None if it has no value or doesn't exist. Anything else that goes wrong raises Unread."""
        out = c_void_p()
        error = self.ax.AXUIElementCopyAttributeValue(element, self.name(attribute), byref(out))
        if error in (-25205, -25212):
            return None
        if error:
            raise Unread(f"Logic did not say what {attribute} is (error {error})", error)
        return self.value(self.own(out.value))

    def many(self, element, attributes):
        """Several attributes with one question to Logic, for long lists. {attribute: as get() says it}. What Logic can't say is an Unread, not raised."""
        keeping = ctypes.addressof(c_void_p.in_dll(self.cf, "kCFTypeArrayCallBacks"))
        names = self.own(self.cf.CFArrayCreate(None, (c_void_p * len(attributes))(*map(self.name, attributes)), len(attributes), keeping))
        out = c_void_p()
        error = self.ax.AXUIElementCopyMultipleAttributeValues(element, names, 0, byref(out))
        if error:
            raise Unread(f"Logic did not say what {', '.join(attributes)} are (error {error})", error)
        answers = self.own(out.value)
        return {name: self.answered(name, self.cf.CFArrayGetValueAtIndex(answers, i)) for i, name in enumerate(attributes)}

    def answered(self, attribute, ref):
        """In such an answer an error stands in the place of the value."""
        if ref and self.cf.CFGetTypeID(ref) == self.ax.AXValueGetTypeID() and self.ax.AXValueGetType(ref) == 5:  # kAXValueTypeAXError
            error = c_int32()
            self.ax.AXValueGetValue(ref, 5, byref(error))
            if error.value in (-25205, -25212):
                return None
            return Unread(f"Logic did not say what {attribute} is (error {error.value})", error.value)
        return self.value(ref)

    def height(self, element):
        """Where it begins and ends on the screen, from the top and in points, or None."""
        found = []
        for attribute, kind in (("AXPosition", 1), ("AXSize", 2)):
            pair, value = (c_double * 2)(), self.get(element, attribute)
            if not value or not self.ax.AXValueGetValue(value, kind, byref(pair)):
                return None
            found.append(pair[1])
        return found[0], found[0] + found[1]

    def same(self, one, other):
        """Whether two references mean the same element. Each answer brings new ones."""
        return self.cf.CFEqual(one, other)

    def press(self, element):
        """The error, 0 for none. Never call it twice for one wish."""
        return self.perform(element, "AXPress")

    def perform(self, element, action):
        return self.ax.AXUIElementPerformAction(element, self.name(action))

    def actions(self, element):
        """What can be done with it, by name. Nothing if it doesn't say."""
        out = c_void_p()
        return [] if self.ax.AXUIElementCopyActionNames(element, byref(out)) else self.value(self.own(out.value)) or []

    def key(self, pid, key, flags=0):
        """One key, down and up, to this program alone. Only by_path.py uses it. The event has a source of its own, so a Shift that a person holds isn't in it."""
        source = self.own(self.ax.CGEventSourceCreate(-1))  # kCGEventSourceStatePrivate
        for down in (True, False):
            event = self.own(self.ax.CGEventCreateKeyboardEvent(source, key, down))
            self.ax.CGEventSetFlags(event, flags)
            self.ax.CGEventPostToPid(pid, event)

    def may_press_keys(self):
        """Whether the person allows that for the app that started us. This never makes macOS ask them."""
        return self.ax.CGPreflightPostEventAccess()

    def keys_pressed(self):
        """How many keys have gone down since the Mac started: on the devices themselves, and in this session, which may count ours too."""
        return tuple(self.ax.CGEventSourceCounterForEventType(source, 10) for source in (1, 0))  # kCGEventKeyDown

    def since_a_touch(self):
        """Seconds since a key or a button of the mouse went down. Moving the mouse doesn't count."""
        return min(self.ax.CGEventSourceSecondsSinceLastEventType(source, kind) for source in (0, 1) for kind in (1, 3, 10, 25))

    def clicks(self):
        """How often the left button of the mouse has gone down since the Mac started, on the devices themselves."""
        return self.ax.CGEventSourceCounterForEventType(1, 1)  # kCGEventLeftMouseDown

    def switcher_keys(self):
        """Whether Command is down, and whether Tab is."""
        return bool(self.ax.CGEventSourceFlagsState(1) & 0x100000), self.ax.CGEventSourceKeyState(1, 48)

    def held(self):
        """Whether a button of the mouse or a key is down at this moment: somebody drags something, or plays."""
        return any(self.ax.CGEventSourceButtonState(source, button) for source in (0, 1) for button in (0, 1, 2)) \
            or any(self.ax.CGEventSourceKeyState(1, key) for key in range(128) if key != CAPS_LOCK)

    def since_a_choice(self, keys):
        """Seconds since a button of the mouse went down or up. With `keys` a key counts, too: the arrows select tracks."""
        kinds = (1, 2, 3, 4, 25, 26) + ((10,) if keys else ())
        return min(self.ax.CGEventSourceSecondsSinceLastEventType(source, kind) for source in (0, 1) for kind in kinds)

    def since_a_key(self):
        """Seconds since a key went down."""
        return min(self.ax.CGEventSourceSecondsSinceLastEventType(source, 10) for source in (0, 1))

    def put(self, element, attribute, text):
        """Writes a text into an attribute, without the keyboard. The error, 0 for none."""
        return self.ax.AXUIElementSetAttributeValue(element, self.name(attribute), self.own(self.cf.CFStringCreateWithCString(None, text.encode(), 0x08000100)))

    def put_number(self, element, attribute, number):
        """The error, 0 for none; whether it is so has to be read."""
        return self.ax.AXUIElementSetAttributeValue(element, self.name(attribute), self.own(self.cf.CFNumberCreate(None, 13, byref(c_double(number)))))

    def select(self, table, rows, attribute="AXSelectedRows"):
        """Makes these the selected rows of a list, and no others. The error, 0 for none; whether it is so has to be read."""
        keeping = ctypes.addressof(c_void_p.in_dll(self.cf, "kCFTypeArrayCallBacks"))
        these = self.own(self.cf.CFArrayCreate(None, (c_void_p * len(rows))(*rows), len(rows), keeping))
        return self.ax.AXUIElementSetAttributeValue(table, self.name(attribute), these)

    def mark(self, element, on=True):
        """Selects one thing, or lets it go. The error, 0 for none; whether it is so has to be read."""
        return self.ax.AXUIElementSetAttributeValue(element, self.name("AXSelected"), c_void_p.in_dll(self.cf, "kCFBooleanTrue" if on else "kCFBooleanFalse"))

    def allowed(self):
        """Whether the person allows Accessibility for the app that started us. This never makes macOS ask them."""
        return self.ax.AXIsProcessTrusted()

    def may_see(self):
        """Whether the person allows screen recording for the app that started us. This never makes macOS ask them."""
        return self.ax.CGPreflightScreenCaptureAccess()

    def window_number(self, window):
        """Its number at the window server, or None. macOS has this function but doesn't document it, so check whose window it is."""
        ask, number = getattr(self.ax, "_AXUIElementGetWindow", None), c_uint32()
        if not ask:
            return None
        ask.restype, ask.argtypes = c_int32, (c_void_p, POINTER(c_uint32))
        return None if ask(window, byref(number)) else number.value

    def screen_locked(self):
        session = self.own(self.ax.CGSessionCopyCurrentDictionary())
        locked = session and self.cf.CFDictionaryGetValue(session, self.name("CGSSessionScreenIsLocked"))
        return bool(locked and self.value(locked))

    def quiet_for(self):
        """Seconds since anybody touched the keyboard, the mouse or the trackpad. What we press ourselves doesn't count [measured]."""
        # 1: the devices themselves. 0: everything in this session, so that screen sharing counts too [guess]. Any kind of event.
        return min(self.ax.CGEventSourceSecondsSinceLastEventType(source, 0xFFFFFFFF) for source in (0, 1))

    def logics(self):
        """The process numbers of every running Logic Pro."""
        return [pid for pid in self.everybody() if self.is_logic(pid)]

    def everybody(self):
        numbers = (c_int32 * 16384)()
        count = self.system.proc_listallpids(numbers, ctypes.sizeof(numbers))
        return numbers[:max(count, 0)]

    def is_logic(self, pid):
        return self.program(pid).endswith(("/Contents/MacOS/Logic Pro", "/Contents/MacOS/Logic Pro X"))

    def program(self, pid):
        path = ctypes.create_string_buffer(4096)
        length = self.system.proc_pidpath(pid, path, 4096)
        return path.raw[:max(length, 0)].decode(errors="replace")

    def age(self, pid):
        """For how many seconds this program has been running; endless if that can't be read."""
        room = ctypes.create_string_buffer(136)  # struct proc_bsdinfo of sys/proc_info.h, with the time of its start at the end
        if self.system.proc_pidinfo(pid, 3, c_uint64(0), room, 136) != 136:
            return float("inf")
        return time.time() - struct.unpack_from("<Q", room, 120)[0]

    def hand_over(self, pid, path):
        """Has macOS open a file with this very Logic, as a double click in Finder would. -g leaves whatever is in front there:
        somebody who types elsewhere would else type key commands into Logic. Whether macOS said yes; a no proves nothing."""
        app = self.program(pid).split("/Contents/MacOS/")[0]
        try:
            return subprocess.run(["/usr/bin/open", "-g", "-a", app, path], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, timeout=20).returncode == 0
        except subprocess.TimeoutExpired:
            return False

    def bring(self, app):
        """Brings the program to the front. The error, 0 for none; whether it is so has to be read."""
        return self.ax.AXUIElementSetAttributeValue(app, self.name("AXFrontmost"), c_void_p.in_dll(self.cf, "kCFBooleanTrue"))

    def screen(self):
        """The ordinary windows on the screen, each with its program and its number, the one on top first; and the program whose window lies
        under the pointer. The window server says so: no program is asked, and so front.py may ask this again and again."""
        at, place, windows, under = self.pointer(), (c_double * 4)(), [], None
        found = self.own(self.ax.CGWindowListCopyWindowInfo(1, 0))  # 1: on the screen, the one in front first
        for window in self.value(found) if found else []:
            layer, pid, number = (self.value(self.cf.CFDictionaryGetValue(window, self.name(key))) for key in ("kCGWindowLayer", "kCGWindowOwnerPID", "kCGWindowNumber"))
            if layer != 0:
                continue
            windows.append((int(pid), int(number)))
            if under is None:
                self.ax.CGRectMakeWithDictionaryRepresentation(self.cf.CFDictionaryGetValue(window, self.name("kCGWindowBounds")), byref(place))
                if 0 <= at.x - place[0] < place[2] and 0 <= at.y - place[1] < place[3]:
                    under = int(pid)
        return windows, under

    def on_top(self):
        """The programs with an ordinary window on the screen, the one on top first."""
        return list(dict.fromkeys(pid for pid, _ in self.screen()[0]))

    def active(self):
        """The process number of the program that has the keyboard, with or without a window, or None. macOS says so in 0.05 ms [measured], and no program is asked."""
        serial, pid = (c_uint32 * 2)(), c_int32()
        return None if self.hi.GetFrontProcess(serial) or self.hi.GetProcessPID(serial, byref(pid)) else pid.value

    def pointer(self):
        return self.ax.CGEventGetLocation(self.own(self.ax.CGEventCreate(None)))

    def on_logics_icon(self):
        """Whether the pointer is on Logic's icon in the Dock. Only the Dock is asked, whatever else lies there."""
        dock = "/Dock.app/Contents/MacOS/Dock"
        if self.dock is None or not self.program(self.dock).endswith(dock):
            self.dock = next((pid for pid in self.everybody() if self.program(pid).endswith(dock)), None)
        at, out = self.pointer(), c_void_p()
        if self.dock is None or self.ax.AXUIElementCopyElementAtPosition(self.app(self.dock), at.x, at.y, byref(out)):
            return False
        thing = self.own(out.value)
        try:
            return bool(thing) and self.get(thing, "AXRole") == "AXDockItem" and "Logic Pro" in (self.get(thing, "AXTitle") or "")
        except Unread:
            return False

    def hide(self, app):
        """Hides the program, as Command-H does. The error, 0 for none; whether it is so has to be read."""
        return self.ax.AXUIElementSetAttributeValue(app, self.name("AXHidden"), c_void_p.in_dll(self.cf, "kCFBooleanTrue"))

    def lowered(self, pid):
        """Whether this program stands behind all others: its task has priority 4, where others have 16 even when idle
        [measured with taskpolicy -b and -c background, from inside and outside]. None if that can't be read."""
        room = ctypes.create_string_buffer(96)  # struct proc_taskinfo of sys/proc_info.h, with the priority at its end
        if self.system.proc_pidinfo(pid, 4, c_uint64(0), room, 96) != 96:
            return None
        return struct.unpack_from("<i", room, 92)[0] <= 4

    def app(self, pid):
        element = self.own(self.ax.AXUIElementCreateApplication(pid))
        self.ax.AXUIElementSetMessagingTimeout(element, 3.0)
        return element

    def window_numbers(self, pid):
        """The program's windows as the window server counts them. Logic itself is not asked."""
        return sorted(self.value(self.cf.CFDictionaryGetValue(w, self.name("kCGWindowNumber"))) for w in self.listed(pid, 0))

    def shown(self, pid):
        """How many windows of the program are on the screen, without menus and what lies above them. The program isn't asked. What is as low as the
        menu bar isn't counted: Logic keeps four such strips, 33 points high, and hasn't shown one yet [measured while it was hidden]."""
        count, place = 0, (c_double * 4)()
        for window in self.listed(pid, 1):
            entry = lambda key: self.cf.CFDictionaryGetValue(window, self.name(key))
            self.ax.CGRectMakeWithDictionaryRepresentation(entry("kCGWindowBounds"), byref(place))
            count += self.value(entry("kCGWindowLayer")) < MENU and place[3] > 50
        return count

    def layers(self, pid):
        """The layer of each of the program's windows, by its number. on_top() leaves out what floats above the ordinary ones. Logic itself is not asked."""
        entry = lambda window, key: int(self.value(self.cf.CFDictionaryGetValue(window, self.name(key))))
        return {entry(window, "kCGWindowNumber"): entry(window, "kCGWindowLayer") for window in self.listed(pid, 0)}

    def listed(self, pid, which):
        """What the window server says of each window of the program: of all with 0, of those on the screen with 1."""
        found = self.own(self.ax.CGWindowListCopyWindowInfo(which, 0))
        if not found:
            raise Unread("macOS gives no list of windows")
        return [w for w in self.value(found) if self.value(self.cf.CFDictionaryGetValue(w, self.name("kCGWindowOwnerPID"))) == pid]

    def menus(self, app, pid):
        """The menus that are open on the screen, the one in front first, with None for one that can't be read. They are found by
        their place there: one of them hung below something that no list of children names [measured]."""
        entry, found = self.cf.CFDictionaryGetValue, []
        for window in self.listed(pid, 1):
            if self.value(entry(window, self.name("kCGWindowLayer"))) != MENU:
                continue
            place, at = (c_double * 4)(), c_void_p()
            self.ax.CGRectMakeWithDictionaryRepresentation(entry(window, self.name("kCGWindowBounds")), byref(place))
            error = self.ax.AXUIElementCopyElementAtPosition(app, place[0] + place[2] / 2, place[1] + 20, byref(at))
            part = None if error else self.own(at.value)
            try:
                while part and self.get(part, "AXRole") != "AXMenu":
                    part = self.get(part, "AXParent")
            except Unread:
                part = None
            found.append(part)
        return found


def has_keyboard(mac, app):
    """What has the keyboard in Logic, and its role. (None, None) if nothing has it and nobody can be typing. Or Unread."""
    try:
        focused = mac.get(app, "AXFocusedUIElement")
        # Behind another program, Logic often says that nothing has the keyboard [measured]. Then nobody types in it.
        if not focused and mac.get(app, "AXFrontmost") is False:
            return None, None
    except Unread as unread:
        if unread.error != FAILED:
            raise
        focused = None
    if focused:  # something has it. If it doesn't say what it is, it may be a text field, however quiet the Mac is
        role = mac.get(focused, "AXRole")
        if role is None:
            raise Unread("It can't be seen whether someone is typing in Logic")
        return focused, role
    if mac.since_a_key() >= PAUSE and mac.since_a_touch() >= CLICKED:
        return None, None
    raise Unread(UNSEEN)


class Point(ctypes.Structure):
    _fields_ = [("x", c_double), ("y", c_double)]


def four_numbers(text, who, column="Position"):
    said = text.split()
    if len(said) != 4 or not all(re.fullmatch(r"-?\d+", one) for one in said):
        raise Unread(f"{who} says {' '.join(said)!r} under {column!r}, not four numbers")
    return [int(one) for one in said]


class Windows:
    """front(), menu(), tracks(), tempo() and regions() of src/wires.ts. `leaving` tells whether the client is gone: then nothing is pressed any more."""
    def __init__(self, mac, leaving=lambda: False, sleep=time.sleep, now=time.monotonic):
        self.mac, self.leaving, self.sleep, self.now = mac, leaving, sleep, now
        self.steady = None  # the windows that were there when none came or went
        self.kept = None  # the number of the plug-in's window that plug_in.knobs() has left open, 0 if macOS doesn't tell it

    def front(self):
        with self.mac.asking():
            return self.look(self.logic())

    def menu(self, path, seen):
        """Returns "pressed", or "unknown" if Logic didn't answer. Raises Refused or Unread if nothing was pressed."""
        with self.mac.asking():
            return self.press_item(self.logic(), path, seen)

    def press_item(self, pid, path, seen):
        """The same for whoever is asking() already."""
        self.must_be_in_front(pid, seen)
        item, name = self.menu_item(self.mac.app(pid), path), " > ".join(path)
        if not self.mac.get(item, "AXEnabled"):
            behind = self.mac.get(self.mac.app(pid), "AXFrontmost") is False
            raise Refused(f"The menu item {name} is greyed out" + (f" {BEHIND}" if behind else ""))
        self.must_be_in_front(pid, seen)  # finding the item took a while
        if self.leaving():
            raise Refused("The client has left")
        error = self.mac.press(item)
        if error in NOT_PRESSED:
            raise Refused(f"macOS would not press the menu item {name} (error {error})")
        return "unknown" if error else "pressed"

    def open(self, path, seen):
        """Hands Logic a song or a MIDI file. The same answers as menu(), on the same terms."""
        with self.mac.asking():
            pid = self.logic()
            if not path.startswith("/") or not path.endswith((".logicx", ".mid")) or not exists(path):
                raise Refused("That is not the whole path of a song or of a MIDI file")
            self.must_be_in_front(pid, seen)
            if self.leaving():
                raise Refused("The client has left")
            return "pressed" if self.mac.hand_over(pid, path) else "unknown"

    def their_turn(self, app):
        """keyboard(), once a person has finished typing. We wait for that only while they are at it, and never with a menu of ours open."""
        end = self.now() + TURN
        while True:
            now = self.keyboard(app)
            if now.get("typing") is False or now.get("silent") or self.mac.menu_open or self.leaving() or self.now() >= end or self.mac.since_a_touch() >= QUIET:
                return now
            self.sleep(LOOK)

    def read_again(self, read):
        """What `read` returns. If a person comes between, it begins anew, READS times in all. If it can't even begin again, the first reason stands."""
        came = None
        for left in reversed(range(READS)):
            try:
                return read()
            except Interrupted as why:
                came = why
                if not left or self.leaving():
                    raise
            except (Refused, Unread):
                if came:
                    raise came from None
                raise

    def tracks(self, seen, behind=False):
        """As read_tracks(), and anew if a person came between. If it never gets to the end, what it has read last is still worth something."""
        part = None

        def read():
            nonlocal part
            said = self.read_tracks(seen, behind)
            if said.pop("cut", False):
                part = said
                raise Interrupted("someone began to type, or a window came or went, while the tracks were read")
            return said

        try:
            return self.read_again(read)
        except Interrupted:
            if part is None:
                raise
            return part

    def read_tracks(self, seen, behind):
        """The headers from the top, as far as nobody types and no window comes or goes. `behind`: also with a dialog open, if it is the one that was seen.
        `odd` are the rows, counted from 1, whose header isn't worded as expected: they are left out, and then these aren't `all`."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen, behind)
            app = self.mac.app(pid)
            rail = self.group(app, RAIL, "no track headers")
            inside = get(rail, "AXChildren")
            if inside is None:
                raise Unread("Logic didn't say which tracks there are")
            headers = [item for item in inside if get(item, "AXRole") == "AXLayoutItem"]

            def selection():
                chosen = get(rail, "AXSelectedChildren") or []
                return [any(self.mac.same(header, one) for one in chosen) for header in headers]

            chosen = selection()
            found, shut, said, odd, cut = [], [], [], [], False
            for i, header in enumerate(headers):
                if self.keyboard(app).get("typing") is not False or self.mac.window_numbers(pid) != self.steady or self.leaving():
                    cut = True
                    break
                said.append(get(header, "AXDescription"))
                number_and_name = HEADER.fullmatch(said[-1] or "")
                if not number_and_name:
                    odd.append(i + 1)
                    continue
                track = {"number": int(number_and_name[1]), "name": number_and_name[2]}
                if any(chosen):  # In Logic one always is. Otherwise it hasn't told us which.
                    track["selected"] = chosen[i]
                if self.switches(header, track):
                    shut.append(track["number"])
                found.append(track)
            else:
                # A track that moves takes its name to another header, and may leave its switches behind. If both have the
                # same name, only the selection tells, because whoever drags a track selects it [guess].
                now = [get(header, "AXDescription") for header in headers]
                if said != now or chosen != selection() or len(get(rail, "AXChildren") or []) != len(inside):
                    raise Interrupted("the tracks changed while they were read")
                if odd and not found:
                    raise Unread("no track's header says its number and name as expected")
                if headers and self.may_go_on(pid, rail, headers):
                    return {"tracks": found, "all": not odd, "shut": shut, "more": True, **({"odd": odd} if odd else {})}
            return {"tracks": found, "all": len(found) == len(headers), "shut": shut, **({"odd": odd} if odd else {}), **({"cut": True} if cut else {})}

    def track(self, seen, track, before=None):
        """Selects the track with this number and name, by its header. The same answers as menu(), on the same terms; tracks() tells whether it is selected:
        while Logic is hidden, there is no error, and nothing happens [measured]. `before`: as in nobody_chose()."""
        get, it = self.mac.get, f"track {track['number']} “{track['name']}”"
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            headers = self.headers(pid).get((track["number"], track["name"]), [])
            if len(headers) != 1:
                raise Refused(f"Logic's window has {'more than one header' if headers else 'no header'} of {it}")
            buttons = [part for part in get(headers[0], "AXChildren") or [] if get(part, "AXRole") == "AXRadioButton" and self.called(part) == FOCUS]
            if len(buttons) != 1:
                raise Refused(f"The header of {it} has {len(buttons)} buttons {FOCUS!r}")
            self.nobody_chose(pid, seen, before)
            says = HEADER.fullmatch(get(headers[0], "AXDescription") or "")
            if not says or (int(says[1]), says[2]) != (track["number"], track["name"]):
                raise Refused(f"The tracks have just changed: that header isn't the one of {it} any more")
            error = self.mac.press(buttons[0])
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not select {it} (error {error})")
            return "unknown" if error else "pressed"

    def calm(self, seen, before):
        """For a press on the desk that selects a track and comes right after this: the same care as in track()."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            self.nobody_chose(pid, seen, before)

    def nobody_chose(self, pid, seen, before):
        """The last thing before something of ours selects a track, so that nobody's click gets lost. Waits until no button and no key is down and the last
        click is CHOICE seconds old, so that Logic shows what it chose. Then the tracks in `before`, [{"number": …, "name": …}, …], still have to be the
        selected ones. What is left are a few milliseconds from here to our press [estimated, not measured]."""
        end = self.now() + HOLD
        while True:
            self.wait_for_hands()
            self.must_be_in_front(pid, seen)  # all that took a while
            if self.leaving():
                raise Refused("The client has left")
            rested = lambda: self.mac.since_a_choice(self.mac.active() == pid) >= CHOICE
            shown = rested()  # only then the selection that we read now has the last click in it
            if before is not None and self.choices(pid) != before:
                raise Refused("Somebody has just selected another track")
            if shown and rested():
                return
            if self.now() > end:
                raise Refused(f"Somebody has clicked again and again for {HOLD} seconds, and one of those clicks could get lost")
            self.sleep(0.05)

    def choices(self, pid):
        """The number and the name of each selected track, from the top."""
        chosen = self.mac.get(self.group(self.mac.app(pid), RAIL, "no track headers"), "AXSelectedChildren") or []
        said = [HEADER.fullmatch(self.mac.get(header, "AXDescription") or "") for header in chosen]
        return sorted(({"number": int(one[1]), "name": one[2]} for one in said if one), key=lambda one: one["number"])

    def headers(self, pid):
        """{(number, name): the headers that say so}. Two would be a riddle."""
        get, told = self.mac.get, {}
        for header in get(self.group(self.mac.app(pid), RAIL, "no track headers"), "AXChildren") or []:
            says = HEADER.fullmatch(get(header, "AXDescription") or "")
            if says:
                told.setdefault((int(says[1]), says[2]), []).append(header)
        return told

    def flip(self, seen, wanted):
        """Sets SWITCHES in the headers of tracks, which needn't be selected for it. `wanted`: [{"track": …, "switch": …, "on": …}, …]. Tells in "did"
        what became of each, on the terms of menu(): "pressed", "unknown", "already" if it stands so, "none" if Logic shows no such switch now. If
        something comes between, it ends there and "why" says so; an error means that nothing was pressed. tracks() tells afterwards what they say,
        some of them only seconds later [measured]. Nothing is pressed twice: it would go back."""
        did, touched = [], ("pressed", "unknown")
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            headers = self.headers(pid)
            try:
                for one in wanted:
                    if did and did[-1] in touched:
                        self.sleep(BREATH)
                    did.append(self.flip_one(pid, seen, headers, one["track"], one["switch"], one["on"]))
            except (Refused, Unread) as why:
                if not any(how in touched for how in did):
                    raise
                return {"did": did, "why": str(why)}
        return {"did": did}

    def flip_one(self, pid, seen, headers, track, switch, on):
        get, it = self.mac.get, f"track {track['number']} “{track['name']}”"
        fits = headers.get((track["number"], track["name"]), [])
        if len(fits) > 1:
            raise Refused(f"Logic's window has more than one header of {it}")
        words = [word for word, name in SWITCHES.items() if name == switch]
        buttons = [part for header in fits for part in get(header, "AXChildren") or [] if get(part, "AXRole") == "AXCheckBox" and get(part, "AXDescription") in words]
        if len(buttons) != 1:
            return "none"
        self.wait_for_hands()
        self.must_be_in_front(pid, seen)  # all that took a while
        says = HEADER.fullmatch(get(fits[0], "AXDescription") or "")
        if not says or (int(says[1]), says[2]) != (track["number"], track["name"]):
            raise Refused(f"The tracks have just changed: that header isn't the one of {it} any more")
        now = get(buttons[0], "AXValue")
        if now not in (0, 1):  # -1: silenced by another track's solo
            raise Refused(f"Logic doesn't tell now whether {words[0]} is on at {it}. While another track is on solo, it doesn't")
        if (now == 1) == on:
            return "already"
        if self.leaving():
            raise Refused("The client has left")
        error = self.mac.press(buttons[0])
        if error in NOT_PRESSED:
            raise Refused(f"macOS would not press {words[0]} at {it} (error {error})")
        return "unknown" if error else "pressed"

    def wait_for_hands(self):
        """Until no button of the mouse and no key is down: nothing of ours may come into the middle of a drag."""
        end = self.now() + HOLD
        while self.mac.held():
            if self.leaving():
                raise Refused("The client has left")
            if self.now() > end:
                raise Refused(f"Somebody has held a button of the mouse or a key for {HOLD} seconds, and nothing is pressed in the middle of that")
            self.sleep(0.05)

    def may_go_on(self, pid, rail, headers):
        """Whether there may be tracks below the last header. Nobody has seen yet if Logic lists those that are scrolled away.
        Not if the list ends in sight, and not if one that is listed is out of sight: then Logic does list them."""
        try:
            view = rail
            for _ in range(5):
                view = self.mac.get(view, "AXParent")
                if not view or self.mac.get(view, "AXRole") == "AXScrollArea":
                    break
            places = [self.mac.height(part) for part in (view, headers[0], headers[-1])] if view else [None]
        except Unread:
            return True
        if None in places:
            return True
        (top, bottom), (_, first_ends), (last_begins, last_ends) = places
        if last_ends < bottom or first_ends <= top or last_begins >= bottom:
            return False
        if last_ends > bottom + 1:
            return True
        # It ends just at the edge. So does the last of all tracks while Logic keeps them in sight.
        try:
            return not self.view_switches(pid).get(AUTO_ZOOM, (None, False))[1]
        except Unread:
            return True

    def photo(self, seen):
        """The number of the window in front, for a picture of that one and of nothing else."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            if not self.mac.may_see():
                raise Refused("macOS doesn't allow this program to take pictures of windows. The person can allow it in System Settings > Privacy & Security > "
                              "Screen & System Audio Recording, for the app that started this server, and then start it again")
            number = self.mac.window_number(self.main(self.mac.app(pid)))
            if number not in self.mac.window_numbers(pid):
                raise Unread("macOS doesn't say which window is the one in front")
            return number

    def bar(self, app):
        """Everything in the control bar. There is a second one without any height, an AXGroup; this is the one that people see [measured]."""
        get = self.mac.get
        waiting, left = [bar for bar in get(self.main(app), "AXChildren") or [] if get(bar, "AXRole") == "AXToolbar"], 1000
        while waiting and left:
            element, left = waiting.pop(0), left - 1
            yield element
            waiting += get(element, "AXChildren") or []

    def tempo(self, seen):
        """What the control bar shows."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            return self.tempo_in(self.tempo_slider(pid))

    def tempo_slider(self, pid):
        """Not every display mode shows it."""
        get, mode = self.mac.get, None
        for element in self.bar(self.mac.app(pid)):
            role = get(element, "AXRole")
            if role == "AXSlider" and "Tempo" in (get(element, "AXDescription"), get(element, "AXTitle")):
                return element
            if role == "AXPopUpButton" and get(element, "AXDescription") == "Display Mode":
                mode = get(element, "AXValue")
        raise Unread(f"Logic's control bar shows no tempo in the display mode “{mode}”; “Beats & Project” shows it" if mode
                     else "Logic's control bar shows no tempo")

    def tempo_in(self, slider):
        tempo = self.mac.get(slider, "AXValue")
        if type(tempo) not in (int, float) or not 0 < tempo < 10000:
            raise Unread("Logic's control bar shows a tempo that can't be read")
        return tempo

    def panes(self, seen):
        """Which parts of the front window are open, by their switches in the control bar. A part without a switch there is left out."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            return {name: shown for name, (_, shown) in self.pane_switches(self.mac.app(pid)).items()}

    def pane(self, seen, name, shown):
        """Opens or closes one of them, unless it is so already. The same answers as menu(), on the same terms."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            switch, now = (self.pane_switches(self.mac.app(pid)) if name in PANES else self.view_switches(pid)).get(name, (None, None))
            if not switch:
                raise Refused(f"Logic's window has no switch for {name}")
            if now == shown:
                return "pressed"
            self.must_be_in_front(pid, seen)  # finding the switch took a while
            if self.leaving():
                raise Refused("The client has left")
            error = self.mac.press(switch)
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not press the switch for {name} (error {error})")
            return "unknown" if error else "pressed"

    def views(self, seen):
        """Whether automation shows in the tracks area, whether all tracks are kept in sight there, and whether the open editor is the piano roll.
        What nobody can tell is left out."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            return {name: shown for name, (_, shown) in self.view_switches(pid).items()}

    def view_switches(self, pid):
        get, tabs = self.mac.get, {}

        def is_editor(inside):
            for row in inside:
                names = {self.called(tab): tab for tab in get(row, "AXChildren") or []} if get(row, "AXRole") == "AXRadioGroup" else {}
                if "Piano Roll" in names or "Smart Tempo" in names:  # its tabs [measured with a MIDI region]
                    tabs.update(names)
                    return True
            return False

        # In the bar above the tracks it has no name, only a help text: "Show/Hide Automation   A" [measured].
        boxes = [(self.called(part) or get(part, "AXHelp") or "", part) for role, part, _ in self.parts(pid, is_editor) if role == "AXCheckBox"]
        lines, zooms = ([part for name, part in boxes if name.startswith(start)] for start in (AUTOMATION, AUTO_ZOOM))
        found = {}
        for name, switch in (("Piano Roll", tabs.get("Piano Roll")), ("Automation", lines[0] if len(lines) == 1 else None)):
            if switch:
                shown = get(switch, "AXValue")
                if shown not in (0, 1):
                    raise Unread(f"Logic's window doesn't say whether {name} is showing")
                found[name] = switch, bool(shown)
        if len(zooms) == 1 and get(zooms[0], "AXValue") in (0, 1):  # an odd one takes nothing away from the others
            found[AUTO_ZOOM] = zooms[0], bool(get(zooms[0], "AXValue"))
        return found

    def drag(self, seen):
        """The Drag mode above the tracks, or None if it isn't plain: a wrong "Overlap" could cost somebody a region. So only a
        menu that says itself that it is this one counts, only if there is no second, and only with a word that we know."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            menus = [part for role, part, _ in self.parts(pid) if role in ("AXPopUpButton", "AXMenuButton")
                     and any(DRAG.fullmatch((get(part, name) or "").strip()) for name in ("AXDescription", "AXTitle", "AXHelp"))]
            mode = get(menus[0], "AXValue") if len(menus) == 1 else None
            return mode if mode in DRAG_MODES else None

    def called(self, part):
        return self.mac.get(part, "AXDescription") or self.mac.get(part, "AXTitle") or ""

    def pane_switches(self, app):
        get, found = self.mac.get, {}
        for element in self.bar(app):
            name = get(element, "AXRole") == "AXCheckBox" and next((name for name in (get(element, "AXDescription"), get(element, "AXTitle")) if name in PANES), None)
            if not name:
                continue
            shown = get(element, "AXValue")
            if name in found or shown not in (0, 1):
                raise Unread(f"Logic's control bar doesn't say whether {name} is open")
            found[name] = element, bool(shown)
        return found

    def row(self, lane):
        """What a row of the tracks area is called, or None. The space below the last track is a row too, and after a new track
        macOS gives error -25201 in place of its name [measured in 13.0.1]. If something lies in such a row, the error stands."""
        try:
            return self.mac.get(lane, "AXDescription")
        except Unread as why:
            if why.error != -25201 or self.mac.get(lane, "AXChildren"):
                raise
            return None

    def regions(self, seen, number=None):
        return self.read_again(lambda: self.read_regions(seen, number))

    def read_regions(self, seen, number):
        """All of them, from the top track down, or only those of one track. Or Unread: one that is left out would look as
        if it weren't there, and a track without a row as if it were empty."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            app = self.mac.app(pid)
            tracks = self.group(app, AREA, "no tracks area")
            try:
                lanes = get(tracks, "AXChildren")
            except Unread:
                if self.view_switches(pid).get("Automation", (None, False))[1]:  # then it is error -25200, every time [measured]
                    raise Unread("Automation is shown over the tracks, and then Logic doesn't tell what lies there") from None
                raise
            if lanes is None:
                raise Unread("Logic didn't say what is in the tracks area")
            if number is not None:
                rows = [HEADER.fullmatch(self.row(lane) or "") for lane in lanes]
                lanes = [lane for lane, row in zip(lanes, rows) if row and int(row[1]) == number]
                if not lanes:
                    raise Unread(f"the tracks area shows no row for track {number}")

            def outline():
                return [(self.row(lane), len(get(lane, "AXChildren") or [])) for lane in lanes]

            before, found, read = outline(), [], 0
            for lane, (title, _) in zip(lanes, before):
                track = HEADER.fullmatch(title or "")
                for item in get(lane, "AXChildren") or []:
                    if read % 10 == 0 and (self.keyboard(app).get("typing") is not False or self.mac.window_numbers(pid) != self.steady or self.leaving()):
                        raise Interrupted("someone began to type, or a window came or went, while the regions were read")
                    read += 1
                    if get(item, "AXRole") != "AXLayoutItem":
                        continue
                    name, place = get(item, "AXDescription"), REGION.match(get(item, "AXHelp") or "")
                    if name is None or not place:
                        raise Unread("a region doesn't say its name and place as expected")
                    found.append({"name": name, "start": place[1], "end": place[2], **({"track": int(track[1])} if track else {}),
                                  **({"selected": selected} if (selected := get(item, "AXSelected")) in (True, False) else {})})
            if before != outline():
                raise Interrupted("the regions changed while they were read")
            return found

    def choose(self, seen, region):
        """Selects this region, without the mouse. The same answers as menu(), on the same terms. That Logic takes it is a [guess],
        and others may stay selected: regions() tells."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            fits = []
            for lane in get(self.group(self.mac.app(pid), AREA, "no tracks area"), "AXChildren") or []:
                track = HEADER.fullmatch(self.row(lane) or "")
                if not track or int(track[1]) != region.get("track"):
                    continue
                for item in get(lane, "AXChildren") or []:
                    place = get(item, "AXRole") == "AXLayoutItem" and get(item, "AXDescription") == region["name"] and REGION.match(get(item, "AXHelp") or "")
                    if place and (place[1], place[2]) == (region["start"], region["end"]):
                        fits.append(item)
            if len(fits) != 1:
                raise Refused(f"{'More than one region is' if fits else 'No region is'} where this one was seen")
            self.must_be_in_front(pid, seen)  # finding it took a while
            if self.leaving():
                raise Refused("The client has left")
            error = self.mac.mark(fits[0])
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not select the region (error {error})")
            return "unknown" if error else "pressed"

    def repick(self, seen, wanted):
        """Selects these regions and no others, without the mouse, on the terms of menu(). Lets go first, so that at no moment more is
        selected than before or after. That Logic lets a region go this way is a [guess]: regions() tells."""
        get, there = self.mac.get, []
        key = lambda one: (one.get("track"), one["name"], one["start"], one["end"])
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            for lane in get(self.group(self.mac.app(pid), AREA, "no tracks area"), "AXChildren") or []:
                track = HEADER.fullmatch(self.row(lane) or "")
                for item in get(lane, "AXChildren") or []:
                    place = get(item, "AXRole") == "AXLayoutItem" and REGION.match(get(item, "AXHelp") or "")
                    if place:
                        there.append((item, (int(track[1]) if track else None, get(item, "AXDescription"), place[1], place[2]), get(item, "AXSelected")))
            keys, theirs = [one for _, one, _ in there], [key(one) for one in wanted]
            if any(keys.count(one) != 1 for one in theirs):
                raise Refused("A region that was selected isn't where it was, or there are two of it")
            turns = sorted(((one in theirs, item) for item, one, on in there if on is not (one in theirs)), key=lambda turn: turn[0])
            self.wait_for_hands()
            self.must_be_in_front(pid, seen)  # finding them took a while
            if self.leaving():
                raise Refused("The client has left")
            errors = [self.mac.mark(item, on) for on, item in turns]
            if turns and all(error in NOT_PRESSED for error in errors):
                raise Refused(f"macOS would not select the regions (error {errors[0]})")
            return "unknown" if any(errors) else "pressed"

    def tab(self, seen, name):
        """Brings one of the four lists of the List Editors to the front. The same answers as menu(), on the same terms."""
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            tab = next((tabs[name] for tabs in (self.tabs(role, inside) for role, _, inside in self.parts(pid)) if tabs), None) if name in LISTS else None
            if not tab:
                raise Refused(f"The List Editors aren't open, or have no list {name!r}")
            if self.mac.get(tab, "AXValue") == 1:
                return "pressed"
            self.must_be_in_front(pid, seen)
            if self.leaving():
                raise Refused("The client has left")
            error = self.mac.press(tab)
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not press {name!r} (error {error})")
            return "unknown" if error else "pressed"

    def tabs(self, role, inside):
        """{name: tab} if this is what one chooses the list with."""
        get = self.mac.get
        found = {get(tab, "AXTitle") or get(tab, "AXDescription"): tab for tab in inside} if role == "AXRadioGroup" else {}
        return found if set(found) == LISTS else None

    def events(self, seen, piece=None):
        """The Event List of the front window, row by row; None if the List Editors aren't open. `count` is what Logic counts
        itself. If there are fewer rows than that, some are missing. `piece`: only so many rows ("most"), "from" this one on,
        counted from 0. Only they are read then, so a piece of a long list takes no longer than one of a short list."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            tabs, table, told, hidden = None, None, {}, []
            for role, part, inside in self.parts(pid):
                name = (get(part, "AXTitle") or get(part, "AXDescription")) if role in ("AXStaticText", "AXCheckBox") else None
                if role == "AXRadioGroup":
                    tabs = tabs or self.tabs(role, inside)
                elif role == "AXStaticText" and name in ("Region Path", "Number of Items"):
                    told[name] = get(part, "AXValue")
                elif role == "AXCheckBox" and name in KINDS and "Event Type buttons" in (get(part, "AXHelp") or "") and get(part, "AXValue") != 1:
                    hidden.append(name)
                elif role == "AXScrollArea" and tabs and not table:
                    table = next((one for one in inside if get(one, "AXRole") == "AXTable"), None)
            if not tabs:
                return None
            front = self.list_in_front(tabs)
            if front != "Event":
                return {"list": front, "region": "", "count": 0, "rows": [], "hidden": []}
            count = COUNT.fullmatch(told.get("Number of Items") or "")
            if not table or not count or not isinstance(told.get("Region Path"), str):
                raise Unread("the Event List doesn't say as expected which region it shows, and how many events that has")
            listed, columns, count_then = self.rows_in(table)
            if not set(COLUMNS) <= set(columns):
                raise Unread("the Event List has other columns than expected")
            where = {name: columns.index(name) for name in (*COLUMNS, MUTED) if name in columns}
            rows, start = [], piece["from"] if piece else 0
            for row in listed[start:start + piece["most"] if piece else None]:
                if len(rows) % 10 == 0:
                    self.must_be_calm(pid)
                cells = self.cells_in(row, columns, "Event List")
                rows.append(self.event({name: cells[i] for name, i in where.items()}))
            if len(get(table, "AXChildren") or []) != count_then:
                raise Unread("the Event List changed while it was read")
            return {"list": "Event", "region": told["Region Path"], "count": int(re.sub(r"\D", "", count[1])), "rows": rows, "hidden": hidden}

    def markers(self, seen):
        """The Marker List of the front window, as MarkerList in src/wires.ts; None if the List Editors aren't open. That it is built like
        the Event List, with the place under "Position" and the name under something that ends with "Name", is a [guess]: nobody has seen
        its rows. If its columns are called otherwise, it says how."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            tabs, table = None, None
            for role, _, inside in self.parts(pid):
                if role == "AXRadioGroup":
                    tabs = tabs or self.tabs(role, inside)
                elif role == "AXScrollArea" and tabs and not table:
                    table = next((one for one in inside if get(one, "AXRole") == "AXTable"), None)
            if not tabs:
                return None
            front = self.list_in_front(tabs)
            if front != "Marker":
                return {"list": front, "markers": []}
            if not table:
                raise Unread("the Marker List shows no rows and no columns")
            listed, columns, count_then = self.rows_in(table)
            names = [i for i, one in enumerate(columns) if str(one).endswith("Name")]
            if "Position" not in columns or len(names) != 1:
                raise Unread(f"the Marker List has other columns than expected: {', '.join(map(str, columns)) or 'none'}")
            found, place, name = [], columns.index("Position"), names[0]
            for i, row in enumerate(listed):
                if i % 10 == 0:
                    self.must_be_calm(pid)
                cells = self.cells_in(row, columns, "Marker List")
                inside = get(cells[name], "AXChildren") or []
                texts = [one for one in (get(inside[0], kind) for kind in ("AXValue", "AXDescription", "AXTitle")) if isinstance(one, str)] if inside else []
                if not texts:
                    raise Unread("a marker doesn't say what it is called")
                held = get(cells[place], "AXChildren") or []
                found.append({"at": four_numbers(get(held[0], "AXDescription") or get(held[0], "AXTitle") or "" if held else "", "a marker"), "name": next(filter(None, texts), "")})
            if len(get(table, "AXChildren") or []) != count_then:
                raise Unread("the Marker List changed while it was read")
            return {"list": "Marker", "markers": found}

    def list_in_front(self, tabs):
        """Which of the four lists it is, or "" if that can't be told."""
        front = [name for name, tab in tabs.items() if self.mac.get(tab, "AXValue") == 1]
        return front[0] if len(front) == 1 else ""

    def rows_in(self, table):
        """(its rows, what its columns are called, how much is in it in all)."""
        get, listed, columns = self.mac.get, list(self.mac.get(table, "AXChildren") or []), []
        count = len(listed)
        while listed and (role := get(listed[-1], "AXRole")) != "AXRow":  # the rows come first, and after the last one the columns [measured]
            last = listed.pop()
            if role == "AXColumn":
                columns.insert(0, get(last, "AXIdentifier"))
        return listed, columns, count

    def cells_in(self, row, columns, what):
        if self.mac.get(row, "AXRole") != "AXRow":
            raise Unread(f"the {what} has something else between its rows")
        cells = self.mac.get(row, "AXChildren") or []
        if len(cells) != len(columns):
            raise Unread(f"a row of the {what} has other cells than expected")
        return cells

    def event(self, cells):
        """One row. Of a kind that isn't known here only its name and its place are told."""
        get = self.mac.get
        def inside(name):
            found = get(cells[name], "AXChildren") or []
            if not found:
                raise Unread(f"an event has nothing under {name!r}")
            return found[0]
        def called(name):
            part = inside(name)
            return get(part, "AXDescription") or get(part, "AXTitle") or ""
        def four(name):
            return four_numbers(called(name), "an event", name)
        def number(name, attribute):
            said = get(inside(name), attribute)
            try:
                return int(float(said))
            except (TypeError, ValueError):
                raise Unread(f"an event says {said!r} under {name!r}, not a number") from None
        kind = called("Status")
        if not kind:
            raise Unread("an event doesn't say of what kind it is")
        row = {"kind": kind, "at": four("Position")}
        if kind in ("Note", "Control"):
            # The value itself is a number up to 4294967295; how it is written is the one from 0 to 127. Of a pitch it is the other way round.
            row.update(channel=number("Ch", "AXValue"), number=number("Num", "AXValue"), value=number("Val", "AXValueDescription"))
        if kind == "Note":
            row["length"] = four("Length")
        if kind == "Pitch Bend":
            row.update(self.bend(cells))
        if MUTED in cells and self.filled(cells[MUTED]):
            row["muted"] = True
        return row

    def bend(self, cells):
        """The fine and the coarse part of a bend, 0 to 127 each. So Apple's guide has it (10.4.5), with the whole number from
        -8192 to 8191 beside them, and nobody has seen it in 13.0.1 yet [guess]. So it is told only if the three agree.
        If not, it stays one of those that can't be read."""
        def numbers(name):
            try:
                found = self.mac.get(cells[name], "AXChildren") or []
                said = [self.mac.get(found[0], one) for one in ("AXValueDescription", "AXDescription", "AXTitle", "AXValue")] if found else []
            except Unread as unread:
                if unread.error != FAILED:
                    raise
                return []
            words = [str(one).replace("−", "-").strip() for one in said if one is not None]
            return [int(float(one)) for one in words if re.fullmatch(r"[-+]?\d+(\.0)?", one)]
        fine, coarse, whole = numbers("Num")[:1], numbers("Val")[:1], numbers("Length")
        if not fine or not coarse or not 0 <= fine[0] <= 127 or not 0 <= coarse[0] <= 127 or coarse[0] * 128 + fine[0] - 8192 not in whole:
            return {}
        return {"number": fine[0], "value": coarse[0]}

    def filled(self, cell):
        """Whether anything is in a cell. Of an empty one Logic says that something went wrong [measured]. That it says more
        of a muted event is a [guess]: nobody has seen one yet."""
        try:
            return bool(self.mac.get(cell, "AXChildren"))
        except Unread as unread:
            if unread.error != FAILED:
                raise
            return False

    def peaks(self, seen):
        """Every strip of the Mixer in the front window, in Logic's order; none if it is closed. The strips in the inspector aren't part of it."""
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            strips = []
            for role, _, inside in self.parts(pid):
                meter = role == "AXLayoutItem" and next((part for part in inside if get(part, "AXDescription") == METER), None)
                if meter:
                    strips.append(self.peak(inside, meter))
            return strips

    def roll(self, seen):
        """The notes in the piano roll of the front window, and whose they are; None if it isn't open."""
        return self.read_again(lambda: self.read_roll(seen))

    def read_roll(self, seen):
        get = self.mac.get
        with self.mac.asking():
            pid = self.logic()
            self.must_be_in_front(pid, seen)
            area = legend = None
            for role, part, inside in self.parts(pid):
                if role == "AXLayoutArea" and self.called(part) == "Piano Roll":
                    area, items = part, inside
                elif role == "AXGroup" and self.called(part) == "Piano Roll legend":
                    legend = [self.called(text) for text in inside if get(text, "AXRole") == "AXStaticText"]
                if area and legend:
                    break
            if not area:
                return None
            if not legend or len(legend) != 2 or not legend[1].startswith("on Track "):
                raise Unread("the piano roll doesn't say as expected which region it shows")
            notes = []
            for i, item in enumerate(items):
                if i % 10 == 0:
                    self.must_be_calm(pid)
                if get(item, "AXRole") != "AXLayoutItem":
                    continue
                said = NOTE.fullmatch(self.called(item))
                octave = int(said[4].replace(",", "")) if said else 0
                pitch = said and (octave - (1 << 64 if octave >> 63 == 1 else 0) + 2) * 12 + STEPS[said[2]] + STEPS[said[3]]
                if not said or not 0 <= pitch < 128:
                    raise Unread("something in the piano roll doesn't say its place and its pitch as expected")
                notes.append({"at": said[1], "pitch": pitch})
            if len(get(area, "AXChildren") or []) != len(items):
                raise Interrupted("the notes changed while they were read")
            return {"region": legend[0], "track": legend[1].removeprefix("on Track "), "notes": notes}

    def must_be_calm(self, pid):
        if self.keyboard(self.mac.app(pid)).get("typing") is not False or self.mac.window_numbers(pid) != self.steady or self.leaving():
            raise Interrupted("someone began to type, or a window came or went, while the window was read")

    def parts(self, pid, shut=lambda inside: False):
        """What is in the front window, with its role and its children: down to regions, strips and notes, but not into the inspector, the tracks, long lists, or what is `shut`."""
        get = self.mac.get
        waiting = [part for part in get(self.main(self.mac.app(pid)), "AXChildren") or [] if get(part, "AXDescription") != "Inspector" and get(part, "AXTitle") != "Inspector"]
        left = 6000
        while waiting:
            part, left = waiting.pop(0), left - 1
            if left < 0:
                raise Unread("the window holds too much to find everything in it")
            if left % 10 == 0:
                self.must_be_calm(pid)
            role = get(part, "AXRole")
            if role in ("AXTable", "AXOutline", "AXBrowser") or (role == "AXGroup" and (get(part, "AXDescription") or "").strip() in (AREA, RAIL)):
                continue
            inside = get(part, "AXChildren") or []
            yield role, part, inside
            if role != "AXLayoutItem" and not shut(inside):
                waiting += inside

    def peak(self, parts, meter):
        """The strip itself can still be called as it was once; its name field has the name that people see [measured]."""
        get = self.mac.get
        name = next((get(part, "AXValue") for part in parts if get(part, "AXRole") == "AXTextField" and get(part, "AXDescription") == "name"), None)
        said, clips = PEAK.fullmatch(get(meter, "AXTitle") or ""), CLIPS.get(get(meter, "AXValue"))
        if not isinstance(name, str) or not said or clips is None:
            raise Unread("a channel strip doesn't say its name and its peak as expected")
        return {"name": name, "clipped": clips, **({"db": float(said[1])} if said[1] else {})}

    def main(self, app):
        """The window in front."""
        found = self.main_of(self.mac.get(app, "AXWindows") or [])
        if found is None:
            raise Unread("no song is in front")
        return found

    def main_of(self, windows):
        """If a plug-in's window is in front, the song's own is meant, as long as there is only one."""
        get = self.mac.get
        main = next((window for window in windows if get(window, "AXMain")), None)
        if main is None or not self.is_plug_in(main):
            return main
        songs = [window for window in windows if get(window, "AXSubrole") == "AXStandardWindow" and get(window, "AXModal") is False]
        return songs[0] if len(songs) == 1 else None

    def is_plug_in(self, window):
        """A plug-in's window calls itself a dialog, but it isn't modal and asks nothing. At its top it has a View menu and a
        switch to bypass the plug-in [seen in Logic 13.0.1 by our neighbours, who drove their own plug-in there]."""
        get = self.mac.get
        if get(window, "AXSubrole") not in DIALOGS or get(window, "AXModal") is not False:
            return False
        near = [(get(part, "AXRole"), {str(get(part, name)).lower() for name in ("AXTitle", "AXDescription")}) for part in get(window, "AXChildren") or []]
        return any(role == "AXMenuButton" and "view" in names for role, names in near) and any("bypass" in names for _, names in near) \
            and all(role != "AXSheet" for role, _ in near)

    def group(self, app, name, missing):
        """The part of the front window that is called this: level by level, and never inside regions, strips or long lists."""
        get, level, left = self.mac.get, [self.main(app)], 3000
        while level:
            below = []
            for element in level:
                left -= 1
                if left < 0:
                    break
                role = get(element, "AXRole")
                called = (get(element, "AXDescription") or "").strip() if role == "AXGroup" else ""
                if called == name:
                    return element
                if role not in ("AXLayoutItem", "AXTable", "AXOutline", "AXBrowser") and called != AREA:
                    below += get(element, "AXChildren") or []
            level = below
        raise Unread(f"the front window shows {missing}, or Logic isn't in English")

    def switches(self, header, track):
        """Adds what the header's switches say. Returns whether it is a closed stack: its tracks have no headers."""
        get, shut = self.mac.get, False
        for child in get(header, "AXChildren") or []:
            role = get(child, "AXRole")
            if role == "AXDisclosureTriangle":
                shut = get(child, "AXValue") != 1
            elif role == "AXCheckBox":
                switch, value = SWITCHES.get(get(child, "AXDescription")), get(child, "AXValue")
                if switch and value in (0, 1):  # -1: silenced by another track's solo
                    track[switch] = value == 1
        if track.get("solo") and not track.get("mute"):
            track.pop("mute", None)  # a soloed track shows its own mute as off, even if it is on
        return shut

    def logic(self):
        found = self.mac.logics()
        if len(found) != 1:
            raise Unread("More than one Logic Pro is running" if found else "Logic Pro isn't running")
        return found[0]

    def look(self, pid):
        """What is in front. What is left out could not be read. With a plug-in's window in front it is told as well: the Edit
        menu is another one then, without Select, and Undo is the plug-in's [measured]."""
        if self.mac.screen_locked():  # then Logic seems to have one nameless, empty window [measured]
            raise Unread("The screen is locked")
        get, app = self.mac.get, self.mac.app(pid)
        front = self.their_turn(app)
        if front.get("typing") is not False:
            return front
        try:
            if self.wait_until_steady(pid):  # that took a while
                front = self.their_turn(app)
                if front.get("typing") is not False:
                    return front
            windows = get(app, "AXWindows")
            if windows is None:
                return front
            dialogs = [dialog for window in windows for dialog in self.dialogs_in(window)]
            front["dialog"] = " / ".join(self.words(dialog) for dialog in dialogs) if dialogs else None
            main = self.main_of(windows)
            if get(app, "AXFrontmost") is False:
                front["background"] = True
            if any(get(window, "AXMain") and self.is_plug_in(window) for window in windows):
                front["plugIn"] = True
            if not windows:
                front.update(title="", project=None)
            elif main is not None and main not in dialogs:
                title, document = get(main, "AXTitle"), get(main, "AXDocument")
                if title:
                    front["title"] = title
                front["project"] = unquote(urlparse(document).path) if document else None
        except Unread:
            pass
        return front

    def keyboard(self, app):
        """Whether someone may be typing. Always read this before anything else."""
        try:
            return {"typing": has_keyboard(self.mac, app)[1] in TEXT_FIELDS}
        except Unread as unread:
            return {"silent": True} if unread.error == NO_ANSWER and self.silent(app) else {}

    def silent(self, app):
        """Whether Logic doesn't answer the plainest question either. Then it stands still, and everything else would only cost seconds.
        For a minute and more it did that while macOS didn't bring the window for a file's name [measured]."""
        try:
            self.mac.get(app, "AXWindows")
        except Unread as unread:
            return unread.error == NO_ANSWER
        return False

    def must_be_in_front(self, pid, seen, behind=False):
        now = self.look(pid)
        if now.get("typing") is not False:
            raise Refused("Someone is typing in Logic" if now.get("typing") else STILL if now.get("silent") else UNSEEN)
        for key in ("project", "title", "dialog"):
            if key not in now or key not in seen or now[key] != seen[key]:
                raise Refused(f"What is in front in Logic is not what was seen before ({key})")
        if now["dialog"] is not None and not behind:
            raise Refused("A dialog is open in Logic")

    def wait_until_steady(self, pid):
        """Returns whether it had to wait. If the windows are the ones from last time, it doesn't."""
        before, start = self.mac.window_numbers(pid), self.now()
        if before == self.steady:
            return False
        since = start
        while self.now() - since <= 1:
            if self.now() - start > 10:
                raise Unread("Logic's windows keep coming and going")
            self.sleep(0.2)
            windows = self.mac.window_numbers(pid)
            if windows != before:
                before, since = windows, self.now()
        self.steady = before
        return True

    def dialogs_in(self, window):
        get = self.mac.get
        if get(window, "AXRole") == "AXHelpTag":  # the mouse rests on something; it doesn't say whether it is modal [measured]
            return
        if self.is_plug_in(window):
            return
        modal = get(window, "AXModal")
        if modal or get(window, "AXSubrole") in DIALOGS:
            yield window
        elif modal is None:
            raise Unread("Logic did not say whether a window is a dialog")
        for child in get(window, "AXChildren") or []:
            if get(child, "AXRole") == "AXSheet":
                yield child

    def words(self, dialog):
        """What a dialog says: its texts from the top, else its title."""
        get, texts, waiting, left = self.mac.get, [], [dialog], 300
        while waiting and left:
            element, left = waiting.pop(0), left - 1
            text = get(element, "AXValue") if get(element, "AXRole") == "AXStaticText" else None
            if isinstance(text, str) and text.strip():
                texts.append(text.strip())
            waiting[:0] = get(element, "AXChildren") or []
        return " ".join(texts) or get(dialog, "AXTitle") or "a dialog without a text"

    def menu_item(self, app, path):
        """Found without opening the menu."""
        get = self.mac.get
        level = get(get(app, "AXMenuBar"), "AXChildren") or []
        for i, name in enumerate(path):
            found = [item for item in level if get(item, "AXTitle") == name]
            if len(found) != 1:
                raise Refused(f"Logic has {'more than one' if found else 'no'} menu item {' > '.join(path[:i + 1])}")
            if i < len(path) - 1:
                level = [item for menu in get(found[0], "AXChildren") or [] for item in get(menu, "AXChildren") or []]
        return found[0]
