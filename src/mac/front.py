"""Keeps the program in front that a person works in, while Logic does something behind it. helper.py uses this.

Nothing of ours brings Logic to the front, but some commands do it by themselves: File > Bounce, View > Show List Editors and
Navigate > Go To > Left Locator [seen in 13.0.1; that the right one does so too is a guess]. The button "bounce" gives Logic the
keyboard for 10 to 30 ms, even without a window on top [measured]. So before each order we remember which program is in front. While the
order runs, and for a while after it, a thread of its own looks who has the keyboard and the window on top, and if that is Logic, the
other program gets the front back at once. It asks macOS, not Logic.

For so long Logic in front is our doing, unless a person has just clicked on one of its windows or on its icon in the Dock, or has
chosen it with Command-Tab. Whatever can't be told is ours. Once a person has Logic, it is left to them.

If Logic is in front already when we begin to look, nobody has seen how it came there. Whoever has touched the Mac in the last minute is
at work in it, and it stays. Otherwise the front goes to the program whose window lies right behind Logic's.

A Logic that was hidden stays hidden. It shows itself again whenever it opens a window: a song, a question, the Bounce window [measured].
Then it is hidden again. Presses, questions and a whole bounce work while it is [measured]. Where it can be seen, nobody hides it.

What is known to bring Logic forward waits for a short gap in typing and clicking first, or else a key could land in Logic. What does it
once is known from then on, until this program ends. All the times are [guesses].

A Logic that is only starting comes to the front as well, even if macOS was told to leave it behind: about 12 seconds after its start, for up to
5 seconds [measured]. When it greets us and is that young, we look for longer. If the person has started it, no other program is in front
by then, and nothing is put back.

With LOGIC_MCPL_QUIET=60 nothing at all is pressed, written, selected or opened in Logic before nobody has touched a key or a button of the
mouse for 60 seconds, and nothing while Logic is in front. That is looked at right before each press. Whoever comes to Logic while we wait
is a person, for we have pressed nothing. Only what closes a menu of ours again doesn't wait: it would stay open for so long.
"""
import threading, time, traceback
from math import inf
from windows import CHOSE, Again, Refused, Unread

CALM, PATIENCE = 3, 20  # so many seconds without a key or a click, and how long we wait for them
BUTTON = 'The button "bounce"'
COMES = {name: CALM for name in ("File > Bounce > Project or Section…", BUTTON, "View > Show List Editors", "Navigate > Go To > Left Locator", "Navigate > Go To > Right Locator")}
WATCH, START, READ = 15, 60, 2.5  # so long after a press we still look, so long if a song opens or Logic itself has just started, and so long if we only read
CLOSE, BLAME = 3, 2.5  # so long after a press we look closely, and so long it is to blame if Logic comes
CLOSELY, OFTEN, SELDOM, LIST = 0.005, 0.02, 0.3, 0.02  # how often we look: closely, then, and while nobody waits for anything; and how old a list of the windows may be
TRIES, AGAIN = 12, 0.15  # so often the front goes back, with a pause for macOS. After that somebody may want Logic there
STANDS = 0.1  # so long a window has to stand before Logic is hidden again: once Logic crashed when it was asked while one was opening
HANDS = 5  # whoever has touched nothing for so long isn't at work in Logic
AWAY = 60  # and whoever has touched nothing for so long hasn't left it in front for themselves [guess]
LONG = 0.5  # nobody should have Logic in front of them for longer
LEAVES = 2  # so long after a press of ours Logic may still be in front before somebody must be at work in it
MINUTES = 30  # so long we wait for LOGIC_MCPL_QUIET: half of a part may be there already
TOUCHES = ("press", "perform", "put", "put_number", "select", "mark", "key", "hand_over")  # all that `Mac` has to change something in Logic
LEFT = "Logic is in front now. Someone clicked on it or chose it with Command-Tab, so it was left there."
STAYS = "Logic came to the front by itself and is still there: the program that was there before doesn't come back."
HIDDEN = "Logic is hidden, as with Command-H, so that no window comes up in front of anybody. A click on its icon in the Dock shows it."


