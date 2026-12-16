"""The sends in the selected track's channel strip, and the strip that a bus leads to. helper.py uses this.

Measured in 13.0.1 is only the free slot: it comes right after the output slot, is called "send button", and its menu has
"No Send" with the tick, "Bus > Bus 1" and "Bus > 33 - 64 > Bus 33". Nobody has looked at a send in use yet. The [guess]: it is
one part of the strip between the output slot and the effects, with a slider in it, and with its bus and its level in its
texts. What looks otherwise is refused before anything is pressed. runs/slots/try_send.py asks the real Logic.
"""
import re
from math import inf
import slots
from dialog import choose
from slots import EMPTY_AUDIO, called, everything, find_strip, in_front
from windows import NOT_PRESSED, Refused, Unread

OUTPUT_SLOT, FREE_SLOT, INPUT_SLOT = "Output slot.", "Send slot.", "Input slot."  # how Logic's help begins; the last is a [guess]
BUS, LEVEL = re.compile(r"\bBus \d+\b"), re.compile(r"([+\-−]?\d+(?:\.\d+)?) dB")
# A bus in the menu, and the channel strip it leads to: "Bus 1 → Aux 1" or "Bus 1 (Aux 1)" [guess].
LEADS = re.compile(r"(Bus \d+)(?: \((.+)\)|\W+(\w.*))?")
CLOSE = 0.05  # dB
STEPS = 300  # at most. The volume fader has 233 [measured]


def look(windows, seen, track):
    """As Send in src/wires.ts, from the top. Presses nothing."""
    with windows.mac.asking():
        return [send.told() for send in as_seen(windows, seen, track).used]


def buses(windows, seen, track):
    """Every bus in the free slot's menu, and where it leads if the menu says so. The menu is closed again with nothing chosen."""
    found = []

    def only_read(menu):
        found.extend({"bus": bus, **({"to": to} if to else {})} for _, bus, to in offered(windows.mac, menu))
        return None, "was only read"
    with windows.mac.asking():
        sends = as_seen(windows, seen, track)
        try:
            choose(windows, free_slot(sends), "The send slot's menu", "", only_read)
        except Refused:  # the menu is closed again, or never opened
            if found:
                return found
            raise
    raise Unread("It can't be seen whether the send slot's menu is closed again")


def add(windows, seen, slot, bus):
    """Chooses this bus in the free slot, once. "pressed", or "unknown" if something may have happened. Raises Refused or Unread if nothing did."""
    mac = windows.mac

    def the_bus(menu):
        fits = [item for item, name, _ in offered(mac, menu) if name == bus and mac.get(item, "AXEnabled") is not False]
        return (fits[0], "") if len(fits) == 1 else (None, f"offers {'more than one' if fits else 'no'} {bus!r}")
    with mac.asking():
        sends = as_seen(windows, seen, slot["track"])
        there = [send.bus for send in sends.used]
        if there != slot["sends"]:
            raise Refused(f"The sends are {there!r}, not {slot['sends']!r}")
        took = choose(windows, free_slot(sends), "The send slot's menu", bus, the_bus)
        try:
            windows.sleep(1)
            windows.wait_until_steady(sends.pid)
        except Unread:  # it is chosen all the same
            pass
        return took


def turn(windows, seen, slot, db):
    """Moves the send's knob until it says this many dB, or as near as its steps allow: {"db": what it says then}, None for
    nothing at all, or {} if nobody can tell. Raises Refused or Unread if nothing was moved.

    A slider in the strip doesn't go where it is told. It takes one step towards it: the volume fader went from 173 to 172, and
    from 0.0 to -0.1 dB, when it was told 86 [measured]. So this goes step by step and reads the level after each one, and it is
    right too for a knob that does go where it is told. Whether each step is one more Undo is [open]."""
    mac = windows.mac
    with mac.asking():
        sends, send = the_send(windows, seen, slot)
        low, high, at = (mac.get(send.knob, name) for name in ("AXMinValue", "AXMaxValue", "AXValue"))
        if send.db is None or not all(isinstance(one, (int, float)) for one in (low, high, at)) or not low < high:
            raise Refused(f"The send to {slot['bus']} doesn't say as expected how much goes there")
        up, one_step = send.db < db, 1 if high - low >= 50 else (high - low) / 250
        for count in range(STEPS):
            was = send.db
            if abs(was - db) < CLOSE:
                break
            if count % 10 == 9:
                try:
                    windows.must_be_in_front(sends.pid, seen)
                except (Refused, Unread):  # someone has begun to type, or something opened: it stays where it is, and that is told
                    break
            if windows.leaving() or not step(windows, send, one_step if up else -one_step, first=count == 0) or send.db is None:
                break
            if send.db >= db if up else send.db <= db:
                if abs(was - db) < abs(send.db - db):
                    step(windows, send, -one_step if up else one_step)
                break
        told = send.told()
        return {"db": told["db"]} if "db" in told else {}


def step(windows, send, by, first=False):
    """One step of the knob. Then it waits up to a fifth of a second, until the words have followed. Whether it has moved."""
    mac, was = windows.mac, send.db
    at = mac.get(send.knob, "AXValue")
    error = mac.put_number(send.knob, "AXValue", at + by)
    if error in NOT_PRESSED and first:
        raise Refused(f"macOS would not touch the knob of the send (error {error})")
    moved = False
    for _ in range(10):
        windows.sleep(0.02)
        try:
            send.read()
            moved = moved or mac.get(send.knob, "AXValue") != at
        except Unread:  # it may have moved, and nobody knows how far
            send.db = None
            return False
        if moved and send.db != was:
            break
    return moved


