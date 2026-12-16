#!/usr/bin/env python3
"""Ask a real Logic Pro how a part and a bounce can be made without typing, clicking or losing anything.

    python3 tools/check_parts.py part       a new track in our own song, what the track headers say, our MIDI file pasted
                                            onto the new track, and twelve notes played live onto another new one
    python3 tools/check_parts.py bounce     opens the bounce window of our own song and prints what is in it; you press on
                                            to the next window, it prints that too, and you cancel
    python3 tools/check_parts.py clipboard  only asks macOS whether this terminal may use the clipboard without a question;
                                            nothing on it is looked at
    python3 tools/check_parts.py self-test  the parts that need no Mac

Uses check_logic.py, and works like its `make`: only while no other project is open, only in a song it opened itself,
looking before every press. New here is that it chooses menu items, through Accessibility: Track > New Software
Instrument Track, Edit > Paste, File > Bounce > Project or Section. It types nothing, clicks nothing on the screen,
answers no dialog and saves nothing. If a dialog opens it prints what the dialog says and leaves it to you.
With --song it closes its song at the end, as `make` does.

Your clipboard
    `part` needs it for a second or two. It is read first and put back afterwards, every entry in every format, and
    compared. If anything in it can't be put back, or macOS would have to ask you, or a password manager marked it as
    secret, it is left alone and the paste is skipped. What is in it is never printed or written down. Ctrl-C and
    closing the window wait until it is back. Only a hard kill or a crash in those seconds would lose it.

The report of `bounce` has the name of the folder that the save window offers. Lists of files are not looked into.
"""
import argparse, ctypes, signal, sys, time
from contextlib import contextmanager
from ctypes import byref, c_bool, c_char_p, c_long, c_uint32, c_uint64, c_void_p
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import check_logic as check
from check_logic import Unread, say

NEW_TRACK = ("Track", "New Software Instrument Track")
PASTE = ("Edit", "Paste")
BOUNCE = ("File", "Bounce", "Project or Section…")
REC, SELECT, STOP, PLAY, RECORD, REPLACE, CLICK, SCRUB = 0x00, 0x18, 0x5D, 0x5E, 0x5F, 0x58, 0x59, 0x65
# C E G C E G C E, so that a missing note shows. Soft.
TUNE = (60, 64, 67, 72, 76, 79, 84, 88)
# Played live, a pitch for each note, so that each can be found again in the saved song. In turns: on time; 40 ms late, but
# stamped with the moment it was meant for; on time, but without a stamp.
LIVE = (48, 52, 55, 60, 64, 67, 72, 76, 79, 84, 88, 91)
KINDS = ("on time", "late, stamped", "no stamp")
LATE = 0.04
TRACKS = ["Twin", "Bässe & Größe", "Twin"]  # few, so that the new track is among the eight strips we see
HIDDEN = ("AXRow", "AXCell", "AXOutline", "AXTable", "AXBrowser", "AXList")  # in a file panel these hold the person's files


class Lenient:
    """Reads as Mac does, but what can't be read is counted and taken as nothing: a window changes while one walks through it."""
    def __init__(self, mac):
        self.mac, self.unread = mac, 0

    def get(self, element, attribute):
        try:
            return self.mac.get(element, attribute)
        except Unread:
            self.unread += 1


class LeftAlone(Unread):
    """The clipboard was not touched, and this is why."""


@contextmanager
def signals_wait():
    """Ctrl-C and the closing signals take effect only afterwards. Blocking them would not do: MIDI has its own thread."""
    late, kinds = [], [getattr(signal, name) for name in ("SIGINT", "SIGTERM", "SIGHUP") if hasattr(signal, name)]
    before = {kind: signal.signal(kind, lambda got, _: late.append(got)) for kind in kinds}
    try:
        yield
    finally:
        for kind, handler in before.items():
            signal.signal(kind, handler)
    if late:
        signal.raise_signal(late[0])


