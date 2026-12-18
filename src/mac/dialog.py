"""A dialog that our own press has just opened: what is in it, one change, one press of a button, one file chosen.
helper.py uses this.

Every order brings the whole dialog as it was read before. It is read again first, and if anything in it is different,
nothing happens. So a person who changes something meanwhile is never overruled, and what was checked is what is confirmed.
"""
from unicodedata import normalize

from windows import DIALOGS, NOT_PRESSED, TEXT_FIELDS, Refused, Unread, has_keyboard

KINDS = ("AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXTextField", "AXComboBox", "AXSlider", "AXStaticText")
# A window for files shows the person's own. Only pick() looks into its list, for one name, and tells of no other.
PRIVATE = ("AXOutline", "AXBrowser", "AXList", "AXGrid", "AXMenu")
FILES = ("save-panel", "open-panel")  # what macOS calls the windows in which a table, too, would show files
MOST = 600  # elements in one dialog, files in one list
OPENS = ("Open", "Import")  # what Logic 13.0.1 calls that button, for audio and for MIDI files [measured]
# Measured in 13.0.1, with files written while Logic ran.
OLD = "It never shows a file that is newer than its first look at a folder, until Logic is started again"
NAME_FIELD = "saveAsNameTextField"  # macOS calls it that in every save window, and nothing else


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
        if kind == "RadioButton" and to is True and isinstance(what.get("value"), bool):  # off goes only by choosing another one
            return "pressed" if what["value"] else pressed(windows.mac.press(element), called)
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


def pick(windows, seen, path):
    """In a window for opening a file: selects this one file, looks whether it is so, and presses the button once. If the
    window shows a folder above the file's, it first goes down, folder by folder, in the same way [measured]. It never goes
    up. What else is in a list is never told. Refused means that the file wasn't opened; the window may show another folder."""
    *folders, name = whole(path)
    with windows.mac.asking():
        unchanged(windows, seen)
        shown = shelf(windows)[0]
        places = [place for place, folder in enumerate(folders) if same_text(shown, folder)]  # it shows no more than the last name
        if not places:
            raise Refused(f"The window doesn't show the folder {folders[-1]!r}, nor one above it")
        for place in range(places[-1], len(folders) - 1):
            take(windows, folders[place], folders[place + 1])
            if not settled(windows, folders[place + 1], [*folders, name][place + 2]):
                return "unknown"
        return take(windows, folders[-1], name)


def whole(path):
    """The folders on the way to a file, and its name."""
    start, *parts = path.split("/")
    if start or len(parts) < 2 or not all(parts) or {".", ".."} & {*parts}:
        raise Refused("That is not the whole path of a file in a folder")
    return parts


def take(windows, folder, name):
    """Selects the row with this name and presses the button, if the window shows this folder then and nothing else is selected."""
    mac, get = windows.mac, windows.mac.get
    settled(windows, folder, name)
    _, rows, table, _ = shelf(windows, folder)
    ours = called(get, rows, name)
    if len(ours) != 1:
        raise Refused(f"The window shows more than one {name!r}" if ours else f"The window shows no {name!r}. {OLD}")
    error = mac.select(table, ours)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not select {name!r} (error {error})")
    windows.sleep(0.5)
    # Another error says nothing, and the list may have changed: what counts is what is selected now.
    _, rows, _, button = shelf(windows, folder)
    chosen = [row for row in rows if get(row, "AXSelected") is True]
    if len(chosen) != 1 or not any(row is chosen[0] for row in called(get, rows, name)):
        raise Refused(f"{name!r} should be selected, and nothing else, but that isn't so")
    return open_it(windows, button)


def open_it(windows, button):
    """Presses the button once. What is selected has to be right by then."""
    get = windows.mac.get
    if get(button, "AXTitle") not in OPENS or get(button, "AXEnabled") is False:
        raise Refused("The button that opens it can't be pressed, or has another name")
    if windows.leaving():
        raise Refused("The client has left")
    return pressed(windows.mac.press(button), "the button")


def settled(windows, folder, name):
    """Gives the window up to five seconds to show this folder with this name in it. False if by then it isn't there any more,
    or can't be read: then nobody knows what the last press has done."""
    for wait in (0, *[0.5] * 10):
        if wait:
            windows.sleep(wait)
        try:
            shown, rows, *_ = shelf(windows)
            if same_text(shown, folder) and called(windows.mac.get, rows, name):
                return True
            there = True
        except (Unread, Refused):
            there = False
    return there


