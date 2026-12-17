"""A song made up from nothing, built like Logic's own files as far as src/mac/song_file.py and song_reader.py look at them.
Nothing in it comes from a song of anybody's."""
import json, plistlib, struct, sys
from collections import namedtuple
from pathlib import Path

OLDER, LOGIC_13 = 2502, 2514
VERSION = {
    OLDER: {"AuCO": 4, "AuCU": 2, "AuFl": 1, "AuRg": 1, "Envi": 6, "EvSq": 1, "MSeq": 3, "Song": 3, "Trak": 4},
    LOGIC_13: {"AuCO": 7, "AuCU": 5, "AuFl": 4, "AuRg": 3, "Envi": 12, "EvSq": 1, "MSeq": 5, "Song": 8, "Trak": 6},
}
BAR, BAR_1, START, LAST, MIXER = 3840, 38400, 34560, 0x3FFFFFFF, 0x24
AUDIO, INSTRUMENT, OUTPUT = 0x40, 0x43, 0x4C
Made = namedtuple("Made", "name kind fader pan muted effects sends points regions monitoring wide inside quantised", defaults=(90, 0, False, (), (), (), (), False, 2, 0, False))
# Two instruments, a recording and the main output. wide: 1 for mono, for the track and its recordings.
# inside: so many ticks of their content lie before its regions of notes. quantised: Logic would put their notes on its grid. Regions: (bar, notes) or (bar, first sample, samples). A note: tick, key, velocity, length.
# What has three numbers is a controller: tick, which one, value. An effect: name, role, values, and for an Audio Unit its kind, itself and its maker.
BAND = (
    Made("Keys", INSTRUMENT, 85.456, -10, effects=(("Synth", 8, (1.0, 0.5)), ("Echo", 0, (0.25,))), sends=((2, 60.5),), regions=((1, ((0, 60, 100, 480), (960, 64, 90, 480))), (3, ((0, 67, 80, 960),)))),
    Made("Bass", INSTRUMENT, 70, 0, True, effects=(("Synth", 8, (0.0, 0.0)),), points=((0, 90), (BAR, 45.25)), regions=((2, ((0, 36, 110, 1920),)),)),
    Made("Voice", AUDIO, 90, 12, effects=(("Echo", 0, (0.75,)),), regions=((4, 48000, 96000),)),
    Made("Main", OUTPUT),
)


def put(size, *fields):
    body = bytearray(size)
    for at, form, value in fields:
        struct.pack_into("<" + form, body, at, value)
    return body


def name(text):
    raw = text.encode("utf-8")
    return struct.pack("<H", len(raw)) + raw + b"\0" * (len(raw) & 1)


def event(at, key, value, length=None):
    if length is None:
        return struct.pack("<BxxxIHBBBBBB", 0xB0, BAR_1 + at, 0, 0, value, key, 0, 0, 1)
    further = struct.pack("<IIII", 0, 0x88000000, 0, 0) if key == 67 else b""  # as many notes have it
    return struct.pack("<BxxxIHBBBBBBIIII", 0x90, BAR_1 + at, 0, 0x92, value, key, 0, 0, 1, 0x40, 0x89000000, 0, length) + further


