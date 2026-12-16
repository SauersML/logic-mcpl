"""The playhead, put at a place by the numbers in Logic's control bar. helper.py uses this.

No window opens, no menu is needed, and Logic stays where it is, also behind other programs [done three times in 13.0.1].
Where the bar shows bars and beats, it has a slider for each: bar, beat, division and tick. Whatever number such a slider is
given, it only moves one step towards it, and AXIncrement and AXDecrement move the bar ten [measured]. So each step is read
before the next one, and all that counts here is that it came nearer.
"""
from windows import NOT_PRESSED, Halfway, Refused, Unread

PARTS = ("bar", "beat", "division", "tick")
DISPLAY = "Playhead Position"  # there are two of them: the other one has hours and minutes [measured]
FAR = 10  # from so many on it goes ten at once


def go(windows, seen, place):
    """"pressed" once the control bar shows the place. Raises Refused or Unread if the playhead wasn't moved, and Halfway,
    with where it stands, if it was and isn't there."""
    mac, wanted, moved = windows.mac, dict(zip(PARTS, place)), False
    with mac.asking():
        pid = windows.logic()
        windows.must_be_in_front(pid, seen)
        sliders = numbers(windows, pid)
        if hidden := [part for part in PARTS if part not in sliders and wanted[part] != 1]:
            raise Refused(f"Logic's control bar doesn't show the {' and the '.join(hidden)} of the playhead. The display mode “Beats & Time” does")
        try:
            turns = [(part, wanted[part]) for part in sliders] * 2  # twice, for a later one may have moved an earlier one [guess]
            if number(mac, sliders["bar"]) != wanted["bar"]:
                turns.insert(0, ("beat", 1))  # which every bar has, however few beats there are
            for part, to in turns:
                while (at := number(mac, sliders[part])) != to:
                    step(windows, sliders[part], part, at, to)
                    moved = True
            if any(number(mac, slider) != wanted[part] for part, slider in sliders.items()):
                raise Refused("Logic's control bar shows another place in the end")
        except (Refused, Unread) as why:
            if not moved and not isinstance(why, Stuck):
                raise
            raise Halfway(f"{why}. The playhead {stands(mac, sliders)}.") from None
        return "pressed"


class Stuck(Refused):
    """The slider was touched, and it can't be seen that it did what it should."""


def numbers(windows, pid):
    """{"bar": its slider, …}, as many of the four as the control bar shows."""
    get = windows.mac.get
    for group in windows.bar(windows.mac.app(pid)):
        if get(group, "AXRole") == "AXGroup" and DISPLAY in (get(group, "AXDescription"), get(group, "AXTitle")):
            found = {}
            for part in get(group, "AXChildren") or []:
                if get(part, "AXRole") == "AXSlider":
                    found[get(part, "AXDescription") or get(part, "AXTitle")] = part
            if "bar" in found and "beat" in found:
                return {part: found[part] for part in PARTS if part in found}
    raise Refused("Logic's control bar doesn't show the playhead in bars and beats. The display mode “Beats & Time” does")


def number(mac, slider):
    at = mac.get(slider, "AXValue")
    if type(at) not in (int, float):
        raise Unread("Logic's control bar shows a place that can't be read")
    return round(at)


def step(windows, slider, part, at, to):
    """One step nearer, once. It gets a second to show."""
    mac = windows.mac
    if windows.leaving():
        raise Refused("The client has left")
    if abs(to - at) >= FAR:
        error = mac.perform(slider, "AXIncrement" if to > at else "AXDecrement")
    else:
        error = mac.put_number(slider, "AXValue", to)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not touch the {part} in Logic's control bar (error {error})")
    # Another error says nothing: what counts is what the bar shows.
    try:
        for _ in range(100):
            if (now := number(mac, slider)) != at:
                break
            windows.sleep(0.01)
    except Unread as why:
        raise Stuck(str(why)) from None
    if abs(to - now) >= abs(to - at):  # it stays, or it goes away from there: a bar without so many beats, or Logic plays
        raise Stuck(f"The {part} in Logic's control bar doesn't go to {to}: from {at} it went to {now}" if now != at else f"The {part} in Logic's control bar stays at {at} and doesn't go to {to}")


def stands(mac, sliders):
    try:
        return f"stands at {' '.join(str(number(mac, slider)) for slider in sliders.values())} now"
    except Unread:
        return "may stand anywhere now"
