"""Offline tests for composer-swipe-e2e.py --showcase-fixture: python3 -m unittest packages/z0-mobile-e2e/bin/test_composer_swipe_fixture.py

No adb, no device, no node: every process/device call is a fake.
"""
import ast
import io
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
import composer_swipe_checks as c  # noqa: E402

E2E = Path(__file__).resolve().parent / "composer-swipe-e2e.py"
GOOD = json.dumps({"ports": [4101, 4102], "pairingUrls": ["a", "b"], "extra": "json-uri:[\"a\",\"b\"]"})


def node(bounds, clickable=True, desc="", text="", rid=""):
    n = SimpleNamespace(rid=rid, desc=desc, text=text, clickable=clickable, bounds=bounds)
    n.label = text or desc
    n.center = ((bounds[0] + bounds[2]) // 2, (bounds[1] + bounds[3]) // 2)
    return n


W, H = 1080, 2340
CARD = node((0, 600, 1000, 800), desc="Fix login bug")


class Parse(unittest.TestCase):
    def test_good_line(self):
        self.assertEqual(c.parse_fixture_line(GOOD), {"ports": [4101, 4102], "extra": 'json-uri:["a","b"]'})

    def test_rejects_garbage(self):
        for bad in ("", "not json", "[]", "{}", '{"ports":[],"extra":"x"}', '{"ports":[0],"extra":"x"}',
                    '{"ports":[70000],"extra":"x"}', '{"ports":["1"],"extra":"x"}', '{"ports":[true],"extra":"x"}',
                    '{"ports":[1],"extra":""}', '{"ports":[1]}', None):
            with self.assertRaises(ValueError, msg=repr(bad)):
                c.parse_fixture_line(bad)


class FakeProc:
    def __init__(self, out="", alive=True):
        self.stdout = io.StringIO(out)
        self.alive, self.terminated, self.killed = alive, 0, 0

    def poll(self):
        return None if self.alive else 0

    def terminate(self):
        self.terminated += 1
        self.alive = False

    def kill(self):
        self.killed += 1
        self.alive = False

    def wait(self, timeout=None):
        return 0


class Start(unittest.TestCase):
    def test_skips_log_noise_and_parses(self):
        seen = {}

        def popen(argv, **kw):
            seen["argv"], seen["kw"] = argv, kw
            return FakeProc("booting...\n" + GOOD + "\n")

        proc, info = c.start_fixture("/repo", "/tmp/fx", popen=popen)
        self.assertEqual(seen["argv"], ["node", "scripts/mobile-showcase-fixture.ts", "/tmp/fx"])
        self.assertEqual(seen["kw"]["cwd"], "/repo")
        self.assertEqual(info["ports"], [4101, 4102])

    def test_exit_before_json_raises(self):
        with self.assertRaises(RuntimeError):
            c.start_fixture("/repo", "/tmp/fx", popen=lambda *a, **k: FakeProc("only noise\n"))

    def test_bad_json_kills_proc(self):
        p = FakeProc('{"ports":[],"extra":"x"}\n')
        with self.assertRaises(ValueError):
            c.start_fixture("/repo", "/tmp/fx", popen=lambda *a, **k: p)
        self.assertEqual(p.terminated, 1)

    def test_timeout_kills_proc(self):
        class Silent(FakeProc):
            def __init__(self):
                super().__init__()
                r, w = __import__("os").pipe()
                self.stdout = __import__("os").fdopen(r)
                self._w = __import__("os").fdopen(w, "w")

        p = Silent()
        with self.assertRaises(RuntimeError):
            c.start_fixture("/repo", "/tmp/fx", popen=lambda *a, **k: p, timeout=0.3)
        self.assertEqual(p.terminated, 1)
        p._w.close()

    def test_stop_idempotent(self):
        p = FakeProc()
        c.stop_fixture(p)
        c.stop_fixture(p)
        c.stop_fixture(None)
        self.assertEqual(p.terminated, 1)


class Adb(unittest.TestCase):
    def test_setup_per_port(self):
        calls = []
        c.adb_reverse_setup(calls.append, "SER", [4101, 4102])
        self.assertEqual(calls, [["adb", "-s", "SER", "reverse", "tcp:4101", "tcp:4101"],
                                 ["adb", "-s", "SER", "reverse", "tcp:4102", "tcp:4102"]])

    def test_remove_continues_after_failure(self):
        calls = []

        def run(argv):
            calls.append(argv)
            if "tcp:4101" in argv:
                raise RuntimeError("boom")

        failed = c.adb_reverse_remove(run, "SER", [4101, 4102])
        self.assertEqual(failed, [4101])
        self.assertEqual(calls[1], ["adb", "-s", "SER", "reverse", "--remove", "tcp:4102"])

    def test_teardown_stops_proc_then_removes(self):
        order, p = [], FakeProc()
        p.terminate = lambda: order.append("terminate") or setattr(p, "alive", False)
        c.teardown_fixture(p, lambda argv: order.append(argv[4]), "SER", [1, 2])
        self.assertEqual(order, ["terminate", "--remove", "--remove"])

    def test_no_adb_call_touches_display_zero_or_other_serial(self):
        calls = []
        c.adb_reverse_setup(calls.append, "SER", [9])
        c.adb_reverse_remove(calls.append, "SER", [9])
        for argv in calls:
            self.assertEqual(argv[:3], ["adb", "-s", "SER"])
            self.assertNotIn("shell", argv)


class ColdStart(unittest.TestCase):
    def test_extra_quoted(self):
        s = c.cold_start_extra('json-uri:["a b","c\'d"]')
        self.assertTrue(s.startswith("--es showcasePairingUrl "))
        import shlex
        self.assertEqual(shlex.split(s), ["--es", "showcasePairingUrl", 'json-uri:["a b","c\'d"]'])


class Quoting(unittest.TestCase):
    def test_amp_question_survive(self):
        import shlex
        extra = "json-uri:[\"http://127.0.0.1:4101/pair?token=a&x=b#t\"]"
        got = shlex.split(f"am start -n C/.M {c.cold_start_extra(extra)}")
        self.assertEqual(got[-1], extra)
        self.assertEqual(got[-3:-1], ["--es", "showcasePairingUrl"])


class Lifecycle(unittest.TestCase):
    def test_teardown_removes_only_bound_ports_and_survives_cards_timeout(self):
        calls, p = [], FakeProc()
        ports = [4101, 4102]
        c.adb_reverse_setup(calls.append, "SER", ports)
        t = [0.0]
        try:
            _, rec = c.wait_for_thread_cards(FakeSession([[]]), W, H, timeout=30, interval=5,
                                             clock=lambda: t[0], sleep=lambda s: t.__setitem__(0, t[0] + s))
            self.assertFalse(rec["ok"])  # 30s poll timeout
        finally:
            c.teardown_fixture(p, calls.append, "SER", ports)
        removed = [a[-1] for a in calls if "--remove" in a]
        self.assertEqual(removed, ["tcp:4101", "tcp:4102"])
        self.assertEqual(p.terminated, 1)

    def test_teardown_with_nothing_bound_makes_no_adb_calls(self):
        calls = []
        c.teardown_fixture(None, calls.append, "SER", [])
        self.assertEqual(calls, [])

    def test_flag_off_wiring_is_gated(self):
        src = E2E.read_text()
        for needle in ("start_fixture(", "adb_reverse_setup(", "wait_for_thread_cards(", "teardown_fixture("):
            idx = src.index(needle, src.index("def main"))
            self.assertIn("args.showcase_fixture", src[max(0, idx - 450):idx], needle)
        self.assertIn('launch_extra = ""', src)  # flag off -> launch(COMPONENT, PKG, "") == old behavior


class FakeSession:
    def __init__(self, dumps):
        self.dumps, self.calls = list(dumps), []

    def dump(self):
        return self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0]

    def tap(self, x, y):
        self.calls.append(("tap", x, y))

    def swipe(self, *a):
        self.calls.append(("swipe", *a))


