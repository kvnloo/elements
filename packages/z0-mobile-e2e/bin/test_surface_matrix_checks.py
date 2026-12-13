"""Run: python3 -m unittest packages/z0-mobile-e2e/bin/test_surface_matrix_checks.py  (stdlib only)."""
import json
import re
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


class ScrollEdgeClip(unittest.TestCase):
    # Exact SettingsLabs#bottom geometry (r36 recapture): ScrollView [0,197][1080,2340].
    SCROLL = [(0, 197, 1080, 2340)]

    def test_row_flush_with_scroll_top_is_clipped_not_small(self):
        slice_ = N("When I ask", (46, 197, 1034, 220), clickable=True)  # 23px = 8.8dp
        self.assertEqual(smc.small_touch_targets([slice_], DPI, H), [["When I ask", 8.8]])
        self.assertEqual(smc.small_touch_targets([slice_], DPI, H, self.SCROLL), [])

    def test_full_radio_rows_pass(self):
        rows = [N("When I ask", (46, 719, 1034, 947), clickable=True), N("When I ask", (46, 1446, 1034, 1674), clickable=True)]
        self.assertEqual(smc.small_touch_targets(rows, DPI, H, self.SCROLL), [])

    def test_small_control_inside_scroll_viewport_still_fails(self):
        n = N("Right hand", (46, 1000, 1034, 1067), clickable=True)
        self.assertEqual(smc.small_touch_targets([n], DPI, H, self.SCROLL), [["Right hand", 25.5]])

    def test_small_control_just_below_top_edge_still_fails(self):
        n = N("x", (46, 260, 1034, 320), clickable=True)
        self.assertEqual(smc.small_touch_targets([n], DPI, H, self.SCROLL), [["x", 22.9]])

    def test_scroll_viewports_reads_scrollable_nodes(self):
        raw = (
            '<displays><display id="3"><node scrollable="true" bounds="[0,197][1080,2340]"/>'
            '<node scrollable="false" bounds="[0,0][10,10]"/></display></displays>'
        )
        self.assertEqual(smc.scroll_viewports(raw, 3), [(0, 197, 1080, 2340)])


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


PHASE_A_TAB_BAR_PAGE = _n(
    "[0,0][1080,2340]",
    # scrolled content whose bounds fall wholly INSIDE the bar rect (the real phaseA2 pattern)
    _n("[91,2181][989,2247]", text="At a time", clickable="true")
    + _n("[46,2281][1034,2340]", text="Time, 9:00 AM CT", clickable="true")
    + _n("[60,2200][200,2260]", text="Once", clickable="true")
    + _n("[0,100][1080,300]", text="Header")
    + _n(
        "[21,2156][881,2340]",
        _n(
            "[21,2156][881,2340]",
            _n(
                "[42,2177][860,2324]",
                _n("[42,2177][246,2324]", text="Chats", clickable="true")
                + _n("[246,2177][450,2324]", text="Pull requests", clickable="true")
                + _n("[450,2177][655,2324]", text="Usage", clickable="true")
                + _n("[655,2177][860,2324]", text="Settings", clickable="true"),
            ),
        ),
    ),
)


class TabBarIndicesTest(unittest.TestCase):
    def setUp(self):
        self.raw = _dump(PHASE_A_TAB_BAR_PAGE)
        self.found = smc.tab_bar_indices(self.raw, 7, 1080, 2340)

    def test_finds_pill_container_structurally(self):
        assert self.found is not None
        keep, bounds = self.found
        self.assertEqual(bounds, (21, 2156, 881, 2340))
        self.assertEqual(len(keep), 7)  # pill + wrapper + row + 4 tabs; not the page, not content

    def test_occluded_content_inside_bar_rect_is_dropped_tabs_stay_graded(self):
        assert self.found is not None
        keep, bounds = self.found
        import xml.etree.ElementTree as ET

        els = list(ET.fromstring(self.raw).iter("node"))
        nodes = [N(e.attrib.get("text", ""), smc._box(e), clickable=e.attrib.get("clickable") == "true") for e in els]
        kept, hidden = smc.drop_behind_tab_bar(nodes, bounds, keep)
        self.assertEqual(sorted(hidden), ["At a time", "Once", "Time, 9:00 AM CT"])
        labels = [n.label for n in kept]
        for tab in ("Chats", "Pull requests", "Usage", "Settings", "Header"):
            self.assertIn(tab, labels)
        # the bounds heuristic alone would have kept the occluded segmented label
        _, heuristic_hidden = smc.drop_behind_tab_bar(nodes, bounds)
        self.assertNotIn("Once", heuristic_hidden)

    def test_none_without_aligned_clickable_tabs(self):
        page = _n("[0,0][1080,2340]", _n("[0,100][1080,200]", text="x", clickable="true"))
        self.assertIsNone(smc.tab_bar_indices(_dump(page), 7, 1080, 2340))


