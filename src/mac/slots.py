"""What sits in the slots of the selected track's channel strip, and one choice from the menu of one slot. helper.py uses this.

The strip is the left one in the inspector. Logic lists it from the bottom up: sends, effects, the instrument, MIDI effects
[measured in 13.0.1]. A slot with something in it is a group with the buttons "open" and "list", and "list" opens the same
menu as a click. Names there can be short: "E-Piano" for Vintage Electric Piano. All of a menu can be read as soon as it
is open, without opening what is inside it [measured].
"""
import os, re
from contextlib import contextmanager
from dialog import choose, pressed
from windows import BEHIND, METER, NOT_PRESSED, Halfway, Refused, Unread

# How Logic's help begins for each part. It comes from Apple's own list of these texts, so it is English only.
STRIP, OUTPUT = "Left inspector channel strip.", "Right inspector channel strip."
WHOLE = "Stereo Out"  # the name of the strip that the whole song goes through [measured in two songs]
EMPTY_AUDIO, EMPTY_MIDI, EMPTY_INSTRUMENT = "Audio Effect slot.", "MIDI Effect slot.", "Instrument slot."  # the last: a guess, nobody has seen an empty one
# These stand in the same menus, above what can be chosen there [measured]. No name of a sound may ever lead to one of them.
# "Drum Machine Designer" stands with the instruments, but brings tracks of its own.
COMMANDS = {"No Plug-in", "Recent", "Drum Machine Designer", "Setting", "Undo", "Redo", "Include Plug-in Undo Steps in Project Undo History", "Next", "Previous", "Copy", "Paste", "Load…", "Save",
            "Save As…", "Save A Copy As…", "Save As Default", "Recall Default", "Initialize Setting", "Delete"}
MOST = 5000  # elements in one search
RENAME, RENAME_MARKER = ("Track", "Rename Track"), ("Navigate", "Rename Marker")
ALLOWED = "LOGIC_MCPL_PLUGIN_WINDOWS"  # the person sets this to 0 where the server is started, if no plug-in's window may come up in front of whatever they are doing


def look(windows, seen):
    """As Strip in src/wires.ts. Presses nothing."""
    with windows.mac.asking():
        strip = Strip(windows, *in_front(windows, seen))
        said = {"name": strip.name, "effects": strip.effects}
        return {**said, "instrument": strip.instrument} if strip.has_instrument else said


def output(windows, seen):
    """How loud the output has got, as Peak in src/wires.ts: from the right strip, so without the Mixer. Presses nothing.

    That strip can show a bus as well. Only an output has a Bounce button [measured]."""
    with windows.mac.asking():
        get, (_, app) = windows.mac.get, in_front(windows, seen)
        parts = {called(get, part): part for part in get(find_strip(windows, app, OUTPUT), "AXChildren") or []}
        meter = next((part for part in parts.values() if get(part, "AXDescription") == METER), None)
        if "bounce" not in parts or not meter:
            raise Unread("The right strip in the inspector shows no output, or no meter")
        return windows.peak(list(parts.values()), meter)


def bounce(windows, seen):
    """Opens the Bounce window with the button on the strip of the stereo output, in the inspector or else in the Mixer. "none" if neither shows
    that strip now, and then nothing was pressed. Else as insert(): Logic 13.0.1 answers with an error while the window opens [measured].

    This works behind other programs, too, although Logic calls the button greyed out there. It comes to the front for 33 ms then [measured]."""
    with windows.mac.asking():
        pid, app = in_front(windows, seen)
        button = whole_song(windows, pid, app)
        if not button:
            return "none"
        windows.must_be_in_front(pid, seen)  # finding it took a while
        if windows.leaving():
            raise Refused("The client has left")
        return pressed(windows.mac.press(button), 'the button "bounce"')


