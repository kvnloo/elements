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


W = 1080
SCRIM = (20, 20, 20)
SHEET = (250, 250, 250)


class Sheet(unittest.TestCase):
    def rows(self, top):
        return [SCRIM] * top + [SHEET] * (H - top)

    def test_finds_sheet_top_below_scrim(self):
        self.assertEqual(smc.sheet_top_px(self.rows(900)), 900)

    def test_no_boundary_grades_everything(self):
        self.assertIsNone(smc.sheet_top_px([SHEET] * H))
        self.assertIsNone(smc.sheet_top_px([SHEET] * 10))

    def test_thin_strip_is_not_a_sheet(self):
        self.assertIsNone(smc.sheet_top_px([SCRIM] * 2000 + [SHEET] * 10))

    def test_header_tint_and_varied_scrim_content(self):
        header, body = (240, 225, 243), (250, 245, 252)
        varied = [(170 + (i % 7) * 3, 160, 172) for i in range(820)]  # dimmed content behind
        rows = varied + [header] * 160 + [body] * (H - 980)
        self.assertEqual(smc.sheet_top_px(rows), 820)

    def test_only_nodes_wholly_behind_scrim_are_dropped(self):
        behind = N("Local folder", (0, 300, 600, 420))
        inside = N("Branch", (0, 1000, 600, 1100), clickable=True)
        straddle = N("Header", (0, 850, 600, 950))
        kept, hidden = smc.drop_behind_sheet([behind, inside, straddle], 900)
        self.assertEqual(hidden, ["Local folder"])
        self.assertEqual(kept, [inside, straddle])

    def test_sheet_nodes_still_fail_checks(self):
        tiny = N("Create branch", (0, 1000, 600, 1040), clickable=True)
        kept, _ = smc.drop_behind_sheet([N("bg", (0, 0, 600, 100)), tiny], 900)
        self.assertEqual(smc.small_touch_targets(kept, DPI, H), [["Create branch", 15.2]])

    def test_unknown_sheet_hides_nothing(self):
        n = N("x")
        self.assertEqual(smc.drop_behind_sheet([n], None), ([n], []))


class TabBar(unittest.TestCase):
    def bar(self):
        return [N(f"tab{i}", (100 + i * 200, 2100, 280 + i * 200, 2240), clickable=True) for i in range(4)]

    def test_finds_bar_from_aligned_clickable_tabs(self):
        self.assertEqual(smc.find_tab_bar(self.bar(), W, H), (100, 2100, 880, 2240))

    def test_no_bar_without_three_aligned_tabs(self):
        two = self.bar()[:2] + [N("x", (0, 2000, 100, 2200), clickable=True)]
        self.assertIsNone(smc.find_tab_bar(two, W, H))
        self.assertIsNone(smc.find_tab_bar([], W, H))

    def test_full_width_rows_are_not_tabs(self):
        rows = [N("r", (0, 2100, W, 2240), clickable=True) for _ in range(4)]
        self.assertIsNone(smc.find_tab_bar(rows, W, H))

    def test_occluded_row_dropped_but_bar_and_clear_rows_graded(self):
        tabs = self.bar()
        bar = smc.find_tab_bar(tabs, W, H)
        occluded = N("GitLab", (50, 2080, 600, 2200))
        clear = N("Github", (50, 1800, 600, 1900))
        scroller = N("", (0, 0, W, 2340))
        kept, hidden = smc.drop_behind_tab_bar([*tabs, occluded, clear, scroller], bar)
        self.assertEqual(hidden, ["GitLab"])
        self.assertEqual(kept, [*tabs, clear, scroller])

    def test_no_bar_drops_nothing(self):
        n = N("x", (0, 2100, 100, 2200))
        self.assertEqual(smc.drop_behind_tab_bar([n], None), ([n], []))


class Blank(unittest.TestCase):
    def test_compact_banner_with_text_is_not_blank(self):
        self.assertFalse(smc.is_blank(0.99, [N("Something failed to send")]))

    def test_spinner_is_not_blank(self):
        spinner = N("")
        spinner.cls = "android.widget.ProgressBar"
        self.assertFalse(smc.is_blank(0.999, [spinner]))

    def test_empty_uniform_screen_is_blank(self):
        self.assertTrue(smc.is_blank(0.999, []))
        self.assertTrue(smc.is_blank(0.99, [N("   ")]))

    def test_varied_screen_is_not_blank(self):
        self.assertFalse(smc.is_blank(0.6, []))