class Clipboard:
    """The Mac's clipboard, which can be borrowed only if it can be given back whole."""
    def __init__(self, mac, board="generalPasteboard"):
        self.mac, self.objc = mac, ctypes.CDLL("/usr/lib/libobjc.dylib")
        ctypes.CDLL("/System/Library/Frameworks/AppKit.framework/AppKit")
        self.objc.objc_getClass.restype = self.objc.sel_registerName.restype = c_void_p
        for name, result, *arguments in (("CFDataGetLength", c_long, c_void_p), ("CFDataGetBytePtr", c_void_p, c_void_p),
                                         ("CFDataCreate", c_void_p, c_void_p, c_char_p, c_long)):
            function = getattr(mac.cf, name)
            function.restype, function.argtypes = result, arguments
        self.board = self.call("NSPasteboard", board)

    def call(self, target, selector, *arguments, result=c_void_p):
        """[target selector: arguments], where target is an object or the name of a class."""
        send = ctypes.CFUNCTYPE(result, c_void_p, c_void_p, *[c_void_p] * len(arguments))(ctypes.cast(self.objc.objc_msgSend, c_void_p).value)
        return send(self.objc.objc_getClass(target.encode()) if isinstance(target, str) else target,
                    self.objc.sel_registerName(selector.encode()), *arguments)

    def rule(self):
        """What macOS says about reading it from here: 0 its default, 1 ask, 2 always, 3 never. None: no such rule yet."""
        name = self.objc.sel_registerName(b"accessBehavior")
        if self.call(self.board, "respondsToSelector:", name, result=c_bool):
            return self.call(self.board, "accessBehavior", result=c_long)

    def why_not(self):
        """Why the clipboard must be left alone, or None. Only the names of formats are looked at."""
        if self.rule() not in (None, 2):
            return "macOS might ask you before it lets this terminal read it"
        kinds = [kind.lower() for item in self.items() for kind in self.mac.value(self.call(item, "types")) or []]
        if any("concealed" in kind or "transient" in kind for kind in kinds):
            return "it holds something marked as secret"
        return "it holds a file that another program has only promised" if any("promise" in kind for kind in kinds) else None

    def items(self):
        return self.mac.value(self.call(self.board, "pasteboardItems")) or []

    def read(self):
        """Everything in it: for each entry, each format with its bytes."""
        found, data_of = [], self.mac.cf
        for item in self.items():
            found.append({})
            for kind in self.mac.value(self.call(item, "types")) or []:
                data = self.call(item, "dataForType:", self.mac.text(kind))
                if data is None:
                    raise Unread("one format on the clipboard gives no data")
                size = data_of.CFDataGetLength(data)
                found[-1][kind] = ctypes.string_at(data_of.CFDataGetBytePtr(data), size) if size else b""
        return found

    def write(self, entries, seen=None):
        """Replaces everything and is true, unless something has changed since the count was `seen`: then it touches nothing."""
        objects = self.call("NSMutableArray", "array")
        for kinds in entries:
            item = self.call(self.call("NSPasteboardItem", "alloc"), "init")
            for kind, data in kinds.items():
                self.call(item, "setData:forType:", self.mac.cf.CFDataCreate(None, data, len(data)), self.mac.text(kind), result=c_bool)
            self.call(objects, "addObject:", item, result=None)
        if seen is not None and self.changes() != seen:
            return False
        self.count = self.call(self.board, "clearContents", result=c_long)  # writing doesn't raise it further
        if entries:
            self.call(self.board, "writeObjects:", objects, result=c_bool)
        return True

    def changes(self):
        return self.call(self.board, "changeCount", result=c_long)

    def whole(self):
        """Everything in it, once a private clipboard has taken all of it and given it back the same."""
        try:
            entries = self.read()
            rehearsal = Clipboard(self.mac, "pasteboardWithUniqueName")
            rehearsal.write(entries)
            same = rehearsal.read() == entries == self.read()
            rehearsal.call(rehearsal.board, "releaseGlobally", result=None)
        except Unread as what:
            raise LeftAlone(str(what))
        if not same:
            raise LeftAlone("it could not be put back whole")
        return entries

    @contextmanager
    def lent(self, entries):
        """Holds `entries` meanwhile. Afterwards what was there is back, unless the person has copied something new."""
        self.count = self.changes()
        before = self.whole()
        with signals_wait():
            try:
                if not self.write(entries, self.count):
                    raise LeftAlone("someone copied something at that moment")
                yield
            finally:
                if not self.write(before, self.count):
                    say("SEEN", "someone copied something meanwhile, so the clipboard was left as it is")
                else:
                    say("YES" if self.read() == before else "NO", "your clipboard is back as it was")


def tree(mac, element, depth=0, left=None, hidden=HIDDEN):
    """(depth, element, role) for everything inside, at most 6000. What is in `hidden` is named but not entered."""
    left = left if left is not None else [6000]
    left[0] -= 1
    if left[0] < 0 or depth > 25:
        return
    role = mac.get(element, "AXRole")
    yield depth, element, role
    if role not in hidden:
        for child in check.children(mac, element):
            yield from tree(mac, child, depth + 1, left, hidden)


