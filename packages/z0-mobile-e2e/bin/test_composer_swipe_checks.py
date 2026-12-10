"""Offline tests: python3 -m unittest packages/z0-mobile-e2e/bin/test_composer_swipe_checks.py"""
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
has_cards = lambda ns: any(n is CARD for n in ns)  # noqa: E731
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


if __name__ == "__main__":
    unittest.main()
