"""The real helper with ports of cardboard, for the tests: no MIDI, no Mac. They say back whatever is sent to them.

CARDBOARD=typing: somebody types in another program all the time. CARDBOARD=silent: they say nothing. CARDBOARD=taken: another program has them. The SysEx f0 7d f7 kills the helper,
and f0 7c f7 is a Ctrl-C and a closed terminal.
The windows are of cardboard too: one unsaved song, and a File menu. CARDBOARD=blind: Accessibility isn't allowed.
The cardboard Logic is a slow one: something has put it behind all other programs.
Sounds go to the folder CARDBOARD_PLACE, and older ones beside it. Without it there is none, so that no test can reach
the real one.
"""
import os, signal, sys, time
from contextlib import contextmanager
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "mac"))
import helper
from windows import MENU, Unread

MOOD = os.environ.get("CARDBOARD")


class Cardboard:
    def __init__(self, heard):
        self.heard = heard

    def open(self):
        print("This line is no JSON.", flush=True)
        if MOOD == "taken":
            raise helper.Failed(helper.TAKEN)

    def send(self, port, message, at=None):
        if message == b"\xf0\x7d\xf7":
            os._exit(3)
        if message == b"\xf0\x7c\xf7":
            os.kill(os.getpid(), signal.SIGINT)
            os.kill(os.getpid(), signal.SIGHUP)
        if MOOD != "silent":
            self.heard(port, message, at)

    def close(self):
        time.sleep(0.3)  # long enough for a second Ctrl-C


def song(title="Untitled - Tracks", document=None):
    return {"AXRole": "AXWindow", "AXSubrole": "AXStandardWindow", "AXMain": True, "AXModal": False, "AXTitle": title, "AXDocument": document}


def header(number, name, stack=None, **switches):
    """As seen in Logic 13.0.1: mute, solo and armed are 0 or 1, and `stack` is 1 if it is open. What is muted or on solo says so in its name, too."""
    boxes = [{"AXRole": "AXCheckBox", "AXDescription": word, "AXValue": switches.get(key, 0)}
             for word, key in (("Mute", "mute"), ("Solo", "solo"), ("Record Enable", "armed"), ("Input Monitoring", "monitor"))]
    arrow = [] if stack is None else [{"AXRole": "AXDisclosureTriangle", "AXValue": stack}]
    return {"AXRole": "AXLayoutItem", "AXDescription": f"Track {number} “{name}”" + "".join(f", {word}" for word in ("mute", "solo") if switches.get(word) == 1),
            "AXChildren": [{"AXRole": "AXRadioButton", "AXDescription": "Has Focus"}, *arrow, *boxes, {"AXRole": "AXTextField", "AXDescription": name}]}


def rail(*headers, selected=0, scrolled=0, high=916):
    """The headers as deep in the window as in Logic, beside something else. `high` is what can be seen of them, and each takes 113, as measured once."""
    for i, one in enumerate(headers):
        one["height"] = (201 + 113 * i - scrolled, 201 + 113 * (i + 1) - scrolled)
    found = {"AXRole": "AXGroup", "AXDescription": "Tracks header", "AXChildren": list(headers), "AXSelectedChildren": list(headers)[selected:selected + 1]}
    for role in ("AXScrollArea", "AXGroup", "AXSplitGroup", "AXGroup"):
        around = {"AXRole": role, "AXChildren": [{"AXRole": "AXGroup", "AXDescription": "Inspector"}, found], "height": (201, 201 + high)}
        found["AXParent"] = lambda around=around: around
        found = around
    return found


def region(name, start="1 bar ", end="71 bars ", kind="Audio"):
    """Word for word as in Logic 13.0.1, with its spaces."""
    return {"AXRole": "AXLayoutItem", "AXDescription": name, "AXHelp": f"Region starts at {start} and ends at {end}, {kind} region. "
            "An editable object representing recorded or imported audio. Drag the middle to move, drag the edges to resize."}