def dialogs(trial):
    """The windows and sheets that are dialogs, printed: what they say and which buttons they have. True if there are any."""
    mac, found = trial.mac, []
    for window in mac.get(trial.app, "AXWindows") or []:
        if mac.get(window, "AXModal") or mac.get(window, "AXSubrole") in ("AXDialog", "AXSystemDialog"):
            found.append(window)
        found += [child for child in check.children(mac, window) if mac.get(child, "AXRole") == "AXSheet"]
    for dialog in found:
        say("SEEN", "dialog", f"{mac.get(dialog, 'AXSubrole')}, title {mac.get(dialog, 'AXTitle')!r}")
        for depth, element, role in tree(mac, dialog):
            if role in ("AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXStaticText", "AXTextField", "AXGroup", *HIDDEN):
                words = [mac.get(element, a) for a in ("AXTitle", "AXDescription", "AXIdentifier")]
                if role in ("AXStaticText", "AXPopUpButton", "AXCheckBox", "AXRadioButton"):
                    words.append(mac.get(element, "AXValue"))
                if role == "AXTextField" and (value := mac.get(element, "AXValue")):
                    words.append("OURS" if isinstance(value, str) and trial.token in value else "(some text)")
                state = "" if mac.get(element, "AXEnabled") is not False else ", greyed out"
                shown = " / ".join(repr(w) for w in words if isinstance(w, (str, bool, float)) and w != "")
                print("     " + "  " * depth + role + state + " " + shown)
    return bool(found)


def seen_by_name(trial, name):
    """(everything in Logic's windows that carries this name, how much could not be read). Lists are searched too."""
    trial.stop_unless_ours()
    look, found = Lenient(trial.mac), []
    for window in trial.mac.get(trial.app, "AXWindows") or []:
        for _, element, role in tree(look, window, hidden=()):
            texts = [look.get(element, a) for a in ("AXTitle", "AXDescription", "AXValue")]
            if any(isinstance(text, str) and name in text for text in texts):
                found.append(f"{role}: " + " / ".join(text for text in texts if isinstance(text, str) and text))
    return found, look.unread


def headers(trial, names):
    """What the track headers of our own song say, in Logic's own form, and how long it takes to read them."""
    trial.stop_unless_ours()
    look, start = Lenient(trial.mac), time.time()
    rails = []
    for window in trial.mac.get(trial.app, "AXWindows") or []:
        within = None  # the depth of the last such place: what is inside it is not another one
        for depth, element, _ in tree(look, window, hidden=()):
            if within is not None and depth > within:
                continue
            within = None
            if "header" in str(look.get(element, "AXDescription")).lower() and check.children(look, element):
                rails.append(element)
                within = depth
    say("SEEN" if rails else "?", "places that Logic describes as headers",
        f"{[(look.get(rail, 'AXRole'), look.get(rail, 'AXDescription')) for rail in rails]}, found in {(time.time() - start) * 1000:.0f} ms")
    if not rails:  # then at least where the names are
        for name in dict.fromkeys(names):
            say("SEEN", f"places that carry the name {name!r}", seen_by_name(trial, name)[0][:10])
        return
    every = []
    for rail in rails:
        for number, row in enumerate(check.children(look, rail)[:12], 1):
            if check.typing_role(trial.mac, trial.app)[1]:  # before every header, as our server will do it
                trial.stop("someone may be typing")
            start, lines, inside = time.time(), [], []
            for depth, element, role in tree(look, row, hidden=()):
                said = {what: look.get(element, "AX" + what)
                        for what in ("Subrole", "Title", "Description", "Value", "Identifier", "Selected", "Enabled")}
                inside.append(element)
                # bool, text and number; anything else is only a reference
                lines.append("     " + "  " * depth + f"{role} " + ", ".join(
                    f"{what} {value!r}" for what, value in said.items() if isinstance(value, (bool, str, float)) and value != ""))
            read = time.time()
            helps = [text for text in (look.get(element, "AXHelp") for element in inside) if text]
            say("SEEN", f"header {number}", f"read in {(read - start) * 1000:.0f} ms, its help texts in {(time.time() - read) * 1000:.0f} ms more")
            print("\n".join(lines) + f"\n     help texts: {helps}")
            every.append("\n".join(lines))
    for name in dict.fromkeys(names):
        count = sum(name in text for text in every)
        say("YES" if count == names.count(name) else "?", f"the full name {name!r} is in {names.count(name)} of the headers", count)
    if look.unread:
        say("?", "the headers were read completely", f"{look.unread} things could not be read")


