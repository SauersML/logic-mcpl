"""The knobs of one plug-in, read from its own window. helper.py uses this.

Logic can show every plug-in in two ways: as its maker drew it ("Editor"), and as a plain list ("Controls"). In the list each
row has one cell with the knob's name as a text, "Cutoff:", and beside it what turns it, without a name of its own. Retro Synth
in Logic 13.0.1, all 89 rows seen:

    a number    a slider in a group, which says the value in words, and beside the group a second slider without words
                (one knob was greyed out and had only the first)
    a menu      a pop-up button
    on or off   a checkbox
    this or that    radio buttons, each with its word as its title

Rows with only a text are titles. Others have measured rows called "-" with a slider in Logic 12.3, which are empty places
(MongLong0214/logic-pro-mcp, docs/observations); Retro Synth has quite empty rows instead.
"""
from dialog import choose
from slots import as_seen, first, its_window
from windows import Refused, Unread

LIST, DRAWN = "Controls", "Editor"  # as the window's View menu calls them [seen in its help text]
KNOBS = ("AXSlider", "AXPopUpButton", "AXCheckBox", "AXRadioButton")
OTHERS = ("AXTextField", "AXComboBox")  # nobody has seen one in the list. A row with one is counted, not read
ASKED = ("AXRole", "AXChildren", "AXValue", "AXValueDescription", "AXMinValue", "AXMaxValue", "AXEnabled", "AXTitle", "AXDescription")
TABLE = "AXTable"
DEEP = 4  # from a row down to its knob: a cell, and perhaps a group in it
EARLY = 20  # among so many rows Logic's list has a knob [guess]


def knobs(windows, seen, slot, only=None):
    """As PlugInKnobs in src/wires.ts. It opens the window and closes it again; no knob is touched. `only`: see read()."""
    with windows.mac.asking():
        strip = as_seen(windows, seen, slot)
        with its_window(windows, strip, slot) as window:
            view = as_list(windows, strip.pid, seen, window)
            try:
                table = the_list(windows.mac, window)
                if not table:
                    raise Unread("The plug-in's list of knobs went away before it was read")
                return read(windows.mac, table, only, lambda: calm(windows, strip.app))
            finally:
                if view:
                    put_back(windows, strip.pid, seen, view)


def as_list(windows, pid, seen, window):
    """Shows the list, if it isn't there already. The View button, if it was used."""
    if the_list(windows.mac, window):
        return None
    get = windows.mac.get
    buttons = [part for part in get(window, "AXChildren") or [] if get(part, "AXRole") == "AXMenuButton"
               and "view" in {str(get(part, name)).lower() for name in ("AXTitle", "AXDescription")}]
    if len(buttons) != 1:
        raise Unread("The plug-in's window has no View menu")
    windows.must_be_in_front(pid, seen)  # nobody has begun to type meanwhile, and Logic asks nothing
    choose(windows, buttons[0], "The View menu", LIST)
    for _ in range(5):
        windows.sleep(0.5)
        windows.wait_until_steady(pid)
        if the_list(windows.mac, window):
            return buttons[0]
    put_back(windows, pid, seen, buttons[0])
    raise Unread("The plug-in's window doesn't show its list of knobs")


def put_back(windows, pid, seen, button):
    """The view that the person had. If that fails, or someone has begun to type, the list stays, and that harms nothing."""
    try:
        windows.must_be_in_front(pid, seen)
        choose(windows, button, "The View menu", DRAWN)
        windows.sleep(0.5)
    except (Unread, Refused):
        pass


def the_list(mac, window):
    """Logic's own list. A plug-in may draw a table too, so one only counts if a row of it has a name and one knob."""
    return first(mac.get, [window], lambda part: mac.get(part, "AXRole") == TABLE and has_knobs(mac, part))


def has_knobs(mac, table):
    for row in (mac.get(table, "AXChildren") or [])[:EARLY]:
        try:
            texts, controls = inside(mac, mac.get(row, "AXChildren") or [])
        except Unread:
            continue
        if texts and together(controls):
            return True
    return False


