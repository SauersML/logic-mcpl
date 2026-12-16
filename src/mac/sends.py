"""The sends of the selected track's channel strip, and the strip that a bus leads to. helper.py uses this.

What a free slot and its menu look like is measured in Logic 13.0.1. Nobody of us has seen a send in use yet. Others have
written down how it looks in 12.3 and 13.0 [measured elsewhere]: a group named after its bus, "B1" for Bus 1, with "bypass" and
"list" but no "open", and right after it the knob for its level. That the Mixer is moved by its AXSelectedChildren, and that a
strip fed by a bus has an "Input slot." with the bus's name, is from there too. What looks otherwise is refused before
anything is pressed.
"""
import re
from contextlib import contextmanager
from math import inf
import slots
from dialog import choose
from slots import called, everything, find_strip, in_front
from windows import NOT_PRESSED, Refused, Unread

FREE, KNOB, INPUT = "Send slot.", "send knob", "Input slot."
BUS = re.compile(r"B(?:us)? ?(\d+)")
OFFERED = re.compile(r"(Bus \d+)(?: \((.+)\)|\W+(\w.*))?")  # that the menu can say where a bus leads, "Bus 1 (Aux 1)" or "Bus 1 → Aux 1", is a [guess]
LEVEL = re.compile(r"([+-]?\d+(?:\.\d+)?)(?: ?dB)?")
MOST = 6  # dB, the top of a send's knob
CLOSE = 0.05  # dB
STEPS = 400  # at most, for one level


def look(windows, seen, track):
    """As Send in src/wires.ts, from the top. Presses nothing."""
    with windows.mac.asking():
        return [send.told() for send in as_seen(windows, seen, track).used]


def buses(windows, seen, track):
    """Every bus in the free slot's menu, and the channel strip it leads to, if the Mixer or the menu shows one. The menu is
    closed again with nothing chosen. A strip that the Mixer leaves out, as in its Single view, is missing here too."""
    with windows.mac.asking():
        free_slot(as_seen(windows, seen, track))  # before anything opens
    with mixer(windows, seen):
        leads = in_mixer(windows, seen, lambda pid, strips: {bus: name for _, name, bus in reversed(strips) if bus})
    found = []

    def only_read(menu):
        found.extend((bus, leads.get(bus) or to) for _, bus, to in offered(windows.mac, menu))
        return None, "offers no bus"
    with windows.mac.asking():
        try:
            choose(windows, free_slot(as_seen(windows, seen, track)), "The send slot's menu", "", only_read)
        except Refused:  # the menu is closed again, or never opened
            if found:
                return [{"bus": bus, **({"to": to} if to else {})} for bus, to in found]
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
    """Moves the send's knob until it says this many dB, or as near as it goes. {"db": what it says then}, None for nothing at
    all, or {} if nobody can tell. Raises Refused or Unread if nothing was moved.

    The volume fader takes one step towards the number it is told [measured], and a plug-in's knob in its list goes there at
    once [measured]. Which of the two a send's knob does is [open]. So each time it is told the middle between the nearest place
    that is too low and the nearest that is too high: the one goes on step by step, and the other is there after some twenty."""
    mac = windows.mac
    with mac.asking():
        sends, send = the_send(windows, seen, slot)
        low, high = (mac.get(send.knob, name) for name in ("AXMinValue", "AXMaxValue"))
        at, says = send.stands()
        if says is None or not all(isinstance(one, (int, float)) for one in (low, high, at)) or not low < high:
            raise Refused(f"The send to {slot['bus']} doesn't say as expected how much goes there")
        fine, been, moved = (high - low) / 1e6, {}, False
        try:
            while at not in been and len(been) < STEPS:
                been[at] = says
                low, high = (at, high) if says < db else (low, at)
                if abs(says - db) < CLOSE or high - low < fine or windows.leaving():
                    break
                if len(been) % 10 == 0:
                    windows.must_be_in_front(sends.pid, seen)
                error = mac.put_number(send.knob, "AXValue", (low + high) / 2)
                if error in NOT_PRESSED and not moved:
                    raise Refused(f"macOS would not touch the knob of the send (error {error})")
                moved = True
                at, says = send.settled(windows, at, says)
                if says is None:
                    return {}
            best = min(been, key=lambda one: abs(been[one] - db))
            if abs(been[best] - db) < abs(says - db):
                mac.put_number(send.knob, "AXValue", best)
                says = send.settled(windows, at, says)[1]
        except (Refused, Unread):  # someone has begun to type, or something opened
            if not moved:
                raise
            try:
                says = send.stands()[1]
            except Unread:
                return {}
        return {} if says is None else {"db": None if says == -inf else says}


def follow(windows, seen, slot):
    """Selects the channel strip that this bus leads to, in the Mixer, and tells what the inspector shows then, as Strip in
    src/wires.ts. Nothing in the song changes."""
    with windows.mac.asking():
        the_send(windows, seen, slot)
    with mixer(windows, seen):
        name = in_mixer(windows, seen, lambda pid, strips: select(windows, seen, slot, pid, strips))
        shown(windows, seen, name)
    return shown(windows, seen, name)  # still there without the Mixer


