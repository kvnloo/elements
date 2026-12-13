import unittest
from types import SimpleNamespace as N

import surface_matrix_poll as p

PKG = "com.x.app"
RAW_OK = f'<hierarchy><node package="{PKG}"/></hierarchy>'


def node(text="a", cls="android.widget.TextView", desc="", bounds=(0, 0, 10, 10)):
    return N(cls=cls, text=text, desc=desc, bounds=bounds, label=text or desc)


class Clock:
    def __init__(self):
        self.t = 0.0
        self.sleeps = []

    def now(self):
        return self.t

    def sleep(self, d):
        self.sleeps.append(d)
        self.t += d


def run(dumps, raw=RAW_OK, **kw):
    """dumps: list of node lists (last repeats). Dumps cost 0 s of fake time."""
    c = Clock()
    it = iter(range(10**6))

    def dump():
        return dumps[min(next(it), len(dumps) - 1)]

    res = p.wait_ready(dump, lambda: raw, PKG, clock=c.now, sleep=c.sleep, **kw)
    return res, c


class PollTests(unittest.TestCase):
    def test_floor_respected_when_stable_immediately(self):
        (waited, why), _ = run([[node()]])
        self.assertEqual(why, "ready")
        self.assertGreaterEqual(waited, 1.5)
        self.assertLess(waited, 2.01)

    def test_early_exit_on_two_identical_dumps_after_floor(self):
        (waited, why), _ = run([[node("x")]])
        self.assertEqual((why, waited), ("ready", 1.5))
        self.assertLess(waited, p.CAP_S)

    def test_spinner_keeps_polling_until_gone(self):
        spin = [node(), node(cls="android.widget.ProgressBar", text="")]
        (waited, why), _ = run([spin] * 6 + [[node()]])
        self.assertEqual(why, "ready")
        self.assertGreater(waited, 2.5)

    def test_spinner_forever_hits_cap(self):
        (waited, why), _ = run([[node(cls="android.widget.ProgressBar")]])
        self.assertEqual((why, waited), ("cap", 5.0))

    def test_loading_text_is_spinner(self):
        (waited, why), _ = run([[node("Loading...")]])
        self.assertEqual((why, waited), ("cap", 5.0))

    def test_reconnect_and_loading_texts_are_not_ready(self):
        for text in ("Retrying connection…", "Reconnecting to Moonbase Terminal...", "Checking file access...",
                     "Reading from Linked…", "Loading branches..."):
            (waited, why), _ = run([[node(text)]])
            self.assertEqual((why, waited), ("cap", 5.0), text)

    def test_changing_tree_hits_cap_cleanly(self):
        n = iter(range(10**6))
        c = Clock()
        res = p.wait_ready(lambda: [node(str(next(n)))], lambda: RAW_OK, PKG, clock=c.now, sleep=c.sleep)
        self.assertEqual(res, (5.0, "cap"))
        self.assertAlmostEqual(sum(c.sleeps), 5.0)

    def test_bounds_change_counts_as_unstable(self):
        n = iter(range(10**6))
        c = Clock()
        res = p.wait_ready(lambda: [node(bounds=(0, 0, 10, next(n)))], lambda: RAW_OK, PKG,
                           clock=c.now, sleep=c.sleep)
        self.assertEqual(res[1], "cap")

    def test_empty_dump_keeps_polling(self):
        (waited, why), _ = run([[]])
        self.assertEqual((why, waited), ("cap", 5.0))
        (waited, why), _ = run([[]] * 5 + [[node()]])
        self.assertEqual(why, "ready")
        self.assertGreater(waited, 2.0)

    def test_wrong_package_or_empty_raw_never_ready(self):
        for raw in ("", '<node package="com.android.launcher"/>'):
            (waited, why), _ = run([[node()]], raw=raw)
            self.assertEqual((why, waited), ("cap", 5.0))

    def test_cap_never_exceeded_with_odd_interval(self):
        (waited, why), c = run([[]], interval=0.7)
        self.assertEqual(why, "cap")
        self.assertLessEqual(sum(c.sleeps), 5.0 + 1e-9)


class RetryFailedTests(unittest.TestCase):
    CELLS = [{"cell": "a|l|1.0", "pass": True}, {"cell": "b|l|1.0", "pass": False},
             {"cell": "c|l|1.0", "pass": True}]

    def test_default_skips_everything_captured(self):
        self.assertEqual(p.resume_done(self.CELLS), {"a|l|1.0", "b|l|1.0", "c|l|1.0"})

    def test_retry_failed_omits_failures(self):
        self.assertEqual(p.resume_done(self.CELLS, retry_failed=True), {"a|l|1.0", "c|l|1.0"})

    def test_upsert_replaces_failed_preserves_passing_no_dupes(self):
        cells = [dict(c) for c in self.CELLS]
        p.upsert_cell(cells, {"cell": "b|l|1.0", "pass": True, "fixed": 1})
        p.upsert_cell(cells, {"cell": "d|l|1.0", "pass": True})
        self.assertEqual([c["cell"] for c in cells], ["a|l|1.0", "b|l|1.0", "c|l|1.0", "d|l|1.0"])
        self.assertEqual(cells[1], {"cell": "b|l|1.0", "pass": True, "fixed": 1})
        self.assertEqual(cells[0], self.CELLS[0])
        self.assertEqual(cells[2], self.CELLS[2])


if __name__ == "__main__":
    unittest.main()
