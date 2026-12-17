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
          Bit 3 at 84 is Input Monitoring. The other bits there nobody has read yet, nor where a track is armed for recording.
          A strip that is copied for a new track takes it over, so there it has to be switched off, too: a new track starts with both off.
          At 123 is 1 for mono and 2 for stereo. No stereo recording was ever seen on a mono strip, but mono ones are on both kinds.
    AuFl  the file of a recording. Its name is at 10, two bytes for each letter, with their number at 8. 400 behind it stands how many
          channels it has. The regions name it at 44, and at 40 which AuRg, a part of it, they play.
    Trak  with the number 4 in group 23: a track, in the order of the window. Which channel it plays is at 8.
    MSeq  begins a list, a Trak without a body or with rows comes next, and an EvSq with the same number has its events; song_reader.py
          tells more about them. At 8, and at 10 in the head of the EvSq, stands a number that no other list has. Its name is
          at 16. Counted from where that ends: at 10 the number of its rows, times 60, at 172 its own number, or 0 if it was
          always empty, at 204 its channel, and at 212, as a negative number of 2 bytes, the row of the region or of the
          channel's automation that it belongs to. An older Logic wrote the rows at 0, too: 0x10000 + 814, and 60 for each.
          Logic 13 writes 0x10400 there. In a song where these numbers were too small, Logic dropped the last tracks as it
          opened it, and put their regions on the first one. With all of them right it kept every track, 27 new ones among them
          [measured once, in a song of the older form]. With only the number at 0 right it didn't. At 60 is its length in ticks,
          and that of a region stands nowhere else. Logic 13 has at 224 where the region begins, in ticks from bar 1.
    EvSq  with the number 4 in group 23: the regions. One begins at 4, on the channel at 16 and the row at 20. At 32 is its list, for
          a recording only if it has one. Bit 1 at 13 is set where another number than LAST or 0 is at 28: that it goes round in a loop, and
          for so many ticks, is a [guess]. Logic keeps notes in the list that lie behind the region's end, and doesn't play them.
    EvSq  with the number 8 in group 23: which list has the automation of a channel. Bit 0 at 15: there is some in it. A point
          has at 0 what it belongs to, 0x50 for the strip, at 12 what it moves there, 7 for the volume, and at 8 the value, as
          fine as the fader's. Logic goes straight from one point to the next [guess: straight in these values]. These lists
          begin with the song, at tick 38400. That is bar 1, unless the song starts earlier.

