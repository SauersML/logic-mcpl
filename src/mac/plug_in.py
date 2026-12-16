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
from collections import namedtuple
from dialog import choose
from slots import as_seen, close, first, in_front, its_window, named
from windows import NOT_PRESSED, Refused, Unread

LIST, DRAWN = "Controls", "Editor"  # as the window's View menu calls them [seen in its help text]
KNOBS = ("AXSlider", "AXPopUpButton", "AXCheckBox", "AXRadioButton")
AROUND = ("AXCell", "AXGroup")  # what else is in a row, with the controls inside. A row with anything different is counted as not read
ASKED = ("AXRole", "AXChildren", "AXValue", "AXValueDescription", "AXMinValue", "AXMaxValue", "AXEnabled", "AXTitle", "AXDescription")
TABLE = "AXTable"
DEEP = 4  # from a row down to its knob: a cell, and perhaps a group in it
EARLY = 20  # among so many rows Logic's list has a knob [guess]
Whose = namedtuple("Whose", "app name")  # as much of slots.Strip as named() needs


def knobs(windows, seen, slot, only=None, keep=False):
    """As PlugInKnobs in src/wires.ts. It opens the window and closes it again; no knob is touched. `only`: see read().
    With `keep` the window stays open with its list, for turn(). Whoever wants that has to call shut() too, with `drawn` from here."""
    with windows.mac.asking():
        strip, stays, what = as_seen(windows, seen, slot), False, {}
        with its_window(windows, strip, slot, keep) as window:
            view = as_list(windows, strip.pid, seen, window)
            try:
                table = the_list(windows.mac, window)
                if not table:
                    raise Unread("The plug-in's list of knobs went away before it was read")
                what = read(windows.mac, table, only, lambda: calm(windows, strip.app))
                stays = keep
                if keep:
                    windows.kept = windows.mac.window_number(window) or 0
                return {**what, "drawn": bool(view)} if keep else what
            finally:
                if view and not stays and not put_back(windows, strip.pid, seen, window, view):
                    what["listed"] = True


def shut(windows, seen, track, drawn):
    """Closes what knobs() has kept open, and before that shows the view that the person had: `drawn`. {"listed": True} if that didn't come."""
    with windows.mac.asking():
        (pid, app), listed = in_front(windows, seen), False
        for window in the_kept(windows, app, track):
            if drawn:
                button = view_button(windows.mac, window)
                listed = not button or not put_back(windows, pid, seen, window, button)
            close(windows, pid, window)
        windows.kept = None
        return {"listed": True} if listed else {}


def the_kept(windows, app, track):
    """The window that knobs() has kept open, if it is still there and under this track's name. Not another one that somebody has opened since."""
    if windows.kept is None:
        return []
    return [window for window in named(windows, Whose(app, track)) if windows.kept in (0, windows.mac.window_number(window))]


def in_the_kept(windows, seen, track, knob):
    """The list in that window, what this knob says there, and the parts it is made of."""
    mac, (_, app) = windows.mac, in_front(windows, seen)
    found = the_kept(windows, app, track)
    table = the_list(mac, found[0]) if len(found) == 1 else None
    if not table:
        raise Refused("The plug-in's window isn't open any more, or doesn't show its list")
    for _ in range(20):
        now, parts = at_its_row(mac, table, knob)
        if now:
            return table, now, parts
        windows.sleep(0.05)  # after a jump of the playhead the words may come later than the number
    raise Refused(f"{knob['name']!r} isn't in its row any more")


def still(windows, seen, track, knob):
    """How this knob stands now, in the window that knobs() has kept open: {"knob": …}. Presses nothing and opens nothing."""
    with windows.mac.asking():
        _, now, _ = in_the_kept(windows, seen, track, knob)
        return {"knob": {"name": knob["name"], "row": knob["row"], **now}}


def turn(windows, seen, track, knob, to):
    """Moves one knob in the window that knobs() has kept open: {"knob": how it stands then}, or {} if that can't be told.

    `knob` has its "name" and its "row". `to` is a number on the slider's own scale, True or False for a switch, and for a menu
    or a choice its word. A number is there twice. Of the first slider, the one with the words, a new value only moves it by one
    step; the second one goes there at once, and the words follow [measured in 13.0.1 with Retro Synth]."""
    mac = windows.mac
    with mac.asking():
        table, now, parts = in_the_kept(windows, seen, track, knob)
        if now.get("enabled") is False:
            raise Refused(f"{knob['name']!r} is greyed out")
        if windows.leaving():
            raise Refused("The client has left")
        error = move(windows, knob["name"], now, parts, to)
        if error in NOT_PRESSED:
            raise Refused(f"macOS would not touch {knob['name']!r} (error {error})")
        return settled(windows, table, knob, to, now)