class FeedPreviewEllipsis(unittest.TestCase):
    LONG = "Hermes · gui · Hey. All three are stalled right now. The failure mining worked and fixes are written. The ChatGPT factory has been off since you stopped a…"

    def test_long_feed_snippet_is_intentional(self):
        self.assertEqual(smc.ellipsis_nodes([N(self.LONG)]), [])

    def test_clickable_long_label_still_fails(self):
        self.assertEqual(len(smc.ellipsis_nodes([N(self.LONG, clickable=True)])), 1)

    def test_short_labels_still_fail(self):
        for label in ("Continue conversation in Hermes th…", "Settings and pre...", "Pull req…"):
            self.assertEqual(len(smc.ellipsis_nodes([N(label)])), 1, label)


class ContrastCandidate(unittest.TestCase):
    SCROLL = [(0, 197, 1080, 2340)]

    def test_bottom_edge_sliver_is_skipped(self):
        # SettingsLabs "Automatic": 11px of a row cut by the screen edge (y2 == 2340).
        sliver = N("Automatic", (83, 2329, 916, 2340))
        self.assertFalse(smc.low_contrast_candidate(sliver, [sliver], H, self.SCROLL))

    def test_visible_text_is_graded(self):
        n = N("Preferred order", (83, 1000, 916, 1060))
        self.assertTrue(smc.low_contrast_candidate(n, [n], H, self.SCROLL))

    def test_disabled_and_icon_labels_still_exempt(self):
        self.assertFalse(smc.low_contrast_candidate(N("ab"), [], H))
        self.assertFalse(smc.low_contrast_candidate(N("Continue", enabled=False), [], H))


class WebViewIndices(unittest.TestCase):
    # SettingsLegal: app SheetHeader [Close, Legal] beside a WebView whose page nodes are third-party.
    RAW = (
        '<displays><display id="0"><node class="x" bounds="[0,0][1,1]"/></display><display id="3">'
        '<node class="android.widget.FrameLayout" bounds="[0,0][1080,2340]">'
        '<node class="android.widget.Button" text="Close legal document" bounds="[11,43][137,169]"/>'
        '<node class="android.view.View" bounds="[0,197][1080,2340]">'
        '<node class="android.webkit.WebView" bounds="[0,197][1080,2340]">'
        '<node class="android.widget.TextView" text="Docs" bounds="[735,2084][792,2113]"/>'
        "</node></node></node></display></displays>"
    )

    def test_only_nodes_inside_webview_are_excluded(self):
        # fsd order for display 3: FrameLayout 0, Button 1, View 2, WebView 3, TextView 4.
        self.assertEqual(smc.webview_indices(self.RAW, 3), {3, 4})

    def test_app_header_is_not_excluded(self):
        self.assertNotIn(1, smc.webview_indices(self.RAW, 3))

    def test_other_display_and_no_display(self):
        self.assertEqual(smc.webview_indices(self.RAW, 0), set())
        self.assertEqual(smc.webview_indices(self.RAW, 9), set())


class ThemeMatches(unittest.TestCase):
    TOK = {"screen": (12, 12, 12), "card": (24, 24, 28)}

    def test_dark_surface_matches_dark_theme_only(self):
        self.assertTrue(smc.theme_matches((12, 12, 12), self.TOK, 60))
        self.assertFalse(smc.theme_matches((253, 247, 253), self.TOK, 60))  # light page, theme did not switch

    def test_no_tokens_is_no_proof(self):
        self.assertFalse(smc.theme_matches((12, 12, 12), {}, 60))


class HonestAllowlist(unittest.TestCase):
    def test_clerk_native_screens_skip_scrim_dim_and_still_grade_touch_clipped(self):
        for sid in ("route:SettingsAuth", "route:SettingsWaitlist"):
            skip = smc.skipped_checks(sid)
            self.assertIn("scrim-dim", skip)
            self.assertNotIn("touch", skip)
            self.assertNotIn("clipped", skip)

    def test_settings_legal_skips_only_page_colour_checks(self):
        # Contrast/touch/clipped are handled structurally (WebView nodes dropped), not by allowlist.
        self.assertEqual(set(smc.skipped_checks("route:SettingsLegal")), {"bg-theme", "scrim-dim"})

    def test_connect_onboarding_records_home_landing_as_allowlisted(self):
        self.assertIn("not-reached", smc.skipped_checks("route:ConnectOnboarding"))
        self.assertIn("scrim-dim", smc.skipped_checks("route:ConnectOnboarding"))


