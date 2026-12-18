"""Closes the window of a plug-in that Logic opens by itself. helper.py uses this.

Once an instrument is chosen in a slot, Logic opens its window [measured in 13.0.1]. It does so while the person has "Open plug-in
window on insertion" on, among Logic Pro > Settings > View [manual], and their settings are theirs. The window lies in front of
whatever they are doing, so it goes again at once: only that one, only if it is new, and with one press.

A thread of its own looks for it, because a large instrument can take longer than the order that chose it. It asks the window
server for new windows, and Logic only once there is one and it has stood for a moment: a Logic that was asked while a window
was opening has crashed once. All the times are [guesses].
"""
import threading, time, traceback
from windows import CHOSE, MENU, TEXT_FIELDS, Unread, Windows, has_keyboard

# For so many seconds after these orders such a window can still come, and for so long it has to stand before Logic is asked.
# For an instrument it is measured. An effect, a new track and a song that was saved with such a window open are a [guess].
# A song can load for 90 s before its windows come [measured once].
OPENS = {"insert": (30, 0.3), "add": (30, 0.3), "Track > New Software Instrument Track": (30, 0.3), "open": (180, 1)}
ITSELF = ("knobs", "load")  # these open the window themselves, and close it again
LATE = 5  # what hasn't shown by then that it is a plug-in's window is something else
GOES = 2  # a window that was told to close is gone by then
OFTEN = 0.1


class Came:
    """A window that wasn't there before the order."""
    def __init__(self, at, theirs):
        self.at, self.theirs, self.told = at, theirs, None  # when it came, whether a person opened it, and when it was told to close


class Uninvited:
    """`mac` belongs to this alone, because two threads can't share one. `leaving` tells whether the client is gone. `quiet`: as in front.py."""
    def __init__(self, mac, leaving=lambda: False, sleep=time.sleep, now=time.monotonic, quiet=0):
        self.mac, self.leaving, self.sleep, self.now, self.quiet = mac, leaving, sleep, now, quiet
        self.windows = Windows(mac, leaving, sleep, now)
        self.lock, self.awake = threading.RLock(), threading.Event()
        self.pid, self.until, self.calm = None, 0.0, 0.0
        self.known, self.came = set(), {}  # the windows from before the order, and the new ones by their number
        self.last, self.since = set(), 0.0  # which there were at the last look, and since when these
        self.closed, self.theirs = [], 0  # for back(): how long each of ours was there, and how many were left to a person

    def waiting(self):
        return self.now() < self.until

    def before(self, name):
        """`name` is what is about to be pressed, or the order."""
        with self.lock, self.mac.asking():
            if name in ITSELF:
                self.until = 0.0
                self.came.clear()
            if name not in OPENS:
                return
            seconds, self.calm = OPENS[name]
            if not self.waiting():
                try:
                    self.pid = self.windows.logic()
                except Unread:  # then the order can't be done either, and says so
                    return
                self.known, self.came = set(self.mac.layers(self.pid)), {}
                self.last, self.since = set(self.known), self.now()
            self.until = max(self.until, self.now() + seconds)
            self.awake.set()

    def after(self, name):
        """The time counts from the end of the order: finding the item in a long menu takes a while, too."""
        with self.lock:
            if name in OPENS and self.waiting():
                self.until = max(self.until, self.now() + OPENS[name][0])

    def look(self):
        """Closes one new plug-in's window, if there is one."""
        with self.lock, self.mac.asking():
            if not self.waiting():
                return
            now, layers = self.now(), self.mac.layers(self.pid)
            if MENU in layers.values():  # something is being chosen
                self.since = now
                return
            there = set(layers)
            for number in there - self.known - set(self.came):
                self.came[number] = Came(now, self.mac.since_a_touch() < CHOSE and self.mac.active() == self.pid)
            for number in set(self.came) - there:
                one = self.came.pop(number)
                if one.told is not None:
                    self.closed.append(now - one.at)
            if there != self.last:
                self.last, self.since = there, now
            elif now - self.since >= self.calm and any(one.told is None for one in self.came.values()):
                self.since = now  # so that Logic isn't asked at every look
                self.close_one(now)

    def close_one(self, now):
        get = self.mac.get
        try:
            app = self.mac.app(self.pid)
            if has_keyboard(self.mac, app)[1] in TEXT_FIELDS:  # to ask on could take the keyboard away from them
                return
            windows = get(app, "AXWindows") or []
            # Without the song's own window this could be the last one, and with that Logic closes the song [measured].
            song = any(get(window, "AXSubrole") == "AXStandardWindow" and get(window, "AXModal") is False for window in windows)
            for window in windows:
                number = self.mac.window_number(window)
                one = self.came.get(number)
                if not one or one.told is not None or not self.windows.is_plug_in(window):
                    continue
                if one.theirs:
                    self.theirs += 1
                    self.leave(number)
                elif self.quiet and (self.mac.since_a_touch() < self.quiet or self.mac.active() == self.pid):  # then it stays that long
                    self.until = max(self.until, now + LATE)
                    return
                elif song and (button := get(window, "AXCloseButton")):
                    one.told = now
                    self.mac.press(button)  # an error says nothing: what counts is whether the window goes
                    return
        except Unread:  # the next look may tell
            return
        for number in [number for number, one in self.came.items() if one.told is None and now - one.at > LATE]:
            self.leave(number)

    def leave(self, number):
        self.known.add(number)
        self.came.pop(number)

    def watch(self):
        """For a thread of its own. It sleeps while nobody asks for anything."""
        while not self.leaving():
            self.awake.wait()
            try:
                self.look()
            except Exception:  # a mistake of ours must not end the watch
                traceback.print_exc()
            with self.lock:
                if not self.waiting():
                    self.awake.clear()
            self.sleep(OFTEN)

    def back(self):
        """Once a tool is done: what there is to say about it, or None."""
        for _ in range(25):
            self.look()
            if not self.waiting() or not self.came:
                break
            self.sleep(OFTEN)
        with self.lock:
            stay = [number for number, one in self.came.items() if one.told is not None and self.now() - one.told >= GOES]
            for number in stay:
                self.leave(number)
            closed, theirs = self.closed, self.theirs
            self.closed, self.theirs = [], 0
        said = []
        if len(closed) == 1:
            said.append(f"Logic opened a plug-in's window by itself, and it was closed again after {closed[0]:.1f} s.")
        elif closed:
            said.append(f"Logic opened {len(closed)} plug-in windows by itself, and each was closed again, after {max(closed):.1f} s at most.")
        if stay:
            said.append("Logic opened a plug-in's window by itself. It was told to close once and is still open, so the person may have to close it.")
        if theirs:
            said.append("A plug-in's window came up in Logic just as someone clicked there, so it was left open.")
        return " ".join(said) or None
