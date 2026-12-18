#!/usr/bin/env python3
"""logic-mcpl's hands and eyes on this Mac. Node can't open MIDI ports or look at windows by itself, so this does it.

Started by wires.ts, not by a person. Needs Python 3.9 or newer and nothing to install. It opens no network
connection and starts no program, except macOS's own /usr/bin/open to hand Logic a song. The only files it writes are
sounds for one plug-in, into the one folder that presets.py names, and never over a file that isn't ours.

One JSON object on each line.
    in    {"to": "surface", "bytes": "905e7f", "at": 81234.5}
          {"id": 1, "do": "front"}
          {"id": 2, "do": "menu", "path": ["File", "New"], "seen": {what front answered}}
          {"id": 20, "do": "playhead", "place": [5, 1, 1, 1], "seen": {what front answered}}
          {"id": 20, "do": "faster", "to": 92.5, "seen": {what front answered}}: the tempo, up or down
          {"id": 3, "do": "tracks", "seen": {what front answered}}
          {"id": 22, "do": "track", "track": {"number": 3, "name": "Bass"}, "before": [{"number": 1, "name": "Kick"}], "seen": {what front answered}}; "before" are the tracks that were selected when we last looked
          {"id": 26, "do": "calm", "before": [{"number": 1, "name": "Kick"}], "seen": {what front answered}}   before the desk selects a track
          {"id": 23, "do": "flip", "wanted": [{"track": {"number": 3, "name": "Bass"}, "switch": "armed", "on": true}, …], "seen": {what front answered}}
          {"id": 24, "do": "modes", "seen": {what front answered}}
          {"id": 4, "do": "check"}
          {"id": 4, "do": "quiet"}   before each button of the desk, if LOGIC_MCPL_QUIET is set: waits for that, and answers whether it had to. "most": 0 doesn't wait
          {"callOff": 4}   nobody waits for the answer to that order any more, so it doesn't wait for LOGIC_MCPL_QUIET either
          {"id": 5, "do": "tempo", "seen": {what front answered}}
          {"id": 6, "do": "regions", "seen": {what front answered}, "track": 3}; without a track, those of all tracks
          {"id": 7, "do": "open", "path": "/Music/A.logicx", "seen": {what front answered}}
          {"id": 8, "do": "photo", "seen": {what front answered}}
          {"id": 9, "do": "peaks", "seen": {what front answered}}, or "output" for the output alone, without the Mixer
          {"id": 9, "do": "bounce", "seen": {what front answered}}   opens the Bounce window with the output's own button
          {"id": 10, "do": "panes", "seen": {what front answered}}
          {"id": 13, "do": "views", "seen": {what front answered}}
          {"id": 19, "do": "drag", "seen": {what front answered}}
          {"id": 12, "do": "roll", "seen": {what front answered}}
          {"id": 16, "do": "events", "seen": {what front answered}, "piece": {"from": 0, "most": 100}}; without a piece, all rows
          {"id": 16, "do": "markers", "seen": {what front answered}}
          {"id": 17, "do": "tab", "name": "Event", "seen": {what front answered}}
          {"id": 18, "do": "choose", "region": {one that regions answered}, "seen": {what front answered}}
          {"id": 25, "do": "repick", "regions": [some that regions answered], "seen": {what front answered}}
          {"id": 11, "do": "pane", "name": "Mixer", "shown": true, "seen": {what front answered}}
          {"id": 20, "do": "lane", "seen": {...}, "parameter": "Cutoff", "plugin": "Retro Synth"}; without a plug-in it is one of the channel strip, like "Volume"
          {"id": 14, "do": "strip", "seen": {what front answered}}
          {"id": 15, "do": "insert", "seen": {...}, "slot": {"track": "Bass", "holds": "E-Piano"}, "item": ["Sculpture"]}, or "load"
          {"id": 15, "do": "add", "seen": {...}, "slot": {"track": "Bass", "effects": ["Comp"]}, "item": ["Reverb", "ChromaVerb"]}
          {"id": 15, "do": "remove", "seen": {...}, "slot": {"track": "Bass", "effects": ["Comp", "Chroma"], "at": 1}}
          {"id": 15, "do": "rename", "seen": {...}, "track": {"number": 3, "name": "Inst 3"}, "to": "Bass"}
          {"id": 15, "do": "name_marker", "seen": {...}, "from": "Marker 3", "to": "Chorus"}, for the one at the playhead
          {"id": 16, "do": "knobs", "seen": {...}, "slot": {"track": "Bass", "holds": "E-Piano"}}; "effect": 0 in it for the first effect. "only": {"name": "Cutoff", "row": 12} for one knob, "row" if it was read before. "keep": true leaves the window open
          {"id": 17, "do": "turn", "seen": {...}, "track": "Bass", "knob": {"name": "Cutoff", "row": 12}, "to": 242}, then {"do": "shut", "seen": {...}, "track": "Bass", "drawn": true}
          {"id": 21, "do": "still", "seen": {...}, "track": "Bass", "knob": {"name": "Cutoff", "row": 12}} says how it stands in that same window
          {"id": 18, "do": "offer", "sound": "/Songs/A/sounds/Pad.aupreset", "plug_in": "Patina Test", "inside": ["logic-mcpl", "A"]}
    out   {"ready": true, "windows": true}, or {"failed": "why"} and the end; windows: whether Accessibility is allowed
          {"from": "surface", "bytes": "905d7f", "at": 81234.5}
          {"id": 1, "result": {...}}, or {"id": 1, "error": "why"}; for menu an error means that nothing was pressed,
          and for playhead and faster that nothing was moved, unless it says where it stands now
`at` is in milliseconds on the clock that Node's process.hrtime() reads too. Going in it may be missing. It is the
moment a note was meant for: the note leaves at once, and says that it was played then.
When the input ends, whatever is still held is let go, and the ports close.
"""
import ctypes, json, os, platform, queue, signal, struct, sys, threading, time, traceback
from ctypes import POINTER, byref, c_char_p, c_int32, c_uint16, c_uint32, c_uint64, c_void_p