Logic 13 makes most bodies longer when it saves a song of an older Logic. The new bytes come at the end, and those named
here stay where they were. In such a file the Song has a table from 3716 on, with 24 bytes for every list and every channel: its
group, its number, and 16 bytes that nobody has read yet.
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
MIXER, TRACKS, FOLDER, LISTS = 0x24, 4, 8, 23
BEGIN, LAST = 38400, 0x3FFFFFFF  # the first tick of a list, and that of the row that ends it
START = 34560  # the first tick of the arrangement
NOTES, RECORDING, AUDIO, INSTRUMENT = 0x20, 0x24, 0x40, 0x43  # what a region is, and at 4 of a strip what plays there
# What can move along a line so far. Pan is 64 in the middle [measured to the left of it; to the right it is a guess]. A send has the values of a fader
# [measured for the first one of a strip; which knob the second one is, nobody has seen].
LINES = {"volume": (0x50, 7), "pan": (0x50, 10), "send 1": (0x50, 28)}
MONITORING, FADER, PAN, MUTE, FINE, WIDE, NAMED, NAME = 84, 85, 89, 90, 116, 123, 45, 158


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
        """Makes one change, a dictionary with `set`, the number of a `track` and perhaps its name, `called`. Returns what it was and what it is now, under the name the track had before."""
        ways = {"fader": self.fader, "pan": self.pan, "mute": self.mute, "monitor": self.monitor, "name": self.name, "line": self.line, "region": lambda _, to: self.region(change["track"], to)}
        if change.get("set") not in ways:
            raise Refused(f"There is no change called {change.get('set')!r}")
        channel = self.channel(change["track"], change.get("called"))
        called = text(channel.body, NAME)
        was, now = ways[change["set"]](channel, change["to"])
        return {**change, "called": called, "was": was, "now": now}

    # Finding

    def tracks(self):
        """The rows of the tracks, from the top. The last one is the main output."""
        rows = [p for p in self.pieces if p.kind == "Trak" and p.group == LISTS and p.number == TRACKS and len(p.body) == ROW[self.version]]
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

    # Lists: regions, notes, automation. All of them are in group 23

    def part(self, kind, number):
        return self.only(f"The {kind} of list {number}", lambda p: p.kind == kind and p.group == LISTS and p.number == number)

    def events(self, number):
        """The events of a list, in their order, each with all rows that belong to it."""
        return split(self.part("EvSq", number).body)[0]

    def write(self, number, events):
        """Puts these events into a list, in place of those it has. They get sorted by their tick; those on the same tick stay in the order given.
        A list that was empty gets its own number, as Logic does it."""
        for one in events:
            if not one or len(one) % 16 or one[7] & 0x80 or any(not row & 0x80 for row in one[23::16]) or u32(one, 4) >= LAST:
                raise Refused("An event isn't built as expected")
        if number in (TRACKS, FOLDER):  # regions, or the automation of all channels: the lists they name have to know their row
            heads = {p.number: p.body for p in self.pieces if p.kind == "MSeq" and p.group == LISTS}
            for one in events:
                if one[0] == 0x20 and len(one) == 80 and u32(one, 32) in heads:
                    head = heads[u32(one, 32)]
                    struct.pack_into("<h", head, after(head, 16) + 212, -int.from_bytes(one[20:23], "little"))
        piece = self.part("EvSq", number)
        old, last = split(piece.body)
        piece.body[:] = b"".join(bytes(one) for one in sorted(events, key=lambda one: u32(one, 4))) + last
        if events and not old and number not in (TRACKS, FOLDER):
            head = self.part("MSeq", number).body
            struct.pack_into("<I", head, after(head, 16) + 172, number)

    def new_list(self, like, events, name=None, ticks=None, channel=None):
        """A list built like the list `like`, with these events. What isn't given stays as it is there. Returns its number. Nothing in the song uses it yet."""
        if self.version == LOGIC_13:
            raise Refused("Logic 13 has saved this song, and keeps a table of all its lists. Nobody knows yet how a new one gets into it")
        same = [p for p in self.pieces if p.group == LISTS and p.number == like and p.kind in ("MSeq", "Trak", "EvSq")]
        if [(p.kind, bool(p.body)) for p in same] != [("MSeq", True), ("Trak", False), ("EvSq", True)]:
            raise Refused(f"List {like} isn't one that can be built again")
        every = [p for p in self.pieces if p.kind == "MSeq"]
        number, serial = max(p.number for p in every if p.group == LISTS) + 4, max(u32(p.body, 8) for p in every) + 1
        behind = [p for p in self.pieces if p.kind == "EvSq" and p.group == LISTS][-1]
        for one in same:
            piece = Piece(one.kind, one.head, one.body)
            struct.pack_into("<I", piece.head, 6, number)
            if piece.kind == "MSeq":
                body = piece.body
                if name is not None:
                    body[16:after(body, 16)] = put(name)
                at = after(body, 16)
                for value, place in ((serial, 8), (number, at + 172), (channel, at + 204), (ticks, at + 60)):
                    if value is not None:
                        struct.pack_into("<I", body, place, value)
            elif piece.kind == "EvSq":
                struct.pack_into("<I", piece.head, 10, serial)
            self.add(piece, behind)
            behind = piece
        self.write(number, events)
        return number

    def add(self, piece, behind):
        """A new piece, right behind that one. If it is a row of a list, Logic is told to read one more."""
        self.pieces.insert(next(i for i, p in enumerate(self.pieces) if p is behind) + 1, piece)
        if piece.kind == "Trak" and piece.body:
            rows = sum(p.kind == "Trak" and p.group == LISTS and p.number == piece.number and len(p.body) > 0 for p in self.pieces)
            head = self.part("MSeq", piece.number).body
            struct.pack_into("<I", head, after(head, 16) + 10, 60 * rows)
            if self.version == OLDER:
                struct.pack_into("<I", head, 0, 0x10000 + 814 + 60 * rows)

    def bar_1(self):
        """Its tick in the lists of automation."""
        song, arrangement = self.pieces[0], self.part("MSeq", TRACKS).body
        early = u32(arrangement, after(arrangement, 16) + 60) - (u32(song.body, 384) - BEGIN) if song.kind == "Song" else -1  # by so much the arrangement is longer than the song from bar 1 on
        if not 0 <= early < 8 * 3840:
            raise Refused("Where its bar 1 is can't be worked out")
        return BEGIN + early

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

    def monitor(self, channel, on):
        """Input Monitoring. Somebody who records needs it on; the rest of the byte stays."""
        if type(on) is not bool:
            raise Refused("monitor is true or false")
        strip = self.strip(channel).body
        was, strip[MONITORING] = bool(strip[MONITORING] & 8), strip[MONITORING] & ~8 | on << 3
        return was, on

    def no_microphone(self):
        """Switches Input Monitoring off in all strips, also in those without a track."""
        for piece in self.pieces:
            if piece.kind == "AuCO" and piece.number == MIXER and len(piece.body) > FINE + 4:
                piece.body[MONITORING] &= ~8

    def name(self, channel, to):
        if not isinstance(to, str) or not to.strip() or not to.isprintable() or len(to) > 100:
            raise Refused("A name is one line of at most 100 letters")
        body, was = channel.body, text(channel.body, NAME)
        body[NAME:after(body, NAME)] = put(to)
        body[NAMED] |= 1
        return was, to


    def line(self, channel, to):
        """Draws a line anew between two places, both included; None is as far as it goes. The points that were there go, all others stay.
        Places are ticks from bar 1, and values the file's own, from 0 to 127. Without new points the old ones are only taken out."""
        if to.get("of") not in LINES:
            raise Refused(f"Only {', '.join(LINES)} can move along a line yet")
        part, knob = LINES[to["of"]]
        first, last = -inf if to["from"] is None else to["from"], inf if to["to"] is None else to["to"]
        places = [at for at, _ in to["points"]]
        if any(type(at) is not int or at < 0 or not first <= at <= last for at in places) or places != sorted(set(places)):
            raise Refused("The points of a line come one after the other, and none is outside of it")
        if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 127 for _, value in to["points"]):
            raise Refused("A value on the line is outside of what it can have")
        records, bar_1 = [bytearray(r) for r in self.events(FOLDER)], self.bar_1()
        mine = [r for r in records if len(r) == 80 and u32(r, 16) == channel.number]
        if len(mine) != 1:
            raise Refused(f"{text(channel.body, NAME)!r} has no list for automation yet. A line drawn on it in Logic, before the copy is made, makes one")
        number = u32(mine[0], 32)
        old = self.events(number)
        def inside(point): return point[0] == part and u16(point, 12) == knob and first <= u32(point, 4) - bar_1 <= last
        new = [struct.pack("<BxxxIIHxB", part, bar_1 + at, round(value * 2 ** 24), knob, 0) for at, value in to["points"]]
        self.write(number, [point for point in old if not inside(point)] + new)
        if new:
            mine[0][15] |= 1
            self.write(FOLDER, records)
        def told(points): return [[u32(p, 4) - bar_1, u32(p, 8) / 2 ** 24] for p in points]
        return told(filter(inside, old)), told(new)

    def region(self, track, to):
        """The region that begins at `from` gets another beginning, `at`, another length, `ticks`, or another `track`, perhaps with its name, `called`.
        What isn't given stays. All in ticks from bar 1. Nothing is taken out of it. Songs with regions moved like this were opened in Logic
        [measured]. That it takes another length from here as it takes its own is a [guess], and so is that it plays a recording from another track
        as it did before."""
        records, bar_1 = [bytearray(r) for r in self.events(TRACKS)], self.bar_1() - BEGIN + START
        def there(track, at): return [r for r in records if r[0] in (NOTES, RECORDING) and len(r) >= 80 and int.from_bytes(r[20:23], "little") == track and u32(r, 4) == bar_1 + at]
        mine = there(track, to["from"])
        if len(mine) != 1:
            raise Refused(f"{len(mine)} regions begin there on track {track}" if mine else f"No region begins there on track {track}")
        one, = mine
        head = self.part("MSeq", u32(one, 32)).body if one[0] == NOTES or u32(one, 32) != 0xFFFFFFFF else None
        end = head and after(head, 16)
        long = u32(head, end + 60) if one[0] == NOTES else None
        at, ticks, row = to.get("at", to["from"]), to.get("ticks", long), to.get("track", track)
        if type(at) is not int or bar_1 + at < min(START, bar_1 + to["from"]):  # some lie there already
            raise Refused("There it would begin before the song does")
        if (row, at) != (track, to["from"]) and there(row, at):  # nobody could tell the two apart any more, and bring it back
            raise Refused(f"Another region begins there already on track {row}")
        if ticks != long:
            if one[0] == RECORDING:
                raise Refused("The length of a recording can't be changed yet")
            if type(ticks) is not int or ticks < 1:
                raise Refused("A region ends behind its beginning")
            if one[13] & 2:
                raise Refused("This region seems to be looped, and nobody has seen yet what its loops do when its length changes")
        arrangement = self.part("MSeq", TRACKS).body
        if at + (ticks or 1) > max(to["from"] + (long or 1), START - bar_1 + u32(arrangement, after(arrangement, 16) + 60)):
            raise Refused("There it would go on behind the end of the song")
        was = {"track": track, "at": to["from"], **({"ticks": long} if long is not None else {})}
        if row != track:
            channel = self.channel(row, to.get("called"))
            self.can_play(one, row, self.strip(channel).body)
            struct.pack_into("<I", one, 16, channel.number)
            one[20:23] = row.to_bytes(3, "little")
            if head is not None:
                struct.pack_into("<I", head, end + 204, channel.number)
        struct.pack_into("<I", one, 4, bar_1 + at)
        if ticks is not None:
            struct.pack_into("<I", head, end + 60, ticks)
        if self.version == LOGIC_13 and head is not None:
            struct.pack_into("<i", head, end + 224, at)
        self.write(TRACKS, records)
        return was, {**was, "track": row, "at": at, **({"ticks": ticks} if ticks is not None else {})}

    def can_play(self, region, row, strip):
        """Refuses what the track in this row wouldn't play as it was played before, or where nobody knows."""
        if region[0] == NOTES:
            if strip[4] != INSTRUMENT:
                raise Refused(f"Track {row} has no instrument that could play notes")
            return
        if strip[4] != AUDIO:
            raise Refused(f"Track {row} is no audio track, so it can't play a recording")
        if len(region) > 80:
            raise Refused("This recording has Flex markers, and nobody can read yet whether the other track would follow them")
        if u32(region, 32) != 0xFFFFFFFF:
            raise Refused("This recording has a list of its own, and nobody has seen yet what becomes of that on another track")
        file = self.only("The file of this recording", lambda p: p.kind == "AuFl" and p.number == u32(region, 44)).body
        channels = file[10 + 2 * u16(file, 8) + 400]
        if channels not in (1, 2) or strip[WIDE] not in (1, 2):
            raise Refused(f"Whether this recording and track {row} are mono or stereo can't be read")
        if channels > strip[WIDE]:
            raise Refused(f"This recording is stereo and track {row} is mono, so one side of it could be lost")


def text(body, at):
    return bytes(body[at + 2:at + 2 + u16(body, at)]).split(b"\0")[0].decode("utf-8", "replace")


def put(text):
    raw = text.encode("utf-8")
    return struct.pack("<H", len(raw)) + raw + b"\0" * (len(raw) & 1)


def split(body):
    """The events of a list and the row that ends it."""
    events = []
    for at in range(0, len(body), 16):
        row = bytes(body[at:at + 16])
        if len(row) < 16 or row[7] & 0x80 and not events:
            break
        if u32(row, 4) == LAST:
            if at + 16 == len(body):
                return events, row
            break
        if row[7] & 0x80:
            events[-1] += row
        else:
            events.append(row)
    raise Refused("A list in its file doesn't end as expected")


def after(body, at):
    """Where a text ends that begins at `at`."""
    return at + 2 + u16(body, at) + (u16(body, at) & 1)


def decibels(strip):
    """None is silence. The coarse value counts if the fine one doesn't belong to it."""
    fine = u32(strip, FINE) / 2 ** 24
    value = fine if int(fine) == strip[FADER] else strip[FADER]
    return round(40 * log10(value / 90), 2) if value else None
