"""The tempo in Logic's control bar, turned like the playhead beside it. helper.py uses this.

No window opens and Logic stays where it is. The number is a slider, and it can be read [measured]. That it can be turned is a
[guess], from the sliders of the playhead: whatever number those are given, they only move one step towards it. So here, too, each
step is read before the next one, and all that counts is that it came nearer.
"""
from windows import NOT_PRESSED, Halfway, Refused, Unread

SAME = 0.005  # Logic's own tempos have two digits behind the point, or four


def turn(windows, seen, wanted):
    """"pressed" once the control bar shows this tempo. Raises Refused or Unread if nothing was changed, and Halfway, with what it
    shows, if something was and it isn't that."""
    mac, moved = windows.mac, False
    with mac.asking():
        pid = windows.logic()
        windows.must_be_in_front(pid, seen)
        slider = windows.tempo_slider(pid)
        try:
            while abs((at := windows.tempo_in(slider)) - wanted) > SAME:
                step(windows, slider, at, wanted)
                moved = True
        except (Refused, Unread) as why:
            if not moved and not isinstance(why, Stuck):
                raise
            raise Halfway(f"{why}. {shows(windows, slider)}.") from None
        return "pressed"


class Stuck(Refused):
    """The slider was touched, and it can't be seen that it did what it should."""


def step(windows, slider, at, wanted):
    """One step nearer, once. It gets a second to show."""
    if windows.leaving():
        raise Refused("The client has left")
    error = windows.mac.put_number(slider, "AXValue", wanted)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch the tempo in Logic's control bar (error {error})")
    # Another error says nothing: what counts is what the bar shows.
    try:
        for _ in range(100):
            if (now := windows.tempo_in(slider)) != at:
                break
            windows.sleep(0.01)
    except Unread as why:
        raise Stuck(str(why)) from None
    if abs(wanted - now) >= abs(wanted - at):
        raise Stuck(f"The tempo in Logic's control bar doesn't go to {wanted:g}: from {at:g} it went to {now:g}" if now != at
                    else f"The tempo in Logic's control bar stays at {at:g} and doesn't go to {wanted:g}")


def shows(windows, slider):
    try:
        return f"The tempo is {windows.tempo_in(slider):g} now"
    except Unread:
        return "What the tempo is now can't be read"