def whole_song(windows, pid, app):
    """The Bounce button of the stereo output, or None if its strip isn't in sight. Another output's button would leave out what goes elsewhere."""
    get = windows.mac.get

    def on(strip):
        parts = get(strip, "AXChildren") or []
        name = next((get(part, "AXValue") for part in parts if get(part, "AXRole") == "AXTextField" and called(get, part) == "name"), None)
        return next((part for part in parts if get(part, "AXRole") == "AXButton" and called(get, part) == "bounce"), None) if name == WHOLE else None
    inspector = [part for part in get(windows.main(app), "AXChildren") or [] if called(get, part) == "Inspector"]
    strip = first(get, inspector, lambda part: get(part, "AXRole") == "AXLayoutItem" and on(part))
    if strip:
        return on(strip)
    return next((button for role, part, _ in windows.parts(pid) if role == "AXLayoutItem" and (button := on(part))), None)


def insert(windows, seen, slot, item):
    """Chooses the one item of the instrument slot's menu whose path ends with `item`. "pressed", or "unknown" if something
    may have happened. Raises Refused or Unread if nothing did.

    Logic then opens the instrument's window by itself [measured]. uninvited.py closes that one, and no other."""
    with windows.mac.asking():
        strip = as_seen(windows, seen, slot)
        return from_menu(windows, strip, strip.menu_button, "The instrument slot's menu", item)


def add(windows, seen, slot, item):
    """The same in the free effect slot. What is in the others stays: one more comes, after them [guess]."""
    with windows.mac.asking():
        strip = as_seen(windows, seen, slot)
        if not strip.free:
            raise Refused("The channel strip shows no free effect slot")
        return from_menu(windows, strip, strip.free, "The effect slot's menu", item)


def remove(windows, seen, slot):
    """Takes the effect at `at` out, 0 for the one at the top: No Plug-in, in the menu of its own slot. The others stay [guess].

    That this menu has it at the top, as those of the instrument's slot and of a free one have, is a [guess] too. If it isn't
    there, the menu is closed again, and nothing was changed."""
    with windows.mac.asking():
        strip = as_seen(windows, seen, slot)
        if not 0 <= slot["at"] < len(strip.effects):
            raise Refused(f"There is no effect {slot['at'] + 1}")
        took = choose(windows, strip.effect_menus[slot["at"]], "The effect slot's menu", "No Plug-in")
        settle(windows, strip.pid)
        return took


def rename(windows, seen, track, to):
    """Gives the one selected track another name, as a person would: Track > Rename Track opens a field at the track's header, which has
    the keyboard then. The name is written into it and confirmed, without a key [worked seven times in 13.0.1]. The name field in the
    inspector's strip can't be written to [measured].

    "pressed", or "unknown" if something may have happened. Raises Refused or Unread if the track is called what it was."""
    chosen = [(one["number"], one["name"]) for one in windows.tracks(seen)["tracks"] if one.get("selected")]
    if chosen != [(track["number"], track["name"])]:
        raise Refused(f"Track {track['number']} {track['name']!r} isn't the one selected track")
    return by_field(windows, seen, RENAME, "A track's name", track["name"], to)


def name_marker(windows, seen, old, to):
    """The same for the marker at the playhead, with Navigate > Rename Marker. That this opens such a field too, with the marker's name in it, is a [guess]."""
    return by_field(windows, seen, RENAME_MARKER, "A marker's name", old, to)


def by_field(windows, seen, way, what, old, to):
    """Presses the menu item once, and writes into the field that it opens, if that says the old name."""
    item = " > ".join(way)
    with windows.mac.asking():
        mac, (pid, app) = windows.mac, in_front(windows, seen)
        if mac.get(app, "AXFrontmost") is False:  # there the field would open unseen, for Logic says then that nothing has the keyboard
            raise Refused(f"{what} can't be written {BEHIND}")
        windows.press_item(pid, way, seen)  # whatever it answers, the field tells
        field = open_field(windows, app)
        if not field:
            raise Halfway(f"{item} was pressed once, and no field for the name opened. The name wasn't changed. If a field opens late, Esc closes it.")
        says = mac.get(field, "AXValue")
        if says != old:
            left(windows, app, field, f"The field that {item} opened says {says!r}, not {old!r}.")
        if mac.put(field, "AXValue", to) in NOT_PRESSED:
            left(windows, app, field, f"The field that {item} opened takes no text.")
        try:
            if mac.get(field, "AXValue") != to:
                left(windows, app, field, f"The field that {item} opened didn't take the name.")
        except Unread:  # it is closed already, and nobody knows with which name
            return "unknown"
        return "unknown" if mac.perform(field, "AXConfirm") else "pressed"