def shelf(windows, folder=None, nobody_types=False):
    """What a window for opening a file shows: the last name of the folder, the rows of its list, the list, and the button.
    Refused if it is not `folder`. `nobody_types`: that is known, though a text field of the window may have the keyboard."""
    get = windows.mac.get
    dialog, homes, field = opened(windows)
    if (homes or field) and not nobody_types:  # a person looks for something here
        raise Unread("Someone is typing in Logic")
    if not dialog or known_as(get, dialog) != "open-panel":
        raise Refused("No window for opening a file is in front")
    known = {}
    for _, element, _ in parts(windows.mac, dialog):
        known.setdefault(known_as(get, element), []).append(element)
    where, table, button = (known.get(one, []) for one in ("where popup", "ListView", "OKButton"))
    if len(where) != 1 or len(table) != 1 or len(button) != 1:
        raise Refused("The window doesn't show its files as a list")
    shown = get(where[0], "AXValue")
    if folder is not None and not same_text(shown, folder):
        raise Refused(f"The window doesn't show the folder {folder!r}")
    rows = [row for row in get(table[0], "AXChildren") or [] if get(row, "AXRole") == "AXRow"]
    if len(rows) > MOST:
        raise Refused("The folder has more in it than can be looked through")
    return shown, rows, table[0], button[0]


def called(get, rows, name):
    """The rows with this name that lie in the folder itself. A file in an open folder further down in the list lies below a row that
    has a name itself, and is another file. The window can also group its files, by date for example. Then each lies one level
    down, below a heading such as "Today", and a heading has no text field, as a file has for its name [measured in 13.0.1].
    Where that isn't so, nothing is found, and nothing is pressed."""
    found, above = [], []
    for row in rows:
        level, names = get(row, "AXDisclosureLevel") or 0, names_in(get, row)
        while above and above[-1][0] >= level:
            above.pop()
        if any(same_text(one, name) for one in names) and (above or not level) and not any(named for _, named in above):
            found.append(row)
        above.append((level, bool(names)))
    return found


def names_in(get, row):
    """What stands in the text fields of this row. One of them is the file's name."""
    found, waiting, left = [], [row], 30
    while waiting and left:
        element, left = waiting.pop(0), left - 1
        if get(element, "AXRole") == "AXTextField" and isinstance(get(element, "AXValue"), str):
            found.append(get(element, "AXValue"))
        waiting[:0] = get(element, "AXChildren") or []
    return found


def same_text(shown, wanted):
    """The disk and the windows may write the same letter in two ways."""
    return isinstance(shown, str) and normalize("NFC", shown) == normalize("NFC", wanted)


def pressed(error, called):
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch {called} (error {error})")
    return "unknown" if error else "pressed"


def unchanged(windows, seen):
    found = read(windows)
    if not found or [what for what, _ in found] != seen:
        raise Refused("The dialog is not what was seen before")
    return found


def as_seen(windows, seen, which):
    found = unchanged(windows, seen)
    if not 0 <= which < len(found):
        raise Refused("The dialog is not what was seen before")
    if found[which][0].get("enabled") is False:
        raise Refused("That is greyed out")
    if windows.leaving():
        raise Refused("The client has left")
    return found[which]


def choose(windows, button, called, wanted, unfold=None, opens=None, finds=None):
    """Opens the button's menu and chooses one item. If it isn't there, the menu is closed again. From the first press on,
    only a closed menu proves that nothing was changed; whatever else goes wrong is "unknown".

    `unfold`, if given, looks for the item inside submenus too, as slots.py does: it gets the menu and returns the item, or
    None, and why there is none. `opens` and `finds`, if given, stand for the press and for the look at where a menu hangs."""
    mac = windows.mac
    finds = finds or (lambda: menu_at(mac, button))
    error = opens() if opens else mac.press(button)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch {called} (error {error})")
    mac.menu_open = True  # another error says nothing: one such button gave an error, and its menu was open [measured]
    try:
        return in_the_menu(windows, called, wanted, unfold, finds)
    finally:
        mac.menu_open = False


def in_the_menu(windows, called, wanted, unfold, finds):
    """The rest of it, once the button is pressed."""
    mac = windows.mac
    menu, items, item, why, came = None, [], None, "", None
    try:
        for wait in (0, *[0.01] * 30, *[0.1] * 37):  # behind another program it is there at once, and closes by itself within 0.7 s [measured]
            if wait:
                windows.sleep(wait)
            menu = finds() or menu
            items = mac.get(menu, "AXChildren") or [] if menu else []
            if items:
                break
        if items:
            item, why = unfold(menu) if unfold else plainly(mac, items, wanted)
    except Unread:  # with a menu open, Logic can be slow to answer
        items, item = [], None
    if item and not windows.leaving():
        try:
            return "unknown" if mac.press(item) else "pressed"
        except Refused as somebody:  # nothing was pressed, and the menu doesn't stay open until they have gone
            came = somebody
    if not menu or mac.perform(menu, "AXCancel") or not items or not gone(windows, finds):
        return "unknown"
    raise came or Refused(f"{called} {why}" if why else "The client has left")


