"""The menu Edit in the bar above the tracks. helper.py uses this for what the menu bar lacks in the background.

Behind another program the Edit menu of the menu bar is a short one, without Cut/Insert Time and Select [measured in 13.0.1].
The tracks area has an Edit menu of its own, in a row with Functions and View [measured]; the Mixer and the editors have one, too.
Other menus in Logic's windows open in the background and close by themselves within 0.7 s [measured]. That this one does so, and
has the same items by the same names, is a [guess].
"""
from dialog import choose
from windows import Refused

# Only what means the regions above all doubt. The rest of the menu bar's Edit belongs to whatever has the keyboard, perhaps an editor.
OURS = ("Cut/Insert Time", "Select", "Split")


def press(windows, path, seen):
    """menu() of windows.py. If that refuses in the background, and it is one of OURS, the menu above the tracks is tried once."""
    try:
        return windows.menu(path, seen)
    except Refused as why:  # so nothing was pressed
        if len(path) < 2 or path[0] != "Edit" or path[1] not in OURS:
            raise
        return above(windows, path, seen, why)


def above(windows, path, seen, why):
    with windows.mac.asking():
        mac, pid = windows.mac, windows.logic()
        if mac.get(mac.app(pid), "AXFrontmost") is not False:
            raise why
        windows.must_be_in_front(pid, seen)
        found = buttons(windows, mac.app(pid))
        if len(found) != 1:
            raise Refused(f"In the background this goes only through the menu Edit above the tracks, and Logic's window shows {len(found)} of them")
        windows.must_be_in_front(pid, seen)  # finding it took a while
        if windows.leaving():
            raise Refused("The client has left")
        return choose(windows, found[0], "The menu Edit above the tracks", path[-1], lambda menu: inside(mac, menu, path[1:]))


def buttons(windows, app):
    """Those called Edit in the bar of the tracks area: a row without a name, in a group called Tracks within another one of that name."""
    inside = lambda part: windows.mac.get(part, "AXChildren") or []
    is_group = lambda part, name: windows.mac.get(part, "AXRole") == "AXGroup" and windows.called(part) == name
    rows = [row for area in inside(windows.main(app)) if is_group(area, "Tracks") for pane in inside(area) if is_group(pane, "Tracks") for row in inside(pane) if is_group(row, "")]
    return [part for row in rows for part in inside(row) if windows.mac.get(part, "AXRole") == "AXMenuButton" and windows.called(part) == "Edit"]


def inside(mac, menu, names):
    """The item at the end of these names, or None and why not."""
    for i, name in enumerate(names):
        found = [item for item in mac.get(menu, "AXChildren") or [] if mac.get(item, "AXTitle") == name]
        if len(found) != 1:
            return None, f"offers {'more than one' if found else 'no'} {' > '.join(names[:i + 1])!r}"
        if i < len(names) - 1:
            menu = next(iter(mac.get(found[0], "AXChildren") or []), None)
            if not menu:
                return None, f"shows nothing in {' > '.join(names[:i + 1])!r}"
    if mac.get(found[0], "AXEnabled") is False:
        return None, f"has {' > '.join(names)!r} greyed out"
    return found[0], ""
