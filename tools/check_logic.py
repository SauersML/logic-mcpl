#!/usr/bin/env python3
"""Ask a real Logic Pro whether what logic-mcpl believes about it is true.

    python3 tools/check_logic.py look       reads only: version, focus, windows, menus
    python3 tools/check_logic.py surface    opens our two MIDI ports and writes down everything Logic says to them
    python3 tools/check_logic.py self-test  the parts that need no Mac

Permissions
    Accessibility, for the terminal this runs in: lets it read Logic's windows and menus. Without it `look`
    tells only the version, and `surface` refuses, because it can't see whether a project is open.
    Nothing else: MIDI ports need no permission, and Automation and Screen Recording are not used.

What it does and doesn't do
    It needs Python 3.9 or newer and nothing to install. It opens no network connection, types no keys, presses
    nothing in Logic and starts no program but `pgrep` and `ps`. `surface` refuses while a project is open.
    `look` never prints the names of projects. `surface` writes down what Logic shows on a control surface:
    if you open a project while it listens, that project's track names are in the report and in the log.

Each line starts with YES, NO, "?" (could not tell) or SEEN (just what was there).
"""
import argparse, ctypes, json, platform, plistlib, struct, subprocess, sys, tempfile, time
from ctypes import POINTER, byref, c_bool, c_char_p, c_double, c_float, c_int32, c_long, c_uint16, c_uint32, c_void_p
from pathlib import Path

PORT = "logic-mcpl"
PORT_IDS = (0x4C4D4350, 0x4C4D4351)  # fixed, so that Logic knows our ports again after a restart

TEXT_FIELDS = ("AXTextField", "AXTextArea", "AXComboBox")

# The menus to print as Logic spells them. Others hold names of projects: Open Recent, Project Alternatives, Window.
PRINTED = [("File",), ("File", "Import"), ("File", "Export"), ("File", "Bounce"), ("Edit",), ("Track",), ("Navigate",), ("Record",),
           ("Logic Pro", "Control Surfaces")]
CLOSE_PROJECT = ("File", "Close Project")
# The menu items our tools want to use, as English Logic is believed to write them.
PLANNED = [
    ("Logic Pro", "Control Surfaces", "Setup…"),
    ("File", "New"), ("File", "Open…"), CLOSE_PROJECT, ("File", "Save A Copy As…"),
    ("File", "Import", "MIDI File…"), ("File", "Export", "Selection as MIDI File…"),
    ("File", "Bounce", "Project or Section…"), ("Edit", "Paste"),
    ("Track", "New Tracks…"), ("Track", "New Software Instrument Track"), ("Track", "Rename Track"),
]


class Unread(Exception):
    """Logic or macOS did not say. This must never be taken for "there is none"."""


def say(mark, claim, seen=""):
    print(f"{mark:4} {claim}{': ' + str(seen) if seen != '' else ''}", flush=True)


# ---- macOS: strings, windows, menus (read only) -------------------------------------------------

