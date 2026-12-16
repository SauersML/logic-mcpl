"""In Logic's window for opening a file: goes to one file by its whole path, as a person does with Cmd+Shift+G. helper.py uses this.

So it doesn't matter how the window sorts or groups its files, nor which folder it shows. Only here do we press keys. They go to Logic
alone, and only while it is in front, because in a dialog behind another program they don't arrive (Apple's forum, thread 724835). The
path is written into its field without the keyboard. Before each step we look what has the keyboard, and whether a person has touched a
key since we began: then we stop, and leave everything to them.

What comes after the keys is a [guess], put together from what others say about macOS 12 and later: the path field is a text field in a
sheet, it has no button, and Return confirms it. Where that is wrong, the field is closed again and the list is used as before.
"""
import dialog
from windows import TEXT_FIELDS, Refused, Unread

G, RETURN, ESCAPE = 5, 36, 53  # where the keys lie. On a keyboard with another G nothing opens, and the list is used
COMMAND, SHIFT = 1 << 20, 1 << 17
CALM = 2  # so many seconds without a key before we begin [guess]
TYPED = "Someone has typed meanwhile"
OPEN = "The field for a path is still open in Logic's window for files. Esc closes it"


class Hands:
    """The keys that we press, and whether anybody else has pressed one since we began."""
    def __init__(self, mac, pid):
        self.mac, self.pid, self.ours, self.began = mac, pid, 0, mac.keys_pressed()

    def press(self, key, flags=0):
        self.ours += 1
        self.mac.key(self.pid, key, flags)

    def others(self):
        devices, session = (now - then for now, then in zip(self.mac.keys_pressed(), self.began))
        return devices != 0 or not 0 <= session <= self.ours  # whether macOS counts ours in the session is not known


def pick(windows, seen, path):
    """"pressed" or "unknown", as dialog.pick() says it. "no" if it doesn't go this way: nothing is open then that wasn't before, and the
    list can be used, though the window may show another folder. Refused if the file wasn't opened and nobody should go on."""
    *folders, name = dialog.whole(path)
    with windows.mac.asking():
        dialog.unchanged(windows, seen)
        mac, pid = windows.mac, windows.logic()
        app = mac.app(pid)
        if not may_begin(windows, app):
            return "no"
        hands = Hands(mac, pid)
        hands.press(G, COMMAND | SHIFT)
        field = until(windows, 3, lambda: path_field(mac, app))
        if not field:
            return leave(windows, hands, app)
        still_ours(windows, hands, app, field)
        mac.put(field, "AXValue", path)
        windows.sleep(0.5)  # it offers folders below the field [guess]
        still_ours(windows, hands, app, field)
        if not dialog.same_text(mac.get(field, "AXValue"), path):
            return leave(windows, hands, app, field)
        # One way to confirm it and not both: a second Return could reach the window itself, and that would open whatever is selected there.
        if "AXConfirm" in mac.actions(field):
            mac.perform(field, "AXConfirm")
        else:
            hands.press(RETURN)
        if not until(windows, 5, lambda: not to_close(mac, app, field)):  # the keyboard may well go to another field of the window
            return leave(windows, hands, app, field)
        button = until(windows, 5, lambda: chosen(windows, folders[-1], name))
        if hands.others():
            raise Refused(TYPED)
        return dialog.open_it(windows, button) if button else "no"


def may_begin(windows, app):
    """Logic and this window are in front, we may press keys, and nobody is typing."""
    mac, get = windows.mac, windows.mac.get
    front, (shown, *typing) = get(app, "AXFocusedWindow"), dialog.opened(windows)
    return bool(get(app, "AXFrontmost") is True and front and shown and mac.same(front, shown) and not any(typing)
                and mac.may_press_keys() and mac.since_a_key() >= CALM and not windows.leaving())


def text_field(mac, app):
    """The text field that has the keyboard, or None. Nothing else in Logic is asked while one is open."""
    field = mac.get(app, "AXFocusedUIElement")
    return field if field and mac.get(field, "AXRole") in TEXT_FIELDS else None


def path_field(mac, app):
    """The same, if it lies in a sheet and isn't there for a search."""
    around = field = text_field(mac, app)
    if not field or mac.get(field, "AXSubrole") == "AXSearchField":
        return None
    for _ in range(12):
        around = mac.get(around, "AXParent")
        if not around:
            return None
        if mac.get(around, "AXRole") == "AXSheet":
            return field
    return None


def still_ours(windows, hands, app, field):
    if hands.others():
        raise Refused(f"{TYPED}. {OPEN}")
    now = path_field(windows.mac, app)
    if not now or not windows.mac.same(now, field):
        raise Refused("The field for a path has lost the keyboard")
    if windows.leaving():
        leave(windows, hands, app, field)
        raise Refused("The client has left")


def to_close(mac, app, field=None):
    """Whether our keys have left this field open. If we don't know the field: any that has the keyboard, for none had it before. But never
    one for a search: Esc could close the whole window there."""
    now = text_field(mac, app)
    return bool(now and mac.get(now, "AXSubrole") != "AXSearchField" and (field is None or mac.same(now, field)))


def leave(windows, hands, app, field=None):
    """Closes that field with Esc, if it is still open, and says "no". Refused if it stays, or if a person has typed."""
    if to_close(windows.mac, app, field):
        if hands.others():
            raise Refused(f"{TYPED}. {OPEN}")
        hands.press(ESCAPE)
        if not until(windows, 2, lambda: not to_close(windows.mac, app, field)):
            raise Refused(OPEN)
    return "no"


def chosen(windows, folder, name):
    """The button, if the window shows this folder and only this file is selected."""
    _, rows, _, button = dialog.shelf(windows, folder, nobody_types=True)  # Hands knows that better
    get = windows.mac.get
    marked = [row for row in rows if get(row, "AXSelected") is True]
    return button if len(marked) == 1 and any(dialog.same_text(one, name) for one in dialog.names_in(get, marked[0])) else None


def until(windows, seconds, found):
    """What `found` gives as soon as it is something, or None after so many seconds. What can't be read yet may be readable soon."""
    for wait in (0, *[0.25] * (4 * seconds)):
        if wait:
            windows.sleep(wait)
        try:
            if it := found():
                return it
        except (Unread, Refused):
            pass
    return None