class Cards(unittest.TestCase):
    def clock(self):
        t = [0.0]

        def now():
            return t[0]

        def sleep(s):
            t[0] += s
        return now, sleep

    def test_cards_appear_after_polls(self):
        now, sleep = self.clock()
        s = FakeSession([[], [], [CARD]])
        _, rec = c.wait_for_thread_cards(s, W, H, clock=now, sleep=sleep)
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["thread_cards"], 1)
        self.assertEqual(rec["polls"], 3)

    def test_empty_home_times_out_bounded(self):
        now, sleep = self.clock()
        s = FakeSession([[]])
        _, rec = c.wait_for_thread_cards(s, W, H, timeout=30, interval=2, clock=now, sleep=sleep)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["thread_cards"], 0)
        self.assertGreaterEqual(rec["elapsed_s"], 30)
        self.assertLess(rec["elapsed_s"], 40)

    def test_reveals_calm_home_handle(self):
        now, sleep = self.clock()
        handle = node((100, 2000, 500, 2100), desc="Show threads, 44")
        s = FakeSession([[handle], [CARD]])
        _, rec = c.wait_for_thread_cards(s, W, H, clock=now, sleep=sleep)
        self.assertTrue(rec["ok"])
        self.assertEqual(s.calls[0][0], "tap")