def strips(trial, base):
    return [i for i in range(8) if trial.light(base + i)]


def labels(trial):
    return [trial.row()[i * 7:][:6].strip() for i in range(8)]


def armed_strips(trial):
    """The strips whose REC light was on at any time in 1.5 s: an armed track's light may blink, dark for 0.7 s."""
    seen, start = set(), time.time()
    while time.time() - start < 1.5:
        seen |= set(strips(trial, REC))
        time.sleep(0.02)
    return seen


def new_track(trial):
    """Makes an instrument track. Goes on only if exactly one track is selected, that one is armed, and it wasn't there before."""
    trial.first_bank()
    before = labels(trial)
    trial.button(SELECT)  # the first of three, so that it shows where a new track lands
    if not trial.expect("the first track can be selected", lambda: strips(trial, SELECT) == [0]):
        trial.stop("could not select the first track")
    trial.choose(NEW_TRACK)
    if dialogs(trial):
        trial.stop("Logic asks something about the new track. It is left for you to answer")
    time.sleep(3)
    selected = strips(trial, SELECT)
    say("SEEN", "display after the new track", repr(trial.row()))
    armed = armed_strips(trial)
    say("SEEN", "selected strips, armed strips", f"{[i + 1 for i in selected]}, {[i + 1 for i in sorted(armed)]}")
    if len(selected) != 1:
        trial.stop("could not tell which track is selected")
    say("YES" if selected == [1] else "NO", "a new track lands right below the one that was selected", f"strip {selected[0] + 1}")
    label = labels(trial)[selected[0]]
    say("YES" if selected[0] in armed else "NO", "a new instrument track is selected and armed", repr(label))
    if label in before:
        trial.stop(f"the selected track shows as {label!r}, and a track that shows like that was there before")
    return selected[0]


def ready(trial, strip, others_unarmed=False):
    """Logic stands still, REPLACE is off, and our new track is the only one selected (and armed)."""
    if trial.light(PLAY) != 0 or trial.light(RECORD) != 0:
        trial.stop("could not make sure that Logic stands still")
    if trial.light(REPLACE) != 0:
        trial.stop("could not make sure that REPLACE is off")
    if strips(trial, SELECT) != [strip]:
        trial.stop("our new track is not the only one selected")
    if others_unarmed and armed_strips(trial) != {strip}:
        trial.stop("our new track is not the only one armed")


def away_from_bar_1(trial):
    """Four clicks of the wheel, so that it shows whether a paste lands at the playhead. FORWARD would run on until STOP."""
    if trial.light(SCRUB) != 0:
        return say("?", "the playhead was not moved, because SCRUB is on or unknown", repr(trial.digits(0, 10)))
    for _ in range(4):
        trial.send(b"\xb0\x3c\x01")
        time.sleep(0.5)
    before = trial.digits(0, 10)
    time.sleep(0.5)
    say("SEEN", "time display after four wheel clicks forward", repr(trial.digits(0, 10)))
    if trial.digits(0, 10) != before:
        trial.stop("the playhead is still moving")


def paste(trial, strip):
    """True, False, or None if it was not tried."""
    clipboard, name = Clipboard(trial.mac), "part-" + trial.token[-6:]
    why = clipboard.why_not()
    if why:
        say("?", "a MIDI file can be pasted onto a track: not tried, your clipboard was left alone", why)
        return None
    file = trial.line.log.with_name(name + ".mid")
    file.write_bytes(check.midi_file([name]))
    away_from_bar_1(trial)
    ready(trial, strip)  # and once more right before the paste
    try:
        with clipboard.lent([{"public.file-url": file.as_uri().encode()}]):
            trial.choose(PASTE, lambda: ready(trial, strip))
            time.sleep(2)
    except LeftAlone as why:
        say("?", "a MIDI file can be pasted onto a track: not tried, your clipboard was left alone", why)
        return None
    if dialogs(trial):
        trial.stop("Logic asks something about the paste. It is left for you to answer")
    found, unread = seen_by_name(trial, name)
    say("YES" if found else "?" if unread else "NO", "a MIDI file can be pasted onto a track",
        f"{len(found)} places show it" if found else f"not seen, but {unread} things could not be read" if unread else "")
    for place in found[:10]:
        say("SEEN", "the pasted part", place.replace(name, "OURS"))
    say("SEEN", "display after the paste", repr(trial.row()))
    say("SEEN", "Edit menu, first item", check.menu_items(trial.mac, trial.app, ("Edit",))[0][0].replace(name, "OURS"))
    return bool(found)


