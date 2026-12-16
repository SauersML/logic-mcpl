"""The real helper with ports of cardboard, for the tests: no MIDI, no Mac. They say back whatever is sent to them.

CARDBOARD=silent: they say nothing. CARDBOARD=taken: another program has them. The SysEx f0 7d f7 kills the helper.
The windows are of cardboard too: one unsaved song, and a File menu. CARDBOARD=blind: Accessibility isn't allowed.
"""
import os, sys
from contextlib import contextmanager

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "mac"))
import helper

MOOD = os.environ.get("CARDBOARD")


class Cardboard:
    def __init__(self, heard):
        self.heard = heard

    def open(self):
        if MOOD == "taken":
            raise helper.Failed(helper.TAKEN)

    def send(self, port, message, at=None):
        if message == b"\xf0\x7d\xf7":
            os._exit(3)
        if MOOD != "silent":
            self.heard(port, message, at)

    def close(self):
        pass


def song(title="Untitled - Tracks", document=None):
    return {"AXRole": "AXWindow", "AXSubrole": "AXStandardWindow", "AXMain": True, "AXTitle": title, "AXDocument": document}


def menu(title, *items):
    return {"AXTitle": title, "AXChildren": [{"AXRole": "AXMenu", "AXChildren": list(items)}]}


class CardboardMac:
    """Elements are dicts. Whatever is an exception in them is raised when it is read."""
    def __init__(self):
        self.pressed, self.error, self.numbers, self.pids, self.locked, self.asked = [], 0, [1], [77], False, []
        self.logic = {
            "AXFocusedUIElement": {"AXRole": "AXLayoutArea"}, "AXWindows": [song()],
            "AXMenuBar": {"AXChildren": [menu("File", {"AXTitle": "New", "AXEnabled": True}, {"AXTitle": "Save", "AXEnabled": False},
                                             {"AXTitle": "Hang", "AXEnabled": True})]},
        }

    @contextmanager
    def asking(self):
        yield

    def get(self, element, attribute):
        self.asked.append(attribute)
        value = element.get(attribute)
        if isinstance(value, Exception):
            raise value
        return value() if callable(value) else value

    def press(self, element):
        self.pressed.append(element["AXTitle"])
        if element["AXTitle"] == "Hang":
            os._exit(3)
        return self.error

    def allowed(self):
        return MOOD != "blind"

    def screen_locked(self):
        return self.locked

    def logics(self):
        return self.pids

    def app(self, pid):
        return self.logic

    def window_numbers(self, pid):
        return list(self.numbers)


if __name__ == "__main__":
    sys.exit(helper.main(Cardboard, CardboardMac))
