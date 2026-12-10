"""Run: python3 -m unittest packages/z0-mobile-e2e/bin/test_shell_checks.py  (stdlib only)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shell_checks as sc  # noqa: E402


class N:
    def __init__(self, label, bottom=500):
        self.label = label
        self.bounds = (0, bottom - 40, 100, bottom)


H = 2340
THREADS = sc.tree_signature([N("Threads"), N("Show threads, 0", 1631), N("", 900), N("clock", 50)], H)
PULLS = sc.tree_signature([N("Pull requests"), N("Pulls empty", 800)], H)


class ShellChecks(unittest.TestCase):
    def test_signature_skips_status_bar_and_unlabelled(self):
        self.assertEqual(THREADS, frozenset({"Threads", "Show threads, 0"}))

    def test_calm_home_switch_1_88_pct_passes(self):  # the real canary: 1.8845% used to FAIL at >3.0
        ok, d = sc.page_switched(THREADS, PULLS, 1.8845)
        self.assertTrue(ok, d)

    def test_frozen_screen_fails(self):
        ok, d = sc.page_switched(THREADS, THREADS, 0.0)
        self.assertFalse(ok, d)

    def test_pixel_flicker_without_tree_change_fails(self):
        ok, _ = sc.page_switched(THREADS, THREADS, 5.0)
        self.assertFalse(ok)

    def test_tree_change_without_repaint_fails(self):
        ok, _ = sc.page_switched(THREADS, PULLS, 0.2)
        self.assertFalse(ok)

    def test_pixel_gate_is_strictly_greater_than_1(self):
        self.assertFalse(sc.page_switched(THREADS, PULLS, 1.0)[0])
        self.assertTrue(sc.page_switched(THREADS, PULLS, 1.01)[0])

    def test_restore_passes_when_tree_and_pixels_match(self):
        self.assertTrue(sc.page_restored(THREADS, THREADS, 0.0)[0])

    def test_restore_fails_when_tab_not_restored_even_if_pixels_close(self):
        self.assertFalse(sc.page_restored(THREADS, PULLS, 0.0)[0])

    def test_restore_fails_on_pixel_drift(self):
        self.assertFalse(sc.page_restored(THREADS, THREADS, 1.88)[0])


if __name__ == "__main__":
    unittest.main()
