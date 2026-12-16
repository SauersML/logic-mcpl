"""Logic's menu bar as a list, read without opening a menu, with the care of windows.py. helper.py uses this."""
from windows import Unread

# What the person last opened, on this Mac and in Logic, and what other programs offer. That is nobody's business here.
PRIVATE = ("Apple", "Open Recent", "Services")
# Bits of AXMenuItemCmdModifiers. The last one means that the shortcut goes without the command key [Apple's header].
KEYS, WITHOUT_COMMAND = ((4, "⌃"), (2, "⌥"), (1, "⇧")), 8


def menus(windows, seen, only=None):
    """Every item that can be chosen by its path, and whether it can be now; with `only`, just those in the menus of the bar
    that are called so. `empty` are the submenus that show nothing while they are closed. It stops when someone types, when a
    window or a menu opens or when the client leaves: then `all` is false."""
    get = windows.mac.get

    def inside(item):
        return [one for menu in get(item, "AXChildren") or [] for one in get(menu, "AXChildren") or []]

    with windows.mac.asking():
        pid = windows.logic()
        windows.must_be_in_front(pid, seen)
        app = windows.mac.app(pid)
        bar = get(get(app, "AXMenuBar"), "AXChildren") or []
        if "File" not in [get(item, "AXTitle") for item in bar]:
            raise Unread("the menu bar has no File menu, or Logic isn't in English")
        # The Window menu lists the open windows, with the names of their songs. In other menus the same words are commands.
        open_windows = {get(window, "AXTitle") for window in get(app, "AXWindows") or []}
        bar = [item for item in bar if only is None or get(item, "AXTitle") in only]
        found, empty, waiting = [], [], [([], True, bar)]
        while waiting:
            if windows.keyboard(app).get("typing") is not False or windows.mac.window_numbers(pid) != windows.steady or windows.leaving():
                break
            above, open_, items = waiting.pop()
            deeper, hidden = [], {*PRIVATE, *(open_windows if above[:1] == ["Window"] else ())}
            for item in items:
                title = get(item, "AXTitle")
                if not title or title in hidden:  # a line between two groups has no title
                    continue
                path, enabled = [*above, title], get(item, "AXEnabled")
                if get(item, "AXChildren"):
                    below = inside(item)
                    if below:
                        deeper.append((path, open_ and enabled is not False, below))
                    else:
                        empty.append(path)
                else:
                    found.append({"path": path, "on": open_ and enabled is True, **extras(get, item)})
            waiting += reversed(deeper)
        return {"items": found, "empty": empty, "all": not waiting}


def extras(get, item):
    """What stands in front of an item, such as ✓, and its shortcut, if it has them."""
    mark, key = get(item, "AXMenuItemMarkChar"), get(item, "AXMenuItemCmdChar")
    held = int(get(item, "AXMenuItemCmdModifiers") or 0) if key else 0
    keys = "".join(sign for bit, sign in KEYS if held & bit) + ("" if held & WITHOUT_COMMAND else "⌘") + key if key else ""
    return {name: value for name, value in (("mark", mark), ("keys", keys)) if value}
