"""What is in a saved song, read from its ProjectData, and the check of what song_file.py has changed. song_copy.py uses this.

This is the second reader. It shares no code with song_file.py, so that a mistake there can't hide here. Where things stand
is described there and below [measured, if nothing else is said]. What isn't certain is None, and `unknown` says what.

    AuCU  a slot of the strip whose number is at 10 in the head, the slot itself at 14. A send is short: its level at 24, as
          fine as a fader's, and its bus at 20. An effect has its name at 120, cut off after 12 letters, and is off if bit 0 at
          112 is set. At 132, 136 and 140 stand the four letters of its maker, its kind and itself, each backwards, as an Audio
          Unit has them. Logic's own have only GAME or MELC there, forwards. At 151 stands 8 for the instrument and 2 for a MIDI effect. The slot, less what is at 6, is where instrument and effects begin.
    MSeq, Trak, EvSq with one number: a list. Its name is at 16 in the MSeq, and 62 bytes behind that text its length in
          ticks, 960 to a quarter. EvSq holds its events, in rows of 16 bytes. Further rows of an event have the top bit set at 7.
          An event has its MIDI status at 0, its tick at 4, its second number at 11 and its first one at 12. A note's length is
          at 28; many have one to three rows more, and nobody has read yet what those say. The Trak pieces that have a body are
          the list's rows.
          A region can begin inside its content. 4 behind the text, in the MSeq, stands how many ticks lie before its beginning, so
          that a note is heard that much earlier than its place in the list says. If Logic quantises the region, 0x8A3D is at 2 and
          0x4AF3 more at 4. The places in the list are then those that were played, and Logic sounds the notes on its grid. In the one
          song where that was measured, it was sixteenths, counted from the song's bars and not from the content. No other mark was ever
          seen, so that this one always means sixteenths, and that other grids have others, is a [guess]. A note that the grid puts
          before the region's beginning is mostly silent. Swing, strength and the lengths of notes nobody has read yet. In a region
          that plays as written and from its beginning all of this is 0, and so it has to be in a new one that is made after the
          model of another.
    List 23/4 is the arrangement: a region has 80 bytes, 0x20 for notes and 0x24 for a recording, its place at 4, its track
          at 20, and at 32 the list with its notes, or at 44 its file and at 40 which part of it (AuRg, with first sample and length).
    List 23/8 holds, for each channel, at 16, the list with its automation, at 32. A point has at 0 what it moves, 0x50 the
          strip and then slot by slot, at 12 which of its knobs, and at 8 the value, as fine as a fader's.

When Logic 13 saves a song of an older Logic for the first time, it writes the settings of many of its plug-ins anew, and some of
their values are others then, without anybody having touched them [measured]. compare() tells them like any other difference.

Bar 1 begins at tick 38400 in every list with notes, in every metre. The arrangement and the lists with automation begin with the
song's start, and that can be earlier.
"""
import hashlib, struct
from collections import Counter, defaultdict, namedtuple
from math import inf, isfinite, log10
from windows import Unread

BAR_1, START, LAST = 38400, 34560, 0x3FFFFFFF
MOVES = {(0, 7): "volume", (0, 10): "pan", (0, 28): "send 1"}  # which knobs of a strip a line moves. song_file.py has them, too: this here checks what that has written
ON_GRID = 0x8A3D, 0x4AF3
STRIPS = {0x40: "audio", 0x41: "input", 0x42: "aux", 0x43: "instrument", 0x44: "output", 0x45: "bus", 0x46: "master", 0x49: "input", 0x4C: "output"}
# By the file's version: who saved it, how the body of a channel with a strip and of an effect begins, how long a track's row and a send are.
VERSIONS = {2502: ("an older Logic", 0x6A0, 0x100, 56, 44), 2514: ("Logic 13", 0x520, 0x1A8, 58, 76)}
SEEN = {2502: {"AuCO": 4, "AuCU": 2, "AuRg": 1, "Envi": 6, "EvSq": 1, "MSeq": 3, "Song": 3, "Trak": 4},
        2514: {"AuCO": 7, "AuCU": 5, "AuRg": 3, "Envi": 12, "EvSq": 1, "MSeq": 5, "Song": 8, "Trak": 6}}


def number(raw, at, size=4):
    return int.from_bytes(raw[at:at + size], "little")


def said(raw, at):
    return raw[at + 2:at + 2 + number(raw, at, 2)].split(b"\0")[0].decode("utf-8", "replace")


