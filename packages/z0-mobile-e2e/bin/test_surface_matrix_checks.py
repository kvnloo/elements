"""Run: python3 -m unittest packages/z0-mobile-e2e/bin/test_surface_matrix_checks.py  (stdlib only)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import surface_matrix_checks as smc  # noqa: E402

H = 2340
DPI = 2.625 * 1.0  # px per dp; 44dp = 115.5px


class N:
    def __init__(self, label="", bounds=(0, 100, 500, 260), enabled=True, clickable=False, editable=False):
        self.label = label
        self.text = label
        self.bounds = bounds
        self.enabled = enabled
        self.clickable = clickable
        self.editable = editable


class Disabled(unittest.TestCase):
    def test_label_inside_disabled_button_is_disabled(self):
        button = N("", (0, 1000, 600, 1130), enabled=False, clickable=True)
        label = N("Clear 0 B", (100, 1030, 300, 1100))
        self.assertTrue(smc.is_disabled(label, [button, label]))

    def test_label_outside_disabled_button_is_live(self):
        button = N("", (0, 1000, 600, 1130), enabled=False, clickable=True)
        other = N("Studio Mac", (0, 1300, 300, 1360))
        self.assertFalse(smc.is_disabled(other, [button, other]))

    def test_enabled_label_in_enabled_parent_is_live(self):
        parent = N("", (0, 1000, 600, 1130), clickable=True)
        label = N("Continue", (100, 1030, 300, 1100))
        self.assertFalse(smc.is_disabled(label, [parent, label]))

    def test_disabled_node_itself(self):
        self.assertTrue(smc.is_disabled(N("x", enabled=False), []))


class TouchTargets(unittest.TestCase):
    def test_short_mid_screen_target_fails(self):
        n = N("Right hand", (0, 1000, 900, 1067), clickable=True)  # 25.5dp
        self.assertEqual(smc.small_touch_targets([n], DPI, H), [["Right hand", 25.5]])

    def test_target_cut_by_bottom_edge_is_skipped(self):
        about = N("About", (0, H - 23, 900, H), clickable=True)  # 8.8dp visible slice
        self.assertEqual(smc.small_touch_targets([about], DPI, H), [])

    def test_target_cut_by_top_edge_is_skipped(self):
        self.assertEqual(smc.small_touch_targets([N("x", (0, -60, 900, 10), clickable=True)], DPI, H), [])

    def test_disabled_small_target_is_skipped(self):
        self.assertEqual(smc.small_touch_targets([N("x", (0, 1000, 900, 1067), enabled=False, clickable=True)], DPI, H), [])

    def test_44dp_target_passes(self):
        self.assertEqual(smc.small_touch_targets([N("ok", (0, 1000, 900, 1116), clickable=True)], DPI, H), [])


class Ellipsis(unittest.TestCase):
    def test_edit_text_placeholder_is_intentional(self):
        ph = N("Describe a UI glitch, reach issue, or UX…", editable=True)
        self.assertEqual(smc.ellipsis_nodes([ph]), [])

    def test_sample_pairing_url_is_intentional(self):
        self.assertEqual(smc.ellipsis_nodes([N("z0live://pair?url=...&token=...")]), [])
        self.assertEqual(smc.ellipsis_nodes([N("https://studio.<tailnet>.ts.net:43290/?m…")]), [])

    def test_clipped_button_label_still_fails(self):
        self.assertEqual(smc.ellipsis_nodes([N("Continue conversation in Hermes th…", clickable=True)]), ["Continue conversation in Hermes th…"])

    def test_clipped_header_still_fails(self):
        self.assertEqual(smc.ellipsis_nodes([N("Settings and pre...")]), ["Settings and pre..."])


class Allowlist(unittest.TestCase):
    def test_every_entry_has_reason_and_known_checks(self):
        for sid, entry in smc.ALLOWLIST.items():
            self.assertTrue(entry["reason"].strip(), sid)
            self.assertTrue(set(entry["skip"]) <= set(smc.ALL_CHECKS), sid)

    def test_unlisted_surface_skips_nothing(self):
        self.assertEqual(smc.skipped_checks("route:Settings"), ())
        self.assertIsNone(smc.allowlist_reason("route:Settings"))

    def test_listed_surfaces(self):
        for sid in ("route:ComponentCatalog", "route:ConnectOnboarding", "route:SettingsAuth"):
            self.assertTrue(smc.skipped_checks(sid), sid)

    def test_not_found_is_probed_not_allowlisted(self):
        self.assertNotIn("route:NotFound", smc.ALLOWLIST)
        self.assertEqual(smc.probe_link("elements://*"), "elements://" + smc.NOT_FOUND_PROBE)
        self.assertEqual(smc.probe_link("elements://settings/about"), "elements://settings/about")


if __name__ == "__main__":
    unittest.main()