def area(*lanes):
    """The tracks area: a lane for each track, named like its header, and one more below them."""
    inside = [{"AXRole": "AXLayoutArea", "AXDescription": f"Track {number} “{name}”", "AXChildren": [{"AXRole": "AXButton"}, *regions]}
              for number, (name, regions) in enumerate(lanes, 1)]
    return {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXGroup", "AXDescription": "Tracks contents", "AXChildren": [*inside, {"AXRole": "AXLayoutArea"}]}]}


def strip(name, peak=None, clips="off"):
    """A channel strip, with the parts and texts seen in Logic 13.0.1. It calls itself by an old name."""
    meter = {"AXRole": "AXButton", "AXTitle": "peak level meter" + (f", {peak} dB" if peak else ""), "AXDescription": "peak level meter", "AXValue": f"signal clipping {clips}"}
    return {"AXRole": "AXLayoutItem", "AXDescription": "Deluxe Classic", "AXChildren": [{"AXRole": "AXTextField", "AXDescription": "name", "AXValue": name}, meter]}


def roll(*notes, legend=("Eight notes", "on Track Nylon Fingered Guitar"), shows="Piano Roll"):
    """The Editors pane with the piano roll, as printed from Logic 13.0.1, without most of its knobs."""
    part = lambda role, name, *inside: {"AXRole": role, "AXDescription": name, "AXChildren": list(inside)}
    handles = [part("AXHandle", "move left border"), part("AXHandle", "move right border")]
    return part("AXGroup", "Piano Roll", part("AXRadioGroup", "", *[{**part("AXRadioButton", tab), "AXValue": float(tab == shows)} for tab in ("Piano Roll", "Score", "Smart Tempo")]),
        part("AXGroup", "Piano Roll", {**part("AXCheckBox", "Show/Hide Automation"), "AXValue": 0.0}, part("AXSplitGroup", "",
        part("AXGroup", "Piano Roll legend", *[part("AXStaticText", text) for text in legend]), part("AXScrollArea", "Piano Roll keyboard", part("AXButton", "C♯8")),
        part("AXScrollArea", None, part("AXLayoutArea", "Piano Roll", *[part("AXLayoutItem", note, *handles) for note in notes]), part("AXScrollBar", None)))))


def event_list(*rows, items=None, region="Eight notes", front="Event", off=(), muted=()):
    """The List Editors, as printed from Logic 13.0.1, without most of their knobs. A row: where, kind, number, how that is written, value, and its length or what it controls.
    `muted`: which rows are, counted from 0. What Logic puts into that cell then is a guess."""
    part = lambda role, name=None, *inside, **more: {"AXRole": role, "AXDescription": name, "AXChildren": list(inside), **more}
    slider = lambda value, says: part("AXSlider", None, AXValue=float(value), AXValueDescription=str(says))
    cell = lambda *inside: part("AXCell", None, *inside)
    silent = {"AXRole": "AXCell", "AXChildren": Unread("Logic did not say what AXChildren is (error -25200)", -25200)}
    listed = [part("AXRow", None, silent, cell(part("AXCell", "Muted")) if i in muted else silent, cell(part("AXGroup", f"{at} ", *[slider(1, one) for one in at.split()])), cell(part("AXCell", kind)), cell(slider(1, 1)), cell(slider(number, says)),
                   cell(slider(value << 25, value)), cell(part("AXGroup", last) if kind == "Note" else part("AXPopUpButton", None, AXValue=last))) for i, (at, kind, number, says, value, last) in enumerate(rows)]
    columns = [part("AXColumn", None, AXIdentifier=name) for name in ("Lock", "Muted", "Position", "Status", "Ch", "Num", "Val", "Length")]
    kinds = [part("AXCheckBox", name, AXValue=float(name not in off), AXHelp=f"Display {name} Events, Event Type buttons. Click to show or hide specific event types. ")
             for name in ("Notes", "Progr. Change", "Pitch Bend", "Controller", "Aftertouch", "Poly Aftertouch", "Syst. Exclusive")]
    kinds.append(part("AXCheckBox", "Additional Info", AXValue=0.0, AXHelp="Display Additional Info, Event Type buttons. Click to show or hide specific event types. "))
    tabs = part("AXRadioGroup", None, *[part("AXRadioButton", name, AXSubrole="AXSegment", AXValue=float(name == front)) for name in ("Event", "Marker", "Tempo", "Signature")], AXValue=39925252960)
    return part("AXGroup", None, tabs, part("AXGroup", None, part("AXGroup", "Event", *kinds, part("AXStaticText", "Region Path", AXValue=region),
                part("AXStaticText", "Number of Items", AXValue=items or f"{len(rows)} Events"), part("AXGroup", "Event", part("AXScrollArea", None, part("AXTable", None, *listed, *columns, part("AXGroup")), part("AXScrollBar"))))))


def marker_list(*rows, columns=("Lock", "Position", "Marker Name", "Length"), front="Marker"):
    """The List Editors with their second list in front. Nobody has seen its rows: that they are like those of the first is a guess. A row: where, and its name."""
    part = lambda role, name=None, *inside, **more: {"AXRole": role, "AXDescription": name, "AXChildren": list(inside), **more}
    four = lambda numbers: part("AXGroup", f"{numbers} ")
    cells = {"Position": lambda at, _: [four(at)], "Marker Name": lambda _, name: [part("AXTextField", None, AXValue=name)], "Length": lambda *_: [four("8 0 0 0")]}
    listed = [part("AXRow", None, *[part("AXCell", None, *cells.get(one, lambda *_: [])(*row)) for one in columns]) for row in rows]
    table = part("AXTable", None, *listed, *[part("AXColumn", None, AXIdentifier=one) for one in columns], part("AXGroup"))
    return part("AXGroup", None, event_list(front=front)["AXChildren"][0], part("AXGroup", None, part("AXGroup", "Marker", part("AXScrollArea", None, table, part("AXScrollBar")))))


def control_bar(mode="Beats & Project", tempo=140.0):
    """Tempo is only in some display modes. The other bar of that name has no height, and presses there do nothing."""
    shown = [] if tempo is None else [{"AXRole": "AXStaticText", "AXDescription": "Tempo", "AXValue": "Tempo"}, {"AXRole": "AXSlider", "AXDescription": "Tempo", "AXValue": tempo}]
    return [{"AXRole": "AXToolbar", "AXDescription": "Control Bar", "AXChildren": [
                {"AXRole": "AXGroup", "AXChildren": [{"AXRole": "AXPopUpButton", "AXDescription": "Display Mode", "AXValue": mode}, *shown,
                    {"AXRole": "AXPopUpButton", "AXDescription": "Count In", "AXValue": "1 Bar"}, {"AXRole": "AXButton", "AXDescription": "Display Mode"}]}]},
            {"AXRole": "AXGroup", "AXDescription": "Control Bar", "AXChildren": [{"AXRole": "AXSlider", "AXDescription": "Tempo", "AXValue": 0.0}]}]


def menu(title, *items):
    return {"AXTitle": title, "AXChildren": [{"AXRole": "AXMenu", "AXChildren": list(items)}]}


class CardboardMac:
    """Elements are dicts. Whatever is an exception in them is raised when it is read."""
    menu_open = False
    def __init__(self):
        self.pressed, self.error, self.numbers, self.pids, self.locked, self.asked, self.slow, self.sees = [], 0, [1], [77], False, [], [77], True
        self.quiet, self.questions, self.up = 0.0, 0, []  # `up`: the menus that are open on the screen
        self.other = {"AXFrontmost": False}  # another program, with the number 5
        self.clicked, self.below, self.on_icon, self.switcher = 0, 5, False, (False, False)  # how often somebody has clicked, on whose window, or on Logic's icon; whether Command and Tab are down
        self.touched = 60.0  # seconds since a key or a click
        self.chose = 60.0  # seconds since a click, or since a key in Logic
        self.hold = False  # whether a button of the mouse or a key is down
        self.running = 3600.0  # seconds since Logic was started
        self.inside, self.lent, self.gone = False, {}, {}  # what was read since the last asking() ended, and what was given back
        self.keys, self.last_key, self.keyed, self.may_type = [100, 200], 60.0, lambda key, flags: None, True  # `keyed`: what Logic does with a key
        self.logic = {
            "AXFrontmost": True, "AXFocusedUIElement": {"AXRole": "AXLayoutArea"}, "AXWindows": [{**song(), "AXChildren": [
                *control_bar(), rail(header(1, "Drums"), header(2, "Bass", armed=1)), area(("Drums", [region("1 Drums")]), ("Bass", []))]}],
            "AXMenuBar": {"AXChildren": [menu("File", {"AXTitle": "New", "AXEnabled": True}, {"AXTitle": "Save", "AXEnabled": False},
                                             {"AXTitle": "Hang", "AXEnabled": True})]},
        }
        if MOOD == "typing":
            self.touched, self.logic["AXFrontmost"], self.other["AXFrontmost"] = 0.0, False, True

    @contextmanager
    def asking(self):
        """At its end everything that was read goes back to macOS, also what a block around it still holds. Who uses it then can crash the
        real helper, and here it is a mistake."""
        assert not self.inside, "one asking() lies in another"
        self.inside = True
        try:
            yield
        finally:
            self.inside = False
            self.gone.update(self.lent)
            self.lent.clear()

    def got(self, value):
        for one in value if isinstance(value, (list, tuple)) else (value,):
            if isinstance(one, dict):
                self.lent[id(one)] = one
                self.gone.pop(id(one), None)
        return value

    def use(self, *elements):
        for one in elements:
            assert id(one) not in self.gone, f"used after its asking() has ended: {one.get('AXRole')}"

    def get(self, element, attribute):
        self.use(element)
        self.asked.append(attribute)
        value = element.get(attribute)
        if isinstance(value, Exception):
            raise value
        return self.got(value() if callable(value) else value)

    def many(self, element, attributes):
        self.use(element)
        self.questions += 1
        return {name: self.got(value() if callable(value := element.get(name)) else value) for name in attributes}

    def height(self, element):
        self.use(element)
        return element.get("height")

    def same(self, one, other):
        self.use(one, other)
        return one is other

    def press(self, element):
        self.use(element)
        self.pressed.append(element.get("AXTitle") or element.get("AXDescription") or element.get("AXIdentifier"))
        if element.get("AXTitle") == "Hang":
            os._exit(3)
        element.get("does", lambda: None)()
        return self.error

    def perform(self, element, action):
        self.use(element)
        self.pressed.append(action)
        element.get("shuts", lambda: None)()  # what a menu does with AXCancel
        return self.error

    def actions(self, element):
        self.use(element)
        return element.get("actions", [])

    def key(self, pid, key, flags=0):
        self.pressed.append(f"key {key}" + (f" with {flags:#x}" if flags else ""))
        self.keyed(key, flags)

    def may_press_keys(self):
        return self.may_type

    def keys_pressed(self):
        return tuple(self.keys)

    def since_a_touch(self):
        return self.touched() if callable(self.touched) else self.touched

    def since_a_choice(self, keys):
        return self.chose(keys) if callable(self.chose) else self.chose

    def held(self):
        return self.hold() if callable(self.hold) else self.hold

    def since_a_key(self):
        return self.last_key

    def put(self, element, attribute, text):
        self.use(element)
        self.pressed.append(f"{attribute} = {text}")
        element[attribute] = text
        return self.error

    def put_number(self, element, attribute, number):
        self.use(element)
        self.pressed.append(f"{attribute} = {number:g}")
        element.get("takes", lambda number: element.update({attribute: number}))(number)
        return self.error

    def select(self, table, rows, attribute="AXSelectedRows"):
        self.use(table, *rows)
        self.pressed.append(f"{len(rows)} selected")
        for row in table["AXChildren"]:
            row["AXSelected"] = any(row is one for one in rows)
        table.get("does", lambda: None)()
        return self.error

    def mark(self, element, on=True):
        self.use(element)
        self.pressed.append(f"{element.get('AXDescription')} {'selected' if on else 'let go'}")
        element["AXSelected"] = on
        return self.error

    def allowed(self):
        return MOOD != "blind"

    def may_see(self):
        return self.sees

    def window_number(self, window):
        self.use(window)
        return window.get("number", 1)

    def hand_over(self, pid, path):
        self.pressed.append(f"{pid} gets {path}")
        return self.error == 0

    def age(self, pid):
        return self.running

    def quiet_for(self):
        return self.quiet

    def screen_locked(self):
        return self.locked

    def logics(self):
        return self.pids

    def is_logic(self, pid):
        return pid in self.pids

    def bring(self, app):
        """Only one program can be in front, and Logic must never be put there."""
        assert app is not self.logic, "something brings Logic to the front"
        self.use(app)
        self.pressed.append("the other to the front")
        app.get("comes", lambda: (app.update(AXFrontmost=True), self.logic.update(AXFrontmost=False)))()
        return self.error

    def screen(self):
        logic = [] if self.logic.get("AXHidden") else [(pid, number) for pid in self.pids for number in self.numbers]
        return [*logic, (5, 500)] if self.logic["AXFrontmost"] is True else [(5, 500), *logic], self.below

    def on_top(self):
        return list(dict.fromkeys(pid for pid, _ in self.screen()[0]))

    def active(self):
        return self.pids[0] if self.logic["AXFrontmost"] else 5 if self.other["AXFrontmost"] else None

    def clicks(self):
        return self.clicked

    def switcher_keys(self):
        return self.switcher

    def on_logics_icon(self):
        return self.on_icon

    def hide(self, app):
        self.use(app)
        self.pressed.append("Logic hidden")
        app["AXHidden"] = True
        return self.error

    def lowered(self, pid):
        return pid in self.slow

    def app(self, pid):
        return self.got(self.other if pid == 5 else self.logic)

    def menus(self, app, pid):
        return self.got(list(self.up))

    def window_numbers(self, pid):
        return list(self.numbers)

    def shown(self, pid):
        if self.numbers is None:
            raise Unread("macOS gives no list of windows")
        return 0 if self.logic.get("AXHidden") else len(self.numbers)

    def layers(self, pid):
        return {**{number: 0 for number in self.numbers}, **{-1 - i: MENU for i in range(len(self.up))}}


if __name__ == "__main__":
    helper.presets.PLACE = Path(os.environ.get("CARDBOARD_PLACE", "/dev/null/Patina Test"))
    helper.presets.OLDER = helper.presets.PLACE.parent.parent.parent / "older sounds"
    sys.exit(helper.main(Cardboard, CardboardMac, patience=0.05))