def paper(version=OLDER, band=BAND, starts=0, times=((0, 4, 4),), lets=None):
    """The bytes of its ProjectData. `starts`: so many ticks before bar 1. `times`: tick from bar 1, beats and unit of each time signature.
    `lets`: how many of its tracks Logic gets told to read, if not all."""
    new, pieces, serials = version == LOGIC_13, [], iter(range(7, 10_000, 3))
    def add(kind, body, group=0, number=0, second=0, third=0, more=0):
        head = put(24, (0, "H", VERSION[version][kind]), (2, "B", group), (6, "I", number), (10, "I", second), (14, "I", third))
        body = bytes(body) + bytes(range(1, more + 1)) * new
        pieces.append(kind.encode()[::-1] + bytes(head) + struct.pack("<Q", len(body)) + body)
    def a_list(number, title, events, length=0, channel=0, row=0, at=0, inside=0, quantised=False, group=23, rows=(), reads=None):
        serial, reads = next(serials), len(rows) if reads is None else reads
        first = 0x10400 if new else 0x10000 + 814 + 60 * reads
        add("MSeq", put(16, (0, "I", first), (8, "I", serial)) + name(title) + put(278, (2, "H", 0x8A3D * quantised), (4, "I", inside + 0x4AF3 * quantised), (10, "I", 60 * reads), (60, "I", length), (172, "I", number if events else 0), (204, "I", channel), (212, "h", -row), (224, "i", at * new)), group, number, more=1)
        add("Trak", b"", group, number)
        for i, row in enumerate(rows):
            add("Trak", row, group, number, third=i, more=2)
        add("EvSq", b"".join(events) + struct.pack("<IIII", 0xF1, LAST, 0, 0), group, number, serial)
    long = 32 * BAR
    add("Song", put(1100, (384, "I", BAR_1 + long - starts)))
    arrangement, folder, lists = [], [], []
    for i, one in enumerate(band):
        channel, strip, moves = 4 * (i + 1), i + 3, 0x100 + 4 * i
        add("Envi", put(158, (0, "I", 0x520 if new else 0x6A0)) + name(one.name) + put(240, (0, "H", strip + 1)), 20, channel, more=17)
        add("AuCO", put(216, (4, "B", one.kind), (60, "16s", f" Strip {i + 1}".encode()), (84, "B", 0x85 | 8 * one.monitoring), (85, "B", int(one.fader)), (89, "B", one.pan + 64), (90, "B", one.muted), (123, "B", one.wide), (116, "I", round(one.fader * 2 ** 24))), 14, MIXER, strip, more=49)
        for slot, (bus, level) in enumerate(one.sends):
            add("AuCU", put(44, (20, "I", bus), (24, "I", round(level * 2 ** 24))), 14, MIXER, strip, slot, more=32)
        for k, (title, role, values, *unit) in enumerate(one.effects):
            chunk = struct.pack("<III8sI", 24 + 4 * len(values), 1, len(values), b"GAMETSPP", 7) + struct.pack(f"<{len(values)}f", *values)
            head = put(172, (0, "I", 0x1A8 if new else 0x100), (6, "H", k), (120, "12s", title.encode()), (132, "12s", b"".join(unit[i].encode()[::-1] for i in (2, 0, 1)) if unit else b"GAME"), (151, "B", role), (152, "I", len(chunk)))
            add("AuCU", head + chunk, 14, MIXER, strip, k + 2, more=16)
        folder.append(put(80, (0, "B", 0x20), (15, "B", bool(one.points)), (16, "I", channel), (20, "H", i + 1), (23, "B", 0x89), (32, "I", moves), (39, "B", 0x88), (55, "B", 0x88), (71, "B", 0x88)))
        lists.append((moves, "*Automation", [struct.pack("<BxxxIIHxB", 0x50, BAR_1 + starts + at, round(value * 2 ** 24), 7, 0) for at, value in one.points], 0, channel, i + 1))
        if any(len(region) == 3 for region in one.regions):
            add("AuFl", put(10, (8, "H", 6)) + "a take".encode("utf-16-le") + put(578, (400, "B", one.wide)), 11, 4 * i)
        for n, region in enumerate(one.regions):
            place = START + (region[0] - 1) * BAR + starts
            row = [(4, "I", place), (16, "I", channel), (20, "H", i + 1), (23, "B", 0x89), (28, "I", LAST), (39, "B", 0x88), (55, "B", 0x8A), (71, "B", 0x88)]
            if len(region) == 3:
                add("AuRg", put(74, (6, "I", region[1]), (22, "I", region[2])) + name("a take") + put(100), 11, 4 * i, n, more=7)
                arrangement.append(put(80, (0, "B", 0x24), (32, "I", 0xFFFFFFFF), (40, "I", n), (44, "I", 4 * i), *row))
            else:
                its = 0x200 + 0x40 * i + 4 * n
                lists.append((its, f"part {n + 1}", [event(*one) for one in region[1]], BAR, channel, i + 1, (region[0] - 1) * BAR, one.inside, one.quantised))
                arrangement.append(put(80, (0, "B", 0x20), (8, "I", its), (32, "I", its), *row))
    rows = [put(56, (8, "I", 4 * (i + 1))) for i in range(len(band))]
    a_list(0, "", [bytes(put(48, (0, "I", 0x30), (4, "I", BAR_1 + at), (11, "B", unit.bit_length() - 1), (12, "B", beats))) for at, beats, unit in times], group=1)
    a_list(0, "", [bytes(put(32, (0, "I", 0x60), (4, "I", BAR_1), (16, "I", 1_200_000)))], group=3)
    a_list(4, "", sorted(arrangement, key=lambda r: r[4:8][::-1]), long, rows=rows, reads=lets)
    a_list(8, "Track Automation Root Folder", folder, rows=rows)
    for one in sorted(lists):
        a_list(*one)
    rest = b"".join(pieces)
    return bytes(put(24, (0, "I", 0xABC04723), (4, "H", version), (16, "I", len(rest)))) + rest


def lay(folder, title="Made up", version=OLDER, band=BAND, says=None, **more):
    """Puts such a song into the folder, and returns where it is."""
    song = folder / f"{title}.logicx"
    inside = song / "Alternatives/000"
    inside.mkdir(parents=True)
    (song / "Resources").mkdir()
    (song / "Resources/ProjectInformation.plist").write_bytes(plistlib.dumps({"VariantNames": {"0": title}}))
    (inside / "ProjectData").write_bytes(paper(version, band, **more))
    (inside / "MetaData.plist").write_bytes(plistlib.dumps({"NumberOfTracks": len(band) - 1 if says is None else says, "AudioFiles": []}))
    return song


if __name__ == "__main__":  # for tests that aren't in Python: paper_song.py FOLDER, and then a dictionary for lay()
    more = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    if "faders" in more:
        more["band"] = [one._replace(fader=fader) for one, fader in zip(BAND, more.pop("faders"))]
    if "names" in more:
        more["band"] = [one._replace(name=called) for one, called in zip(more.get("band", BAND), more.pop("names"))]
    if "monitoring" in more:  # the numbers of the tracks that have it on
        on = more.pop("monitoring")
        more["band"] = [one._replace(monitoring=i in on) for i, one in enumerate(more.get("band", BAND), 1)]
    for field in ("inside", "quantised"):  # of the first track
        if field in more:
            first, *rest = more.get("band", BAND)
            more["band"] = [first._replace(**{field: more.pop(field)}), *rest]
    if "unit" in more:  # an Audio Unit on the first track
        first, *rest = more.get("band", BAND)
        more["band"] = [first._replace(effects=(*first.effects, ("Far Away", 0, (0.5,), *more.pop("unit")))), *rest]
    print(lay(Path(sys.argv[1]), **more))