class Mac:
    def __init__(self):
        frameworks = "/System/Library/Frameworks/"
        self.cf = cf = ctypes.CDLL(frameworks + "CoreFoundation.framework/CoreFoundation")
        self.ax = ax = ctypes.CDLL(frameworks + "ApplicationServices.framework/ApplicationServices")
        for lib, name, result, *arguments in (
            (cf, "CFStringCreateWithCString", c_void_p, c_void_p, c_char_p, c_uint32),
            (cf, "CFStringGetCString", c_bool, c_void_p, c_void_p, c_long, c_uint32),
            (cf, "CFStringGetLength", c_long, c_void_p), (cf, "CFGetTypeID", c_long, c_void_p),
            (cf, "CFBooleanGetValue", c_bool, c_void_p), (cf, "CFArrayGetCount", c_long, c_void_p),
            (cf, "CFArrayGetValueAtIndex", c_void_p, c_void_p, c_long),
            (cf, "CFNumberGetValue", c_bool, c_void_p, c_long, c_void_p),
            (cf, "CFDictionaryGetValue", c_void_p, c_void_p, c_void_p),
            (ax, "AXIsProcessTrusted", c_bool), (ax, "AXUIElementCreateApplication", c_void_p, c_int32),
            (ax, "AXUIElementCopyAttributeValue", c_int32, c_void_p, c_void_p, POINTER(c_void_p)),
            (ax, "AXUIElementSetMessagingTimeout", c_int32, c_void_p, c_float),
            (ax, "CGSessionCopyCurrentDictionary", c_void_p),
            (ax, "CGWindowListCopyWindowInfo", c_void_p, c_uint32, c_uint32),
        ):
            function = getattr(lib, name)
            function.restype, function.argtypes = result, arguments
        self.types = {}
        for kind in ("String", "Boolean", "Array", "Number"):
            get_id = getattr(cf, f"CF{kind}GetTypeID")
            get_id.restype = c_long
            self.types[get_id()] = kind

    # Objects are never released: this script lives for a minute.
    def text(self, value):
        return self.cf.CFStringCreateWithCString(None, value.encode(), 0x08000100)

    def value(self, ref):
        """A CF object as a Python value; windows, buttons and the like stay references."""
        kind = self.types.get(self.cf.CFGetTypeID(ref)) if ref else None
        if kind == "String":
            room = self.cf.CFStringGetLength(ref) * 4 + 1
            buffer = ctypes.create_string_buffer(room)
            self.cf.CFStringGetCString(ref, buffer, room, 0x08000100)
            return buffer.value.decode()
        if kind == "Boolean":
            return bool(self.cf.CFBooleanGetValue(ref))
        if kind == "Number":
            number = c_double()
            self.cf.CFNumberGetValue(ref, 13, byref(number))
            return number.value
        if kind == "Array":
            return [self.value(self.cf.CFArrayGetValueAtIndex(ref, i)) for i in range(self.cf.CFArrayGetCount(ref))]
        return ref

    def get(self, element, attribute):
        """One attribute, or None if it has no value or doesn't exist. Anything else that goes wrong raises Unread."""
        out = c_void_p()
        error = self.ax.AXUIElementCopyAttributeValue(element, self.text(attribute), byref(out))
        if error in (-25205, -25212):
            return None
        if error:
            raise Unread(f"Logic did not say what {attribute} is (error {error})")
        return self.value(out.value)

    def screen_locked(self):
        session = self.ax.CGSessionCopyCurrentDictionary()
        return bool(session and self.cf.CFDictionaryGetValue(session, self.text("CGSSessionScreenIsLocked")))

    def window_numbers(self, pid):
        """The program's windows as the window server counts them. Logic itself is not asked."""
        found = self.ax.CGWindowListCopyWindowInfo(0, 0)
        if not found:
            raise Unread("macOS gives no list of windows")
        entry = self.cf.CFDictionaryGetValue
        owner, number = self.text("kCGWindowOwnerPID"), self.text("kCGWindowNumber")
        return sorted(self.value(entry(w, number)) for w in self.value(found) if self.value(entry(w, owner)) == pid)

    def wait_until_steady(self, pid):
        """Logic once crashed when it was asked for its windows while one was opening. So wait until none comes or goes."""
        before, since, start = None, 0, time.time()
        while time.time() - start < 10:
            now = self.window_numbers(pid)
            if now != before:
                before, since = now, time.time()
            elif time.time() - since > 1:
                return
            time.sleep(0.2)
        raise Unread("Logic's windows keep coming and going")

    def app(self, pid):
        element = self.ax.AXUIElementCreateApplication(pid)
        self.ax.AXUIElementSetMessagingTimeout(element, 3.0)
        return element


def run(*command):
    return subprocess.run(command, capture_output=True, text=True).stdout.strip()


def find_logic():
    """(pid or None, version, bundle id) of the running Logic, else of the installed one."""
    pids = run("pgrep", "-x", "Logic Pro( X)?").split()
    if len(pids) > 1:
        sys.exit("More than one Logic Pro is running. Stopping here.")
    pid = int(pids[0]) if pids else None
    found = [Path(run("ps", "-o", "comm=", "-p", str(pid))).parents[1]] if pid else \
        [app / "Contents" for app in sorted(Path("/Applications").glob("Logic Pro*.app"))]
    for contents in found:
        info = plistlib.loads((contents / "Info.plist").read_bytes())
        return pid, info.get("CFBundleShortVersionString"), info.get("CFBundleIdentifier")
    return None, None, None


def children(mac, element):
    return mac.get(element, "AXChildren") or []


def typing_role(mac, app):
    """Read before anything else. The role of what has the keyboard, and whether someone may be typing in it."""
    focused = mac.get(app, "AXFocusedUIElement")
    role = mac.get(focused, "AXRole") if focused else None
    return role or "none", role in TEXT_FIELDS