def calm(windows, app):
    """Our questions can take the keyboard away from somebody who begins to type, and a long list is many questions."""
    if windows.keyboard(app).get("typing") is not False:
        raise Unread("Someone began to type while the knobs were read")
    if windows.leaving():
        raise Unread("The client has left")


def read(mac, table, only=None, between=lambda: None):
    """The knobs by name, each with its row. `missing` counts the rows that have a knob we can't name or read: a part is never taken
    for the whole. `only` is one of them, {"name": "Cutoff", "row": 12}. Its row is looked at first; the others are only read if it
    isn't there, or no row was given. Whoever gives a row has read the whole list before, and knows whether the name is in it twice. `between` is called every ten rows."""
    rows = mac.get(table, "AXChildren") or []
    if not only:
        return those(mac, rows, 0, between)
    wanted, at = only["name"], only.get("row")
    for start, some in ([] if at is None else [(at, rows[at:at + 1])]) + [(0, rows)]:
        found = those(mac, some, start, between)
        found["knobs"] = [knob for knob in found["knobs"] if knob["name"] == wanted]
        if found["knobs"]:
            break
    return found


def those(mac, rows, start, between):
    found, title, missing = [], None, 0
    for at, row in enumerate(rows, start):
        if at % 10 == 0:
            between()
        try:
            said = mac.many(row, ("AXRole", "AXChildren"))
            if sure(said["AXRole"]) != "AXRow":
                continue
            texts, controls = inside(mac, sure(said["AXChildren"]) or [])
        except Unread:
            missing += 1
            continue
        if not controls:
            title = texts[0] if len(texts) == 1 else title
        elif texts[:1] == ["-"]:
            continue
        elif texts and (knob := together(controls)):
            found.append({"name": texts[0], "row": at, **({"under": title} if title else {}), **knob})
        else:
            missing += 1
    return {"knobs": found, "missing": missing}


def inside(mac, level):
    """The texts and the knobs of one row, in their order. Each part is asked for everything at once: 117 rows are many questions."""
    texts, controls = [], []
    for _ in range(DEEP):
        below = []
        for part in level:
            said = mac.many(part, ASKED)
            role, value = sure(said["AXRole"]), said["AXValue"]
            if role == "AXStaticText":
                if isinstance(sure(value), str) and value.strip():
                    texts.append(value.strip().removesuffix(":").rstrip())
            elif role in KNOBS:
                controls.append(told(role, said))
            elif role in OTHERS:
                controls.append(None)
            else:
                below += sure(said["AXChildren"]) or []
        level = below
    return texts, controls


def together(controls):
    """The one knob that the controls of a row are, or None if that isn't clear."""
    if not controls or None in controls:
        return None
    kinds = {control["kind"] for control in controls}
    if kinds == {"RadioButton"}:
        words, on = [control.get("title") for control in controls], [control for control in controls if control.get("value") is True]
        if len(on) != 1 or None in words:
            return None
        return {**{key: what for key, what in on[0].items() if key != "title"}, "value": on[0]["title"], "shows": on[0]["title"], "choices": words}
    if len(controls) == 1:
        return controls[0]
    places = {tuple(control.get(key) for key in ("value", "low", "high")) for control in controls}
    worded = [control for control in controls if "shows" in control]
    return worded[0] if kinds == {"Slider"} and len(controls) == 2 and len(places) == len(worded) == 1 else None


def sure(answer):
    if isinstance(answer, Unread):
        raise answer
    return answer


def told(role, said):
    """What Logic doesn't say is left out. `shows` is the value in Logic's own words."""
    value, words = said["AXValue"], said["AXValueDescription"]
    if role in ("AXCheckBox", "AXRadioButton") and value in (0, 1):
        value = bool(value)
    knob = {
        "kind": role.removeprefix("AX"), "value": value if isinstance(value, (str, int, float)) else None,
        "shows": words.strip() if isinstance(words, str) and words else value if isinstance(value, str) else None,
        "low": said["AXMinValue"], "high": said["AXMaxValue"], "enabled": said["AXEnabled"],
        "title": (said["AXTitle"] or said["AXDescription"]) if role == "AXRadioButton" else None,
    }
    return {key: what for key, what in knob.items() if what is not None and what != "" and not isinstance(what, Unread)}