class UndoSession(FakeSession):
    """Two cards; a swipe consumed one and left a receipt with Undo; tapping Undo restores it."""

    def __init__(self, swiped):
        self.undo = node((900, 2000, 1050, 2100), desc="Undo")
        self.cards = [CARD, node((0, 820, 1000, 1020), desc="Second")]
        self.swiped = swiped
        self.calls = []

    def dump(self):
        return [self.cards[1], self.undo] if self.swiped else list(self.cards)

    def tap(self, x, y):
        self.calls.append(("tap", x, y))
        if (x, y) == self.undo.center:
            self.swiped = False


class UndoRestoresCard(unittest.TestCase):
    """Regression: snooze + settle swipes used to consume both fixture cards before the open step."""

    def test_undo_restores_swiped_card(self):
        s = UndoSession(swiped=True)
        nodes, rec = c.undo_swipe(s, W, H, sleep=lambda _s: None)
        self.assertEqual({k: rec[k] for k in ("undone", "cards_before", "cards_after", "restored")},
                         {"undone": True, "cards_before": 1, "cards_after": 2, "restored": True})
        self.assertEqual(len(c.thread_cards(nodes, W, H)), 2)

    def test_two_cards_survive_both_swipes_with_undo(self):
        s = UndoSession(swiped=False)
        for _ in range(2):  # short snooze, then long settle, each followed by Undo
            s.swiped = True
            _, rec = c.undo_swipe(s, W, H, sleep=lambda _s: None)
            self.assertTrue(rec["restored"])
        self.assertEqual(len(c.thread_cards(s.dump(), W, H)), 2)

    def test_no_receipt_means_no_tap(self):
        s = UndoSession(swiped=False)
        _, rec = c.undo_swipe(s, W, H, sleep=lambda _s: None)
        self.assertFalse(rec["undone"])
        self.assertEqual(s.calls, [])

    def test_find_undo_ignores_non_clickable_and_other_labels(self):
        self.assertIsNone(c.find_undo([node((0, 0, 9, 9), clickable=False, desc="Undo"), node((0, 0, 9, 9), desc="Undone")]))


