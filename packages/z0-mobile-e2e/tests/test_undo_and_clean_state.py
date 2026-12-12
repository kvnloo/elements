"""Offline tests for the R38 composer-swipe fixes: python3 -m unittest discover -s packages/z0-mobile-e2e/tests

No adb, no device, no node. Covers: undo reuses the post-swipe dump (5s receipt race), full-viewport undo
(count 7 -> 7) via the swiped-card fingerprint, robust find_undo, pm-clear clean start, fixture stderr log.
"""
import ast
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

BIN = Path(__file__).resolve().parents[1] / "bin"
sys.path.insert(0, str(BIN))
import composer_swipe_checks as c  # noqa: E402

E2E = BIN / "composer-swipe-e2e.py"
W, H = 1080, 2340
ROW_H = 190


def node(bounds, clickable=True, desc="", text="", rid=""):
    n = SimpleNamespace(rid=rid, desc=desc, text=text, clickable=clickable, bounds=bounds)
    n.label = text or desc
    n.center = ((bounds[0] + bounds[2]) // 2, (bounds[1] + bounds[3]) // 2)
    return n


def row(i, title):
    """A card row plus its inner title line; rows are stacked from y=0.16*H."""
    top = int(H * 0.16) + i * ROW_H
    bounds = (0, top, W, top + ROW_H - 10)
    return [node(bounds, desc=""), node((40, top + 20, 900, top + 90), clickable=False, text=title)]


def home(titles, hide_from=None):
    """Dump of Home with one row per title; rows whose top is past the 0.7*H card band are not thread cards."""
    out = []
    for i, t in enumerate(titles):
        out += row(i, t)
    return out


RECEIPT = [
    node((20, 2000, 1060, 2100), clickable=False, desc="Snoozed", rid="z0-swipe-receipt"),
    node((900, 2010, 1050, 2090), desc="Undo"),
]


class Session:
    """Scripted device: titles are the thread list; row 0 is swiped away -> receipt; tapping Undo restores it."""

    def __init__(self, titles):
        self.all = list(titles)
        self.swiped = None
        self.dumps = 0
        self.taps = []

    def swipe_row0(self):
        self.swiped = self.all.pop(0)

    def dump(self):
        self.dumps += 1
        return home(self.all) + (RECEIPT if self.swiped else [])

    def tap(self, x, y):
        self.taps.append((x, y))
        if self.swiped and (x, y) == RECEIPT[1].center:
            self.all.insert(0, self.swiped)
            self.swiped = None


class FullViewport(unittest.TestCase):
    """r36 evidence: 36 threads, 7 visible in CARD_BAND -> cards_before 7, cards_after 7."""

    def titles(self, n):
        return [f"thread {i} title" for i in range(n)]

    def test_band_is_actually_full_with_ten_cards(self):
        s = Session(self.titles(10))
        self.assertEqual(len(c.thread_cards(s.dump(), W, H)), 7)

    def test_ten_card_list_restored_by_fingerprint(self):
        s = Session(self.titles(10))
        pre = s.dump()
        fp = c.card_fingerprint(pre, c.thread_cards(pre, W, H)[0])
        s.swipe_row0()
        post = s.dump()
        nodes, rec = c.undo_swipe(s, W, H, nodes=post, sleep=lambda _s: None, swiped_fp=fp)
        self.assertEqual((rec["cards_before"], rec["cards_after"]), (7, 7))
        self.assertTrue(rec["undone"])
        self.assertTrue(rec["fingerprint_back"])
        self.assertTrue(rec["receipt_gone"])
        self.assertTrue(rec["restored"])

    def test_ten_card_list_without_fingerprint_cannot_pass(self):
        s = Session(self.titles(10))
        s.swipe_row0()
        _, rec = c.undo_swipe(s, W, H, nodes=s.dump(), sleep=lambda _s: None)
        self.assertTrue(rec["undone"])
        self.assertFalse(rec["restored"])

    def test_ten_card_list_undo_tap_that_does_nothing_fails(self):
        s = Session(self.titles(10))
        pre = s.dump()
        fp = c.card_fingerprint(pre, c.thread_cards(pre, W, H)[0])
        s.swipe_row0()
        post = s.dump()
        s.tap = lambda x, y: None  # Undo is dead: card never returns, receipt stays
        _, rec = c.undo_swipe(s, W, H, nodes=post, sleep=lambda _s: None, swiped_fp=fp)
        self.assertFalse(rec["restored"])

    def test_duplicate_titles_do_not_fake_a_restore(self):
        s = Session(["same"] * 10)
        pre = s.dump()
        fp = c.card_fingerprint(pre, c.thread_cards(pre, W, H)[0])
        s.swipe_row0()
        s.tap = lambda x, y: None
        _, rec = c.undo_swipe(s, W, H, nodes=s.dump(), sleep=lambda _s: None, swiped_fp=fp)
        self.assertFalse(rec["fingerprint_back"])
        self.assertFalse(rec["restored"])


class SmallList(unittest.TestCase):
    def test_two_card_list_restored_by_count(self):
        s = Session(["Fix login bug", "Second thread"])
        s.swipe_row0()
        nodes, rec = c.undo_swipe(s, W, H, nodes=s.dump(), sleep=lambda _s: None)
        self.assertEqual((rec["cards_before"], rec["cards_after"]), (1, 2))
        self.assertTrue(rec["restored"])
        self.assertEqual(len(c.thread_cards(nodes, W, H)), 2)

    def test_two_card_list_with_fingerprint(self):
        s = Session(["Fix login bug", "Second thread"])
        pre = s.dump()
        fp = c.card_fingerprint(pre, c.thread_cards(pre, W, H)[0])
        s.swipe_row0()
        _, rec = c.undo_swipe(s, W, H, nodes=s.dump(), sleep=lambda _s: None, swiped_fp=fp)
        self.assertTrue(rec["restored"] and rec["fingerprint_back"])

    def test_receipt_that_stays_means_not_restored(self):
        s = Session(["a card", "b card"])
        s.swipe_row0()
        orig = s.tap

        def tap_then_keep_receipt(x, y):
            orig(x, y)
            s.swiped = "a card"  # card is back but the receipt is still shown
            s.all = ["a card", "b card"]

        s.tap = tap_then_keep_receipt
        _, rec = c.undo_swipe(s, W, H, nodes=s.dump(), sleep=lambda _s: None)
        self.assertFalse(rec["receipt_gone"])
        self.assertFalse(rec["restored"])


class Timing(unittest.TestCase):
    def test_passed_nodes_are_used_without_a_redundant_dump_before_tap(self):
        s = Session(["x one", "y two"])
        s.swipe_row0()
        post = s.dump()
        s.dumps = 0
        order = []
        s.tap = lambda x, y: order.append(("tap", s.dumps))
        c.undo_swipe(s, W, H, nodes=post, sleep=lambda _s: None)
        self.assertEqual(order, [("tap", 0)])  # tapped with zero extra dumps first

    def test_script_undoes_from_post_swipe_dump_before_shots_or_focus(self):
        src = E2E.read_text()
        for marker in ("Snooze\n", "Settle\n"):
            i = src.index(marker)
            post = src.index("post_nodes = s.dump()", i)
            undo = src.index("undo_swipe(s, width, height, nodes=post_nodes", post)
            between = src[post:undo]
            self.assertNotIn("shot(", between)
            self.assertNotIn("focus(", between)
            self.assertNotIn("s.dump()", between.replace("post_nodes = s.dump()", ""))
            self.assertIn("swiped_fp=swiped_fp", src[undo : undo + 120])


class FindUndo(unittest.TestCase):
    def test_case_insensitive_label_text_desc(self):
        for kw in ({"desc": "UNDO"}, {"text": "Undo"}, {"desc": " undo "}):
            self.assertIsNotNone(c.find_undo([node((0, 0, 9, 9), **kw)]), kw)

    def test_child_text_inside_receipt_returns_clickable_holder(self):
        rec = node((0, 100, 1000, 200), clickable=False, rid="z0-swipe-receipt")
        holder = node((800, 110, 990, 190), clickable=True)
        txt = node((820, 130, 900, 170), clickable=False, text="Undo")
        self.assertIs(c.find_undo([rec, holder, txt]), holder)

    def test_child_text_inside_receipt_without_holder_returns_child(self):
        rec = node((0, 100, 1000, 200), clickable=False, rid="z0-swipe-receipt")
        txt = node((820, 130, 900, 170), clickable=False, text="Undo")
        self.assertIs(c.find_undo([rec, txt]), txt)

    def test_ignores_undone_and_non_receipt_non_clickable(self):
        self.assertIsNone(c.find_undo([node((0, 0, 9, 9), desc="Undone"), node((0, 0, 9, 9), clickable=False, text="Undo")]))


class Fake:
    def __init__(self):
        self.cmds, self.tapped = [], []
        self.pages = []

    def sh(self, cmd, timeout=20):
        self.cmds.append(cmd)
        return "Success\n"

    def dump(self):
        return self.pages.pop(0) if self.pages else []

    def tap(self, x, y):
        self.tapped.append((x, y))


class CleanStart(unittest.TestCase):
    def test_pm_clear_then_grant_notifications(self):
        f = Fake()
        rec = c.clean_app_state(f.sh, "com.z0.app")
        self.assertEqual(f.cmds[0], "pm clear com.z0.app")
        self.assertEqual(f.cmds[1], "pm grant com.z0.app android.permission.POST_NOTIFICATIONS")
        self.assertEqual(rec["pm_clear"], "Success")

    def test_dismisses_permission_modal_after_clear(self):
        f = Fake()
        allow = node((300, 1500, 800, 1600), text="Allow")
        f.pages = [[], ]
        nodes, tapped = c.dismiss_blockers(f, [allow], sleep=lambda _s: None)
        self.assertEqual(tapped, ["Allow"])
        self.assertEqual(f.tapped, [allow.center])

    def test_no_modal_no_tap_and_bounded(self):
        f = Fake()
        ok = node((0, 0, 9, 9), text="Some thread")
        _, tapped = c.dismiss_blockers(f, [ok], sleep=lambda _s: None)
        self.assertEqual((tapped, f.tapped), ([], []))
        stuck = node((0, 0, 100, 100), text="OK")
        f2 = Fake()
        f2.dump = lambda: [stuck]
        _, tapped2 = c.dismiss_blockers(f2, [stuck], attempts=3, sleep=lambda _s: None)
        self.assertEqual(len(tapped2), 3)

    def test_script_clears_only_with_showcase_fixture_before_launch(self):
        src = E2E.read_text()
        tree = ast.parse(src)
        guarded = [
            n for n in ast.walk(tree)
            if isinstance(n, ast.If) and "showcase_fixture" in ast.unparse(n.test) and "clean_app_state" in ast.unparse(n)
        ]
        self.assertTrue(guarded, "clean_app_state must sit under `if args.showcase_fixture`")
        self.assertEqual(src.count("clean_app_state(s.sh, PKG)"), 1)
        self.assertLess(src.index("clean_app_state(s.sh, PKG)"), src.index("s.launch(COMPONENT, PKG, launch_extra)"))
        self.assertLess(src.index("am force-stop"), src.index("clean_app_state(s.sh, PKG)"))


class FixtureStderr(unittest.TestCase):
    def test_stderr_goes_to_log_file_not_devnull(self):
        import io
        import tempfile

        seen = {}
        good = '{"ports":[4101],"extra":"json-uri:[\\"a\\"]"}\n'

        class P:
            stdout = io.StringIO(good)

            def poll(self):
                return 0

        def popen(argv, **kw):
            seen.update(kw)
            return P()

        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "fixture.stderr.log"
            proc, info = c.start_fixture("/repo", "/tmp/fx", popen=popen, stderr_path=path)
            self.assertNotEqual(seen["stderr"], c.subprocess.DEVNULL)
            seen["stderr"].write(b"boom\n")
            c.stop_fixture(proc)
            self.assertTrue(seen["stderr"].closed)
            self.assertEqual(path.read_bytes(), b"boom\n")

    def test_default_stays_devnull_and_script_passes_log_path(self):
        seen = {}

        class P:
            import io as _io
            stdout = _io.StringIO('{"ports":[1],"extra":"x"}\n')

        c.start_fixture("/repo", "/tmp/fx", popen=lambda a, **k: (seen.update(k), P())[1])
        self.assertEqual(seen["stderr"], c.subprocess.DEVNULL)
        self.assertIn('stderr_path=out / "fixture.stderr.log"', E2E.read_text())


if __name__ == "__main__":
    unittest.main()