def menu_items(mac, app, path=()):
    """The items of a menu as (title, element), without opening it: () is the menu bar itself. None if there is no such menu."""
    bar = mac.get(app, "AXMenuBar")
    if bar is None:
        raise Unread("Logic shows no menu bar")
    level = [(mac.get(item, "AXTitle") or "", item) for item in children(mac, bar)]
    for name in path:
        element = next((item for title, item in level if title == name), None)
        if element is None:
            return None
        level = [(mac.get(item, "AXTitle") or "", item) for menu in children(mac, element) for item in children(mac, menu)]
    return level


def can_be_chosen(mac, app, path):
    """True, False if greyed out, or None if no such item is seen without opening the menu."""
    item = next((item for title, item in menu_items(mac, app, path[:-1]) or [] if title == path[-1]), None)
    return None if item is None else mac.get(item, "AXEnabled")


def described(mac, title, item):
    """"Save ⌘S", in brackets if greyed out."""
    key, bits = mac.get(item, "AXMenuItemCmdChar"), int(mac.get(item, "AXMenuItemCmdModifiers") or 0)
    held = "".join(sign for bit, sign in ((4, "⌃"), (2, "⌥"), (1, "⇧")) if bits & bit) + ("" if bits & 8 else "⌘")
    title = title if not title.startswith(("Undo ", "Redo ")) else title[:5] + "…"  # the rest may hold a name
    text = f"{title} {held}{key}" if key else title
    return text if mac.get(item, "AXEnabled") else f"[{text}]"


def windows(mac, app):
    found = mac.get(app, "AXWindows")
    if found is None:
        raise Unread("Logic gives no list of windows")
    return [{
        "kind": mac.get(window, "AXSubrole") or mac.get(window, "AXRole"),
        "modal": mac.get(window, "AXModal"), "main": mac.get(window, "AXMain"),
        "document": mac.get(window, "AXDocument"), "title": mac.get(window, "AXTitle"),
        "sheet": any(mac.get(child, "AXRole") == "AXSheet" for child in children(mac, window)),
    } for window in found]


# ---- MIDI -----------------------------------------------------------------------------------------

def read_packets(address, arm=platform.machine() == "arm64"):
    """The bytes in a CoreMIDI packet list. On ARM each packet starts at a multiple of four."""
    count, at, data = c_uint32.from_address(address).value, address + 4, b""
    for _ in range(count):
        length = c_uint16.from_address(at + 8).value
        data += ctypes.string_at(at + 10, length)
        at += 10 + length
        if arm:
            at = (at + 3) & ~3
    return data


def write_packet(message):
    return struct.pack("<IQH", 1, 0, len(message)) + message


class Splitter:
    """Cuts a stream of MIDI bytes into whole messages; a SysEx may arrive in pieces."""
    def __init__(self):
        self.part = b""

    def feed(self, data):
        for byte in data:
            if byte >= 0xF8 or (byte < 0x80 and not self.part):
                continue
            if byte >= 0x80 and byte != 0xF7:
                self.part = b""
            self.part += bytes([byte])
            status = self.part[0]
            if status == 0xF0 and byte != 0xF7:
                continue
            if status == 0xF0 or (status >= 0x80 and len(self.part) == (2 if 0xC0 <= status < 0xE0 else 3)):
                yield self.part
                self.part = self.part[:1] if status < 0xF0 else b""