class LandedOnHome(unittest.TestCase):
    def test_showcase_home_is_not_reached(self):
        # ConnectOnboarding|dark rendered showcase Home (CalmSparkCanvas) and passed silently.
        for marker in ("Show threads, 11", "Threads · 11"):
            self.assertEqual(smc.landed_on_home("route:ConnectOnboarding", [N(marker)]), ["not-reached"])

    def test_bare_tab_bar_and_threads_label_are_not_home(self):
        for text in ("Primary workspace pages", "Threads", "Show threads from every project"):
            self.assertEqual(smc.landed_on_home("route:Threads", [N(text)]), [], text)

    def test_non_home_surface_showing_home_is_not_reached(self):
        for marker in ("Recent sparks", "HERMES · 40"):
            self.assertEqual(smc.landed_on_home("route:ConnectionsNew", [N(marker)]), ["not-reached"])

    def test_home_itself_is_fine(self):
        self.assertEqual(smc.landed_on_home("route:Home", [N("Recent sparks")]), [])

    def test_own_content_passes(self):
        self.assertEqual(smc.landed_on_home("route:ConnectionsNew", [N("Add environment")]), [])


LIGHT = [(253, 247, 253), (250, 243, 251), (243, 230, 245)]  # t3-chat-light screen / card / grouped-card


class DimRatio(unittest.TestCase):
    """The four r36 light cells: whole frame was a darkened copy of the theme surface."""

    def test_r36_dominants_are_dim_layers_not_surfaces(self):
        for dom in ((148, 148, 148), (180, 180, 180), (188, 188, 188)):
            r = smc.dim_ratio(dom, LIGHT)
            self.assertIsNotNone(r, dom)
            self.assertLess(r, 0.8)

    def test_real_surface_is_not_dim(self):
        self.assertIsNone(smc.dim_ratio((252, 244, 252), LIGHT))  # quantised screen colour
        self.assertIsNone(smc.dim_ratio((244, 236, 244), LIGHT))  # SourceControl cards: passes, untouched

    def test_genuinely_different_colour_is_left_to_bg_theme(self):
        self.assertIsNone(smc.dim_ratio((200, 120, 40), LIGHT))  # not a uniform scaling of any surface

    def test_dark_theme_surface_is_never_dim(self):
        dark = [(31, 26, 36), (41, 35, 45)]
        self.assertIsNone(smc.dim_ratio((36, 30, 40), dark))
        self.assertIsNone(smc.dim_ratio((20, 17, 24), dark))  # near-black: no usable ratio

    def test_no_surfaces_means_no_verdict(self):
        self.assertIsNone(smc.dim_ratio((148, 148, 148), []))


class BottomCell(unittest.TestCase):
    def test_bottom_cell_key_is_distinct_from_top(self):
        top = "route:SettingsLabs|t3-chat-light|0.65"
        bottom = smc.bottom_cell_key("route:SettingsLabs", "t3-chat-light", "0.65")
        self.assertEqual(bottom, "route:SettingsLabs#bottom|t3-chat-light|0.65")
        self.assertNotEqual(top, bottom)

    def test_png_name_matches_the_director_artifact_name(self):
        import re

        key = smc.bottom_cell_key("route:SettingsLabs", "t3-chat-dark", "0.65")
        self.assertEqual(re.sub(r"[^A-Za-z0-9_.-]", "_", key), "route_SettingsLabs_bottom_t3-chat-dark_0.65")


class IdenticalCaptures(unittest.TestCase):
    BRANCH = "route:NewTaskBranch|t3-chat-light|1.0"
    SETTINGS = "route:NewTaskThreadSettings|t3-chat-light|1.0"

    def test_r36_md5_identical_pair_is_flagged(self):
        self.assertEqual(
            smc.identical_captures({self.BRANCH: "bf66e112", self.SETTINGS: "bf66e112"}),
            [(self.BRANCH, self.SETTINGS)],
        )

    def test_distinct_captures_pass(self):
        self.assertEqual(smc.identical_captures({self.BRANCH: "a", self.SETTINGS: "b"}), [])

    def test_other_themes_are_not_cross_compared(self):
        other = "route:NewTaskThreadSettings|t3-chat-dark|1.0"
        self.assertEqual(smc.identical_captures({self.BRANCH: "a", other: "a"}), [])


