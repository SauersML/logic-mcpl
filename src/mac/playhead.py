"""The playhead, sent to a place by Logic's own window for that: Navigate > Go To > Position…. helper.py uses this.

Nobody has seen this window yet. What is in it is a [guess] after the Bounce window of Logic 13.0.1: there a place is a group
that says "71 1 1 1", with four sliders in it, and each slider has the number of the whole place [measured]. In Logic 12.2
others have seen that a number moves such a field by one step only, so a far place may take many of them.

Logic stays behind other programs if it is there: if the menu item is grey then, nothing is pressed.

OK is pressed only if the window shows the very place. In every other case its Cancel is, and if the window may still be open
after that, the answer says so.
"""
import re

from dialog import parts
from windows import NOT_PRESSED, TEXT_FIELDS, Halfway, Refused, Unread, has_keyboard

WAY = ("Navigate", "Go To", "Position…")
PLACE = re.compile(r"\s*(\d+)[\s.]+(\d+)[\s.]+(\d+)[\s.]+(\d+)\s*")
TICK, BAR_1 = 2 ** 32, 38400  # what a tick is in such a slider, and the tick at which bar 1 begins [measured in the Bounce window]
USUAL = (3840, 960, 240, 1)  # ticks in a bar, a beat, a division and a tick, if the song is in 4/4
MOST = 1000  # numbers for one place
OPEN = "may still be open: then nothing else works in Logic until someone presses Cancel there"


def go(windows, seen, place):
    """"pressed", or "unknown" if nobody knows whether Logic took it: the position tells. Raises Refused or Unread if nothing
    was pressed, and Halfway if the window was asked for in vain."""
    mac, place = windows.mac, tuple(place)
    with mac.asking():
        pid = windows.logic()
        windows.must_be_in_front(pid, seen)
        before = boxes(windows, pid)
        windows.press_item(pid, WAY, seen, stay=True)  # whether Logic answered or not, the window tells
        window, pressed = None, False
        try:
            window = newcomer(windows, pid, before)
            fields = [part for role, part, _ in parts(mac, window) if role in ("AXGroup", *TEXT_FIELDS) and shown(mac, part)]
            if len(fields) != 1 or not fill(windows, fields[0], place):
                raise Refused(f"Logic doesn't take the place {' '.join(map(str, place))}")
            ok = button(mac, window, "OK")
            if windows.leaving():
                raise Refused("The client has left")
            error = mac.press(ok)
            if error in NOT_PRESSED:
                raise Refused(f"macOS would not press OK (error {error})")
            pressed = True
            if gone(windows, pid, before, window):
                return "unknown" if error else "pressed"
            why = "The window didn't close"
        except (Refused, Unread) as reason:
            why = str(reason)
        closed = window is not None and cancel(windows, pid, before, window)
        if closed and pressed:
            return "unknown"
        raise Halfway(f"{why}. OK was {'pressed once' if pressed else 'not pressed'} in Logic's window for the position, and that {'is closed again' if closed else OPEN}.")


def boxes(windows, pid, before=None):
    """Every window of Logic and every sheet on one, once none comes or goes. If somebody types in one of those that were there
    `before`, Logic isn't asked. A new one may well open with the cursor in it."""
    mac, get = windows.mac, windows.mac.get
    windows.wait_until_steady(pid)
    app = mac.app(pid)
    focused, role = has_keyboard(mac, app)
    if role in TEXT_FIELDS:
        home = get(focused, "AXTopLevelUIElement") or get(focused, "AXWindow")
        if not home or before is None or any(mac.same(home, one) for one in before):
            raise Unread("Someone is typing in Logic")
    listed = get(app, "AXWindows")
    if listed is None:
        raise Unread("Logic did not say which windows are open")
    found = [window for window in listed if get(window, "AXRole") != "AXHelpTag"]
    return found + [sheet for window in found for sheet in get(window, "AXChildren") or [] if get(sheet, "AXRole") == "AXSheet"]