sys.dont_write_bytecode = True  # nothing appears beside this program
import by_path, dialog, lanes, modes, playhead, plug_in, presets, sends, slots, tempo, tracks_menu
from front import BUTTON, Front
from menus import menus
from uninvited import Uninvited
from windows import Again, Halfway, Mac, Refused, Unread, Windows

# Logic asks on both who we are. Only the surface may answer: from the keys, it could make Logic add a second one.
# Logic knows a port again by its number. Those of the surface are also in tools/check_logic.py, with which it is set up.
PORTS = {
    "surface": ("logic-mcpl", (0x4C4D4350, 0x4C4D4351)),
    "keys": ("logic-mcpl keys", (0x4C4D4352, 0x4C4D4353)),
}
WHO_ARE_YOU = bytes.fromhex("f00000661400f7")  # with this Logic begins its greeting
TAKEN = "Another program has our MIDI ports, perhaps a second logic-mcpl or check_logic.py. Only one at a time can talk to Logic."


class Failed(Exception):
    """Why there are no ports, as a sentence."""


class Splitter:
    """Cuts a stream of MIDI bytes into whole messages; a SysEx may arrive in pieces."""
    def __init__(self):
        self.part = b""

    def feed(self, data):
        for byte in data:
            if byte >= 0xF8 or (byte < 0x80 and not self.part) or (byte == 0xF7 and self.part[:1] != b"\xf0"):
                continue
            if byte >= 0x80 and byte != 0xF7:
                self.part = b""
            self.part += bytes([byte])
            status = self.part[0]
            if status == 0xF0 and byte != 0xF7:
                continue
            if status == 0xF0 or len(self.part) == (2 if 0xC0 <= status < 0xE0 else 3):
                yield self.part
                self.part = self.part[:1] if status < 0xF0 else b""


class Held:
    """What would stay down if we went away now: keys, buttons, touched faders, the pedal."""
    def __init__(self):
        self.down = {}

    def saw(self, message):
        kind, channel = message[0] & 0xF0, message[0] & 0x0F
        if kind in (0x80, 0x90):
            self.set(bytes([0x90 | channel, message[1], 0]), kind == 0x90 and message[2] > 0)
        elif kind == 0xB0 and message[1] == 64:
            self.set(bytes([0xB0 | channel, 64, 0]), message[2] >= 64)

    def set(self, release, down):
        self.down.pop(release, None)
        if down:
            self.down[release] = True

    def releases(self):
        return list(reversed(self.down))