def play_live(trial, strip):
    """Records twelve notes a beat apart, from the beat the time display reaches, and logs what a surface hears meanwhile."""
    port, midi, mac = c_uint32(), trial.line.ports.midi, ctypes.CDLL(None)
    mac.mach_absolute_time.restype = c_uint64
    scale = (c_uint32 * 2)()
    mac.mach_timebase_info(scale)
    if midi.MIDISourceCreate(trial.line.ports.client, trial.mac.text(check.PORT + " keys"), byref(port)):
        trial.stop("macOS would not make a keyboard port")
    time.sleep(2)
    if trial.light(CLICK):
        trial.button(CLICK)
        time.sleep(0.5)
    ready(trial, strip)
    others = armed_strips(trial) - {strip}
    say("NO" if others else "YES", "the tracks before are not armed any more once a new one is made",
        f"armed besides it: {[i + 1 for i in sorted(others)]}")
    for other in others:  # every track in this song is ours
        trial.button(REC + other)
        time.sleep(0.5)
    ready(trial, strip, others_unarmed=True)

    def note(status, pitch, velocity, meant=None):
        message = bytes([status, pitch, velocity])
        ago = 0 if meant is None else time.time() - meant
        ticks = 0 if meant is None else mac.mach_absolute_time() - int(ago * 1e9 * scale[1] / scale[0])
        midi.MIDIReceived(port, check.write_packet(message, ticks))
        trial.line.note("keys", message)
        return time.time()
    trial.changed["our new track"] = "may be recording"
    try:
        trial.button(RECORD)
        if not trial.expect("RECORD lights the RECORD light", lambda: trial.light(RECORD) == 0x7F, 6):
            return say("?", "notes can be played in live: Logic never said that it records")
        beat, start = trial.digits(3, 7), time.time()
        while trial.digits(3, 7) == beat and time.time() - start < 4:
            time.sleep(0.001)
        first, seen = time.time(), trial.digits(0, 10)
        played = []
        for i, pitch in enumerate(LIVE):  # half a second a beat: a song without a tempo is believed to be at 120
            kind = KINDS[i % 3]
            for at, status, velocity in ((i * 0.5, 0x90, 40), (i * 0.5 + 0.25, 0x80, 0)):
                meant = first + at
                time.sleep(max(0, meant + LATE * (kind == "late, stamped") - time.time()))
                sent = note(status, pitch, velocity, None if kind == "no stamp" else meant)
                if status == 0x90:
                    played.append(f"{pitch} {kind} {(sent - meant) * 1000:+.1f}")
        say("SEEN", "time display at the first note", repr(seen))
        say("SEEN", "pitch, kind, and how many ms after its moment it was sent", played)
    finally:  # after Ctrl-C too, and if Logic only starts to record after we gave up
        with signals_wait():  # people press Ctrl-C twice
            for pitch in LIVE:
                note(0x80, pitch, 0)
            trial.button(STOP)
            time.sleep(1)
            if trial.expect("STOP ends the recording", lambda: trial.light(RECORD) == 0 and trial.light(PLAY) == 0):
                del trial.changed["our new track"]
    say("SEEN", "time display after the stop", repr(trial.digits(0, 10)))
    say("?", "where the notes landed, and so whether their stamp counts or their arrival: that is in the saved song")


def part(song=None):
    warning = "You hear twelve soft notes. Your clipboard is borrowed for a moment and put back."
    with check.own_song(False, warning, TRACKS, saved=check.ours(song) if song else None) as trial:
        strip = new_track(trial)
        headers(trial, TRACKS)
        paste(trial, strip)
        play_live(trial, new_track(trial))  # a track of its own, so that nothing is recorded over what was pasted
        if song:
            trial.close(trial.file)
        print("\nLeft for another run: importing through the file panel.")


