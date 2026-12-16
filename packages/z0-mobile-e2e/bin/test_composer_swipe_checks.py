"""Offline tests: python3 -m unittest packages/z0-mobile-e2e/bin/test_composer_swipe_checks.py"""
import json
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
import composer_swipe_checks as c  # noqa: E402


def node(rid="", desc="", text="", clickable=True, bounds=(100, 1500, 500, 1600)):
    n = SimpleNamespace(rid=rid, desc=desc, text=text, clickable=clickable, bounds=bounds)
    n.label = text or desc
    n.center = ((bounds[0] + bounds[2]) // 2, (bounds[1] + bounds[3]) // 2)
    return n


class FakeSession:
    def __init__(self, dumps):
        self.dumps, self.calls = list(dumps), []

    def tap(self, x, y):
        self.calls.append(("tap", x, y))

    def swipe(self, *a):
        self.calls.append(("swipe", *a))

    def dump(self):
        return self.dumps.pop(0)


CARD = node(desc="thread", bounds=(0, 400, 1000, 600))
def has_cards(ns):
    return any(n is CARD for n in ns)
nosleep = lambda _s: None  # noqa: E731


class Matcher(unittest.TestCase):
    def test_resource_id(self):
        self.assertTrue(c.is_threads_handle(node(rid="com.z0:id/threads-handle")))

    def test_show_threads_desc_case_insensitive(self):
        self.assertTrue(c.is_threads_handle(node(desc="Show threads, 51")))
        self.assertTrue(c.is_threads_handle(node(desc="show THREADS, 3")))

    def test_threads_text(self):
        self.assertTrue(c.is_threads_handle(node(text="Threads \u00b7 51")))
        self.assertFalse(c.is_threads_handle(node(text="Threads")))

    def test_non_clickable_ignored(self):
        self.assertFalse(c.is_threads_handle(node(rid="threads-handle", clickable=False)))
        self.assertIsNone(c.find_threads_handle([node(desc="Show threads, 51", clickable=False)]))

    def test_degenerate_bounds_ignored(self):
        self.assertFalse(c.is_threads_handle(node(rid="threads-handle", bounds=(0, 0, 0, 0))))


class Reveal(unittest.TestCase):
    def test_already_revealed_noop(self):
        s = FakeSession([])
        nodes = [CARD]
        out, rec = c.reveal_threads(s, nodes, 1080, 2340, has_cards, sleep=nosleep)
        self.assertIs(out, nodes)
        self.assertEqual(rec["detected"], False)
        self.assertEqual(s.calls, [])

    def test_tap_reveals(self):
        h = node(desc="Show threads, 51")
        s = FakeSession([[CARD]])
        out, rec = c.reveal_threads(s, [h], 1080, 2340, has_cards, sleep=nosleep)
        self.assertEqual(s.calls, [("tap", *h.center)])
        self.assertEqual((rec["method"], rec["revealed"]), ("tap", True))
        self.assertEqual(out, [CARD])

    def test_swipe_fallback_once(self):
        h = node(text="Threads \u00b7 51")
        s = FakeSession([[h], [CARD]])
        out, rec = c.reveal_threads(s, [h], 1080, 2340, has_cards, sleep=nosleep)
        self.assertEqual([x[0] for x in s.calls], ["tap", "swipe"])
        self.assertEqual((rec["method"], rec["revealed"]), ("tap+swipe", True))

    def test_still_stuck_reports_not_revealed(self):
        h = node(rid="threads-handle")
        s = FakeSession([[h], [h]])
        _, rec = c.reveal_threads(s, [h], 1080, 2340, has_cards, sleep=nosleep)
        self.assertEqual(len(s.calls), 2)
        self.assertFalse(rec["revealed"])


class ThreadCards(unittest.TestCase):
    def test_hermes_and_draft_rows_skipped(self):
        real = node(desc="Fix login bug", bounds=(0, 700, 1000, 900))
        hermes = node(desc="Hermes \u00b7 session", bounds=(0, 500, 1000, 700))
        draft = node(desc="Draft", bounds=(0, 900, 1000, 1100))
        self.assertEqual(c.thread_cards([hermes, real, draft], 1000, 2340), [real])


FIXTURES = Path(__file__).resolve().parent / "fixtures"


def load_nodes(name):
    """Real font-scale 2.0 uiautomator dumps (1080x2340) captured by r49a: label/rid/bounds/clickable per node."""
    data = json.loads((FIXTURES / name).read_text())
    nodes = []
    for d in data["nodes"]:
        n = SimpleNamespace(rid=d["rid"], desc="", text="", clickable=d["clickable"], bounds=tuple(d["bounds"]), label=d["label"])
        n.center = ((n.bounds[0] + n.bounds[2]) // 2, (n.bounds[1] + n.bounds[3]) // 2)
        nodes.append(n)
    return nodes, frozenset(data.get("fp") or ())


class FontScale2xUndo(unittest.TestCase):
    W, H = 1080, 2340

    def test_shelf_headers_not_cards_at_2x(self):
        nodes = [
            node(text="2 working threads", bounds=(0, 1461, 1080, 1588)),
            node(text="2 snoozed threads", bounds=(0, 1588, 1080, 1715)),
            node(text="1 settled thread", bounds=(0, 1000, 1080, 1127)),
            node(text="Put the command center in your pocket, 28m", bounds=(42, 626, 1038, 1035)),
            node(text="Make boot logs oddly beautiful, 40m", bounds=(42, 1046, 1038, 1455)),
        ]
        self.assertEqual([n.label for n in c.thread_cards(nodes, self.W, self.H)], [nodes[3].label, nodes[4].label])

    def test_real_dumps_count_cards_without_headers(self):
        post_swipe, _ = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        # 2 rows in the band before undo, 3 after: the 4 -> 3 that failed `restored` was the two 127px shelf headers.
        self.assertEqual(len(c.thread_cards(post_swipe, self.W, self.H)), 2)
        self.assertEqual(len(c.thread_cards(post_undo, self.W, self.H)), 3)

    def test_card_above_band_is_found_by_fingerprint_not_by_swipe_targeting(self):
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        suspense = [n for n in post_undo if n.label.startswith("Make Suspense")][0]
        self.assertNotIn(suspense, c.thread_cards(post_undo, self.W, self.H))  # top=206 < 0.15h: swipe band unchanged
        self.assertTrue(c.fingerprint_present(frozenset({"make suspense transitions buttery, 19m"}), post_undo, self.W, self.H))
        # Relative age ticking 18m -> 19m mid-swipe must still match the same card; unrelated titles must not.
        self.assertTrue(c.fingerprint_present(frozenset({"make suspense transitions buttery, 18m"}), post_undo, self.W, self.H))
        self.assertFalse(c.fingerprint_present(frozenset({"unrelated thread title, 19m"}), post_undo, self.W, self.H))
        self.assertFalse(c.fingerprint_present(frozenset({"19m"}), post_undo, self.W, self.H))

    def test_undo_restored_on_real_2x_dumps(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        _, rec = c.undo_swipe(FakeSession([post_undo]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertTrue(rec["undone"])
        self.assertTrue(rec["receipt_gone"])
        # The recorded fp says "18m", the restored row now reads "19m": stripping the relative age keeps fingerprint_back true.
        self.assertTrue(rec["fingerprint_back"], rec)
        self.assertEqual((rec["cards_before"], rec["cards_after"]), (2, 3))
        self.assertTrue(rec["restored"], rec)

    def test_full_viewport_minute_tick_still_proves_restore(self):
        # Reproduces R52b composer-run-1 (0.65x full viewport, cards_before == cards_after == 2, "9m" -> "10m").
        pre_row0 = node(desc="Make remote coding feel local, 9m", bounds=(42, 1415, 1038, 1577))
        pre_row0_title = node(text="Make remote coding feel local", clickable=False, bounds=(193, 1425, 850, 1490))
        pre_row0_age = node(text="9m", clickable=False, bounds=(900, 1425, 1000, 1490))
        row1 = node(desc="Make Suspense transitions buttery, 18m", bounds=(42, 1587, 1038, 1749))
        row2 = node(desc="Put the command center in your pocket, 27m", bounds=(42, 1587, 1038, 1749))
        pre_nodes = [pre_row0, pre_row0_title, pre_row0_age, row1]
        fp = c.card_fingerprint(pre_nodes, pre_row0)
        self.assertEqual(fp, frozenset({"make remote coding feel local"}))
        receipt = node(rid="com.z0:id/z0-swipe-receipt", clickable=False, bounds=(32, 1850, 1048, 1980))
        undo_btn = node(text="Undo", bounds=(820, 1870, 1000, 1960))
        post_swipe = [node(desc="Make Suspense transitions buttery, 18m", bounds=(42, 1415, 1038, 1577)), row2, receipt, undo_btn]
        post_undo = [
            node(desc="Make remote coding feel local, 10m", bounds=(42, 1415, 1038, 1577)),
            node(text="Make remote coding feel local", clickable=False, bounds=(193, 1425, 850, 1490)),
            node(text="10m", clickable=False, bounds=(900, 1425, 1000, 1490)),
            row1,
        ]
        _, rec = c.undo_swipe(FakeSession([post_undo]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertEqual((rec["cards_before"], rec["cards_after"]), (2, 2))
        self.assertTrue(rec["fingerprint_back"], rec)
        self.assertTrue(rec["restored"], rec)

    def test_sibling_swipe_underlay_labels_do_not_poison_fingerprint(self):
        # Reproduces R52b 2e11d98 composer-run-1/2: FsdDump intermittently emits ThreadCardSwipe's clipped sibling
        # underlay TextViews ("Snooze", "Settle") geometrically inside card.bounds before swipe, then omits them after Undo.
        pre_row0 = node(desc="Make remote coding feel local ✦, 8m", bounds=(42, 1415, 1038, 1577))
        pre_nodes = [
            pre_row0,
            node(text="Make remote coding feel local ✦", clickable=False, bounds=(123, 1438, 958, 1478)),
            node(text="Snooze", clickable=False, bounds=(48, 1482, 150, 1512)),
            node(text="Settle", clickable=False, bounds=(48, 1482, 150, 1512)),
            node(desc="Make Suspense transitions buttery, 18m", bounds=(42, 1587, 1038, 1749)),
        ]
        fp = c.card_fingerprint(pre_nodes, pre_row0)
        self.assertNotIn("snooze", fp)
        self.assertNotIn("settle", fp)
        self.assertIn("make remote coding feel local ✦", fp)
        receipt = node(rid="com.z0:id/z0-swipe-receipt", clickable=False, bounds=(32, 1850, 1048, 1980))
        undo_btn = node(text="Undo", bounds=(820, 1870, 1000, 1960))
        post_swipe = [
            node(desc="Make Suspense transitions buttery, 18m", bounds=(42, 1415, 1038, 1577)),
            node(desc="Put the command center in your pocket, 27m", bounds=(42, 1587, 1038, 1749)),
            receipt,
            undo_btn,
        ]
        post_undo = [
            node(desc="Make remote coding feel local ✦, 9m", bounds=(42, 1415, 1038, 1577)),
            node(text="Make remote coding feel local ✦", clickable=False, bounds=(123, 1438, 958, 1478)),
            node(desc="Make Suspense transitions buttery, 18m", bounds=(42, 1587, 1038, 1749)),
        ]
        _, rec = c.undo_swipe(FakeSession([post_undo]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertEqual((rec["cards_before"], rec["cards_after"]), (2, 2))
        self.assertTrue(rec["fingerprint_back"], rec)
        self.assertTrue(rec["restored"], rec)

    def test_fingerprint_back_for_card_above_band(self):
        post_swipe, _ = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        fp = frozenset({"make suspense transitions buttery, 19m"})
        _, rec = c.undo_swipe(FakeSession([post_undo]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertTrue(rec["fingerprint_back"], rec)
        self.assertTrue(rec["restored"], rec)

    def test_negative_control_card_still_missing_after_undo(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        # Same post-undo dump without the Suspense row or the third persisted row: nothing came back.
        gone = [n for n in post_undo if not n.label.startswith(("Make Suspense", "Make boot logs"))]
        _, rec = c.undo_swipe(FakeSession([gone]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=frozenset({"make suspense transitions buttery, 19m"}))
        self.assertTrue(rec["undone"])
        self.assertFalse(rec["fingerprint_back"], rec)
        self.assertFalse(rec["restored"], rec)

    def test_receipt_still_present_is_never_restored(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        _, rec = c.undo_swipe(FakeSession([post_swipe]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertFalse(rec["receipt_gone"], rec)
        self.assertFalse(rec["restored"], rec)


class UndoTimingBudget(unittest.TestCase):
    """R51b attempt0-flaky: swipe(0.8s) + dump + screencap(1.5-2.5s) ran into the 5s receipt, so Undo tapped a dead bar."""

    W, H = 1080, 2340
    # Slowest observed path the harness takes before tapping: sleep 0.4 + screencap 2.5 + fresh dump ~1.5.
    WORST_PATH_S = 0.4 + 2.5 + 1.5

    def test_budget_is_inside_the_app_receipt_window(self):
        ts = (Path(__file__).resolve().parents[3] / "apps/mobile/src/z0/swipe/swipeReceipt.ts").read_text()
        ms = int(re.search(r"export const RECEIPT_MS = ([\d_]+);", ts).group(1).replace("_", ""))
        self.assertEqual(c.RECEIPT_MS * 1000, ms)
        self.assertLess(c.UNDO_BUDGET_S, c.RECEIPT_MS)
        self.assertLessEqual(self.WORST_PATH_S + 1.0, c.UNDO_BUDGET_S)  # +1s: the tap itself and adb jitter

    def test_tap_inside_budget_still_undoes(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        s = FakeSession([post_undo])
        _, rec = c.undo_swipe(s, self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp,
                              swiped_at=100.0, clock=lambda: 100.0 + self.WORST_PATH_S)
        self.assertTrue(rec["undone"])
        self.assertFalse(rec["window_missed"])
        self.assertEqual(rec["elapsed_s"], round(self.WORST_PATH_S, 2))
        self.assertEqual(sum(1 for call in s.calls if call[0] == "tap"), 1)

    def test_window_missed_never_taps_the_list_underneath(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        s = FakeSession([])
        _, rec = c.undo_swipe(s, self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp,
                              swiped_at=100.0, clock=lambda: 100.0 + c.UNDO_BUDGET_S + 0.01)
        self.assertTrue(rec["window_missed"], rec)
        self.assertFalse(rec["undone"], rec)
        self.assertFalse(rec["restored"], rec)
        self.assertEqual(s.calls, [])

    def test_no_clock_keeps_old_behaviour(self):
        post_swipe, fp = load_nodes("font2x-long-1-post-swipe.nodes.json")
        post_undo, _ = load_nodes("font2x-long-2-post-undo.nodes.json")
        _, rec = c.undo_swipe(FakeSession([post_undo]), self.W, self.H, nodes=post_swipe, sleep=nosleep, swiped_fp=fp)
        self.assertTrue(rec["undone"])
        self.assertNotIn("elapsed_s", rec)

    def test_e2e_captures_receipt_before_the_fresh_dump(self):
        src = (Path(__file__).resolve().parent / "composer-swipe-e2e.py").read_text()
        short = src[src.index("Snooze\n"):src.index('check("swipe-short"')]
        self.assertLess(short.index('shot("swipe-short-receipt")'), short.index("post_nodes = s.dump()"))
        self.assertIn("swiped_at=swiped_at", short)

    def test_swipe_cancel_stays_below_force_touch_hold_threshold(self):
        ts = (Path(__file__).resolve().parents[3] / "apps/mobile/src/z0/thread/threadPreviewLogic.ts").read_text()
        hold_ms = int(re.search(r"export const FORCE_TOUCH_HOLD_MS = (\d+);", ts).group(1))
        src = (Path(__file__).resolve().parent / "composer-swipe-e2e.py").read_text()
        m = re.search(r"s\.swipe\(x0,\s*y,\s*x0 \+ int\(28 \* dp\),\s*y,\s*(\d+)\)", src)
        self.assertIsNotNone(m)
        self.assertLess(int(m.group(1)), hold_ms)


if __name__ == "__main__":
    unittest.main()