def r36_home_layout():
    """Home dump reconstructed from profile-r36/evidence/comp/card-rest.png (1080x2340, S22+ 0.65 font scale).

    Six Hermes session rows, then the Unsent outbox row (the only row the old filter found: [21,1488,1059,1652]),
    then the real persisted fixture rows, which start below 0.7*height = 1638.
    """
    hermes = [
        node((21, 520 + 150 * i, 1059, 650 + 150 * i), text=f"default Hermes session {i} Hermes \u00b7 api_server \u00b7 note")
        for i in range(6)
    ]
    unsent = node((21, 1488, 1059, 1652))
    unsent_title = node((100, 1510, 900, 1560), clickable=False, text="Ship the offline launch checklist before touchdown")
    unsent_sub = node((100, 1565, 700, 1600), clickable=False, text="Sends on reconnect")
    real_1 = node((21, 1668, 1059, 1820))
    real_1_t = node((120, 1690, 800, 1730), clickable=False, text="Make remote coding feel local")
    real_2 = node((21, 1830, 1059, 1990))
    real_2_t = node((120, 1850, 800, 1890), clickable=False, text="Make Suspense transitions buttery")
    return [*hermes, unsent, unsent_title, unsent_sub, real_1, real_1_t, real_2, real_2_t], real_1, real_2


class ScrollSession(FakeSession):
    """Scrolling the list up by one swipe moves every row up by `shift` px (r36 layout)."""

    def __init__(self, shift=700):
        self.layout, self.real_1, self.real_2 = r36_home_layout()
        self.shift, self.scrolled, self.calls = shift, 0, []

    def dump(self):
        dy = -self.shift * self.scrolled
        return [
            node((n.bounds[0], n.bounds[1] + dy, n.bounds[2], n.bounds[3] + dy), clickable=n.clickable, text=n.text)
            for n in self.layout
        ]

    def swipe(self, *a):
        self.calls.append(("swipe", *a))
        self.scrolled += 1


class UnsentRowTrap(unittest.TestCase):
    """r36 composer-swipe: the Unsent row was swiped (1 -> 1, nothing moved) instead of a persisted fixture row."""

    def test_unsent_row_is_not_a_thread_card(self):
        nodes, _, _ = r36_home_layout()
        self.assertEqual(c.thread_cards(nodes, W, H), [])  # Hermes + Unsent skipped; real rows are below 0.7*H

    def test_old_selection_would_have_been_the_unsent_row(self):
        nodes, _, _ = r36_home_layout()
        self.assertEqual(
            [list(n.bounds) for n in nodes if n.bounds == (21, 1488, 1059, 1652)], [[21, 1488, 1059, 1652]]
        )
        self.assertIn("sends on reconnect", c.SKIP_ROWS)

    def test_scrolls_until_a_persisted_row_is_in_band(self):
        s = ScrollSession()
        nodes, rec = c.ensure_persisted_cards(s, s.dump(), W, H, sleep=lambda _s: None)
        self.assertTrue(rec["found"])
        self.assertEqual(rec["scrolls"], 1)
        cards = c.thread_cards(nodes, W, H)
        self.assertEqual(len(cards), 2)
        self.assertGreater(cards[0].bounds[1], 0)
        self.assertTrue(all(sw[0] == "swipe" for sw in s.calls))

    def test_no_scroll_when_a_persisted_row_is_already_in_band(self):
        s = FakeSession([[CARD]])
        _, rec = c.ensure_persisted_cards(s, [CARD], W, H, sleep=lambda _s: None)
        self.assertEqual(rec, {"scrolls": 0, "found": True})
        self.assertEqual(s.calls, [])

    def test_empty_home_does_not_scroll(self):
        s = FakeSession([[]])
        _, rec = c.ensure_persisted_cards(s, [], W, H, sleep=lambda _s: None)
        self.assertEqual(rec, {"scrolls": 0, "found": False})
        self.assertEqual(s.calls, [])

    def test_scroll_is_bounded_when_only_unsent_rows_exist(self):
        unsent = node((21, 1100, 1059, 1260), text="Ship it Sends on reconnect")
        s = FakeSession([[unsent]])
        _, rec = c.ensure_persisted_cards(s, [unsent], W, H, attempts=3, sleep=lambda _s: None)
        self.assertFalse(rec["found"])
        self.assertEqual(rec["scrolls"], 3)

    def test_wait_for_thread_cards_scrolls_past_unsent(self):
        s = ScrollSession()
        t = [0.0]
        _, rec = c.wait_for_thread_cards(s, W, H, clock=lambda: t[0], sleep=lambda x: t.__setitem__(0, t[0] + x))
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["thread_cards"], 2)