def bounce():
    with check.own_song(False, "It opens the bounce window and leaves it to you.", TRACKS) as trial:
        trial.choose(BOUNCE)
        if not dialogs(trial):
            return say("NO", "the bounce window can be read")
        say("YES", "the bounce window can be read")
        print("\nPlease press the button that goes on, OK or Bounce, and then nothing in the window that follows. I wait 60 s.", flush=True)
        before, start = trial.mac.window_numbers(trial.pid), time.time()
        while trial.mac.window_numbers(trial.pid) == before and time.time() - start < 60:
            time.sleep(0.5)
        if trial.mac.window_numbers(trial.pid) == before:
            say("?", "the save window can be read: none came")
        else:
            trial.mac.wait_until_steady(trial.pid)
            say("YES" if dialogs(trial) else "?", "the save window can be read")
        print("\nNow please press Cancel. This script bounced nothing.")


def clipboard():
    rule = Clipboard(check.Mac()).rule()
    say("YES" if rule in (None, 2) else "NO", "this terminal may use the clipboard without a question from macOS",
        {None: "no such rule on this macOS", 0: "macOS decides", 1: "it asks", 2: "always", 3: "never"}.get(rule, rule))


def self_test():
    class Pretend:  # a few nested windows, as Logic might have them
        def get(self, element, attribute):
            return element.get(attribute)
    rows = {"AXRole": "AXTable", "AXChildren": [{"AXRole": "AXRow", "AXTitle": "my secret song.wav"}]}
    window = {"AXRole": "AXWindow", "AXChildren": [{"AXRole": "AXGroup", "AXChildren": [rows]}, {"AXRole": "AXButton"}]}
    assert [(depth, role) for depth, _, role in tree(Pretend(), window)] == [(0, "AXWindow"), (1, "AXGroup"), (2, "AXTable"), (1, "AXButton")]
    window["AXChildren"].append(window)  # a window that holds itself must not hang us
    assert len(list(tree(Pretend(), window))) <= 6000
    if sys.platform == "darwin":  # on a clipboard of our own, never on the person's
        board = Clipboard(check.Mac(), "pasteboardWithUniqueName")
        person = Clipboard(board.mac, "pasteboardWithUniqueName")  # somebody else, at the same clipboard
        person.call(person.board, "releaseGlobally", result=None)
        person.board = board.board
        first = [{"public.utf8-plain-text": "Grüße".encode(), "org.example.empty": b""}, {"public.png": bytes(range(256)) * 4000}]
        board.write(first)
        with board.lent([{"public.file-url": b"file:///tmp/a.mid"}]):
            assert board.read() == [{"public.file-url": b"file:///tmp/a.mid"}]
        assert board.read() == first
        with board.lent([]):
            person.write([{"public.utf8-plain-text": b"copied by the person"}])
        assert board.read() == [{"public.utf8-plain-text": b"copied by the person"}]
        try:
            with board.lent([{"public.file-url": b"file:///tmp/a.mid"}]):
                signal.raise_signal(signal.SIGINT)
                assert board.read() == [{"public.file-url": b"file:///tmp/a.mid"}], "Ctrl-C did not wait"
            raise AssertionError("Ctrl-C was lost")
        except KeyboardInterrupt:
            assert board.read() == [{"public.utf8-plain-text": b"copied by the person"}]
        whole = board.whole
        board.whole = lambda: (whole(), person.write([{"public.utf8-plain-text": b"copied at the last moment"}]))[0]
        try:
            with board.lent(first):
                raise AssertionError("took a clipboard that had just changed")
        except LeftAlone:
            assert board.read() == [{"public.utf8-plain-text": b"copied at the last moment"}]
        board.write([{"public.utf8-plain-text": b"pass", "org.nspasteboard.ConcealedType": b""}])
        assert "secret" in (board.why_not() or "")
        board.call(board.board, "releaseGlobally", result=None)
    print("parts self-test passed")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("step", choices=["part", "bounce", "clipboard", "self-test"])
    options.add_argument("--song", help="for `part` without anybody at the Mac: our own saved song, as for `make` in check_logic.py")
    asked = options.parse_args()
    chosen = asked.step
    if chosen != "self-test" and sys.platform != "darwin":
        sys.exit("This step needs a Mac.")
    for name in ("SIGTERM", "SIGHUP"):  # so that a closed terminal window still gives the clipboard back
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), lambda *_: sys.exit("Told to stop."))
    try:
        {"part": lambda: part(asked.song), "bounce": bounce, "clipboard": clipboard, "self-test": self_test}[chosen]()
    except Unread as what:
        sys.exit(f"\nStopping: could not tell. {what}.")
