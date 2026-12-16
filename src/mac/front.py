"""Keeps the program in front that a person works in, while Logic does something behind it. helper.py uses this.

Nothing of ours brings Logic to the front, but some commands do it by themselves: File > Bounce, View > Show List Editors and
Navigate > Go To > Left Locator [seen in 13.0.1; that the right one does so too is a guess]. So before each order we remember which program is in front. While the order runs, and for a while after it, a thread of its own
looks who has the window on top, and if that is Logic, the other program gets the front back at once. It asks the window server, not Logic.

What is known to bring Logic forward waits for a short gap in typing and clicking first, or else a key could land in Logic. What does it
once is known from then on, until this program ends. All the times are [guesses].

A Logic that is only starting comes to the front as well, even if macOS was told to leave it behind: about 12 seconds after its start, for up to
5 seconds [measured]. When it greets us and is that young, we look for longer. If the person has started it, no other program is in front
by then, and nothing is put back.
"""
import threading, time, traceback
from windows import Refused, Unread

CALM, BRIEF, PATIENCE = 3, 0.5, 20  # so many seconds without a key or a click, or so few if Logic is there for only 33 ms, and how long we wait for them
BUTTON = 'The button "bounce"'
COMES = {"File > Bounce > Project or Section…": CALM, BUTTON: BRIEF, "View > Show List Editors": CALM, "Navigate > Go To > Left Locator": CALM, "Navigate > Go To > Right Locator": CALM}
WATCH, START = 20, 60  # so long after an order we still look, and so long if a song opens or Logic itself has just started
CLOSE, BLAME = 3, 2.5  # so long after a press we look closely, and so long it is to blame if Logic comes
OFTEN, SELDOM = 0.03, 0.3  # how often we look, closely and else
TRIES, AGAIN = 2, 0.5  # so often the front goes back, with a pause for macOS. After that somebody may want Logic there
HANDS = 5  # whoever has touched nothing for so long isn't at work in Logic
LONG = 0.5  # nobody should have Logic in front of them for longer
LEFT = "Logic is in front now. Someone clicked or pressed a key just as it came up, so it was left there."
STAYS = "Logic came to the front by itself and is still there: the program that was there before doesn't come back."


