"""What the automation lane of the selected track shows, and one choice from the menu for it. helper.py uses this.

While automation is shown, each track's header has a menu button "Automation Parameter", which says what the lane shows:
"Main: 7 = Volume" for the fader. "Ch. 1: 7 = Volume" is something else, a MIDI controller: it stood at 100, not at "+0.0 dB"
[measured in 13.0.1].

A press on that button was answered, but no menu came [measured]. That AXShowMenu brings it, and how the menu and the button
write the knob of a plug-in, is a [guess]. So whatever is written in another way is refused, with Logic's own words.

A plug-in is asked for by what its slot shows, and that is cut short: "Patina Tes" for "Patina Test" [measured].
"""
import re
from dialog import choose
from slots import called, everything
from windows import HEADER, RAIL, Refused

BUTTON, SWITCH = "Automation Parameter", "Automation button."  # the switch between the track's automation and its regions', by its help text
STRIP = "Main"
WRITTEN = re.compile(r"(?:(.+?): )?\d+ = (.+)", re.DOTALL)  # "Main: 7 = Volume"
MENU = "The menu of the automation lane"


def show(windows, seen, parameter, plugin=None, slot=None):
    """As lane() in src/wires.ts: what the lane shows then. This changes what people see, and nothing in the song."""
    mac = windows.mac
    with mac.asking():
        shown = find(windows, seen) is not None
    if slot is not None:
        raise Refused(f"The track has two plug-ins called {plugin!r}, and nobody has seen yet how Logic tells them apart in an automation lane")
    if not shown:
        windows.pane(seen, "Automation", True)
    with mac.asking():
        button = wait(windows, lambda: find(windows, seen))
        if not button:
            raise Refused("Automation should be shown now, but this track's header has no menu for it")
        if says(mac, button, plugin) == parameter:
            return parameter
        pid = windows.logic()
        app = mac.app(pid)
        if mac.menus(app, pid):
            raise Refused("A menu is open in Logic")
        windows.must_be_in_front(pid, seen)  # finding the button took a while
        if windows.leaving():
            raise Refused("The client has left")
        try:
            took = choose(windows, button, MENU, parameter, lambda menu: entry(mac, menu, parameter, plugin),
                          opens=lambda: mac.perform(button, "AXShowMenu"), finds=lambda: next(iter(mac.menus(app, pid)), None))
        finally:  # whatever else there is to say, this comes first
            if not wait(windows, lambda: not mac.menus(app, pid)):
                raise Refused(f"{MENU} is still open in Logic. The Esc key closes it")
        wait(windows, lambda: (button := find(windows, seen)) and says(mac, button, plugin) == parameter)
        button = find(windows, seen)
        now = says(mac, button, plugin) if button else None
        if took == "unknown" and now != parameter:
            raise Refused(f"{MENU} didn't open, or Logic didn't answer")
        return now


def wait(windows, look):
    """What `look` finds, as soon as it finds something within three seconds."""
    for _ in range(10):
        if found := look():
            return found
        windows.sleep(0.3)
    return look()


def find(windows, seen):
    """The menu button in the header of the one selected track, or None while automation is hidden."""
    get, pid = windows.mac.get, windows.logic()
    windows.must_be_in_front(pid, seen)
    chosen = get(windows.group(windows.mac.app(pid), RAIL, "no track headers"), "AXSelectedChildren") or []
    if len(chosen) != 1 or not HEADER.fullmatch(get(chosen[0], "AXDescription") or ""):
        raise Refused("It can't be seen that exactly one track is selected")
    waiting, buttons, switches = list(chosen), [], []
    while waiting:
        part = waiting.pop()
        if get(part, "AXRole") == "AXPopUpButton" and called(get, part) == BUTTON:
            buttons.append(part)
        elif (get(part, "AXHelp") or "").startswith(SWITCH):
            switches.append(called(get, part))
        waiting += get(part, "AXChildren") or []
    if not buttons:
        return None
    if len(buttons) > 1:
        raise Refused("This track shows several automation lanes. The small arrow in its header folds them into one")
    if switches != ["Track"]:  # "Track" is measured; that it is called otherwise for the regions is a guess
        raise Refused(f"The automation button in this track's header says {', '.join(map(str, switches)) or 'nothing'}, not Track, so the lane may be about its regions")
    return buttons[0]


def says(mac, button, plugin):
    """The parameter alone, if it is written as expected and belongs to this plug-in, or without one to the channel strip. Otherwise all that stands there."""
    text = mac.get(button, "AXValueDescription")
    found = WRITTEN.fullmatch(text or "")
    return found[2] if found and is_called(found[1], plugin) else text


def is_called(owner, plugin):
    """Whether the lane means this plug-in, or without one the channel strip."""
    return owner == (plugin or STRIP) or bool(owner and plugin and shortens(plugin, owner))


def shortens(short, name):
    """As in src/instruments.ts: each word has to leave something. "Patina Tes" is short for "Patina Test", but "Patina" is another one."""
    left = letters(short)
    if len(left) < 2 or left[0] != letters(name)[:1]:
        return False
    for word in filter(None, map(letters, name.split())):
        before = left
        for letter in word:
            left = left[1:] if left[:1] == letter else left
        if left == before:
            return False
    return not left


def letters(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def entry(mac, menu, parameter, plugin):
    """The item to press, or None and why not."""
    entries = [(trail, item) for trail, item, inside in everything(mac, menu) if not inside]

    def fits(trail):
        *folders, title = trail
        written = WRITTEN.fullmatch(title)
        owner, name = written.groups() if written else (None, title)
        return name == parameter and (any(called(one) for one in (owner, *folders)) or not plugin and not owner and not folders)

    # The very name first: "Comp" may be a plug-in of its own beside a "Compressor".
    called = lambda one: one == (plugin or STRIP)
    found = [one for one in entries if fits(one[0])]
    if not found:
        called = lambda one: is_called(one, plugin)
        found = [one for one in entries if fits(one[0])]
    if len(found) == 1:
        trail, item = found[0]
        return (item, "") if mac.get(item, "AXEnabled") is not False else (None, f"has {' > '.join(trail)} greyed out")
    near = found or [one for one in entries if parameter in one[0][-1]] or entries
    return None, f"offers {'more than one' if found else 'no'} {parameter!r} of {plugin or STRIP!r}. In it are: " + "; ".join(" > ".join(trail) for trail, _ in near[:12])