class IdenticalCellPngs(unittest.TestCase):
    def _cells(self, tmp, branch: bytes, settings: bytes):
        (tmp / "b.png").write_bytes(branch)
        (tmp / "s.png").write_bytes(settings)
        return [
            {"cell": "route:NewTaskBranch|t3-chat-dark|1.0", "png": "b.png"},
            {"cell": "route:NewTaskThreadSettings|t3-chat-dark|1.0", "png": "s.png"},
        ]

    def test_identical_pngs_fail_a_normal_run(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            self.assertEqual(len(smc.identical_cell_pngs(tmp, self._cells(tmp, b"x", b"x"))), 1)

    def test_distinct_pngs_pass(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            self.assertEqual(smc.identical_cell_pngs(tmp, self._cells(tmp, b"x", b"y")), [])

    def test_missing_png_is_not_a_match(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            cells = [{"cell": "route:NewTaskBranch|t|1.0", "png": "a.png"},
                     {"cell": "route:NewTaskThreadSettings|t|1.0", "png": "b.png"}]
            self.assertEqual(smc.identical_cell_pngs(Path(d), cells), [])


class ReachLink(unittest.TestCase):
    def surf(self, name, kind="route", **reach):
        return {"id": f"{kind}:{name}", "kind": kind, "reach": reach}

    def test_draft_routes_prefer_showcase_link_over_plain_deep_link(self):
        for name in smc.SHOWCASE_DRAFT_ROUTES:
            s = self.surf(name, deepLink=f"elements://new/draft/{name}", showcaseLink=f"elements://showcase/{name}")
            self.assertEqual(smc.reach_link(s), f"elements://showcase/{name}")

    def test_draft_route_without_showcase_link_falls_back_to_deep_link(self):
        s = self.surf("NewTaskBranch", deepLink="elements://new/draft/branch")
        self.assertEqual(smc.reach_link(s), "elements://new/draft/branch")

    def test_plain_route_keeps_deep_link(self):
        s = self.surf("SettingsLabs", deepLink="elements://settings/labs", showcaseLink="elements://showcase/x")
        self.assertEqual(smc.reach_link(s), "elements://settings/labs")

    def test_needs_params_route_uses_showcase_link(self):
        s = self.surf("Thread", deepLink="elements://t/:id", needsParams=True, showcaseLink="elements://showcase/t")
        self.assertEqual(smc.reach_link(s), "elements://showcase/t")

    def test_state_surface_uses_showcase_link(self):
        s = self.surf("NewTaskBranch", kind="state", deepLink="elements://d", showcaseLink="elements://showcase/s")
        self.assertEqual(smc.reach_link(s), "elements://showcase/s")

    def test_python_mirror_matches_app_and_recapture_lists(self):
        root = Path(__file__).resolve().parents[3]
        app = (root / "apps/mobile/src/z0/showcase/showcaseReach.ts").read_text()
        block = app[app.index("SHOWCASE_DRAFT_ROUTES"):]
        names = re.findall(r'"(\w+)"', block[: block.index("];")])
        self.assertEqual(tuple(names), smc.SHOWCASE_DRAFT_ROUTES)
        rec = (root / "packages/z0-mobile-e2e/src/r32RecaptureSurfaces.ts").read_text()
        line = next(l for l in rec.splitlines() if "DRAFT_FLOW_RECAPTURE_ROUTES =" in l)
        self.assertTrue(set(re.findall(r'"(\w+)"', line)) <= set(smc.SHOWCASE_DRAFT_ROUTES))

    def test_real_manifest_draft_routes_resolve_to_showcase_links(self):
        manifest = json.loads((Path(__file__).resolve().parents[1] / "surfaces.json").read_text())
        for s in manifest["surfaces"]:
            if s["id"] in ("route:NewTaskBranch", "route:NewTaskThreadSettings"):
                self.assertEqual(smc.reach_link(s), s["reach"]["showcaseLink"])


class SettleVerdict(unittest.TestCase):
    def test_dimmed_while_scrim_fades(self):
        self.assertEqual(smc.settle_verdict([((188, 188, 188), 0.74)]), "dimmed")

    def test_moving_then_settled(self):
        self.assertEqual(smc.settle_verdict([((188, 188, 188), 0.74), ((236, 230, 236), None)]), "moving")
        self.assertEqual(smc.settle_verdict([((236, 230, 236), None), ((236, 230, 236), None)]), "settled")

    def test_single_clean_probe_is_not_yet_settled(self):
        self.assertEqual(smc.settle_verdict([((252, 244, 252), None)]), "moving")
        self.assertEqual(smc.settle_verdict([]), "moving")

    def test_persistent_dim_stays_dimmed_so_it_fails_not_passes(self):
        h = [((148, 148, 148), 0.58)] * 4
        self.assertEqual(smc.settle_verdict(h), "dimmed")


if __name__ == "__main__":
    unittest.main()