class ReceiptOk(unittest.TestCase):
    PASS = {"ok": True, "detail": None}

    def receipt(self, **checks):
        return {"checks": checks, "failures": [k for k, v in checks.items() if not v["ok"]]}

    def test_empty_checks_is_never_ok(self):
        self.assertFalse(c.receipt_ok({"checks": {}, "failures": []}))
        self.assertFalse(c.receipt_ok({"failures": []}))

    def test_requires_thread_checks(self):
        self.assertFalse(c.receipt_ok(self.receipt(**{"composer-home": self.PASS})))
        self.assertFalse(c.receipt_ok(self.receipt(**{"composer-in-thread": self.PASS})))

    def test_all_pass_with_required_checks_is_ok(self):
        r = self.receipt(**{"composer-in-thread": self.PASS, "thread-messages-rendered": self.PASS, "x": self.PASS})
        self.assertTrue(c.receipt_ok(r))

    def test_any_failure_is_not_ok(self):
        bad = {"ok": False, "detail": 1}
        r = self.receipt(**{"composer-in-thread": self.PASS, "thread-messages-rendered": self.PASS, "swipe-short": bad})
        self.assertFalse(c.receipt_ok(r))

    def test_required_check_failing_is_not_ok(self):
        bad = {"ok": False, "detail": 1}
        r = self.receipt(**{"composer-in-thread": bad, "thread-messages-rendered": self.PASS})
        self.assertFalse(c.receipt_ok(r))


class Wiring(unittest.TestCase):
    """Static checks on composer-swipe-e2e.py (cannot import it: needs fsd/numpy/PIL)."""

    src = E2E.read_text()
    tree = ast.parse(src)

    def test_flag_is_opt_in_store_true(self):
        self.assertIn('"--showcase-fixture"', self.src)
        self.assertRegex(self.src, r'"--showcase-fixture",\s*action="store_true"')

    def test_cold_start_passes_extra(self):
        self.assertIn("s.launch(COMPONENT, PKG, launch_extra)", self.src)
        self.assertIn("cold_start_extra(info[\"extra\"])", self.src)
        self.assertLess(self.src.index("adb_reverse_setup("), self.src.index("s.launch(COMPONENT, PKG, launch_extra)"))
        self.assertLess(self.src.index("am force-stop"), self.src.index("s.launch(COMPONENT, PKG, launch_extra)"))

    def test_thread_cards_assertion(self):
        self.assertIn('check("fixture-thread-cards", cards_rec["ok"], cards_rec)', self.src)

    def test_teardown_in_finally(self):
        fin = [n for n in ast.walk(self.tree) if isinstance(n, ast.Try) and n.finalbody and
               any("teardown_fixture" in ast.unparse(x) for x in n.finalbody)]
        self.assertTrue(fin, "teardown_fixture must be called from a finally block")

    def test_undo_runs_after_each_destructive_swipe_before_open(self):
        i_short = self.src.index("Snooze\n")
        i_u1 = self.src.index("undo_swipe(s, width, height, nodes=post_nodes", i_short)
        i_long = self.src.index("Settle\n", i_u1)
        i_u2 = self.src.index("undo_swipe(s, width, height, nodes=post_nodes", i_long)
        i_open = self.src.index("s.tap(*cards[0].center)")
        self.assertLess(i_u1, i_long)
        self.assertLess(i_u2, i_open)
        self.assertIn('check("undo-restores-card"', self.src)
        self.assertIn('check("undo-restores-card-after-short"', self.src)

    def test_receipt_ok_uses_guard_and_scroll_runs_before_card_pick(self):
        self.assertIn('receipt["ok"] = receipt_ok(receipt)', self.src)
        self.assertNotIn('receipt["ok"] = not receipt["failures"]', self.src)
        self.assertLess(self.src.index("ensure_persisted_cards(s, nodes"), self.src.index('check("thread-card-found"'))

    def test_no_display_zero_commands(self):
        self.assertNotIn("--display 0", self.src)


if __name__ == "__main__":
    unittest.main()