def behind(raw, at):
    length = number(raw, at, 2)
    return at + 2 + length + length % 2


def loud(value):
    return round(40 * log10(value / 90), 2) if value > 0 else None


class Reading:
    def __init__(self, data):
        self.data, self.all, self.at = data, [], defaultdict(list)
        self.version = number(data, 4, 2)
        if len(data) < 24 or self.version not in VERSIONS:
            raise Unread("This song was saved by a version of Logic whose files nobody here has read yet")
        self.saved_by, self.with_strip, self.effect, self.row, self.send = VERSIONS[self.version]
        place = 24
        while place < len(data):
            size = number(data, place + 28, 8)
            kind, head, body = data[place:place + 4][::-1].decode("latin1"), data[place + 4:place + 28], data[place + 36:place + 36 + size]
            if len(body) != size or not kind.isalpha():
                raise Unread("Its file breaks off, or isn't built as expected")
            if number(head, 0, 2) != SEEN[self.version].get(kind, number(head, 0, 2)):
                raise Unread(f"A part of its file ({kind}) has a version that nobody here has read yet")
            self.at[kind].append(len(self.all))
            self.all.append((kind, head, body))
            place += 36 + size
        if number(data, 16) != len(data) - 24:
            raise Unread("Its file isn't as long as it says")
        self.channels = {number(self.all[i][1], 6): i for i in self.at["Envi"] if self.all[i][1][2] == 20}
        self.desk = {number(self.all[i][1], 10): i for i in self.at["AuCO"] if number(self.all[i][1], 6) == 0x24 and len(self.all[i][2]) >= 152}
        self.slots = defaultdict(dict)
        for i in self.at["AuCU"]:
            _, head, body = self.all[i]
            if number(head, 6) == 0x24:
                self.slots[number(head, 10)][number(head, 14)] = body
        self.names = {(self.all[i][1][2], number(self.all[i][1], 6)): self.all[i][2] for i in self.at["MSeq"]}
        self.events = {(self.all[i][1][2], number(self.all[i][1], 6)): self.all[i][2] for i in self.at["EvSq"]}
        self.tracks = [number(self.all[i][2], 8) for i in self.at["Trak"] if self.all[i][1][2] == 23 and number(self.all[i][1], 6) == 4 and len(self.all[i][2]) == self.row]
        if not self.tracks or (23, 4) not in self.events or (23, 4) not in self.names or self.all[0][0] != "Song":
            raise Unread("Its file has no tracks where they are expected")
        ends = number(self.all[0][2], 384)
        self.begins = START + BAR_1 - ends + self.length(4)  # where bar 1 stands in the arrangement: not at its start if the song starts earlier
        self.zero = self.begins - START + BAR_1  # and where in a list with automation
        self.unknown = set()

    def length(self, which):
        return number(self.names[23, which], behind(self.names[23, which], 16) + 60)

    def rows(self, which):
        """The events of a list in group 23, each with the rows that belong to it."""
        return self.grouped(self.events.get((23, which), b""))

    @staticmethod
    def grouped(raw):
        out = []
        for i in range(0, len(raw) - 15, 16):
            if number(raw, i + 4) == LAST:
                return out
            if raw[i + 7] & 0x80 and out:
                out[-1] += raw[i:i + 16]
            else:
                out.append(raw[i:i + 16])
        raise Unread("A list in its file has no end")

    def astray(self):
        """What the file says wrongly about its own rows, or None. In every song that Logic saved, all of it is right."""
        rows = Counter((self.all[i][1][2], number(self.all[i][1], 6)) for i in self.at["Trak"] if self.all[i][2])
        for key, body in self.names.items():
            says = {number(body, behind(body, 16) + 10) / 60, *([(number(body, 0) - 0x10000 - 814) / 60] if self.version == 2502 else [])}
            if says != {rows[key]}:
                return f"list {key[0]}/{key[1]} has {rows[key]} rows, but says that it has {', or '.join(f'{n:g}' for n in sorted(says - {rows[key]}))}"
        for event in self.rows(4) + (self.rows(8) if (23, 8) in self.events else []):
            body = self.names.get((23, number(event, 32))) if event[0] == 0x20 and len(event) == 80 else None
            if body and (number(body, behind(body, 16) + 212, 2) + number(event, 20, 3)) % 0x10000:
                return f"list 23/{number(event, 32)} belongs to row {number(event, 20, 3)}, but names another one"

    def place(self, kind, which):
        """Where a piece of a list in group 23 is among all pieces."""
        return next(i for i in self.at[kind] if self.all[i][1][2] == 23 and number(self.all[i][1], 6) == which)

    def serials(self):
        """The number that each list has for itself, from both places where it stands."""
        return sorted(number(self.all[i][2], 8) for i in self.at["MSeq"]), sorted(number(self.all[i][1], 10) for i in self.at["EvSq"])

    def strip_of(self, channel):
        """The place of the channel's strip among the pieces, or None."""
        body = self.all[self.channels[channel]][2] if channel in self.channels else b""
        return self.desk.get(number(body, behind(body, 158), 2) - 1) if number(body, 0) == self.with_strip else None

    # What is in it

    def song(self):
        by, folder = defaultdict(list), {number(r, 16): number(r, 32) for r in self.rows(8) if r[0] == 0x20 and len(r) == 80} if (23, 8) in self.events else {}
        for region in self.regions():
            by[region.pop("track")].append(region)
        tracks = [{"track": i, **self.channel(c, folder), "regions": by.pop(i, [])} for i, c in enumerate(self.tracks, 1)]
        if by:
            self.unknown.add("regions on tracks that aren't there")
        others = [self.channel(c, folder) for c, i in self.channels.items() if c not in self.tracks and number(self.all[i][2], 0) == self.with_strip]
        return {"savedBy": self.saved_by, "tracks": tracks, "others": [o for o in others if o.get("effects") or o.get("sends") or o.get("faderDb") not in (0, None)],
                "unknown": sorted(self.unknown)}

    def channel(self, channel, folder):
        out = {"channel": channel}
        if channel not in self.channels:
            self.unknown.add("the channel of a track")
            return out
        body, desk = self.all[self.channels[channel]][2], self.strip_of(channel)
        out["name"] = said(body, 158)
        if desk is None:
            return out
        strip, which = self.all[desk][2], number(self.all[desk][1], 10)
        fine = number(strip, 116) / 2 ** 24
        if strip[84] & 8:
            out["monitoring"] = True
        out.update(kind=STRIPS.get(strip[4]), strip=strip[60:76].split(b"\0")[0].decode("latin1").strip(" \xa5"),
                   faderDb=loud(fine if int(fine) == strip[85] else strip[85]), pan=strip[89] - 64, muted=bool(strip[90] & 1), midiEffects=[], effects=[], sends=[])
        for slot, raw in sorted(self.slots[which].items()):
            if len(raw) == self.send:
                out["sends"].append({"send": slot + 1, "bus": number(raw, 20), "db": loud(number(raw, 24) / 2 ** 24)})
            elif number(raw, 0) == self.effect and len(raw) >= 172:
                self.plug_in(raw, slot, out)
        lines = defaultdict(list)
        for r in self.rows(folder[channel]) if channel in folder else []:
            if 0x50 <= r[0] < 0x60:
                lines[r[0] - 0x50, number(r, 12, 2)].append([number(r, 4) - self.zero, number(r, 8) / 2 ** 24])
        first = 1 if out["kind"] == "instrument" else 0
        def moves(part, knob): return MOVES.get((part, knob), "strip") if part == 0 else "instrument" if part == first else f"effect {part - first}"
        out["lines"] = [{"of": moves(*key), "knob": key[1], "points": all_} for key, all_ in sorted(lines.items())]
        return out

    def plug_in(self, raw, slot, out):
        """An instrument or an effect. Most of Logic's own say their values, one after the other as in their settings files. `more`: so many bytes behind them that nobody has read yet."""
        maker, size = raw[132:136].decode("latin1"), number(raw, 152)
        chunk = raw[172:172 + size]
        one = {"name": raw[120:132].split(b"\0")[0].decode("utf-8", "replace"), "off": bool(raw[112] & 1), "settings": hashlib.sha256(chunk).hexdigest()[:12]}
        count = number(chunk, 8)
        if maker == "GAME" and chunk[12:20] == b"GAMETSPP" and len(chunk) == size >= 24 + 4 * count:
            one["values"] = [round(v, 4) if isfinite(v) else None for v in struct.unpack_from(f"<{count}f", chunk, 24)]
            if size > 24 + 4 * count:
                one["more"] = size - 24 - 4 * count
        if maker != "GAME" and maker != "MELC":
            one["maker"] = maker[::-1]
        if raw[151] == 8:
            out["instrument"] = one
        elif raw[151] == 2:
            out["midiEffects"].append({"slot": number(raw, 6, 2) + 1, **one})
        else:
            out["effects"].append({"slot": number(raw, 6, 2) + (0 if out["kind"] == "instrument" else 1), **one})

    def units(self):
        """The Audio Units that the song needs, as {(kind, itself, maker): name}."""
        found = {}
        for slots in self.slots.values():
            for raw in slots.values():
                if number(raw, 0) == self.effect and len(raw) >= 172 and raw[132:136] not in (b"GAME", b"MELC"):
                    maker, kind, itself = (raw[i:i + 4][::-1].decode("latin1") for i in (132, 136, 140))
                    found[kind, itself, maker] = raw[120:132].split(b"\0")[0].decode("utf-8", "replace")
        return found

    def regions(self):
        parts = {(number(self.all[i][1], 6), number(self.all[i][1], 10)): self.all[i][2] for i in self.at["AuRg"]}
        for r in self.rows(4):
            one = {"track": number(r, 20, 3), "at": number(r, 4) - self.begins}
            if len(r) < 80 or r[0] not in (0x20, 0x24) or r[23] != 0x89:
                self.unknown.add("something in the arrangement that is no region")
            elif r[0] == 0x24:
                part = parts.get((number(r, 44), number(r, 40)))
                if part is None:
                    self.unknown.add("the recording of a region")
                    continue
                yield {**one, "kind": "audio", "name": said(part, 74), "file": number(r, 44), "from": number(part, 6, 6), "samples": number(part, 22, 6), "marks": len(r) // 80 - 1}
            elif (23, number(r, 32)) not in self.names:
                self.unknown.add("the notes of a region")
            else:
                yield {**one, "kind": "notes", "name": said(self.names[23, number(r, 32)], 16), "ticks": self.length(number(r, 32)), **self.notes(number(r, 32))}

    def notes(self, which):
        """A note as [tick, key, velocity, length], a controller or bend as [tick, status, first number, second number]. All else is only counted.
        Ticks from the region's beginning."""
        notes, messages, others = [], [], Counter()
        head = self.names[23, which]
        mark, inside = number(head, behind(head, 16) + 2, 2), int.from_bytes(head[behind(head, 16) + 4:][:4], "little", signed=True)
        quantised = mark == ON_GRID[0]
        first = BAR_1 + inside - quantised * ON_GRID[1]
        if mark not in (0, ON_GRID[0]) or first < BAR_1:
            self.unknown.add("where the notes of a region lie")
            return {"notes": [], "others": {"event whose place nobody can read yet": len(self.rows(which))}}
        for r in self.rows(which):
            if r[0] & 0xF0 == 0x90 and len(r) >= 32:
                notes.append([number(r, 4) - first, r[12], r[11], number(r, 28)])
            elif r[0] & 0xF0 in (0xB0, 0xE0):
                messages.append([number(r, 4) - first, r[0] & 0xF0, r[12], r[11]])
            else:
                others[{0xD0: "pressure", 0xA0: "pressure of a key", 0xC0: "change of program", 0x50: "point of automation in the region"}.get(r[0] & 0xF0, "event that nobody has read yet")] += 1
        return {"notes": notes, **({"quantised": True} if quantised else {}), **({"messages": messages} if messages else {}), **({"others": dict(others)} if others else {})}


# Two songs, or one before and after

def compare(old, new):
    """What differs between two results of song(), one entry for each: track, name, what, was, now. Tracks are known by their channel, whose number stays when Logic saves."""
    def known(song):
        """Several tracks can play one channel. Then they are told apart by their order."""
        times, out = Counter(), {}
        for t in song["tracks"] + song["others"]:
            times[t["channel"]] += 1
            out[t["channel"], times[t["channel"]]] = t
        return out
    out, a, b = [], known(old), known(new)
    for key in [*a, *(k for k in b if k not in a)]:
        one = b.get(key) or a[key]
        who = {"track": one.get("track"), "called": one.get("name")}
        if key not in a or key not in b:
            out.append({**who, "what": "track" if one.get("track") else "strip", "was": None if key not in a else one.get("name"), "now": None if key not in b else one.get("name")})
            continue
        x, y = a[key], b[key]
        for what in ("track", "name", "strip", "faderDb", "pan", "muted", "monitoring", "instrument"):
            if x.get(what) != y.get(what):
                out.append({**who, "what": what, "was": x.get(what), "now": y.get(what)})
        for what, by in (("midiEffects", "slot"), ("effects", "slot"), ("sends", "send")):
            p, q = ({e[by]: e for e in t.get(what, [])} for t in (x, y))
            out += [{**who, "what": f"{what[:-1]} {i}", "was": p.get(i), "now": q.get(i)} for i in sorted({*p, *q}) if p.get(i) != q.get(i)]
        p, q = ({(e["of"], e["knob"]): e for e in t.get("lines", [])} for t in (x, y))
        out += [{**who, "what": "automation", "was": p.get(i), "now": q.get(i)} for i in sorted({*p, *q}) if p.get(i) != q.get(i)]
        p, q = (list(t.get("regions", [])) for t in (x, y))
        for region in list(p):
            if region in q:
                p.remove(region)
                q.remove(region)
        out += [{**who, "what": "region", "was": r, "now": None} for r in p] + [{**who, "what": "region", "was": None, "now": r} for r in q]
    return out


# The check of a change

def only_without_microphone(old, new):
    """Whether the new file is the old one with Input Monitoring off in all strips, and nothing else."""
    a, b = Reading(old), Reading(new)
    for i in a.desk.values():
        kind, head, body = a.all[i]
        a.all[i] = kind, head, body[:84] + bytes([body[84] & 0xF7]) + body[85:]
    return a.all == b.all and old[:24] == new[:24]


class Kind(namedtuple("Kind", "stays says brings", defaults=(lambda old, change: (),))):
    """What the check has to know about a kind of change. `old` is the Reading of the old file, and `change` says what was asked for, with `was` and `now`.

    stays(old, change)   {place among the pieces: function}, for the pieces it may touch. The function gets the body and returns what of it has to stay as it was,
                         or makes of the old one what the new one has to be.
    says(song, change)   makes the old song() say what the new one has to say.
    brings(old, change)  the pieces it may add, each as (kind, group, number). There may have been none like them before."""


def playing(song, change):
    """All tracks that play the same channel as the one that was changed. They show the same strip."""
    channel = song["tracks"][change["track"] - 1]["channel"]
    return [t for t in song["tracks"] if t["channel"] == channel]


def shown(what):
    def says(song, change):
        for track in playing(song, change):
            track[what] = change["now"]
    return says


def in_strip(what, *places):
    """A change of a few bytes in the strip."""
    def rest(body): return bytes(0 if i in places else b for i, b in enumerate(body))
    return Kind(lambda old, change: {old.strip_of(old.tracks[change["track"] - 1]): rest}, shown(what))


def heard(song, change):
    for track in playing(song, change):
        track.pop("monitoring", None)
        track.update({"monitoring": True} if change["now"] else {})


def all_but_the_name(body):
    """Without the bit, too, that says whether somebody has given it."""
    return body[:45] + bytes([body[45] | 1]) + body[46:158] + body[behind(body, 158):]


def span(change):
    """From where to where a line is drawn anew, in ticks from bar 1."""
    return -inf if change["to"]["from"] is None else change["to"]["from"], inf if change["to"]["to"] is None else change["to"]["to"]


def beside_the_line(old, change):
    """All other points stay. What a point has at 1 to 3, 14 and 15 nobody has read yet, and it isn't looked at in the new ones."""
    channel, (first, last) = old.tracks[change["track"] - 1], span(change)
    knob = next(knob for (_, knob), of in MOVES.items() if of == change["to"]["of"])
    which = next(number(r, 32) for r in old.rows(8) if len(r) == 80 and number(r, 16) == channel)

    def points(body):
        rows = old.grouped(body)
        return b"".join(r for r in rows if r[0] != 0x50 or number(r, 12, 2) != knob or not first <= number(r, 4) - old.zero <= last) + body[sum(map(len, rows)):]

    def flags(body):
        return b"".join(r[:15] + bytes([r[15] | 1]) + r[16:] if change["to"]["points"] and number(r, 16) == channel else r for r in old.grouped(body)) + body[-16:]

    def its_number(body):  # stands there once something was in the list
        at = behind(body, 16) + 172
        return body[:at] + bytes(4) + body[at + 4:] if number(body, at) == which else body

    return {old.place("EvSq", which): points, old.place("EvSq", 8): flags, old.place("MSeq", which): its_number}


def new_line(song, change):
    """Point by point as it was asked for, and not as song_file.py says that it is."""
    (first, last), of = span(change), change["to"]["of"]
    knob = next(knob for (_, knob), called in MOVES.items() if called == of)
    for track in playing(song, change):
        had = next((one["points"] for one in track["lines"] if one["of"] == of), [])
        points = sorted([p for p in had if not first <= p[0] <= last] + [[at, round(value * 2 ** 24) / 2 ** 24] for at, value in change["to"]["points"]], key=lambda p: p[0])
        track["lines"] = [one for one in track["lines"] if one["of"] != of] + ([{"of": of, "knob": knob, "points": points}] if points else [])


def where_it_lies(old, change):
    """The arrangement and the head of the region's own list become, byte by byte, what they have to be now."""
    to, row = change["to"], change["track"]
    was = next((r for r in old.rows(4) if r[0] in (0x20, 0x24) and number(r, 20, 3) == row and number(r, 4) - old.begins == to["from"]), None)
    if was is None:
        raise Unread("A region can be changed only once at a time")
    row, at, its = to.get("track", row), to.get("at", to["from"]), number(was, 32)
    channel = old.tracks[row - 1].to_bytes(4, "little")
    now = was[:4] + (old.begins + at).to_bytes(4, "little") + was[8:16] + channel + row.to_bytes(3, "little") + was[23:]

    def arrangement(body):
        rows = old.grouped(body)
        if was not in rows:
            return body
        end = body[sum(map(len, rows)):]
        rows[rows.index(was)] = now
        return b"".join(sorted(rows, key=lambda r: number(r, 4))) + end

    def head(body):
        if body != old.names[23, its]:
            return body
        fields = {224: at.to_bytes(4, "little", signed=True)} if old.version == 2514 else {}
        if was[0] == 0x20:
            fields.update({60: to.get("ticks", old.length(its)).to_bytes(4, "little"), 204: channel, 212: (-row).to_bytes(2, "little", signed=True)})
        new, end = bytearray(body), behind(body, 16)
        for place, value in fields.items():
            new[end + place:end + place + len(value)] = value
        return bytes(new)

    return {old.place("EvSq", 4): arrangement, **({old.place("MSeq", its): head} if (23, its) in old.names else {})}


def new_place(song, change):
    to, mine = change["to"], song["tracks"][change["track"] - 1]["regions"]
    one = next(r for r in mine if r["at"] == to["from"])
    mine.remove(one)
    song["tracks"][to.get("track", change["track"]) - 1]["regions"].append({**one, "at": to.get("at", to["from"]), **({"ticks": to["ticks"]} if "ticks" in to else {})})


KINDS = {
    "region": Kind(where_it_lies, new_place),
    "line": Kind(beside_the_line, new_line),
    "fader": in_strip("faderDb", 85, 116, 117, 118, 119),
    "pan": in_strip("pan", 89),
    "mute": in_strip("muted", 90),
    "monitor": Kind(lambda old, change: {old.strip_of(old.tracks[change["track"] - 1]): lambda body: body[:84] + bytes([body[84] & 0xF7]) + body[85:]}, heard),
    "name": Kind(lambda old, change: {old.channels[old.tracks[change["track"] - 1]]: all_but_the_name}, shown("name")),
}


def why_not(old, new, changes):
    """None if the new file holds these changes and nothing else, or else why it doesn't."""
    a, b = Reading(old), Reading(new)
    stays, fresh = defaultdict(list), set()
    for c in changes:
        for place, rest in KINDS[c["set"]].stays(a, c).items():
            if rest not in stays[place]:
                stays[place].append(rest)
        fresh.update(KINDS[c["set"]].brings(a, c))
    def of(piece): return piece[0], piece[1][2], number(piece[1], 6)
    kept = [piece for piece in b.all if of(piece) not in fresh]
    if len(kept) != len(a.all) or fresh != {of(piece) for piece in b.all} - {of(piece) for piece in a.all} or old[:16] + old[20:24] != new[:16] + new[20:24]:
        return "parts of the file came or went"
    for i, (x, y) in enumerate(zip(a.all, kept)):
        p, q = x[2], y[2]
        for rest in stays.get(i, ()) if p != q else ():
            p, q = rest(p), rest(q)
        if x[:2] != y[:2] or p != q:
            return f"a part of the file differs that nobody wanted to change ({x[0]})"
    one, other = b.serials()
    if fresh and (one != other or len(set(one)) != len(one)):
        return "a new list has no number of its own"
    # What the reader makes of both. The last change of the same thing counts.
    before, after = a.song(), b.song()
    for c in changes:
        KINDS[c["set"]].says(before, c)
    left = compare(before, after)
    return f"the song reads otherwise than it should: {left[0]['what']} of {left[0]['called']!r}" if left else None