class Ports:
    """A virtual MIDI input and output, as a control surface has them."""
    def __init__(self, mac, listener):
        self.midi = midi = ctypes.CDLL("/System/Library/Frameworks/CoreMIDI.framework/CoreMIDI")
        midi.MIDIClientCreate.argtypes = [c_void_p, c_void_p, c_void_p, POINTER(c_uint32)]
        midi.MIDIReceived.argtypes = [c_uint32, c_char_p]
        midi.MIDIObjectSetIntegerProperty.argtypes = [c_uint32, c_void_p, c_int32]
        midi.MIDIObjectGetStringProperty.argtypes = [c_uint32, c_void_p, POINTER(c_void_p)]
        midi.MIDISourceCreate.argtypes = [c_uint32, c_void_p, POINTER(c_uint32)]
        callback = ctypes.CFUNCTYPE(None, c_void_p, c_void_p, c_void_p)
        midi.MIDIDestinationCreate.argtypes = [c_uint32, c_void_p, callback, c_void_p, POINTER(c_uint32)]
        self.mac, splitter = mac, Splitter()
        self.callback = callback(lambda packets, *_: [listener(m) for m in splitter.feed(read_packets(packets))])

    def named(self, name):
        """How many MIDI ports exist already whose name begins like this."""
        midi, key, count = self.midi, c_void_p.in_dll(self.midi, "kMIDIPropertyName"), 0
        for number, get in ((midi.MIDIGetNumberOfSources, midi.MIDIGetSource),
                            (midi.MIDIGetNumberOfDestinations, midi.MIDIGetDestination)):
            for i in range(number()):
                out = c_void_p()
                midi.MIDIObjectGetStringProperty(get(i), key, byref(out))
                count += str(self.mac.value(out.value)).startswith(name)
        return count

    def open(self):
        midi, name = self.midi, self.mac.text(PORT)
        self.client, self.out, self.into = c_uint32(), c_uint32(), c_uint32()
        errors = (midi.MIDIClientCreate(name, None, None, byref(self.client)),
                  midi.MIDISourceCreate(self.client, name, byref(self.out)),
                  midi.MIDIDestinationCreate(self.client, name, self.callback, None, byref(self.into)))
        if any(errors):
            sys.exit(f"Stopping: macOS would not make the MIDI ports {errors}.")
        key = c_void_p.in_dll(midi, "kMIDIPropertyUniqueID")
        errors = [midi.MIDIObjectSetIntegerProperty(port, key, number) for port, number in zip((self.out, self.into), PORT_IDS)]
        say("NO" if any(errors) else "YES", "our MIDI ports have the numbers by which Logic can know them again", errors if any(errors) else "")

    def close(self):
        """After this nothing more arrives."""
        self.midi.MIDIClientDispose(self.client)

    def send(self, message):
        self.midi.MIDIReceived(self.out, write_packet(message))


class Surface:
    """What a Mackie Control would show now. Written from the Logic Control manual, chapter 13."""
    LIGHTS = {0x28: "TRACK", 0x29: "SEND", 0x2A: "PAN", 0x2B: "PLUG-IN", 0x2C: "EQ", 0x2D: "INSTRUMENT", 0x32: "FLIP",
              0x33: "GLOBAL VIEW", 0x4A: "READ", 0x4B: "WRITE", 0x4C: "TRIM", 0x4D: "TOUCH", 0x4E: "LATCH", 0x4F: "GROUP",
              0x50: "SAVE", 0x51: "UNDO", 0x54: "MARKER", 0x55: "NUDGE", 0x56: "CYCLE", 0x57: "DROP", 0x58: "REPLACE",
              0x59: "CLICK", 0x5A: "SOLO", 0x5B: "REWIND", 0x5C: "FORWARD", 0x5D: "STOP", 0x5E: "PLAY", 0x5F: "RECORD",
              0x64: "ZOOM", 0x65: "SCRUB", 0x71: "SMPTE", 0x72: "BEATS", 0x73: "ANY SOLO"}

    def __init__(self):
        self.lcd, self.lights, self.faders, self.rings = bytearray(b" " * 112), {}, {}, {}
        self.digits, self.meters, self.asked, self.other = [" "] * 12, 0, [], []

    def feed(self, message):
        kind, rest = message[0], message[1:]
        if kind == 0xF0 and message[1:4] == b"\x00\x00\x66" and len(message) > 6:
            command, data = message[5], message[6:-1]
            if command == 0x12 and data:
                self.lcd[data[0]:data[0] + len(data) - 1] = data[1:]
                del self.lcd[112:]
            elif command in (0x00, 0x13):
                self.asked.append(f"{message[4]:02x}:{command:02x}")
            else:
                self.other.append(message[4:-1].hex(" "))
        elif kind == 0x90:
            self.lights[rest[0]] = rest[1]
        elif kind & 0xF0 == 0xE0:
            self.faders[kind & 15] = rest[0] | rest[1] << 7
        elif kind == 0xB0 and 0x40 <= rest[0] <= 0x4B:
            code = rest[1] & 0x3F
            self.digits[rest[0] - 0x40] = chr(code + 0x40 if code < 0x20 else code) + ("." if rest[1] & 0x40 else "")
        elif kind == 0xB0 and 0x30 <= rest[0] <= 0x37:
            self.rings[rest[0] - 0x30] = rest[1]
        elif kind == 0xD0:
            self.meters += 1
        else:
            self.other.append(message.hex(" "))

    def lit(self):
        strip = ("REC", "SOLO", "MUTE", "SELECT")
        return [self.LIGHTS.get(i) or (f"{strip[i // 8]} {i % 8 + 1}" if i < 32 else f"{i:02x}")
                + (" (blinking)" if state == 1 else "") for i, state in sorted(self.lights.items()) if state]

    def show(self):
        line = self.lcd.decode("ascii", "replace")
        say("SEEN", "display, upper row", repr(line[:56]))
        say("SEEN", "display, lower row", repr(line[56:]))
        say("SEEN", "time display", repr("".join(reversed(self.digits[:10]))))
        say("SEEN", "mode display", repr("".join(reversed(self.digits[10:]))))
        say("SEEN", "lights on", ", ".join(self.lit()) or "none")
        say("SEEN", "faders", dict(sorted(self.faders.items())))
        say("SEEN", "knob rings", dict(sorted(self.rings.items())))
        say("SEEN", "level meter messages", self.meters)
        say("SEEN", "questions to the surface (model:command)", ", ".join(self.asked) or "none")
        say("SEEN", "other messages", "; ".join(dict.fromkeys(self.other)) or "none")


