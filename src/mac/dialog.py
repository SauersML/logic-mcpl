"""A dialog that our own press has just opened: what is in it, one change, one press of a button. helper.py uses this.

Every order brings the whole dialog as it was read before. It is read again first, and if anything in it is different,
nothing happens. So a person who changes something meanwhile is never overruled, and what was checked is what is confirmed.
"""
from windows import NOT_PRESSED, TEXT_FIELDS, Refused, Unread

KINDS = ("AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXTextField", "AXComboBox", "AXSlider", "AXStaticText")
# A save window can show the person's files. Those are nobody's business here.
PRIVATE = ("AXOutline", "AXBrowser", "AXList", "AXGrid", "AXMenu")
MOST = 600  # elements in one dialog


def controls(windows):
    """What is in the one open dialog, from the top. None if there is no dialog."""
    with windows.mac.asking():
        found = read(windows)
        return found and [what for what, _ in found]


def change(windows, seen, which, to):
    """"pressed", or "unknown" if Logic didn't answer. Raises Refused or Unread if nothing was changed."""
    with windows.mac.asking():
        what, element = as_seen(windows, seen, which)
        kind, called = what["kind"], what.get("name") or what.get("id") or "a control without a name"
        if kind == "CheckBox" and isinstance(to, bool) and isinstance(what.get("value"), bool):
            return "pressed" if what["value"] == to else pressed(windows.mac.press(element), called)
        if kind == "PopUpButton" and isinstance(to, str):
            return choose(windows, element, called, to)
        if kind == "TextField" and isinstance(to, str):
            return pressed(windows.mac.put(element, "AXValue", to), called)
        raise Refused(f"{called} can't be set to that")


def push(windows, seen, which):
    """The same for a button."""
    with windows.mac.asking():
        what, element = as_seen(windows, seen, which)
        if what["kind"] != "Button":
            raise Refused("That is not a button")
        return pressed(windows.mac.press(element), what.get("name") or "the button")


def pressed(error, called):
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch {called} (error {error})")
    return "unknown" if error else "pressed"


def as_seen(windows, seen, which):
    found = read(windows)
    if not found or [what for what, _ in found] != seen or not 0 <= which < len(found):
        raise Refused("The dialog is not what was seen before")
    if found[which][0].get("enabled") is False:
        raise Refused("That is greyed out")
    if windows.leaving():
        raise Refused("The client has left")
    return found[which]


def choose(windows, button, called, wanted):
    """Opens the button's menu and chooses one item. If it isn't there, the menu is closed again. From the first press on,
    only a closed menu proves that nothing was changed; whatever else goes wrong is "unknown"."""
    mac = windows.mac
    error = mac.press(button)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch {called} (error {error})")
    # Another error says nothing: one such button gave an error, and its menu was open [measured].
    menu, items = None, []
    try:
        for _ in range(10):
            windows.sleep(0.2)
            menu = next((one for one in mac.get(button, "AXChildren") or [] if mac.get(one, "AXRole") == "AXMenu"), menu)
            items = mac.get(menu, "AXChildren") or [] if menu else []
            if items:
                break
        fits = [item for item in items if mac.get(item, "AXTitle") == wanted and mac.get(item, "AXEnabled") is not False]
    except Unread:  # with a menu open, Logic can be slow to answer
        items, fits = [], []
    if len(fits) == 1:
        return "unknown" if mac.press(fits[0]) else "pressed"
    closed = menu and not mac.perform(menu, "AXCancel")
    if not closed or not items:
        return "unknown"
    raise Refused(f"{called} offers {'more than one' if fits else 'no'} {wanted!r}")


def read(windows):
    """Pairs of what a control says and the control itself, or None without a dialog."""
    mac, get = windows.mac, windows.mac.get
    pid = windows.logic()
    if mac.screen_locked():
        raise Unread("The screen is locked")
    app = mac.app(pid)
    field = typing_in(mac, app)  # the keyboard first, as in windows.py
    windows.wait_until_steady(pid)
    dialogs = [dialog for window in get(app, "AXWindows") or [] for dialog in windows.dialogs_in(window)]
    if field and not any(home and mac.same(home, dialog) for home in (get(field, "AXTopLevelUIElement"), get(field, "AXWindow")) for dialog in dialogs):
        raise Unread("Someone is typing in Logic")
    if not dialogs:
        return None
    if len(dialogs) > 1:
        raise Unread("More than one dialog is open in Logic")
    found, waiting, left = [], [dialogs[0]], MOST
    while waiting:
        element, left = waiting.pop(0), left - 1
        if left < 0:
            raise Unread("The dialog has more in it than expected")
        role = get(element, "AXRole")
        if role in KINDS:
            found.append((described(get, element, role), element))
        elif role not in PRIVATE:
            waiting[:0] = get(element, "AXChildren") or []
    return found


def typing_in(mac, app):
    """The text field that has the keyboard, or None. A save window opens with the cursor in the name."""
    focused = mac.get(app, "AXFocusedUIElement")
    if not focused:
        if mac.get(app, "AXFrontmost") is False:
            return None
        raise Unread("It can't be seen whether someone is typing in Logic")
    return focused if mac.get(focused, "AXRole") in TEXT_FIELDS else None


def described(get, element, role):
    """As Control in src/wires.ts. What Logic doesn't say is left out."""
    label = get(element, "AXTitleUIElement")
    name = get(element, "AXTitle") or get(element, "AXDescription") or label and (get(label, "AXValue") or get(label, "AXTitle"))
    number, value = get(element, "AXIdentifier"), get(element, "AXValue")
    if role == "AXCheckBox" and value in (0, 1):
        value = bool(value)
    what = {
        "kind": role.removeprefix("AX"), "name": name,
        "id": None if str(number).startswith("_NS:") else number,  # those are only counted
        "value": value if isinstance(value, (str, int, float)) else None, "enabled": get(element, "AXEnabled"),
    }
    return {key: said for key, said in what.items() if said is not None and said != ""}