def open_field(windows, app):
    """The text field that has the keyboard, as soon as there is one, or None. Nothing else is asked for: to read the tracks while such a
    field is open can close it [others have measured that in 12.3]."""
    for _ in range(10):
        windows.sleep(0.2)
        try:
            field = windows.mac.get(app, "AXFocusedUIElement")
            if field and windows.mac.get(field, "AXRole") == "AXTextField":
                return field
        except Unread:
            pass
    return None


def left(windows, app, field, why):
    """Closes the field and leaves the name alone. If somebody is here, it may be their own field, and stays. Always raises."""
    if windows.mac.quiet_for() < 3:
        raise Halfway(f"{why} The name wasn't changed. Someone is using this Mac, so the field was left to them. If it is open and not theirs, Esc closes it.")
    windows.mac.perform(field, "AXCancel")
    stays = open_field(windows, app)
    raise Halfway(f"{why} The name wasn't changed.{' The field is still open and has the keyboard. Esc closes it.' if stays else ''}")


def from_menu(windows, strip, button, called, item):
    took = choose(windows, button, called, item, lambda menu: the_one(windows.mac, menu, item))
    settle(windows, strip.pid)
    return took


def settle(windows, pid):
    """After a choice: until no window comes or goes any more."""
    try:
        windows.sleep(1)
        windows.wait_until_steady(pid)
    except Unread:  # it is chosen all the same
        pass


def load(windows, seen, slot, item):
    """The same for one of the plug-in's own settings, in its window. Afterwards the window is closed again.
    {"took": "pressed" or "unknown", "shows": what the window says it has now}"""
    with windows.mac.asking():
        strip = as_seen(windows, seen, slot)
        with its_window(windows, strip, slot) as window:
            mac, button = windows.mac, settings_button(windows.mac, window)
            windows.must_be_in_front(strip.pid, seen)  # nobody has begun to type meanwhile, and Logic asks nothing
            took = choose(windows, button, "The settings menu", item, lambda menu: the_one(mac, menu, item, whole=True))
            try:
                windows.sleep(1)
                windows.wait_until_steady(strip.pid)
                return {"took": took, "shows": shown(mac.get, button)}
            except Unread:  # it is chosen all the same
                return {"took": took}


@contextmanager
def its_window(windows, strip, slot, keep=False):
    """The window of the plug-in in this slot, for as long as it is needed. Then it is closed again. With `keep` it stays, unless something goes wrong.

    A plug-in's window carries only the name of the track, and several tracks can have one name. So whatever is open under
    this name is closed first, and the one that then comes out of our slot is the right one.

    Refused before any press, if the person has shut plug-in windows."""
    if os.environ.get(ALLOWED) not in (None, "", "1"):
        raise Refused(f"That needs the plug-in's own window, and the person hasn't allowed it ({ALLOWED}=1)")
    effect, pid = slot.get("effect"), strip.pid
    what, button = ("instrument", strip.open_button) if effect is None else ("effect", strip.open_buttons[effect])
    if not button:
        raise Refused(f"The {what} slot is empty")
    for window in named(windows, strip):
        close(windows, pid, window)
    if named(windows, strip):
        raise Refused(f"A plug-in window called {strip.name!r} doesn't close")
    error = windows.mac.press(button)
    if error in NOT_PRESSED:
        raise Refused(f"macOS would not open the {what}'s window (error {error})")
    for _ in range(5):
        windows.sleep(1)
        windows.wait_until_steady(pid)
        if found := named(windows, strip):
            break
    if len(found) != 1:
        raise Refused(f"The {what}'s window {'came more than once' if found else 'did not come'}")
    stays = False
    try:
        yield found[0]
        stays = keep
    finally:
        try:
            if not stays:
                close(windows, pid, found[0])
        except Unread:  # then it stays open, and that harms nothing
            pass


