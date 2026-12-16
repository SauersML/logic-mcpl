"""A saved song's ProjectData: taken apart, changed in memory, put together again. song_copy.py uses this. Never touches the disk.

The format is Logic's own, and nobody has described it. What stands here was read from songs, by comparing how Logic saved
them before and after one thing was changed [measured, if nothing else is said]. What can't be found for certain is refused.

The file is a head of 24 bytes, with its version at 4 and the length of all the rest at 16, and then pieces. A piece has a
kind, four letters that stand there backwards, a head of 24 bytes, the length of its body in 8 bytes, and the body. Its
number is at 6 in the head, for some kinds with a second one at 10 and a third one at 14.

    Envi  a channel. Its name is at 158, with its length before it, and is filled up to an even length. Right behind it stands
          which strip in the mixer is its own, counted from 1. Bit 0 at 45: somebody has given it this name.
    AuCO  a strip in the mixer. Fader at 85, pan at 89, 64 in the middle, and mute in bit 0 at 90. 90 on the fader is 0 dB.
          The fader stands there a second time, finer, at 116, times 2 ** 24. If the two don't agree, Logic takes the coarse one.
    Trak  with the number 4 in list 23: a track, in the order of the window. Which channel it plays is at 8.

Logic 13 makes most bodies longer when it saves a song of an older Logic. The new bytes come at the end, and those named
here stay where they were.
"""
import struct
from math import inf, log10
from windows import Refused

OLDER, LOGIC_13 = 2502, 2514
# Which version each kind of piece has, at 0 in its head, and how the body of a channel with a strip begins.
KINDS = {
    OLDER: {"AuCO": 4, "AuCU": 2, "AuFl": 1, "AuRg": 1, "Envi": 6, "EvSq": 1, "MSeq": 3, "Song": 3, "Trak": 4},
    LOGIC_13: {"AuCO": 7, "AuCU": 5, "AuFl": 4, "AuRg": 3, "Envi": 12, "EvSq": 1, "MSeq": 5, "Song": 8, "Trak": 6},
}
WITH_STRIP = {OLDER: 0x6A0, LOGIC_13: 0x520}
ROW = {OLDER: 56, LOGIC_13: 58}  # bytes in the row of a track
# Songs of these versions were changed like this, opened in Logic 13.0.1, and sounded as they should [measured].
WRITES = (OLDER,)
MIXER, TRACKS = 0x24, 4
FADER, PAN, MUTE, FINE, NAMED, NAME = 85, 89, 90, 116, 45, 158


def u16(body, at): return struct.unpack_from("<H", body, at)[0]
def u32(body, at): return struct.unpack_from("<I", body, at)[0]


class Piece:
    def __init__(self, kind, head, body):
        self.kind, self.head, self.body = kind, bytearray(head), bytearray(body)

    number = property(lambda self: u32(self.head, 6))
    second = property(lambda self: u32(self.head, 10))
    third = property(lambda self: u32(self.head, 14))
    group = property(lambda self: self.head[2])