class Front:
    """`mac` and `hands` belong to this alone, and to one thread each. `leaving` tells whether the client is gone. `quiet`: so many seconds
    nobody must have touched anything before a press, 0 for no such wait."""
    def __init__(self, mac, leaving=lambda: False, sleep=time.sleep, now=time.monotonic, hands=None, quiet=0):
        self.mac, self.hands, self.leaving, self.sleep, self.now, self.quiet = mac, hands or mac, leaving, sleep, now, quiet
        self.order, self.called_off = None, set()  # the number of the order that is running, and of those that nobody waits for any more
        self.waits, self.last = False, -inf  # whether a press waits for that now, and when something of ours was really pressed: only guard() knows
        self.lock, self.awake, self.shows = threading.RLock(), threading.Event(), threading.Event()
        self.comes = dict(COMES)
        self.greeted = False  # whether Logic has greeted us since the last look
        self.home = None  # the program in front, unless it is Logic
        self.busy, self.until = False, 0.0  # whether an order is running, and how long we look
        self.pressed = (None, -inf)  # what was pressed last, and when: endless while it is still being pressed
        self.clicks, self.switching, self.chose = 0, False, -inf  # what a person does, and when they last chose Logic
        self.listed, self.top, self.under, self.shown, self.since = -inf, False, None, (), 0.0  # the windows, when that was read, and Logic's among them, and since when these
        self.theirs, self.hides = False, None  # whether a person has Logic, and whether it was hidden: None if nobody has asked yet
        self.news = False  # whether we have hidden a song that nobody could see before, because it wasn't open
        self.up, self.gave, self.tries, self.keys = None, -inf, TRIES, 0  # since when Logic is in front; the keys that had gone down before
        self.seen, self.why = [], None  # for back(): how long Logic was in front each time, with how many keys, and why it still is

    def is_up(self):
        """Whether Logic is in front: it has the keyboard, or the window on top."""
        return any(pid is not None and self.mac.is_logic(pid) for pid in (self.mac.active(), next(iter(self.mac.on_top()), None)))

    def gap(self, name):
        """Before what brings Logic to the front: waits for a gap in typing and clicking. Refused if there is none. With `quiet`, before every press."""
        if self.quiet:
            if name:
                self.still()
            return
        calm = self.comes.get(name)
        if calm is None:
            return
        with self.lock, self.mac.asking():
            if self.is_up():  # the person is in Logic already
                return
        self.before()  # what happens while we wait counts as well: once Logic stood in front for 17 s then, and nobody knew where the person had been
        end = self.now() + PATIENCE
        try:
            while self.mac.since_a_touch() < calm:
                if self.leaving():
                    raise Refused("The client has left")
                if self.now() > end:
                    raise Refused(f"{name} brings Logic to the front for a moment, and in {PATIENCE} seconds nobody stopped typing and clicking for {calm} s. "
                                  "A key could have gone into Logic")
                self.sleep(0.1)
                self.look()
        finally:
            with self.lock:
                self.busy, self.until = False, max(self.until, self.now() + READ)

    def still(self, menu=False, most=MINUTES * 60):
        """With `quiet`: returns once nobody has touched anything for so long, and whether it had to wait for that. Refused if a person has Logic.
        `menu`: one of ours is open. It mustn't stay open for so long, so then this raises Again at once. `most`: so many seconds it waits."""
        if not self.quiet:
            return False
        began, waited, up, busy = self.now(), False, None, self.busy
        self.before()
        self.waits = True
        try:
            while True:
                self.look()
                if self.leaving():
                    raise Refused("The client has left")
                touched = self.mac.since_a_touch() < self.quiet
                with self.lock, self.mac.asking():
                    there, theirs = self.is_up(), self.theirs
                up = None if not there else self.now() if up is None else up
                if there and (theirs or self.now() - up >= LEAVES):
                    raise Refused("Logic is in front now, and somebody may be at work in it")
                if menu and touched:
                    raise Again(f"Somebody has touched the keyboard or the mouse less than {self.quiet:g} seconds ago")
                if self.order in self.called_off and (waited or there or touched):  # one that needs no wait still comes: it may put something back
                    raise Refused("The call was cancelled")
                if not there and not touched:
                    return waited
                if self.now() - began >= most:
                    raise Refused(f"In {most / 60:g} minutes nobody left the keyboard and the mouse alone for {self.quiet:g} seconds")
                waited = True
                self.sleep(0.25)
        finally:
            with self.lock:
                self.waits, self.busy, self.until = False, busy, max(self.until, self.now() + READ)

    def guard(self, mac):
        """From now on whatever this `mac` changes in Logic waits for still() first."""
        def careful(name, do):
            def first(*what):
                if (name, *what[1:]) != ("perform", "AXCancel"):
                    self.still(mac.menu_open)
                try:
                    return do(*what)
                finally:
                    self.last = self.now()
            return first
        for name in TOUCHES:
            setattr(mac, name, careful(name, getattr(mac, name)))

    def before(self, name=None, starts=False):
        """Remembers which program is in front. `name` is what is about to be pressed, if anything is. `starts`: Logic itself has just started."""
        with self.lock, self.mac.asking():
            fresh = not self.watching()
            if fresh:  # nobody has looked for a while, so what a person did meanwhile can't be told
                self.home, self.up, self.hides = None, None, None
                self.clicks, self.switching, self.chose, self.listed, self.under = self.mac.clicks(), False, -inf, -inf, None
            up = self.sense()
            if fresh:
                self.theirs = up
                if up and name and self.mac.quiet_for() >= AWAY:
                    self.home = self.behind()
                    self.theirs = self.home is None
            if not up:
                self.settle()
            if name and self.hides is None:
                self.hides = not up and self.was_hidden(name)
            self.busy = self.busy or not starts
            self.until = max(self.until, self.now() + (START if starts or name == "open" else WATCH if name or not fresh else READ))
            if name:
                self.pressed = name, inf
            self.awake.set()

    def behind(self):
        """The program whose window lies right behind Logic's, or None."""
        return next((pid for pid in self.mac.on_top() if not self.mac.is_logic(pid)), None)

    def was_hidden(self, name):
        """Before the first press. A Logic without a window can't be seen either, and the song that opens then shall not be."""
        if name == "open" and not self.shown:
            self.news = True
            return True
        try:
            return any(self.mac.get(self.mac.app(pid), "AXHidden") is True for pid in self.mac.logics())
        except Unread:
            return False

    def after(self):
        """Once the order is over: one look at once, whatever the watcher does."""
        with self.lock:
            name, when = self.pressed
            if when == inf:
                self.pressed, self.until = (name, self.now()), max(self.until, self.now() + WATCH)
            try:
                self.look()
            finally:
                self.busy = False

    def watching(self):
        return self.home is not None and (self.busy or self.now() < self.until)

    def sense(self):
        """What a person has just done, and what is on the screen. True if Logic is in front."""
        mac, now = self.mac, self.now()
        clicks, (command, tab) = mac.clicks(), mac.switcher_keys()
        if clicks != self.clicks:  # what lay under the pointer before the click counts: Logic's window may only have come with it
            self.clicks = clicks
            if self.under is not None and mac.is_logic(self.under) or mac.on_logics_icon():
                self.chose = now
        self.switching = command and (self.switching or tab)  # the program comes once Command goes up
        if self.switching:
            self.chose = now
        if now - self.listed >= LIST:
            windows, self.under = mac.screen()
            self.listed, self.top = now, bool(windows) and mac.is_logic(windows[0][0])
            shown = tuple(number for pid, number in windows if mac.is_logic(pid))
            if shown != self.shown:
                self.shown, self.since = shown, now
        active = mac.active()
        if self.top or active is not None and mac.is_logic(active):
            return True
        if active is not None:
            self.home = active
        return False

    def look(self):
        """If Logic is in front now, and wasn't before: the front goes back, unless a person has chosen Logic. If it shows itself, and was hidden before, it is hidden again."""
        with self.lock, self.mac.asking():
            if not self.watching():
                return
            if not self.sense():
                self.settle()
            elif not self.theirs and self.waits and self.now() - self.last > (START if self.pressed[0] == "open" else WATCH):  # it wasn't us
                self.theirs, self.hides, self.why = True, False, LEFT
            elif not self.theirs:
                self.give_back(self.now())
            if self.hides and self.shown and not self.theirs and self.now() - self.since >= STANDS:
                self.shows.set()

    def give_back(self, now):
        if self.up is None:
            if now - self.chose < CHOSE:
                self.theirs, self.hides, self.why = True, False, LEFT
                return
            self.up, self.gave, self.tries = now, -inf, TRIES
            name, when = self.pressed
            if name and now - when < BLAME:
                self.comes.setdefault(name, CALM)
        if now - self.gave < AGAIN:
            return
        if not self.tries:
            self.why = STAYS
            return
        self.tries, self.gave, self.listed = self.tries - 1, now, -inf
        before = self.mac.app(self.home)
        self.mac.bring(before)  # an error says nothing: what counts is what is on top then
        try:  # that alone may leave a window of Logic's above theirs, if Logic only opened it and didn't come forward itself [guess]
            window = self.mac.get(before, "AXFocusedWindow") or self.mac.get(before, "AXMainWindow")
            if window:
                self.mac.perform(window, "AXRaise")
        except Unread:
            pass

    def settle(self):
        """Logic isn't in front. If it was, that time is over."""
        keys = self.mac.keys_pressed()[0]
        if self.up is not None:
            self.seen.append((self.now() - self.up, keys - self.keys))
        self.up, self.keys, self.theirs, self.why = None, keys, False, None

    def hide(self):
        """For a thread of its own: Logic has to answer this itself, and that can take a while."""
        with self.lock:
            if not self.hides or self.theirs:
                return
        with self.hands.asking():
            for pid in self.hands.logics():
                self.hands.hide(self.hands.app(pid))  # an error says nothing: what counts is whether its windows are on the screen
        with self.lock:  # the list from before is over: a window that is there now has only just come, and isn't asked for at once
            self.listed, self.shown = -inf, ()
            self.shows.clear()

    def keep_hidden(self):
        """The thread for that."""
        while not self.leaving():
            if not self.shows.wait(1):
                continue
            self.shows.clear()
            try:
                self.hide()
            except Exception:  # a mistake of ours must not end the watch
                traceback.print_exc()
            self.sleep(STANDS)

    def person(self, within=None):
        """Whether somebody is at work in Logic: it is in front, not just by itself, and a key or the mouse was touched a moment ago, or `within` so many seconds."""
        with self.lock, self.mac.asking():
            first = self.mac.active()
            return first is not None and self.mac.is_logic(first) and (self.theirs or not self.watching()) and self.mac.quiet_for() < (within or HANDS)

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
                        self.before(starts=True)
                self.look()
            except Exception:  # a mistake of ours must not end the watch
                traceback.print_exc()
            with self.lock:
                self.awake.clear()
                if self.watching() or self.greeted:  # asked after clear(), so that no greeting is lost
                    self.awake.set()
                ago = self.now() - self.pressed[1]
            self.sleep(CLOSELY if ago < CLOSE else OFTEN if ago < START or self.busy else SELDOM)

    def back(self):
        """Once a tool is done: what there is to say about it, or None if Logic stayed in the background, or was in front from the start."""
        for _ in range(20):
            self.look()
            if self.up is None:
                break
            self.sleep(0.05)
        with self.lock, self.mac.asking():
            seen, why, hidden = self.seen, self.why or (STAYS if self.up is not None else None), HIDDEN if self.news and self.hides else None
            self.seen, self.why, self.news = [], None, False
            if why and self.is_up():
                return why
        return " ".join(filter(None, (self.told(seen), hidden))) or None

    @staticmethod
    def told(seen):
        if not seen:
            return None
        longest, keys = max(seconds for seconds, _ in seen), sum(count for _, count in seen)
        said = f"Logic came to the front by itself for {longest:.1f} s"
        if keys > 0:
            return f"Careful: {said}, and {'a key' if keys == 1 else f'{keys} keys'} went down meanwhile. That can have gone into Logic, so look whether anything has changed there."
        if longest > LONG:
            return f"Careful: {said}. That is longer than it should be. No key went down meanwhile."
        return f"{said}. The program that was there before is in front again."
