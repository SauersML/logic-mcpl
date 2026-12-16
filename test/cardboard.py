"""The real helper with ports of cardboard, for the tests: no MIDI, no Mac. They say back whatever is sent to them.

CARDBOARD=silent: they say nothing. CARDBOARD=taken: another program has them. The SysEx f0 7d f7 kills the helper.
"""
import os, sys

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


if __name__ == "__main__":
    sys.exit(helper.main(Cardboard))