def select(windows, seen, slot, pid, strips):
    mac, bus = windows.mac, slot["bus"]
    found = [(strip, name) for strip, name, input in strips if input == bus]
    if len(found) != 1:
        raise Refused(f"The Mixer shows {'more than one' if found else 'no'} channel strip with {bus} as its input")
    strip, name = found[0]
    if name == slot["track"]:  # the inspector would show the same name before and after
        raise Refused(f"The channel strip of {bus} has the same name as the track, {name!r}")
    around = mac.get(strip, "AXParent")
    if not around:
        raise Unread("The Mixer didn't say what its channel strips are in")
    windows.must_be_in_front(pid, seen)  # reading the Mixer took a while
    if windows.leaving():
        raise Refused("The client has left")
    error = mac.select(around, [strip], "AXSelectedChildren")
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not select the channel strip of {bus} (error {error})")
    return name


def shown(windows, seen, name):
    for _ in range(6):
        windows.sleep(0.5)
        now = slots.look(windows, seen)
        if now["name"] == name:
            return now
    raise Unread(f"{name!r} was selected in the Mixer, but the inspector shows {now['name']!r}")


@contextmanager
def mixer(windows, seen):
    """The Mixer, open for as long as it is needed. Then it goes again, and what had to make room for it comes back.
    Never inside asking(): each step here asks on its own, and with that, what was found before is gone."""
    before = windows.panes(seen)
    if "Mixer" not in before:
        raise Refused("Logic's control bar has no switch for the Mixer")
    if before["Mixer"]:
        yield
        return
    windows.pane(seen, "Mixer", True)
    try:
        yield
    finally:
        try:
            windows.pane(seen, "Mixer", False)
            windows.sleep(1)
            for name, is_open in windows.panes(seen).items():
                if before.get(name) and not is_open:
                    windows.pane(seen, name, True)
                    windows.sleep(1)
        except (Refused, Unread):  # then the window stays as it is, and that harms nothing
            pass


def in_mixer(windows, seen, use):
    """What `use` makes of the program and the open Mixer's strips, each as (strip, name, the bus that feeds it or None)."""
    for _ in range(10):
        windows.sleep(0.5)  # it may have been opened just now
        with windows.mac.asking():
            pid, _ = in_front(windows, seen)
            if strips := [strip for role, part, inside in windows.parts(pid) if role == "AXLayoutItem" and (strip := as_strip(windows.mac.get, part, inside))]:
                return use(pid, strips)
    raise Unread("The Mixer shows no channel strips")


def as_strip(get, part, inside):
    name = next((get(one, "AXValue") for one in inside if get(one, "AXRole") == "AXTextField" and called(get, one) == "name"), None)
    if not isinstance(name, str):  # a region or a note
        return None
    return part, name, next((bus_in(called(get, one)) for one in inside if (get(one, "AXHelp") or "").startswith(INPUT)), None)


def bus_in(text):
    """"Bus 1" for "B1" and for "Bus 1", None for everything else, such as "Input 1"."""
    says = BUS.fullmatch(text or "")
    return says and f"Bus {int(says[1])}"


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
        says = OFFERED.fullmatch(trail[-1]) if trail[0] == "Bus" and not inside else None
        if says:
            yield item, says[1], says[2] or says[3]


class Sends:
    """What the left strip in the inspector shows of them. Logic lists a strip from the bottom up."""
    def __init__(self, windows, pid, app):
        get, self.pid, self.name, self.free = windows.mac.get, pid, None, None
        parts = get(find_strip(windows, app), "AXChildren") or []
        used = []
        for part, after in zip(parts, [*parts[1:], None]):
            role = get(part, "AXRole")
            if role == "AXTextField" and called(get, part) == "name":
                self.name = get(part, "AXValue")
            elif role == "AXButton" and (get(part, "AXHelp") or "").startswith(FREE):
                if not used or not self.free:  # the one right below the last send, so that no gap is left
                    self.free = part
            elif role == "AXGroup":
                inside = {called(get, one) for one in get(part, "AXChildren") or []}
                if {"bypass", "list"} <= inside and "open" not in inside:  # with "open" it is an effect or an instrument
                    used.append(Send(get, part, after))
        if not isinstance(self.name, str):
            raise Unread("Logic didn't say which track the strip belongs to")
        self.used = used[::-1]


class Send:
    def __init__(self, get, part, knob):
        self.get, self.knob, self.bus = get, knob, bus_in(called(get, part))
        if not self.bus or not knob or get(knob, "AXRole") != "AXSlider" or called(get, knob) != KNOB:
            raise Unread(f"A send in the channel strip doesn't look as expected (it is called {called(get, part)!r})")

    def stands(self):
        """Where the knob is, and how many dB that is by its own words: -inf for nothing at all, None if they say something else."""
        at, says = self.get(self.knob, "AXValue"), self.get(self.knob, "AXValueDescription")
        if not isinstance(says, str):
            return at, None
        if "∞" in says:
            return at, -inf
        level = LEVEL.fullmatch(says.strip().replace("−", "-"))
        return at, float(level[1]) if level and float(level[1]) <= MOST else None

    def settled(self, windows, at, says):
        """The same after the knob was told a number: once place and words are new and stay so, or a fifth of a second is over."""
        now = None
        for _ in range(10):
            windows.sleep(0.02)
            before, now = now, self.stands()
            if now == before and now[0] != at and now[1] != says:
                break
        return now

    def told(self):
        _, says = self.stands()
        return {"bus": self.bus, **({} if says is None else {"db": None if says == -inf else says})}