def follow(windows, seen, slot):
    """Selects the channel strip that this bus leads to, in the Mixer, and tells what the inspector shows then, as Strip in
    src/wires.ts. Nothing in the song changes. A Mixer that was closed is closed again."""
    with windows.mac.asking():
        the_send(windows, seen, slot)
    was_open = windows.panes(seen).get("Mixer")
    if was_open is None:
        raise Refused("Logic's control bar has no switch for the Mixer")
    if not was_open:
        windows.pane(seen, "Mixer", True)
    try:
        name = select(windows, seen, slot)
        for _ in range(6):
            windows.sleep(0.5)
            now = slots.look(windows, seen)
            if now["name"] == name:
                return now
        raise Unread(f"{name!r} was selected in the Mixer, but the inspector shows {now['name']!r}")
    finally:
        if not was_open:
            try:
                windows.pane(seen, "Mixer", False)
            except (Refused, Unread):  # then it stays open, and that harms nothing
                pass


def select(windows, seen, slot):
    """Selects the one strip of the Mixer that has this bus as its input [guess: a button in it says so], and tells its name."""
    mac, bus = windows.mac, slot["bus"]
    for _ in range(6):  # it may have been opened just now
        windows.sleep(0.5)
        with mac.asking():
            pid, _ = in_front(windows, seen)
            found = [(strip, inside) for role, strip, inside in windows.parts(pid) if role == "AXLayoutItem"
                     and any((mac.get(part, "AXHelp") or "").startswith(INPUT_SLOT) and called(mac.get, part) == bus for part in inside)]
            if not found:
                continue
            names = [mac.get(part, "AXValue") for part in found[0][1] if mac.get(part, "AXRole") == "AXTextField" and called(mac.get, part) == "name"]
            if len(found) > 1 or len(names) != 1 or not isinstance(names[0], str):
                raise Refused(f"{len(found)} channel strips of the Mixer have {bus} as their input" if len(found) > 1 else f"The channel strip of {bus} doesn't say its name")
            if names[0] == slot["track"]:  # the inspector would show the same name before and after
                raise Refused(f"The channel strip of {bus} has the same name as the track, {names[0]!r}")
            windows.must_be_in_front(pid, seen)  # reading the Mixer took a while
            if windows.leaving():
                raise Refused("The client has left")
            error = mac.mark(found[0][0])
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not select the channel strip of {bus} (error {error})")
            return names[0]
    raise Refused(f"The Mixer shows no channel strip with {bus} as its input")


def as_seen(windows, seen, track):
    """The sends, if the strip is this track's and nothing else is in front."""
    sends = Sends(windows, *in_front(windows, seen))
    if sends.name != track:
        raise Refused(f"The inspector shows {sends.name!r}, not {track!r}")
    windows.must_be_in_front(sends.pid, seen)  # reading the strip took a while
    if windows.leaving():
        raise Refused("The client has left")
    return sends


def the_send(windows, seen, slot):
    sends = as_seen(windows, seen, slot["track"])
    there = sends.used[slot["at"]] if 0 <= slot["at"] < len(sends.used) else None
    if not there or there.bus != slot["bus"]:
        raise Refused(f"Send {slot['at'] + 1} goes to {there.bus}, not to {slot['bus']}" if there else f"There is no send {slot['at'] + 1}")
    return sends, there


def free_slot(sends):
    if not sends.free:
        raise Refused("The channel strip shows no free send slot")
    return sends.free


def offered(mac, menu):
    """[(item, "Bus 1", where it leads or None)]"""
    for trail, item, inside in everything(mac, menu):
        says = LEADS.fullmatch(trail[-1]) if len(trail) > 1 and trail[0] == "Bus" and not inside else None
        if says:
            yield item, says[1], says[2] or says[3]


class Sends:
    """What the left strip in the inspector shows between its output slot and its first effect slot."""
    def __init__(self, windows, pid, app):
        get, self.pid, self.name, self.free = windows.mac.get, pid, None, None
        used, begun = [], False
        for part in get(find_strip(windows, app), "AXChildren") or []:
            role, about = get(part, "AXRole"), get(part, "AXHelp") or ""
            if role == "AXTextField" and called(get, part) == "name":
                self.name = get(part, "AXValue")
            elif about.startswith(OUTPUT_SLOT):
                begun = True
            elif begun:
                send = Send(get, part)
                if send.knob and send.bus:
                    used.append(send)
                elif send.knob or send.bus:  # a slider that says no bus, or a bus without a slider
                    raise Unread("A send in the channel strip doesn't look as expected")
                elif about.startswith(FREE_SLOT) and called(get, part) == "send button":
                    self.free = self.free or part
                elif about.startswith(EMPTY_AUDIO) or role == "AXGroup":  # from here on: effects, the instrument, MIDI effects
                    break
        if not isinstance(self.name, str):
            raise Unread("Logic didn't say which track the strip belongs to")
        self.used = used[::-1]  # Logic lists the strip from the bottom up


class Send:
    """One in use: its knob, its bus, and its level, -inf for nothing at all and None if it doesn't say."""
    def __init__(self, get, part):
        self.get, self.part = get, part
        self.read()

    def read(self):
        parts = [self.part, *(self.get(self.part, "AXChildren") or [])]
        self.knob = next((one for one in parts if self.get(one, "AXRole") == "AXSlider"), None)
        texts = [text for one in parts for name in ("AXTitle", "AXDescription", "AXValue", "AXValueDescription") if isinstance(text := self.get(one, name), str)]
        self.bus = next((found[0] for text in texts if (found := BUS.search(text))), None)
        level = next((found[1] for text in texts if (found := LEVEL.search(text))), None)
        self.db = -inf if any("∞" in text for text in texts) else float(level.replace("−", "-")) if level else None

    def told(self):
        return {"bus": self.bus, **({} if self.db is None else {"db": None if self.db == -inf else self.db})}
