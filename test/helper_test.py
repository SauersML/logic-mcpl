"""What helper.py works out by itself. mac.test.ts runs this; it needs no Mac."""
import ctypes, struct, sys, unittest

sys.dont_write_bytecode = True
from cardboard import helper


class Pieces(unittest.TestCase):
    def test_a_sysex_in_pieces_is_one_message_and_the_clock_in_between_is_left_out(self):
        splitter = helper.Splitter()
        self.assertEqual(list(splitter.feed(bytes.fromhex("f0000066"))), [])
        self.assertEqual(list(splitter.feed(bytes.fromhex("14f812f7905e7f5e00"))),
                         [bytes.fromhex("f00000661412f7"), bytes.fromhex("905e7f"), bytes.fromhex("905e00")])

    def test_only_what_is_down_is_let_go_last_first(self):
        held = helper.Held()
        for message in ("903c40", "904040", "903c00", "b0407f", "914040", "814000", "e00000"):
            held.saw(bytes.fromhex(message))
        self.assertEqual([m.hex() for m in held.releases()], ["b04000", "904000"])

    def test_a_late_note_says_when_it_was_meant_for(self):
        # This clock ticks 24 times in a microsecond, as on Apple silicon, and has slept: the two are far apart.
        clock = helper.HostTime(lambda: 24_000_000, lambda: 9_000_000_000, 125, 3)
        self.assertEqual(clock.to_ticks(None), 24_000_000)
        self.assertEqual(clock.to_ticks(8990), 24_000_000 - 240_000)  # 10 ms ago
        self.assertEqual(clock.to_ticks(9500), 24_000_000)  # not yet
        self.assertEqual(clock.to_ticks(1), 24_000_000)  # too long ago to be true
        self.assertEqual(clock.to_ms(24_000_000 - 240_000), 8990)
        self.assertEqual(clock.to_ms(0), 9000)  # a sender that gives no time

    def test_packets_are_read_as_written(self):
        first, second = struct.pack("<IQH3s", 2, 7, 3, b"\x90\x3c\x40"), struct.pack("<QH2s", 8, 2, b"\xd0\x11")
        for arm, data in (True, first + bytes(3) + second), (False, first + second):
            room = ctypes.create_string_buffer(data, len(data) + 16)
            self.assertEqual(list(helper.read_packets(ctypes.addressof(room), arm)), [(7, b"\x90\x3c\x40"), (8, b"\xd0\x11")])
        one = helper.write_packet(5, b"\x90\x3c\x40")
        room = ctypes.create_string_buffer(one, len(one) + 16)
        self.assertEqual(list(helper.read_packets(ctypes.addressof(room), True)), [(5, b"\x90\x3c\x40")])


if __name__ == "__main__":
    unittest.main()