class HostTime:
    """CoreMIDI's clock stands still while the Mac sleeps, and Node's goes on. So both are read now, and only the distance to now counts."""
    LONGEST = 1_000_000_000  # what is older than a second, or yet to come, counts as now

    def __init__(self, ticks, nanoseconds, numer, denom):
        self.ticks, self.nanoseconds, self.numer, self.denom = ticks, nanoseconds, numer, denom

    @classmethod
    def of_this_mac(cls):
        system = ctypes.CDLL(None)
        system.mach_absolute_time.restype = c_uint64
        base = (c_uint32 * 2)()
        system.mach_timebase_info(base)
        return cls(system.mach_absolute_time, lambda: time.clock_gettime_ns(time.CLOCK_MONOTONIC_RAW), *base)

    def to_ticks(self, at):
        now, ago = self.ticks(), 0 if at is None else self.nanoseconds() - int(at * 1e6)
        return now - (ago * self.denom // self.numer if 0 <= ago < self.LONGEST else 0)

    def to_ms(self, ticks):
        ago, now = (self.ticks() - ticks) * self.numer // self.denom, self.nanoseconds()
        return (now - (ago if 0 <= ago < self.LONGEST else 0)) / 1e6


def read_packets(address, arm=platform.machine() == "arm64"):
    """(time, bytes) of each packet in a CoreMIDI packet list. On ARM each packet starts at a multiple of four."""
    count, at = c_uint32.from_address(address).value, address + 4
    for _ in range(count):
        length = c_uint16.from_address(at + 8).value
        yield c_uint64.from_address(at).value, ctypes.string_at(at + 10, length)
        at += 10 + length
        if arm:
            at = (at + 3) & ~3


def write_packet(ticks, message):
    return struct.pack("<IQH", 1, ticks, len(message)) + message


class Ports:
    """A virtual MIDI input and output for each name in PORTS."""
    def __init__(self, heard):
        self.heard, self.client, self.outs, self.kept = heard, c_uint32(), {}, []

    def open(self):
        frameworks = "/System/Library/Frameworks/"
        self.time = HostTime.of_this_mac()
        self.midi = midi = ctypes.CDLL(frameworks + "CoreMIDI.framework/CoreMIDI")
        cf = ctypes.CDLL(frameworks + "CoreFoundation.framework/CoreFoundation")
        cf.CFStringCreateWithCString.restype = c_void_p
        cf.CFStringCreateWithCString.argtypes = [c_void_p, c_char_p, c_uint32]
        callback = ctypes.CFUNCTYPE(None, c_void_p, c_void_p, c_void_p)
        midi.MIDIClientCreate.argtypes = [c_void_p, c_void_p, c_void_p, POINTER(c_uint32)]
        midi.MIDISourceCreate.argtypes = [c_uint32, c_void_p, POINTER(c_uint32)]
        midi.MIDIDestinationCreate.argtypes = [c_uint32, c_void_p, callback, c_void_p, POINTER(c_uint32)]
        midi.MIDIObjectFindByUniqueID.argtypes = [c_int32, POINTER(c_uint32), POINTER(c_int32)]
        midi.MIDIObjectSetIntegerProperty.argtypes = [c_uint32, c_void_p, c_int32]
        midi.MIDIReceived.argtypes = [c_uint32, c_char_p]
        midi.MIDIClientDispose.argtypes = [c_uint32]
        # This Mac may be busy, and music can't wait: ask for the class of work that a person is waiting for (0x21).
        ctypes.CDLL(None).pthread_set_qos_class_self_np(0x21, 0)

        def text(value):
            return cf.CFStringCreateWithCString(None, value.encode(), 0x08000100)

        def must(error, what):
            if error == -10843:  # kMIDIIDNotUnique
                raise Failed(TAKEN)
            if error:
                raise Failed(f"macOS would not {what} (error {error}).")

        must(midi.MIDIClientCreate(text("logic-mcpl"), None, None, byref(self.client)), "let us use MIDI")
        for _, numbers in PORTS.values():
            for number in numbers:  # before ours exist, so that Logic never sees two
                if midi.MIDIObjectFindByUniqueID(number, byref(c_uint32()), byref(c_int32())) == 0:
                    raise Failed(TAKEN)
        key = c_void_p.in_dll(midi, "kMIDIPropertyUniqueID")
        for port, (name, numbers) in PORTS.items():
            out, into, hear = c_uint32(), c_uint32(), callback(self.hearer(port))
            self.kept.append(hear)  # CoreMIDI goes on calling it, so Python must not throw it away
            must(midi.MIDISourceCreate(self.client, text(name), byref(out)), "make a MIDI port")
            must(midi.MIDIDestinationCreate(self.client, text(name), hear, None, byref(into)), "make a MIDI port")
            for end, number in zip((out, into), numbers):
                must(midi.MIDIObjectSetIntegerProperty(end, key, number), "give a MIDI port its number")
            self.outs[port] = out

    def hearer(self, port):
        splitter = Splitter()

        def hear(packets, *_):
            for ticks, data in read_packets(packets):
                for message in splitter.feed(data):
                    self.heard(port, message, self.time.to_ms(ticks))
        return hear

    def send(self, port, message, at=None):
        # For a virtual port a time of 0 does not mean "now" (MIDIServices.h), so each message says when it is.
        self.midi.MIDIReceived(self.outs[port], write_packet(self.time.to_ticks(at), message))

    def close(self):
        time.sleep(0.1)  # a guess: what we sent last should arrive before the ports go
        self.midi.MIDIClientDispose(self.client)


def condition(mac, greeters):
    """What may stand between us and Logic. This asks only macOS, never Logic. `greeters`: which Logics ran when we were
    greeted. One that was started later, without a Mackie Control, hasn't greeted us."""
    with mac.asking():
        logics = mac.logics()
        programs = [("Logic Pro", pid) for pid in logics] + [("logic-mcpl", os.getppid()), ("logic-mcpl's helper", os.getpid())]
        now = {"running": len(logics), "greeted": any(pid in greeters for pid in logics),
               "locked": mac.screen_locked(), "allowed": bool(mac.allowed()),
               "lowered": [name for name, pid in programs if mac.lowered(pid)]}
        if logics and not now["locked"]:
            try:
                now["screen"] = {"windows": sum(mac.shown(pid) for pid in logics), "front": mac.active() in logics or mac.on_top()[:1] in [[pid] for pid in logics]}
            except Unread:  # then the answer doesn't speak of it
                pass
        return now


PRESSES = ("menu", "bounce", "track", "flip", "playhead", "faster", "change", "push", "pick", "path", "open", "pane", "tab", "choose", "repick", "insert", "load", "add", "remove", "rename", "name_marker", "turn", "send", "level")  # the orders after which something may have happened


NOT_LOGIC = ("check", "offer")  # these never ask Logic


def answer(windows, order, greeters, front=None, uninvited=None):
    """What to say to one order about Logic's windows. All of them come through here, so `front` can keep Logic in the background, and
    `uninvited` can close the plug-in windows that nobody asked for."""
    do = order["do"]
    if do == "back":
        return {"result": " ".join(filter(None, [beside(guard.back) for guard in (front, uninvited) if guard])) or None}
    if do == "person":
        return {"result": bool(beside(lambda: front.person(order.get("within")))) if front else False}
    if do == "quiet":
        try:
            return {"result": front.still(**({} if order.get("most") is None else {"most": order["most"]}))}
        except Refused as why:
            return refusal(order, why)
        except Exception:  # a mistake of ours: then the desk doesn't press
            traceback.print_exc()
            return {"error": "the helper program made a mistake"}
    if not front or do in NOT_LOGIC:
        return done(windows, order, greeters)
    name = (" > ".join(order["path"]) if do == "menu" else BUTTON if do == "bounce" else order.get("name") or do) if do in PRESSES else None
    try:
        front.gap(name)
    except Refused as why:
        return refusal(order, why)
    except Exception:
        traceback.print_exc()
    beside(lambda: front.before(name))
    if uninvited:
        beside(lambda: uninvited.before(name or do))
    try:
        said = done(windows, order, greeters)
    except Again:
        said = None
    beside(front.after)
    if uninvited:
        beside(lambda: uninvited.after(name or do))
    return said or answer(windows, order, greeters, front, uninvited)


def beside(what):
    """Does it, and prints what goes wrong: that must never cost anybody their answer."""
    try:
        return what()
    except Exception:
        traceback.print_exc()


def refusal(order, why):
    nothing = {"change": "Nothing was changed", "pick": "The file was not opened", "path": "The file was not opened", "open": "Nothing was opened",
               "insert": "Nothing was chosen", "load": "Nothing was chosen", "add": "Nothing was chosen", "remove": "Nothing was chosen", "rename": "Nothing was changed", "name_marker": "Nothing was changed", "turn": "Nothing was turned", "send": "Nothing was chosen", "level": "Nothing was turned"}.get(order["do"], "Nothing was pressed")
    return {"error": f"{why}. {nothing}." if order["do"] in PRESSES else str(why)}


def done(windows, order, greeters):
    try:
        if order["do"] == "check":
            return {"result": condition(windows.mac, greeters)}
        if order["do"] == "front":
            return {"result": windows.front()}
        if order["do"] == "tracks":
            return {"result": windows.tracks(order["seen"], order.get("behind", False))}
        if order["do"] == "track":
            return {"result": windows.track(order["seen"], order["track"], order.get("before"))}
        if order["do"] == "calm":
            return {"result": windows.calm(order["seen"], order["before"])}
        if order["do"] == "modes":
            return {"result": modes.look(windows, order["seen"])}
        if order["do"] == "flip":
            return {"result": windows.flip(order["seen"], order["wanted"])}
        if order["do"] in ("tempo", "peaks", "photo", "panes", "views", "drag", "roll", "markers"):
            return {"result": getattr(windows, order["do"])(order["seen"])}
        if order["do"] == "events":
            return {"result": windows.events(order["seen"], order.get("piece"))}
        if order["do"] == "regions":
            return {"result": windows.regions(order["seen"], order.get("track"))}
        if order["do"] == "playhead":
            return {"result": playhead.go(windows, order["seen"], order["place"])}
        if order["do"] == "faster":
            return {"result": tempo.turn(windows, order["seen"], order["to"])}
        if order["do"] == "controls":
            return {"result": dialog.controls(windows)}
        if order["do"] == "change":
            return {"result": dialog.change(windows, order["seen"], order["which"], order["to"])}
        if order["do"] == "push":
            return {"result": dialog.push(windows, order["seen"], order["which"])}
        if order["do"] == "pick":
            return {"result": dialog.pick(windows, order["seen"], order["path"])}
        if order["do"] == "path":
            return {"result": by_path.pick(windows, order["seen"], order["path"])}
        if order["do"] == "pane":
            return {"result": windows.pane(order["seen"], order["name"], order["shown"])}
        if order["do"] == "tab":
            return {"result": windows.tab(order["seen"], order["name"])}
        if order["do"] == "repick":
            return {"result": windows.repick(order["seen"], order["regions"])}
        if order["do"] == "choose":
            return {"result": windows.choose(order["seen"], order["region"])}
        if order["do"] == "open":
            return {"result": windows.open(order["path"], order["seen"])}
        if order["do"] == "lane":
            return {"result": lanes.show(windows, order["seen"], order["parameter"], order.get("plugin"), order.get("slot"))}
        if order["do"] in ("output", "bounce"):
            return {"result": getattr(slots, order["do"])(windows, order["seen"])}
        if order["do"] == "strip":
            return {"result": slots.look(windows, order["seen"])}
        if order["do"] == "knobs":
            return {"result": plug_in.knobs(windows, order["seen"], order["slot"], order.get("only"), order.get("keep", False))}
        if order["do"] == "still":
            return {"result": plug_in.still(windows, order["seen"], order["track"], order["knob"])}
        if order["do"] == "turn":
            return {"result": plug_in.turn(windows, order["seen"], order["track"], order["knob"], order["to"])}
        if order["do"] == "shut":
            return {"result": plug_in.shut(windows, order["seen"], order["track"], order["drawn"])}
        if order["do"] == "remove":
            return {"result": slots.remove(windows, order["seen"], order["slot"])}
        if order["do"] == "rename":
            return {"result": slots.rename(windows, order["seen"], order["track"], order["to"])}
        if order["do"] == "name_marker":
            return {"result": slots.name_marker(windows, order["seen"], order["from"], order["to"])}
        if order["do"] in ("insert", "load", "add"):
            return {"result": getattr(slots, order["do"])(windows, order["seen"], order["slot"], order["item"])}
        if order["do"] == "sends":
            return {"result": sends.look(windows, order["seen"], order["track"])}
        if order["do"] == "buses":
            return {"result": sends.buses(windows, order["seen"], order["track"])}
        if order["do"] == "send":
            return {"result": sends.add(windows, order["seen"], order["slot"], order["bus"])}
        if order["do"] == "level":
            return {"result": sends.turn(windows, order["seen"], order["slot"], order["db"])}
        if order["do"] == "follow":
            return {"result": sends.follow(windows, order["seen"], order["slot"])}
        if order["do"] == "offer":  # Logic isn't asked, and shows it when its plug-in's menu is opened the next time [guess]
            return {"result": presets.offer(order["sound"], order["plug_in"], order["inside"], presets.PLACE, presets.OLDER)}
        if order["do"] == "menus":
            return {"result": menus(windows, order["seen"], order.get("only"))}
        return {"result": tracks_menu.press(windows, order["path"], order["seen"])}
    except Halfway as why:
        return {"error": str(why)}
    except Again:
        raise
    except (Unread, Refused) as why:
        return refusal(order, why)
    except Exception:  # a mistake of ours: whoever waits must still hear something, and nothing untrue
        traceback.print_exc()
        unknown = {"load": {"took": "unknown"}, "turn": {}, "level": {}, "flip": {"did": ["unknown"] * len(order.get("wanted", []))}}.get(order["do"], "unknown")
        return {"result": unknown} if order["do"] in PRESSES else {"error": "the helper program made a mistake"}


def knock(ports, logic_runs, greeted, patience=1.0, sleep=time.sleep):
    """Open the ports so that Logic notices. If they were gone for only a moment, as when a client restarts us, it doesn't,
    and then it says nothing about the song. After half a second it does [measured]. It greets within 0.35 s."""
    ports.open()
    if logic_runs() and not greeted.wait(patience):
        ports.close()
        greeted.clear()  # it may have come just as we closed
        sleep(patience)
        ports.open()
        greeted.wait(patience)  # so that the first look already knows the song


def main(make_ports=Ports, make_mac=Mac, patience=1.0):
    writing = threading.Lock()  # CoreMIDI calls from a thread of its own

    def tell(**what):
        with writing:
            try:
                os.write(1, json.dumps(what).encode() + b"\n")
            except OSError:
                pass  # Node is gone, so our input ends too

    # Ctrl-C reaches the whole group. Node hears it as well, lets go of everything and then ends our input.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))

    mac, greeted, greeters, leaving = make_mac(), threading.Event(), [], threading.Event()
    quiet = float(os.environ.get("LOGIC_MCPL_QUIET") or 0)
    front, uninvited = Front(make_mac(), leaving.is_set, hands=make_mac(), quiet=quiet), Uninvited(make_mac(), leaving.is_set, quiet=quiet)
    front.guard(mac)

    def heard(port, message, at):
        if port == "surface" and message == WHO_ARE_YOU:
            greeters[:] = mac.logics()
            greeted.set()
            front.starts()
        tell(**{"from": port, "bytes": message.hex(), "at": at})

    ports = make_ports(heard)
    try:
        knock(ports, mac.logics, greeted, patience)
    except Failed as why:
        tell(failed=str(why))
        return 1
    held = {port: Held() for port in PORTS}
    orders, checks = queue.SimpleQueue(), queue.SimpleQueue()

    def look():  # beside the MIDI, because Logic may take seconds to answer
        windows = Windows(mac, leaving.is_set)
        while not leaving.is_set():
            order = orders.get()
            front.order = order["id"]
            tell(id=order["id"], **answer(windows, order, greeters, front, uninvited))

    def check():  # beside a press that waits. With a Mac of its own: each lets go of all it has asked for once it is done
        windows = Windows(make_mac(), leaving.is_set)
        while not leaving.is_set():
            order = checks.get()
            tell(id=order["id"], **answer(windows, order, greeters))

    for job in (look, check, front.watch, front.keep_hidden, uninvited.watch):
        threading.Thread(target=job, daemon=True).start()
    try:
        tell(ready=True, windows=bool(mac.allowed()))
        for line in iter(sys.stdin.buffer.readline, b""):
            order = json.loads(line)
            if order.get("do") == "person":  # at once, whatever the other thread is waiting for: Logic may be playing out loud
                tell(id=order["id"], **answer(None, order, greeters, front))
                continue
            if "do" in order:
                (checks if order["do"] == "check" else orders).put(order)
                continue
            if "callOff" in order:
                front.called_off.add(order["callOff"])
                continue
            port, message = order["to"], bytes.fromhex(order["bytes"])
            held[port].saw(message)
            ports.send(port, message, order.get("at"))
    finally:
        leaving.set()
        for port, keys in held.items():
            for release in keys.releases():
                ports.send(port, release)
        ports.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