def move(windows, name, now, parts, to):
    """The error, 0 for none and for what is so already."""
    mac, kind = windows.mac, now["kind"]
    if kind == "Slider":
        low, high = now.get("low"), now.get("high")
        if isinstance(to, (bool, str)) or low is None or high is None or not low <= to <= high:
            raise Refused(f"{name!r} doesn't go to {to!r}, only from {low} to {high}")
        plain = [part for part, said in parts if "shows" not in said]
        if len(plain) != 1:
            raise Refused(f"{name!r} can only be moved step by step, and that isn't built yet")
        return mac.put_number(plain[0], "AXValue", to)
    if kind == "CheckBox":
        if not isinstance(to, bool) or "value" not in now:
            raise Refused(f"{name!r} is on or off, not {to!r}")
        return mac.press(parts[0][0]) if now["value"] is not to else 0
    if kind == "RadioButton":
        button = next((part for part, said in parts if said.get("title") == to), None)
        if not button:
            raise Refused(f"{name!r} is one of {', '.join(now['choices'])}, not {to!r}")
        return mac.press(button) if now["value"] != to else 0
    if now.get("value") != to:
        choose(windows, parts[0][0], f"The menu of {name!r}", to)
    return 0


def settled(windows, table, knob, to, before):
    """Both sliders have to say the same before it counts, so this waits up to a second for the words. A slider that has gone somewhere
    else and says so twice in a row has been rounded. One that still says what it said `before` gets a little longer."""
    now = None
    for nap in range(20):
        windows.sleep(0.05)
        last = now
        try:
            now, _ = at_its_row(windows.mac, table, knob)
        except Unread:
            now = None
        if now and (reached(now, to) or (now["kind"] == "Slider" and now == last and (now != before or nap >= 7))):
            break
    return {"knob": {"name": knob["name"], "row": knob["row"], **now}} if now else {}


def reached(now, to):
    """A plug-in that counts in fractions may round them a little."""
    if now["kind"] == "Slider":
        return "value" in now and abs(now["value"] - to) <= (now["high"] - now["low"]) / 1e5
    return now.get("value") == to


def at_its_row(mac, table, knob):
    """What the knob says, and the parts it is made of, if it is still in this row. Another choice in a menu can change the list."""
    row = (mac.get(table, "AXChildren") or [])[knob["row"]:][:1]
    texts, controls, parts = inside(mac, mac.get(row[0], "AXChildren") or []) if row else ([], [], [])
    return (together(controls) if texts[:1] == [knob["name"]] else None), list(zip(parts, controls))


def as_list(windows, pid, seen, window):
    """Shows the list, if it isn't there already. The View button, if it was used."""
    if the_list(windows.mac, window):
        return None
    button = view_button(windows.mac, window)
    if not button:
        raise Unread("The plug-in's window has no View menu")
    windows.must_be_in_front(pid, seen)  # nobody has begun to type meanwhile, and Logic asks nothing
    choose(windows, button, "The View menu", LIST)
    for _ in range(5):
        windows.sleep(0.5)
        windows.wait_until_steady(pid)
        if the_list(windows.mac, window):
            return button
    put_back(windows, pid, seen, window, button)
    raise Unread("The plug-in's window doesn't show its list of knobs")


def view_button(mac, window):
    found = [part for part in mac.get(window, "AXChildren") or [] if mac.get(part, "AXRole") == "AXMenuButton"
             and "view" in {str(mac.get(part, name)).lower() for name in ("AXTitle", "AXDescription")}]
    return found[0] if len(found) == 1 else None


def put_back(windows, pid, seen, window, button):
    """Whether the view that the person had is there again. If that fails, or someone has begun to type, the list stays. That harms nothing,
    but it comes the next time, too. A big plug-in needs a while to draw itself, and closed before that it may keep the list [guess]."""
    try:
        windows.must_be_in_front(pid, seen)
        choose(windows, button, "The View menu", DRAWN)
    except (Unread, Refused):
        return False
    for _ in range(6):
        windows.sleep(0.5)
        try:
            listed = the_list(windows.mac, window)
        except Unread:  # Logic is building the window anew, and what was asked is just going away
            continue
        if not listed:
            windows.wait_until_steady(pid)
            return True
    return False


def the_list(mac, window):
    """Logic's own list. A plug-in may draw a table too, so one only counts if a row of it has a name and one knob."""
    return first(mac.get, [window], lambda part: mac.get(part, "AXRole") == TABLE and has_knobs(mac, part))


def has_knobs(mac, table):
    for row in (mac.get(table, "AXChildren") or [])[:EARLY]:
        try:
            texts, controls, _ = inside(mac, mac.get(row, "AXChildren") or [])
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
            texts, controls, _ = inside(mac, sure(said["AXChildren"]) or [])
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
    """The texts of one row, what its controls say, and the controls. Each part is asked for everything at once: 117 rows are many questions."""
    texts, controls, parts = [], [], []
    for _ in range(DEEP):
        below = []
        for part in level:
            said = asked(mac, part)
            role, value = sure(said["AXRole"]), said["AXValue"]
            if role == "AXStaticText":
                if isinstance(sure(value), str) and value.strip():
                    texts.append(value.strip().removesuffix(":").rstrip())
            elif role in KNOBS:
                controls.append(told(role, said))
                parts.append(part)
            elif role in AROUND:
                below += sure(said["AXChildren"]) or []
            else:
                controls.append(None)
                parts.append(part)
        level = below
    return texts, controls, parts


def asked(mac, part):
    """In our first run in the real Logic the four switches of Retro Synth were missing, though single questions find them
    [measured in 13.0.1]. Perhaps they don't tell their role when they are asked for everything at once [guess]."""
    said = mac.many(part, ASKED)
    if said["AXRole"] is not None:
        return said
    alone = {}
    for name in ASKED:
        try:
            alone[name] = mac.get(part, name)
        except Unread as why:
            alone[name] = why
    return alone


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