class SongFile:
    def __init__(self, data, writes=WRITES):
        self.front, self.pieces = data[:24], []
        self.version = u16(data, 4) if len(data) > 24 else None
        if self.version not in KINDS:
            raise Refused("This song was saved by a version of Logic whose files nobody here has read yet")
        if self.version not in writes:
            raise Refused("Logic 13 has saved this song, and nobody has seen yet whether a change in such a file works")
        at = 24
        while at + 36 <= len(data):
            end = at + 36 + struct.unpack_from("<Q", data, at + 28)[0]
            self.pieces.append(Piece(data[at:at + 4][::-1].decode("latin1"), data[at + 4:at + 28], data[at + 36:end]))
            at = end
        if at != len(data) or self.data() != data:
            raise Refused("Its file isn't built as expected")
        for piece in self.pieces:
            if u16(piece.head, 0) != KINDS[self.version].get(piece.kind, u16(piece.head, 0)):
                raise Refused(f"A part of its file ({piece.kind}) has a version that nobody here has read yet")

    def data(self):
        rest = b"".join(p.kind.encode("latin1")[::-1] + bytes(p.head) + struct.pack("<Q", len(p.body)) + bytes(p.body) for p in self.pieces)
        return self.front[:16] + struct.pack("<I", len(rest)) + self.front[20:] + rest

    def change(self, change):
        """Makes one change, a dictionary with `set`, the number of a `track` and perhaps its name, `called`. Returns what it was and what it is now."""
        ways = {"fader": self.fader, "pan": self.pan, "mute": self.mute, "name": self.name}
        if change.get("set") not in ways:
            raise Refused(f"There is no change called {change.get('set')!r}")
        channel = self.channel(change["track"], change.get("called"))
        was, now = ways[change["set"]](channel, change["to"])
        return {**change, "called": text(channel.body, NAME), "was": was, "now": now}

    # Finding

    def tracks(self):
        """The rows of the tracks, from the top. The last one is the main output."""
        rows = [p for p in self.pieces if p.kind == "Trak" and p.group == 23 and p.number == TRACKS and len(p.body) == ROW[self.version]]
        if not rows or [p.third for p in rows] != list(range(len(rows))):
            raise Refused("Its tracks aren't numbered in order")
        return rows

    def channel(self, track, called=None):
        rows = self.tracks()
        if type(track) is not int or not 1 <= track <= len(rows):
            raise Refused(f"There is no track {track}. The song has {len(rows)}, the main output among them")
        channel = self.only(f"The channel of track {track}", lambda p: p.kind == "Envi" and p.group == 20 and p.number == u32(rows[track - 1].body, 8))
        if called is not None and text(channel.body, NAME) != called:
            raise Refused(f"Track {track} is called {text(channel.body, NAME)!r}, not {called!r}")
        return channel

    def strip(self, channel):
        """The channel's strip in the mixer."""
        if u32(channel.body, 0) != WITH_STRIP[self.version]:
            raise Refused(f"{text(channel.body, NAME)!r} has no strip in the mixer")
        number = u16(channel.body, after(channel.body, NAME)) - 1
        return self.only(f"The strip of {text(channel.body, NAME)!r}", lambda p: p.kind == "AuCO" and p.number == MIXER and p.second == number and len(p.body) > FINE + 4)

    def only(self, what, fits):
        found = [p for p in self.pieces if fits(p)]
        if len(found) != 1:
            raise Refused(f"{what} is in the file {len(found)} times")
        return found[0]

    # Changing

    def fader(self, channel, db):
        """`db`: a number, or None for silence. Written as fine as Logic does it."""
        if db is not None and (isinstance(db, bool) or not isinstance(db, (int, float)) or not -60 <= db <= 6):
            raise Refused("A fader goes from -60 to 6 dB, and silence is null")
        strip = self.strip(channel).body
        was = decibels(strip)
        value = 0 if db is None else min(90 * 10 ** (db / 40), 127)  # the fader ends at 127, which is 5.98 dB
        struct.pack_into("<I", strip, FINE, round(value * 2 ** 24))
        strip[FADER] = strip[FINE + 3]
        return was, decibels(strip)

    def pan(self, channel, to):
        if type(to) is not int or not -64 <= to <= 63:
            raise Refused("Pan goes from -64, left, to 63, right")
        strip = self.strip(channel).body
        was, strip[PAN] = strip[PAN] - 64, to + 64
        return was, to

    def mute(self, channel, on):
        if type(on) is not bool:
            raise Refused("mute is true or false")
        strip = self.strip(channel).body
        was, strip[MUTE] = bool(strip[MUTE] & 1), strip[MUTE] & 0xFE | on
        return was, on

    def name(self, channel, to):
        if not isinstance(to, str) or not to.strip() or not to.isprintable() or len(to) > 100:
            raise Refused("A name is one line of at most 100 letters")
        body, new, was = channel.body, to.encode("utf-8"), text(channel.body, NAME)
        body[NAME:after(body, NAME)] = struct.pack("<H", len(new)) + new + b"\0" * (len(new) & 1)
        body[NAMED] |= 1
        return was, to


def text(body, at):
    return bytes(body[at + 2:at + 2 + u16(body, at)]).split(b"\0")[0].decode("utf-8", "replace")


def after(body, at):
    """Where a text ends that begins at `at`."""
    return at + 2 + u16(body, at) + (u16(body, at) & 1)


def decibels(strip):
    """None is silence. The coarse value counts if the fine one doesn't belong to it."""
    fine = u32(strip, FINE) / 2 ** 24
    value = fine if int(fine) == strip[FADER] else strip[FADER]
    return round(40 * log10(value / 90), 2) if value else None