def in_front(windows, seen):
    pid = windows.logic()
    windows.must_be_in_front(pid, seen)
    return pid, windows.mac.app(pid)


def as_seen(windows, seen, slot):
    """The strip, if it is the one the caller means and nothing else is in front."""
    strip = Strip(windows, *in_front(windows, seen))
    if strip.name != slot["track"]:
        raise Refused(f"The inspector shows {strip.name!r}, not {slot['track']!r}")
    effect = slot.get("effect")
    if "effects" in slot:
        if strip.effects != slot["effects"]:
            raise Refused(f"The effects are {strip.effects!r}, not {slot['effects']!r}")
    elif effect is not None:
        holds = strip.effects[effect] if 0 <= effect < len(strip.effects) else None
        if holds is None or holds != slot["holds"]:
            raise Refused(f"Effect {effect + 1} is {holds!r}, not {slot['holds']!r}")
    elif not strip.has_instrument:
        raise Refused("This track has no instrument slot")
    elif strip.instrument != slot["holds"]:
        raise Refused(f"The instrument slot shows {strip.instrument!r}, not {slot['holds']!r}")
    windows.must_be_in_front(strip.pid, seen)  # reading the strip took a while
    if windows.leaving():
        raise Refused("The client has left")
    return strip


class Strip:
    """What the left strip in the inspector shows."""
    def __init__(self, windows, pid, app):
        get, self.pid, self.app = windows.mac.get, pid, app
        self.name = self.instrument = self.menu_button = self.open_button = self.free = None
        self.has_instrument, filled, empty = False, [], None
        for part in get(find_strip(windows, app), "AXChildren") or []:
            role = get(part, "AXRole")
            if role == "AXTextField" and called(get, part) == "name":
                self.name = get(part, "AXValue")
            elif role == "AXGroup" and not self.has_instrument:  # after that come the MIDI effects
                inside = {called(get, one): one for one in get(part, "AXChildren") or []}
                if "open" in inside and "list" in inside:
                    filled.append((called(get, part), inside["list"], inside["open"]))
            elif role == "AXButton" and not self.has_instrument:
                about = get(part, "AXHelp") or ""
                if about.startswith(EMPTY_INSTRUMENT):
                    empty = part
                elif about.startswith(EMPTY_AUDIO):
                    if not filled or not self.free:  # from the bottom up: the one right below the last effect, so that no gap is left
                        self.free = part
                elif about.startswith(EMPTY_MIDI):  # only a track with an instrument has one, and it comes right after
                    self.has_instrument = True
                    if empty:
                        self.menu_button = empty
                    elif filled:
                        self.instrument, self.menu_button, self.open_button = filled.pop()
                    else:
                        raise Unread("Logic didn't say what is in the instrument slot")
        if not isinstance(self.name, str):
            raise Unread("Logic didn't say which track the strip belongs to")
        self.effects = [what for what, *_ in reversed(filled)]
        self.open_buttons = [button for *_, button in reversed(filled)]  # of the effects, in the same order
        self.effect_menus = [button for _, button, _ in reversed(filled)]


def find_strip(windows, app, which=STRIP):
    """In the inspector of the song's window, level by level."""
    get = windows.mac.get
    inspector = [part for part in get(windows.main(app), "AXChildren") or [] if called(get, part) == "Inspector"]
    if not inspector:
        raise Unread("The song's window shows no inspector (View > Show Inspector)")
    strip = first(get, inspector, lambda part: get(part, "AXRole") == "AXLayoutItem" and (get(part, "AXHelp") or "").startswith(which))
    if not strip:
        raise Unread("The inspector shows no channel strip")
    return strip


def called(get, element):
    return get(element, "AXTitle") or get(element, "AXDescription")