class Front:
    """`mac` belongs to this alone, because two threads can't share one. `leaving` tells whether the client is gone."""
    def __init__(self, mac, leaving=lambda: False, sleep=time.sleep, now=time.monotonic):
        self.mac, self.leaving, self.sleep, self.now = mac, leaving, sleep, now
        self.lock, self.awake = threading.RLock(), threading.Event()
        self.comes = dict(COMES)
        self.greeted = False  # whether Logic has greeted us since the last look
        self.home = self.first = None  # the program in front, unless it is Logic, and the one with the window on top
        self.until = self.close = 0.0  # how long we look, and how long closely
        self.pressing, self.pressed = False, (None, 0.0)  # whether a press is under way, and which one was the last, and when
        self.up, self.gave, self.tries, self.keys = None, 0.0, TRIES, 0  # since when Logic is on top; the keys that had gone down before
        self.seen, self.why = [], None  # for back(): how long Logic was in front each time, with how many keys, and why it still is

    def on_top(self):
        first = next(iter(self.mac.on_top()), None)
        return first, first is not None and self.mac.is_logic(first)

    def gap(self, name):
        """Before what brings Logic to the front: waits for a gap in typing and clicking. Refused if there is none."""
        calm = self.comes.get(name)
        if calm is None:
            return
        with self.lock, self.mac.asking():
            if self.on_top()[1]:  # the person is in Logic already
                return
        end = self.now() + PATIENCE
        while self.mac.since_a_touch() < calm:
            if self.leaving():
                raise Refused("The client has left")
            if self.now() > end:
                raise Refused(f"{name} brings Logic to the front for a moment, and in {PATIENCE} seconds nobody stopped typing and clicking for {calm} s. "
                              "A key could have gone into Logic")
            self.sleep(0.1)

    def before(self, name=None, watch=WATCH):
        """Remembers which program is in front. `name` is what is about to be pressed, if anything is. The programs themselves are only
        asked if another window is on top than the last time."""
        watch = START if name == "open" else watch
        with self.lock, self.mac.asking():
            first, logic = self.on_top()
            if logic:
                if not self.watching():
                    self.home = self.first = self.up = None
                return
            self.settle()
            if first != self.first or not self.home:
                home = self.mac.front_program()
                self.first, self.home = first, None if home is None or self.mac.is_logic(home) else home
            self.until, self.tries = max(self.until, self.now() + watch), TRIES
            if name:
                self.pressing, self.pressed = True, (name, self.now())
            self.awake.set()

    def after(self):
        """Once the order is over: one look at once, whatever the watcher does."""
        with self.lock:
            if self.pressing:
                self.pressing, self.close, self.pressed = False, self.now() + CLOSE, (self.pressed[0], self.now())
        self.look()

    def watching(self):
        return self.home is not None and self.now() < self.until

    def look(self):
        """If Logic or one of its windows is on top now, and wasn't before: the front goes back, unless the person has chosen Logic."""
        with self.lock, self.mac.asking():
            if not self.watching():
                return
            now, (_, logic) = self.now(), self.on_top()
            if not logic:
                self.settle()
                return
            if self.up is not None and now - self.gave < AGAIN:
                return
            if self.mac.chosen(self.home):
                self.home = self.first = self.up = None
                self.why = LEFT
                return
            if self.up is None:
                self.up = now
                name, when = self.pressed
                if name and (self.pressing or now - when < BLAME):
                    self.comes.setdefault(name, CALM)
            if not self.tries:
                self.why = STAYS
                return
            self.tries, self.gave = self.tries - 1, now
            before = self.mac.app(self.home)
            self.mac.bring(before)  # an error says nothing: what counts is what is on top then
            try:  # that alone may leave a window of Logic's above theirs, if Logic only opened it and didn't come forward itself [guess]
                window = self.mac.get(before, "AXFocusedWindow") or self.mac.get(before, "AXMainWindow")
                if window:
                    self.mac.perform(window, "AXRaise")
            except Unread:
                pass

    def settle(self):
        """Logic isn't on top. If it was, that time is over."""
        keys = self.mac.keys_pressed()[0]
        if self.up is not None:
            self.seen.append((self.now() - self.up, keys - self.keys))
        self.up, self.keys, self.why = None, keys, None

    def person(self):
        """Whether somebody is at work in Logic: it is in front, not just by itself, and a key or the mouse was touched a moment ago."""
        with self.lock, self.mac.asking():
            first = self.mac.front_program()
            return first is not None and self.mac.is_logic(first) and not self.watching() and self.mac.quiet_for() < HANDS

    def starts(self):
        """Logic has greeted us, so perhaps it has just been started. watch() does the rest: who calls this has MIDI to carry and can't wait."""
        self.greeted = True
        self.awake.set()

    def watch(self):
        """For a thread of its own. It sleeps while nobody asks for anything."""
        while not self.leaving():
            self.awake.wait()
            try:
                if self.greeted:
                    self.greeted = False
                    if any(self.mac.age(pid) < START for pid in self.mac.logics()):
                        self.before(watch=START)
                self.look()
            except Exception:  # a mistake of ours must not end the watch
                traceback.print_exc()
            with self.lock:
                self.awake.clear()
                if self.watching() or self.greeted:  # asked after clear(), so that no greeting is lost
                    self.awake.set()
                closely = self.pressing or self.now() < self.close
            self.sleep(OFTEN if closely else SELDOM)

    def back(self):
        """Once a tool is done: what there is to say about it, or None if Logic stayed in the background, or was in front from the start."""
        for _ in range(20):
            self.look()
            if self.up is None:
                break
            self.sleep(0.05)
        with self.lock, self.mac.asking():
            seen, why = self.seen, self.why or (STAYS if self.up is not None else None)
            self.seen, self.why = [], None
            if why and self.on_top()[1]:
                return why
        if not seen:
            return None
        longest, keys = max(seconds for seconds, _ in seen), sum(count for _, count in seen)
        said = f"Logic came to the front by itself for {longest:.1f} s"
        if keys > 0:
            return f"Careful: {said}, and {'a key' if keys == 1 else f'{keys} keys'} went down meanwhile. That can have gone into Logic, so look whether anything has changed there."
        if longest > LONG:
            return f"Careful: {said}. That is longer than it should be. No key went down meanwhile."
        return f"{said}. The program that was there before is in front again."