def gone(windows, finds):
    """Whether the menu isn't there any more."""
    windows.sleep(0.3)
    try:
        return not finds()
    except Unread:
        return False


def plainly(mac, items, wanted):
    fits = [item for item in items if mac.get(item, "AXTitle") == wanted and mac.get(item, "AXEnabled") is not False]
    return (fits[0], "") if len(fits) == 1 else (None, f"offers {'more than one' if fits else 'no'} {wanted!r}")


def menu_at(mac, button):
    """The open menu. It hangs on the button, or on something around it, as in a channel strip [measured]."""
    element = button
    for _ in range(9):
        for one in mac.get(element, "AXChildren") or []:
            if mac.get(one, "AXRole") == "AXMenu":
                return one
        element = mac.get(element, "AXParent")
        if not element:
            return None


def read(windows):
    """Pairs of what a control says and the control itself, or None without a dialog."""
    mac = windows.mac
    dialog, _, field = opened(windows)
    if not dialog:
        return None
    found = [(described(mac.get, element, role), element) for role, element, control in parts(mac, dialog) if control]
    if field and not any(mac.same(field, element) for _, element in found):
        raise Unread("Someone is typing in Logic")
    return found


def opened(windows):
    """The one open dialog, or None, and where the keyboard is, as typing_in() says."""
    mac, get = windows.mac, windows.mac.get
    pid = windows.logic()
    if mac.screen_locked():
        raise Unread("The screen is locked")
    app = mac.app(pid)
    homes, field = typing_in(mac, app)  # the keyboard first, as in windows.py
    if windows.wait_until_steady(pid):  # that took a while
        homes, field = typing_in(mac, app)
    dialogs = [dialog for window in get(app, "AXWindows") or [] for dialog in windows.dialogs_in(window)]
    if homes and not any(mac.same(home, dialog) for home in homes for dialog in dialogs) or field and not dialogs:
        raise Unread("Someone is typing in Logic")
    if len(dialogs) > 1:
        raise Unread("More than one dialog is open in Logic")
    return dialogs[0] if dialogs else None, homes, field


def parts(mac, dialog):
    """Roles and elements from the top, and whether each is a control. It doesn't look into a control, nor into a list of the
    person's files."""
    private = PRIVATE + ("AXTable",) if known_as(mac.get, dialog) in (None, *FILES) else PRIVATE  # not known counts as files
    waiting, left = [dialog], MOST
    while waiting:
        element, left = waiting.pop(0), left - 1
        if left < 0:
            raise Unread("The dialog has more in it than expected")
        role = mac.get(element, "AXRole")
        control = role in KINDS or role == "AXGroup" and isinstance(mac.get(element, "AXValue"), str)  # such a group shows a place in the song [measured]
        yield role, element, control
        if not control and role not in private:
            waiting[:0] = mac.get(element, "AXChildren") or []


def typing_in(mac, app):
    """Where the keyboard is, if a text field has it: the dialogs that the field names as its own, or the field itself, to be
    looked for in the dialog. ([], None) if no text field has it.

    A save window opens with the cursor in the name, and in Logic 13.0.1 that field names no window at all [measured]. Only
    that one is looked for. Anywhere else someone is typing, and then Logic's windows must not be asked."""
    focused, role = has_keyboard(mac, app)
    if role not in TEXT_FIELDS:
        return [], None
    named = [home for home in (mac.get(focused, "AXTopLevelUIElement"), mac.get(focused, "AXWindow")) if home]
    if not named and mac.get(focused, "AXIdentifier") == NAME_FIELD:
        return [], focused
    homes = [home for home in named if mac.get(home, "AXRole") == "AXSheet" or mac.get(home, "AXModal") or mac.get(home, "AXSubrole") in DIALOGS]
    if not homes:
        raise Unread("Someone is typing in Logic")
    return homes, None


def known_as(get, element):
    """Its identifier. Logic answers that with an error for some of its own controls [measured], and we can do without it."""
    try:
        return get(element, "AXIdentifier")
    except Unread:
        return None


def described(get, element, role):
    """As Control in src/wires.ts. What Logic doesn't say is left out."""
    label = get(element, "AXTitleUIElement")
    name = get(element, "AXTitle") or get(element, "AXDescription") or label and (get(label, "AXValue") or get(label, "AXTitle"))
    number, value = known_as(get, element), get(element, "AXValue")
    if role == "AXGroup" and name == value:  # it is called what it shows
        name = None
    if role in ("AXCheckBox", "AXRadioButton") and value in (0, 1):
        value = bool(value)
    what = {
        "kind": role.removeprefix("AX"), "name": name,
        "id": None if str(number).startswith("_NS:") else number,  # those are only counted
        "value": value if isinstance(value, (str, int, float)) else None, "enabled": get(element, "AXEnabled"),
    }
    return {key: said for key, said in what.items() if said is not None and said != ""}