class Reach(unittest.TestCase):
    def test_fixture_not_ready_fails_everywhere(self):
        n = [N("Showcase fixture not ready")]
        self.assertEqual(smc.reach_failures("route:A", n), ["not-reached"])
        self.assertEqual(smc.reach_failures("state:components/RenderErrorBoundary.tsx", n), ["not-reached"])

    def test_render_failure_fails_other_surfaces(self):
        self.assertEqual(smc.reach_failures("route:A", [N("Showcase render failure")]), ["not-reached"])

    def test_render_error_boundary_demo_passes_and_needs_its_text(self):
        sid = "state:components/RenderErrorBoundary.tsx"
        self.assertEqual(smc.reach_failures(sid, [N("Showcase render failure")]), [])
        self.assertEqual(smc.reach_failures(sid, [N("Hello")]), ["not-reached"])

    def test_crash_text_fails_even_the_exempt_surface(self):
        sid = "state:components/RenderErrorBoundary.tsx"
        self.assertEqual(smc.reach_failures(sid, [N("Showcase render failure"), N("Something went wrong")]), ["not-reached"])

    def test_positive_reach_requires_some_content(self):
        self.assertEqual(smc.reach_failures("route:A", []), ["not-reached"])
        self.assertEqual(smc.reach_failures("route:A", [N("Settings")]), [])

    def test_reach_accepts_spinner_only_and_editable_only_screens(self):
        spinner = N("")
        spinner.cls = "android.widget.ProgressBar"
        self.assertEqual(smc.reach_failures("state:components/LoadingScreen.tsx", [spinner]), [])
        self.assertEqual(smc.reach_failures("route:A", [N("", editable=True)]), [])
        self.assertEqual(smc.reach_failures("route:A", [N("")]), ["not-reached"])


class Spec(unittest.TestCase):
    def test_spec_is_18_combos(self):
        combos = smc.spec_combos()
        self.assertEqual(len(combos), 18)
        self.assertEqual(len(set(combos)), 18)
        self.assertEqual(sum(s == "1.0" for _, s in combos), 10)
        self.assertEqual(sorted(s for t, s in combos if s != "1.0"), ["0.65"] * 2 + ["0.85"] * 2 + ["1.3"] * 2 + ["2.0"] * 2)
        self.assertEqual(126 * len(combos), 2268)

    def test_completeness_reports_missing_and_failing(self):
        combos = [("t3-chat-light", "1.0"), ("t3-chat-dark", "1.0")]
        cells = [
            {"cell": "a|t3-chat-light|1.0", "pass": True},
            {"cell": "a|t3-chat-dark|1.0", "pass": False},
            {"cell": "b|t3-chat-light|1.0", "pass": True},
        ]
        r = smc.completeness(["a", "b"], cells, combos)
        self.assertEqual(r["expected"], 4)
        self.assertEqual(r["missing"], ["b|t3-chat-dark|1.0"])
        self.assertEqual(r["failing_surfaces"], ["a"])
        self.assertFalse(r["complete"])

    def test_completeness_true_only_when_all_present_and_passing(self):
        combos = smc.spec_combos()
        cells = [{"cell": f"s|{t}|{sc}", "pass": True} for t, sc in combos]
        self.assertTrue(smc.completeness(["s"], cells, combos)["complete"])


def _dump(*kids):
    return "<displays><display id='7'><node bounds='[0,0][1080,2340]'>" + "".join(kids) + "</node></display></displays>"


def _n(b, inner="", clickable="false", text=""):
    return f"<node bounds='{b}' clickable='{clickable}' text='{text}'>{inner}</node>"


class SheetIndicesTest(unittest.TestCase):
    def test_scopes_to_sheet_subtree(self):
        page = _n("[0,0][1080,2340]", _n("[0,100][1080,200]", text="behind"))
        scrim = _n("[0,0][1080,2340]", clickable="true")
        sheet = _n("[0,900][1080,2340]", _n("[0,950][1080,1000]", text="inside"))
        found = smc.sheet_indices(_dump(page, scrim, sheet), 7, 1080, 2340)
        assert found is not None
        keep, top = found
        self.assertEqual((top, len(keep)), (900, 2))  # sheet container + its child, not the page

    def test_none_without_scrim_pair(self):
        full = _n("[0,0][1080,2340]", _n("[0,100][1080,200]"))
        self.assertIsNone(smc.sheet_indices(_dump(full), 7, 1080, 2340))


if __name__ == "__main__":
    unittest.main()