def shown(get, button):
    value = get(button, "AXValue")
    return value if isinstance(value, str) and value else called(get, button)


def first(get, level, fits, most=MOST):
    """The first element that fits, level by level, and None if there is none among so many."""
    while level:
        below = []
        for element in level:
            most -= 1
            if most < 0:
                return None
            if fits(element):
                return element
            below += get(element, "AXChildren") or []
        level = below
    return None


def named(windows, strip):
    """The plug-in windows that carry this track's name."""
    get = windows.mac.get
    return [window for window in get(strip.app, "AXWindows") or [] if windows.is_plug_in(window) and get(window, "AXTitle") == strip.name]


def close(windows, pid, window):
    """Closing a plug-in's window changes nothing in the song."""
    button = windows.mac.get(window, "AXCloseButton")
    if button:
        windows.mac.press(button)
        windows.sleep(0.5)
        windows.wait_until_steady(pid)


def settings_button(mac, window):
    """It is directly in the window, without a name and without a help text. The one for the side chain has no name either, but
    a help text, and so have five of Retro Synth's own [measured]. In the Controls view there may be many more, further inside.
    That an Audio Unit's window has it there too is a [guess]."""
    fits = [one for one in mac.get(window, "AXChildren") or [] if mac.get(one, "AXRole") == "AXPopUpButton"
            and not called(mac.get, one) and not mac.get(one, "AXHelp")]
    if len(fits) != 1:
        raise Refused(f"The plug-in's window has {len(fits)} buttons that could be the one for its settings")
    return fits[0]


def everything(mac, menu, trail=()):
    """Each item with its path and what is inside it."""
    for item in mac.get(menu, "AXChildren") or []:
        title = mac.get(item, "AXTitle")
        if not title:  # a line between items
            continue
        inside = [one for one in mac.get(item, "AXChildren") or [] if mac.get(one, "AXRole") == "AXMenu"]
        yield (*trail, title), item, inside
        for one in inside:
            yield from everything(mac, one, (*trail, title))


def the_one(mac, menu, wanted, whole=False):
    """The item to press, or None and why not. `wanted` is the end of its path, or with `whole` most likely all of it."""
    name = " > ".join(wanted)
    found = [one for one in everything(mac, menu) if len(one[0]) >= len(wanted) and all(map(fits, one[0][-len(wanted):], wanted))]
    if len(found) > 1:
        # A setting can be at the top and in a folder too, such as "Wide Soft Clav". An instrument's place is further down: at the
        # top are the one in the slot and the recent ones once more [measured].
        found = [one for one in found if (len(one[0]) == len(wanted) if whole else len(one[0]) > 1)] or found
    if len(found) != 1:
        return None, f"offers {'more than one' if found else 'no'} {name!r}" + (": " + "; ".join(" > ".join(trail) for trail, *_ in found[:8]) if found else "")
    trail, item, inside = found[0]
    if len(trail) == 1 and trail[0] in COMMANDS:
        return None, f"has {name!r}, but that is no sound"
    if inside:  # an instrument has its formats in there, "Stereo" and perhaps others
        formats = [(mac.get(one, "AXTitle"), one) for menu in inside for one in mac.get(menu, "AXChildren") or [] if mac.get(one, "AXTitle")]
        plain = [one for title, one in formats if title == "Stereo"] or [one for _, one in formats if len(formats) == 1]
        if len(plain) != 1:
            return None, f"has {' > '.join(trail)}, but that is no single thing. In it are: " + ", ".join(title for title, _ in formats[:12])
        item = plain[0]
    if mac.get(item, "AXEnabled") is False:
        return None, f"has {' > '.join(trail)} greyed out"
    return item, ""


def fits(title, wanted):
    """"Sculpture" for "Sculpture (Modeling Synth)", and "Plucked Instruments" for "08 Plucked Instruments"."""
    bare = [re.sub(r"^\d+ +", "", name).strip() for name in (title, wanted)]
    return bare[0] == bare[1] or bare[0].startswith(bare[1] + " (") and bare[0].endswith(")")
