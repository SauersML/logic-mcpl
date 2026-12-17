"""What the automation of each track is on, where Logic's window shows it. helper.py uses this. It presses nothing.

A channel strip has a part that is called "Read, automation enabled", and a button for its group, which is called "group, Group"
as long as it is in none. While automation is shown, each track's header has a button "Automation Mode" that says "Read"
[measured in 13.0.1: 165 strips and 11 headers]. Nobody has seen another mode there yet, so whatever stands there is told as it is.
"""
import re
from slots import called, find_strip, in_front
from windows import Unread

MODE = "Automation Mode"
STATE = re.compile(r"(.+), automation (?:enabled|disabled)")
ALONE = ("group, Group", "group")  # the second is the master's


def look(windows, seen):
    """As Modes in src/wires.ts. What Logic doesn't show now is left out."""
    with windows.mac.asking():
        get, (pid, app) = windows.mac.get, in_front(windows, seen)
        headers = []
        for (number, name), found in windows.headers(pid).items():
            modes = [written(get, part) for header in found for part in get(header, "AXChildren") or [] if get(part, "AXRole") == "AXPopUpButton" and called(get, part) == MODE]
            if len(modes) == 1 and modes[0]:
                headers.append({"number": number, "name": name, "mode": modes[0]})
        try:
            strip = said(get, get(find_strip(windows, app), "AXChildren") or [])
        except Unread:  # the inspector is hidden
            strip = None
        mixer = [one for role, _, inside in windows.parts(pid) if role == "AXLayoutItem" and (one := said(get, inside))]
        return {"headers": headers, "mixer": mixer, **({"strip": strip} if strip else {})}


def written(get, button):
    value = get(button, "AXValue")
    return value if isinstance(value, str) else get(button, "AXValueDescription")


def said(get, parts):
    """What a channel strip says of itself, or None if this isn't one, or not as expected."""
    name = next((get(part, "AXValue") for part in parts if get(part, "AXRole") == "AXTextField" and called(get, part) == "name"), None)
    states = [found[1] for part in parts if get(part, "AXRole") == "AXGroup" and (found := STATE.fullmatch(called(get, part) or ""))]
    if not isinstance(name, str) or len(states) != 1:
        return None
    groups = [called(get, part) for part in parts if get(part, "AXRole") == "AXPopUpButton" and (called(get, part) or "").startswith("group")]
    return {"name": name, "mode": states[0], "alone": len(groups) == 1 and groups[0] in ALONE}