# ---- the steps --------------------------------------------------------------------------------------

def look():
    """Print what can be learned by reading. Returns (windows, can a project be closed), or None if Logic can't be looked at."""
    mac, (pid, version, bundle) = Mac(), find_logic()
    say("SEEN", "macOS", f"{platform.mac_ver()[0]} on {platform.machine()}")
    say("SEEN" if version else "NO", "Logic Pro", f"{version}, {bundle}, {'running' if pid else 'not running'}" if version else "not installed")
    allowed, locked = mac.ax.AXIsProcessTrusted(), mac.screen_locked()
    say("YES" if allowed else "NO", "this terminal may use Accessibility")
    say("NO" if locked else "YES", "the screen is unlocked")
    say("SEEN", f"MIDI ports whose name begins with {PORT}", Ports(mac, None).named(PORT))
    if not (pid and allowed) or locked:
        return None
    app = mac.app(pid)
    role, typing = typing_role(mac, app)
    say("SEEN", "keyboard focus", role)
    if typing:
        sys.exit("\nStopping: the keyboard is in a text field, so someone may be typing. Nothing more was read.")
    mac.wait_until_steady(pid)
    open_windows = windows(mac, app)
    say("SEEN", "windows", len(open_windows))
    for window in open_windows:
        say("SEEN", "window", f"{window['kind']}, modal {window['modal']}, main {window['main']}, sheet {window['sheet']}, "
            f"{'has' if window['document'] else 'no'} document, {'has a' if window['title'] else 'no'} title")
    say("SEEN", "menu bar", " | ".join(title for title, _ in menu_items(mac, app)))
    for path in PRINTED:
        items = menu_items(mac, app, path)
        say("?" if items is None else "SEEN", "menu " + " > ".join(path), "not seen without opening the menu" if items is None else
            " | ".join(described(mac, title, item) for title, item in items if title))
    for path in PLANNED:
        chosen = can_be_chosen(mac, app, path)
        say("?" if chosen is None else "YES", "there is " + " > ".join(path),
            "not seen without opening the menu" if chosen is None else "can be chosen" if chosen else "greyed out")
    return open_windows, can_be_chosen(mac, app, CLOSE_PROJECT)


def why_not_empty(seen):
    """Why we can't be sure that Logic is running with no project open, or None. Two witnesses must agree."""
    if seen is None:
        return "Logic must be running and unlocked, and this terminal must be allowed to see its windows"
    open_windows, can_close = seen
    if any(window["document"] or window["kind"] == "AXStandardWindow" for window in open_windows):
        return "a project seems to be open. Close it yourself first; this step wants Logic empty"
    if can_close is None:
        return "could not find File > Close Project, which would tell whether a project is open"
    return "Logic offers to close a project, so one seems to be open, perhaps on another desktop" if can_close else None