def newcomer(windows, pid, before):
    """The one window or sheet that has opened since."""
    start, why = windows.now(), "Logic was asked once where to go, and no window for that can be seen"
    while windows.now() - start < 5:
        windows.sleep(0.5)
        try:
            new = [box for box in boxes(windows, pid, before) if not any(windows.mac.same(box, one) for one in before)]
        except Unread as unread:
            why = str(unread)
            continue
        if len(new) == 1:
            return new[0]
        if new:
            why = "More than one window has opened in Logic"
    raise Unread(why)


def gone(windows, pid, before, window):
    """Whether it isn't there any more, by our press or by somebody's hand. It gets five seconds."""
    start = windows.now()
    while windows.now() - start < 5:
        windows.sleep(0.5)
        try:
            if not any(windows.mac.same(window, box) for box in boxes(windows, pid, before)):
                return True
        except Unread:
            pass
    return False


def cancel(windows, pid, before, window):
    """Presses its Cancel, once, also for a client that has left. Whether it is closed then."""
    try:
        windows.mac.press(button(windows.mac, window, "Cancel"))
    except (Refused, Unread):
        pass  # perhaps somebody has closed it
    return gone(windows, pid, before, window)


def button(mac, window, name):
    found = [part for role, part, _ in parts(mac, window) if role == "AXButton" and name in (mac.get(part, "AXTitle"), mac.get(part, "AXDescription"))]
    if len(found) != 1 or mac.get(found[0], "AXEnabled") is False:
        raise Refused(f"Logic's window for the position has no {name} that can be pressed, or more than one")
    return found[0]


def shown(mac, field):
    """The place that it shows, as four numbers, or None."""
    said = PLACE.fullmatch(str(mac.get(field, "AXValue")))
    return tuple(map(int, said.groups())) if said else None


def fill(windows, field, place):
    """Whether the window shows this place then. One way after the other, until the Mac's own window has told which one works."""
    mac, text = windows.mac, " ".join(map(str, place))
    if mac.get(field, "AXRole") not in TEXT_FIELDS:
        by_numbers(windows, field, place)
        text = "\t" + text.replace(" ", "\t")  # so such a group says it [measured]
    if shown(mac, field) != place:
        mac.put(field, "AXValue", text)
        windows.sleep(0.4)
    return shown(mac, field) == place


def by_numbers(windows, field, place):
    """Gives the sliders numbers until the group says the place: the first one until the bar is right, the next one until the
    beat is, and so on. How long a bar is depends on the song, and it can change on the way. So all that counts here is that a
    later place has a higher number: the first try is right in 4/4, and otherwise the group tells whether that was too far."""
    mac, get = windows.mac, windows.mac.get
    sliders = [part for part in get(field, "AXChildren") or [] if get(part, "AXRole") == "AXSlider"]
    low, high, left = BAR_1 - 1, None, MOST  # the nearest numbers that are known to lie before the place, and after it
    for i, slider in enumerate(sliders, 1):
        while left and (now := shown(mac, field)) not in (None, place) and (now[:i] != place[:i] or i == len(sliders)):
            at = get(slider, "AXValue")
            if type(at) not in (int, float):
                return
            if windows.leaving():
                raise Refused("The client has left")
            left, at = left - 1, round(at / TICK)
            if now < place:
                low = max(low, at)
            else:
                high = at if high is None else min(high, at)
            to = at + sum((there - here) * ticks for there, here, ticks in zip(place, now, USUAL))
            if to <= low or high is not None and to >= high:  # it has been there, or it would go the wrong way
                to = at + USUAL[0] if high is None else (low + high) // 2
            mac.put_number(slider, "AXValue", float(to * TICK))
            for _ in range(50):
                windows.sleep(0.02)
                if shown(mac, field) != now:
                    break
            else:
                break  # this slider moves nothing any more