def surface(seconds, answer):
    why = why_not_empty(look())
    if why:
        sys.exit(f"\nStopping: {why}.")
    ports = Ports(Mac(), lambda message: heard(message))
    if ports.named(PORT):
        sys.exit(f"\nStopping: another program already has MIDI ports named {PORT}. Two at once would take each other's messages.")
    shown, start = Surface(), time.time()
    log = Path(tempfile.mkdtemp(prefix="logic-mcpl-")) / "surface.jsonl"
    print(f"""
For {seconds} s two MIDI ports named "{PORT}" are open. If Logic does not know them yet, please add them by hand:
  1. Logic Pro > Control Surfaces > Setup…
  2. New > Install… > Mackie Control > Add
  3. Choose "{PORT}" as its output port and as its input port.
Please open no project of your own meanwhile: its track names would be in the report.

What stays in Logic afterwards: the Mackie Control you added, and Logic may remember our port names. To take it
out again, select it in the same Setup window and delete it. This script changes nothing in Logic's settings.
""", flush=True)
    with log.open("w") as file:
        def note(way, message):
            file.write(json.dumps([round(time.time() - start, 4), way, message.hex(" ")]) + "\n")

        def heard(message):
            note("logic", message)
            shown.feed(message)
            if answer and message[:4] == b"\xf0\x00\x00\x66" and message[5:] in (b"\x00\xf7", b"\x13\x00\xf7"):
                body = b"\x01LMCPL01\x01\x02\x03\x04" if message[5] == 0 else b"\x14V3.0 "
                reply = message[:5] + body + b"\xf7"
                note("us", reply)
                ports.send(reply)

        ports.open()
        try:
            time.sleep(seconds)
        except KeyboardInterrupt:
            pass
        finally:
            ports.close()
    shown.show()
    print(f"\nEvery byte is in {log}")


def self_test():
    packets = struct.pack("<I", 2) + write_packet(b"\x90\x10\x7f")[4:] + b"\0" * 3 + write_packet(b"\xe0\x1b\x61")[4:]
    buffer = ctypes.create_string_buffer(packets)
    assert read_packets(ctypes.addressof(buffer), arm=True) == b"\x90\x10\x7f\xe0\x1b\x61"
    splitter, surface = Splitter(), Surface()
    names = b"DelCls " * 3 + b"StdGrn " * 5
    pieces = (b"\x05\xf0\x00\x00\x66\x14\x12\x00" + names[:20], names[20:] + b"\xf7\x90\x5e", b"\x7f\x5d\x00\xf8",
              b"\xe0\x1b\x61\xd0\x10\xb0\x49\x71\xf0\x00\x00\x66\x14\x13\x00\xf7\xb0\x30\x56")
    messages = [message for piece in pieces for message in splitter.feed(piece)]
    for message in messages:
        surface.feed(message)
    assert len(messages) == 8, messages
    assert surface.lcd[:56] == names
    assert surface.lit() == ["PLAY"] and surface.lights[0x5D] == 0
    assert surface.faders == {0: 12443} and surface.rings == {0: 0x56} and surface.meters == 1
    assert surface.digits[9] == "1." and surface.asked == ["14:13"] and not surface.other

    class Answers:  # stands in for macOS, which answers every question with this error
        def AXUIElementCopyAttributeValue(self, *_):
            return self.error
    mac = Mac.__new__(Mac)
    mac.ax, mac.text = Answers(), lambda text: text
    for error in (-25200, -25201, -25202, -25204, -25205, -25208, -25211, -25212):
        mac.ax.error = error
        try:
            windows(mac, None)
        except Unread:
            continue
        raise AssertionError(f"error {error} was taken for: no windows")
    project, chooser = {"document": None, "kind": "AXStandardWindow"}, {"document": None, "kind": "AXDialog"}
    assert why_not_empty(([], False)) is None and why_not_empty(([chooser], False)) is None
    assert all(why_not_empty(seen) for seen in (None, ([], None), ([], True), ([project], False), ([chooser, project], False)))
    print("self-test passed")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("step", choices=["look", "surface", "self-test"])
    options.add_argument("--seconds", type=int, default=120, help="how long `surface` listens")
    options.add_argument("--answer", action="store_true", help="`surface` answers Logic's questions as a real Mackie Control would")
    chosen = options.parse_args()
    if chosen.step != "self-test" and sys.platform != "darwin":
        sys.exit("This step needs a Mac.")
    try:
        if chosen.step == "self-test":
            self_test()
        elif chosen.step == "look":
            look()
        else:
            surface(chosen.seconds, chosen.answer)
    except Unread as what:
        sys.exit(f"\nStopping: could not tell. {what}.")
