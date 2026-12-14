"""Pure decision logic for surface-matrix.py (no adb, no fsd, no numpy).

The matrix reads a flat uiautomator node list, so a text node never knows whether its parent
button is disabled or whether it is a row cut by the screen edge. These helpers recover that from
bounds, and hold the one documented allowlist of surfaces the matrix cannot honestly grade.

Run tests: python3 -m unittest packages/z0-mobile-e2e/bin/test_surface_matrix_checks.py (stdlib only).
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Iterable, Sequence

MIN_TOUCH_DP = 44
EDGE_TOLERANCE_PX = 2
NOT_FOUND_PROBE = "__surface-matrix-not-found__"

# Sample pairing URLs end in a literal ellipsis on purpose (`z0live://pair?url=...&token=...`).
_SAMPLE_URL = re.compile(r"^[a-z][a-z0-9+.-]*://\S", re.IGNORECASE)

ALL_CHECKS = ("blank", "bg-theme", "contrast", "touch", "clipped", "scrim-dim", "not-reached")

# Surfaces the matrix cannot grade honestly. Never add a surface here to hide an app defect:
# every entry needs a reason that says why the capture is not a rendering of the app's own UI.
# A skipped check is still recorded per cell (detail.allowlisted.skipped), never a silent pass.
ALLOWLIST: dict[str, dict] = {
    "route:ComponentCatalog": {
        "skip": ("blank", "bg-theme"),
        "reason": "Stack.tsx registers dev/components only when __DEV__; the preview/release "
        "build has no such route, so the link cannot render a catalog there.",
    },
    "route:ConnectOnboarding": {
        "skip": ALL_CHECKS,
        "reason": "Cloud-only route: appLinking drops elements://connect-onboarding without a "
        "signed-in T3 Connect session and the showcase build has no showcaseLink for it, so the "
        "matrix cannot open it; the capture is the Home screen (dimmed or not). `not-reached` and "
        "`scrim-dim` are skipped because that capture is Home, which landed_on_home now detects "
        "and records per cell; every other check is skipped because Home is not this surface. "
        "Reaching it needs a showcaseReach.ts entry (app change) or a signed-in session.",
    },
    "route:SettingsAuth": {
        "skip": ("bg-theme", "contrast", "scrim-dim"),
        "reason": "Body is the native Clerk AuthView, themed once at build time from "
        "clerk-theme.json (light/dark by system scheme); it cannot follow the runtime theme, so "
        "bg-theme and scrim-dim (which compares the dominant colour to the runtime theme "
        "surfaces: a crisp undimmed native dark screen [12,12,12] read 0.278) do not apply. Its "
        "primary/primaryForeground pairs are 6.7:1 (light) and 4.6:1 (dark); the 2.4-2.8:1 the "
        "matrix sampled is the dimmed empty-form Continue. Phase 3 device check (open): confirm.",
    },
    "route:SettingsWaitlist": {
        "skip": ("bg-theme", "contrast", "scrim-dim"),
        "reason": "Same native Clerk AuthView as SettingsAuth.",
    },
    "route:SettingsLegal": {
        "skip": ("bg-theme", "scrim-dim"),
        "reason": "Body is a WebView rendering the external https://t3.codes/legal page (#040404 "
        "whatever the app theme), which covers >90% of the pixels, so the dominant colour is the "
        "page, not the app's screen/scrim. Nodes inside the WebView are excluded from contrast, "
        "touch and clipped grading structurally (webview_indices); the app's own SheetHeader "
        "stays graded by every check.",
    },
}


# Surfaces the release/preview build cannot render at all. surface-coverage.py reports them under their own
# bucket (never direct-pass, never folded into `unreached: 0`); the matrix capture of such a surface is a
# fallback screen (NotFound / Home), so a passing cell is not proof the surface rendered.
EXEMPT_DEV_ONLY = "exempt_dev_only"
EXEMPT_REQUIRES_AUTH = "exempt_requires_auth"
EXEMPT: dict[str, str] = {
    "route:ComponentCatalog": EXEMPT_DEV_ONLY,
    "route:ConnectOnboarding": EXEMPT_REQUIRES_AUTH,
}


def exempt_kind(surface_id: str) -> str | None:
    return EXEMPT.get(surface_id)


def cell_skipped_not_reached(cell) -> bool:
    """True when a cell only passed because the `not-reached` check was allowlisted away."""
    if not isinstance(cell, dict):
        return False
    return "not-reached" in ((cell.get("detail") or {}).get("allowlisted") or {}).get("skipped", ())


def skipped_checks(surface_id: str) -> tuple[str, ...]:
    return tuple(ALLOWLIST.get(surface_id, {}).get("skip", ()))


def allowlist_reason(surface_id: str) -> str | None:
    entry = ALLOWLIST.get(surface_id)
    return entry["reason"] if entry else None


# Mirrors SHOWCASE_DRAFT_ROUTES (apps/mobile/src/z0/showcase/showcaseReach.ts; a test pins the two). A bare
# deep link to these has no draft to read, so it bounces to the project picker; only the showcase link
# seeds a draft with the fixture project first.
SHOWCASE_DRAFT_ROUTES: tuple[str, ...] = (
    "NewTaskEnvironment",
    "NewTaskBranch",
    "NewTaskRepositories",
    "NewTaskThreadSettings",
)


def reach_link(surface: dict) -> str | None:
    """URL the matrix opens: the showcase link for draft-flow routes, else the plain deep link when it
    needs no params, else the showcase link. Mirrors recaptureLink in r32RecaptureSurfaces.ts."""
    r = surface["reach"]
    show = r.get("showcaseLink")
    is_route = surface["kind"] == "route"
    if is_route and surface["id"].removeprefix("route:") in SHOWCASE_DRAFT_ROUTES and show:
        return show
    if is_route and r.get("deepLink") and not r.get("needsParams"):
        return r["deepLink"]
    return show


def probe_link(deep_link: str) -> str:
    """`elements://*` is the NotFound catch-all pattern, not a URL; probe it with a real miss."""
    return deep_link[:-1] + NOT_FOUND_PROBE if deep_link.endswith("*") else deep_link


def _contains(outer: Sequence[int], inner: Sequence[int]) -> bool:
    return outer[0] <= inner[0] and outer[1] <= inner[1] and outer[2] >= inner[2] and outer[3] >= inner[3]


def is_disabled(node, nodes: Iterable) -> bool:
    """Disabled itself, or drawn inside a disabled control.

    React Native marks only the pressable `enabled=false`; its label TextView stays enabled=true,
    so a disabled button's label would otherwise be graded as live text.
    """
    if not node.enabled:
        return True
    return any(
        other is not node and not other.enabled and _contains(other.bounds, node.bounds)
        and other.bounds != (0, 0, 0, 0)
        for other in nodes
    )


def scroll_viewports(raw: str, display_id) -> list[tuple[int, int, int, int]]:
    """Bounds of every `scrollable="true"` node of one display (the clip rects of scrolled content)."""
    import xml.etree.ElementTree as ET

    root = ET.fromstring(raw[raw.index("<"):])
    disp = next((d for d in root.iter("display") if d.attrib.get("id") == str(display_id)), None)
    if disp is None:
        return []
    return [_box(e) for e in disp.iter("node") if e.attrib.get("scrollable") == "true" and _box(e) != (0, 0, 0, 0)]


def theme_matches(dominant_rgb: Sequence[int], tokens: dict, max_dist: int) -> bool:
    """True when a screen's dominant colour is within `max_dist` of one of the theme's surface tokens.

    No tokens means no proof, so it is False: set_theme must never "verify" against nothing.
    """
    cands = [tokens[k] for k in ("screen", "card", "grouped-card", "card-alt") if k in tokens]
    return bool(cands) and min(sum(abs(a - b) for a, b in zip(dominant_rgb, c)) for c in cands) <= max_dist


def webview_indices(raw: str, display_id) -> set[int]:
    """Indices (fsd node order) of every node inside an `android.webkit.WebView` of one display.

    A WebView renders third-party HTML (SettingsLegal -> https://t3.codes/legal): its copy, link
    sizes and background belong to that page, not the app. The app's own nodes (SheetHeader) are
    siblings of the WebView, never descendants, so they stay graded.
    """
    import xml.etree.ElementTree as ET

    root = ET.fromstring(raw[raw.index("<"):])
    disp = next((d for d in root.iter("display") if d.attrib.get("id") == str(display_id)), None)
    if disp is None:
        return set()
    els = list(disp.iter("node"))
    idx = {id(e): i for i, e in enumerate(els)}
    out: set[int] = set()
    for e in els:
        if e.attrib.get("class", "").endswith("WebView"):
            out.update(idx[id(c)] for c in e.iter("node"))
    return out


def low_contrast_candidate(node, nodes: Sequence, height: int, scrollers: Sequence[Sequence[int]] = ()) -> bool:
    """A text node whose contrast is worth sampling: real text, not disabled, not a sliver cut by
    the screen or a scroll viewport (it reports 11 px of a row whose body is off-screen)."""
    return bool(
        node.text
        and len(node.label) >= 3
        and not is_disabled(node, nodes)
        and not touches_viewport_edge(node, height, scrollers)
    )


def touches_viewport_edge(node, height: int, scrollers: Sequence[Sequence[int]] = ()) -> bool:
    """A node cut by the top/bottom of the screen or of a scroll viewport reports only its visible slice.

    A scroller clips its children at its own top/bottom, so a clickable flush with that edge and
    horizontally inside the scroller is a clipped slice, not a small control. A node anywhere else
    inside the viewport is still graded at its real size.
    """
    if node.bounds[3] >= height - EDGE_TOLERANCE_PX or node.bounds[1] <= -EDGE_TOLERANCE_PX:
        return True
    x1, y1, x2, y2 = node.bounds
    for sx1, sy1, sx2, sy2 in scrollers:
        if x1 < sx1 or x2 > sx2:
            continue
        if (y1 <= sy1 + EDGE_TOLERANCE_PX and y2 > sy1) or (y2 >= sy2 - EDGE_TOLERANCE_PX and y1 < sy2):
            return True
    return False


def small_touch_targets(nodes: Sequence, dpi_scale: float, height: int, scrollers: Sequence[Sequence[int]] = ()) -> list[list]:
    out = []
    for n in nodes:
        px = n.bounds[3] - n.bounds[1]
        if not getattr(n, "clickable", False) or px <= 0:
            continue
        dp = px / dpi_scale
        if dp >= MIN_TOUCH_DP - 0.5 or is_disabled(n, nodes) or touches_viewport_edge(n, height, scrollers):
            continue
        out.append([n.label[:40], round(dp, 1)])
    return out


# A feed card shows a bounded snippet of a long server-supplied message and ends it with an
# ellipsis on purpose (numberOfLines + ellipsizeMode="tail", or a server-side truncation). A
# button, tab, header or chip label is short; only a long, many-word, non-interactive text node
# counts as a preview, so a clipped control label still fails.
PREVIEW_MIN_CHARS = 80
PREVIEW_MIN_WORDS = 12


def is_feed_preview(node) -> bool:
    label = node.label
    return (
        len(label) >= PREVIEW_MIN_CHARS
        and len(label.split()) >= PREVIEW_MIN_WORDS
        and not getattr(node, "clickable", False)
        and not getattr(node, "editable", False)
    )


def is_intentional_ellipsis(node) -> bool:
    """A placeholder in an EditText, a sample pairing URL, or a truncated feed-card snippet."""
    return bool(node.editable) or bool(_SAMPLE_URL.match(node.label)) or is_feed_preview(node)


def ellipsis_nodes(nodes: Sequence) -> list[str]:
    return [
        n.label[:40]
        for n in nodes
        if (n.label.endswith("…") or n.label.endswith("...")) and not is_intentional_ellipsis(n)
    ]


# ---- foreground-only grading: modal scrim and floating tab bar -------------------------------

SCRIM_ROW_TOLERANCE = 90  # summed |dRGB| from the sheet's bottom colour that still counts as sheet
MIN_SHEET_ROWS = 48  # px; a sheet shorter than this is not a sheet


def sheet_top_px(row_colors: Sequence[Sequence[int]]) -> int | None:
    """First pixel row of the foreground sheet, from one dominant colour per screen row.

    The sheet is the bottom region whose rows stay close to the bottom row's surface colour (header
    and body tints are near each other); the dimmed scrim above it is far from that colour. Scan up
    from the bottom and stop at the first row that is not. Returns None (grade the whole screen)
    when the sheet is too short or reaches the top, i.e. no clear boundary, so uncertainty can only
    make the matrix stricter, never hide a node.
    """
    n = len(row_colors)
    if n < 2 * MIN_SHEET_ROWS:
        return None
    bottom = row_colors[-1]
    top = n
    while top > 0 and sum(abs(a - b) for a, b in zip(row_colors[top - 1], bottom)) <= SCRIM_ROW_TOLERANCE:
        top -= 1
    return top if MIN_SHEET_ROWS <= n - top <= n - MIN_SHEET_ROWS else None


def sheet_indices(raw: str, display_id, width: int, height: int) -> tuple[set[int], int] | None:
    """Structural sheet finder: indices (in fsd node order) of the foreground sheet's subtree + its top.

    A sheet/modal is a sibling pair in the view tree: a full-screen clickable scrim, then the sheet
    container that is shorter than the screen and reaches the bottom. Everything outside that
    container (the page the sheet was opened over) is hidden behind it, wherever its bounds lie.
    None when no such pair exists (grade the whole screen, so uncertainty only makes it stricter).
    """
    import re as _re
    import xml.etree.ElementTree as ET

    root = ET.fromstring(raw[raw.index("<"):])
    disp = next((d for d in root.iter("display") if d.attrib.get("id") == str(display_id)), None)
    if disp is None:
        return None
    els = list(disp.iter("node"))
    idx = {id(e): i for i, e in enumerate(els)}

    def box(e):
        m = _re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", e.attrib.get("bounds", ""))
        return tuple(map(int, m.groups())) if m else (0, 0, 0, 0)

    for parent in disp.iter():
        kids = [c for c in parent if c.tag == "node"]
        for a, b in zip(kids, kids[1:]):
            ax1, ay1, ax2, ay2 = box(a)
            bx1, by1, bx2, by2 = box(b)
            scrim = a.attrib.get("clickable") == "true" and ax2 - ax1 >= width * 0.9 and ay2 - ay1 >= height * 0.9
            if scrim and by1 > 0 and by2 >= height - 2 and by2 - by1 < height * 0.97:
                return {idx[id(e)] for e in b.iter("node")}, by1
    return None


def drop_behind_sheet(nodes: Sequence, sheet_top: int | None) -> tuple[list, list[str]]:
    """Split nodes into (graded, hidden-behind-scrim labels).

    Only a node lying wholly above the sheet is dropped. Anything inside or straddling the sheet
    stays graded, so every text/touch node of the sheet itself is still checked.
    """
    if sheet_top is None:
        return list(nodes), []
    kept, hidden = [], []
    for n in nodes:
        if n.bounds[3] <= sheet_top and n.bounds != (0, 0, 0, 0):
            hidden.append(n.label[:40])
        else:
            kept.append(n)
    return kept, hidden


MIN_TAB_BAR_TABS = 3
TAB_BAR_REGION = 0.80  # bar lives in the bottom 20% of the screen


def find_tab_bar(nodes: Sequence, width: int, height: int) -> tuple[int, int, int, int] | None:
    """Bounds of the floating bottom tab bar: >=3 clickable siblings in the bottom fifth that
    share one top/bottom edge. None when the screen has no such bar (sheets, fullscreen routes)."""
    rows: dict[tuple[int, int], list] = {}
    for n in nodes:
        x1, y1, x2, y2 = n.bounds
        if not getattr(n, "clickable", False) or y2 <= y1 or y1 < height * TAB_BAR_REGION or x2 - x1 >= width * 0.9:
            continue
        rows.setdefault((y1, y2), []).append(n)
    best = max(rows.values(), key=len, default=[])
    if len(best) < MIN_TAB_BAR_TABS:
        return None
    return (min(n.bounds[0] for n in best), min(n.bounds[1] for n in best),
            max(n.bounds[2] for n in best), max(n.bounds[3] for n in best))


def _intersects(a: Sequence[int], b: Sequence[int]) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _box(e) -> tuple[int, int, int, int]:
    m = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", e.attrib.get("bounds", ""))
    if not m:
        return (0, 0, 0, 0)
    a, b, c, d = map(int, m.groups())
    return (a, b, c, d)


def tab_bar_indices(raw: str, display_id, width: int, height: int) -> tuple[set[int], tuple[int, int, int, int]] | None:
    """Structural tab-bar finder: indices (fsd node order) of the bar's own subtree + its bounds.

    The bar is the container of >=3 equal-width clickable siblings sharing one top/bottom edge in the
    bottom fifth. Climb to the outermost ancestor that is still a compact pill (narrower than 90% of
    the screen, within the bottom region), so its backdrop wrappers belong to the bar, and nothing
    else does: scrolled content that merely falls inside the bar's rectangle is NOT part of the bar.
    None when the screen has no such bar (grade the whole screen).
    """
    import xml.etree.ElementTree as ET

    root = ET.fromstring(raw[raw.index("<"):])
    disp = next((d for d in root.iter("display") if d.attrib.get("id") == str(display_id)), None)
    if disp is None:
        return None
    els = list(disp.iter("node"))
    idx = {id(e): i for i, e in enumerate(els)}
    parent_of = {id(c): p for p in disp.iter() for c in p if c.tag == "node"}

    def compact(e) -> bool:
        x1, y1, x2, y2 = _box(e)
        return x2 - x1 < width * 0.9 and y2 > y1 and y1 >= height * TAB_BAR_REGION - 1

    best = None
    for p in disp.iter():
        # A tab can lose `clickable` (the active one) yet stays focusable.
        tabs = [
            c for c in p
            if c.tag == "node" and "true" in (c.attrib.get("clickable"), c.attrib.get("focusable")) and compact(c)
        ]
        groups: dict[tuple[int, int], list] = {}  # equal-height tabs; widths jitter by a pixel
        for c in tabs:
            b = _box(c)
            groups.setdefault((b[1], b[3]), []).append(c)
        for g in groups.values():
            # Most tabs wins; a tie goes to the lowest group (the bar floats under page controls
            # such as a segmented control that is also a row of equal clickables).
            rank = (len(g), _box(g[0])[3])
            if len(g) >= MIN_TAB_BAR_TABS and (best is None or rank > best[2]):
                best = (p, g, rank)
    if best is None:
        return None
    container = best[0]
    if container.tag != "node":  # tabs sit directly under the display root: the tabs are the bar
        keep = {i for t in best[1] for i in (idx[id(e)] for e in t.iter("node"))}
        xs = [_box(t) for t in best[1]]
        return keep, (min(b[0] for b in xs), min(b[1] for b in xs), max(b[2] for b in xs), max(b[3] for b in xs))
    while id(container) in parent_of and compact(parent_of[id(container)]):
        container = parent_of[id(container)]
    return {idx[id(e)] for e in container.iter("node")}, _box(container)


def drop_behind_tab_bar(
    nodes: Sequence, bar: Sequence[int] | None, bar_nodes: set[int] | None = None
) -> tuple[list, list[str]]:
    """Exclude scrolled content drawn under the translucent bar; the bar and its tabs stay graded.

    With `bar_nodes` (from `tab_bar_indices`) membership is structural: only nodes of the bar's own
    subtree are the bar, so content whose bounds merely fall inside the bar rect is dropped as
    occluded. Without it, falls back to the bounds heuristic used by `find_tab_bar`.

    The hidden labels are returned so the matrix can report them: content that cannot scroll clear
    of the bar is an app defect to fix with bottom padding, not something to silence.
    """
    if bar is None:
        return list(nodes), []
    kept, hidden = [], []
    for i, n in enumerate(nodes):
        in_bar = (i in bar_nodes) if bar_nodes is not None else _contains(bar, n.bounds)
        if in_bar or not _intersects(n.bounds, bar) or n.bounds == (0, 0, 0, 0):
            kept.append(n)
        elif n.bounds[3] - n.bounds[1] >= (bar[3] - bar[1]) * 4:
            kept.append(n)  # a full-height scroller/container that merely spans the bar
        else:
            hidden.append(n.label[:40])
    return kept, hidden


# ---- blank / reach decisions ------------------------------------------------------------------

BLANK_SHARE = 0.985


def is_meaningful(node) -> bool:
    return bool(node.label.strip()) or "ProgressBar" in getattr(node, "cls", "") or bool(getattr(node, "editable", False))


def is_blank(share: float, nodes: Sequence) -> bool:
    """A near-uniform capture is blank only when nothing rendered: a compact banner or spinner
    covers <1.5% of a 1080x2340 screen yet is real UI, while an empty white/black screen has no
    labelled, progress or editable node at all."""
    return share > BLANK_SHARE and not any(is_meaningful(n) for n in nodes)


REACH_FAILURE_MARKERS = ("Showcase fixture not ready", "Showcase render failure", "Something went wrong")
# RenderErrorBoundary's own demo renders "Showcase render failure" on purpose, and that text is how
# the capture proves the boundary was reached.
RENDER_FAILURE_DEMO = {"state:components/RenderErrorBoundary.tsx": "Showcase render failure"}


def reach_failures(surface_id: str, nodes: Sequence) -> list[str]:
    """`not-reached` when a fixture/crash marker shows (minus the demo exemption), or when nothing
    labelled rendered at all; for the exempt surface its own marker must be present."""
    labels = [n.label or "" for n in nodes]
    demo = RENDER_FAILURE_DEMO.get(surface_id)
    markers = [m for m in REACH_FAILURE_MARKERS if m != demo]
    if any(m in lab for lab in labels for m in markers):
        return ["not-reached"]
    if demo is not None:
        return [] if any(demo in lab for lab in labels) else ["not-reached"]
    return [] if any(is_meaningful(n) for n in nodes) else ["not-reached"]


HOME_SURFACES = {"route:Home"}
# Showcase Home draws CalmSparkCanvas (`Show threads, N` button, `Threads · N` label) instead of the
# spark rail; no other surface renders either. `Primary workspace pages` is the tab bar, which other
# tab routes legitimately show, so it is not a marker.
HOME_MARKER = re.compile(r"^(Recent sparks|HERMES ·|Show threads, \d+|Threads · \d+)")


def landed_on_home(surface_id: str, nodes: Sequence) -> list[str]:
    """`not-reached` when a non-Home surface's foreground is the Home screen.

    Pass the foreground nodes (after sheet/scrim filtering): a route that fell back to Home, or whose
    sheet never mounted so Home shows through a bare scrim, must never pass as its own surface.
    """
    if surface_id in HOME_SURFACES:
        return []
    return ["not-reached"] if any(HOME_MARKER.match(n.label or "") for n in nodes) else []


# ---- spec preset and completeness -------------------------------------------------------------

SPEC_THEMES = ("t3-chat", "grove", "ocean", "ember", "iris")
SPEC_MODES = ("light", "dark")
SPEC_SCALE_THEMES = ("t3-chat-light", "t3-chat-dark")
SPEC_BASE_SCALE = "1.0"
SPEC_EXTRA_SCALES = ("0.65", "0.85", "1.3", "2.0")


def spec_combos() -> list[tuple[str, str]]:
    """The card spec's 18 (theme, scale) combos: 10 themes at 1.0 + 2 themes at 4 more scales."""
    out = [(f"{t}-{m}", SPEC_BASE_SCALE) for t in SPEC_THEMES for m in SPEC_MODES]
    out += [(t, s) for t in SPEC_SCALE_THEMES for s in SPEC_EXTRA_SCALES]
    return out


def completeness(surface_ids: Iterable[str], cells: Sequence[dict], combos: Sequence[tuple[str, str]]) -> dict:
    """Honest completion summary: every surface x combo captured exactly, and none failing."""
    by_cell = {c["cell"]: c for c in cells}
    surface_ids = list(surface_ids)
    missing, failing = [], []
    for sid in surface_ids:
        for theme, scale in combos:
            key = f"{sid}|{theme}|{scale}"
            c = by_cell.get(key)
            if c is None:
                missing.append(key)
            elif not c.get("pass"):
                failing.append(key)
    return {
        "expected": len(surface_ids) * len(combos),
        "missing": missing,
        "failing": failing,
        "failing_surfaces": sorted({k.split("|")[0] for k in failing}),
        "complete": not missing and not failing,
    }


# Surfaces that must never capture byte-identical in the same (theme, scale). r36: both
# NewTaskBranch and NewTaskThreadSettings rendered the "Choose project" picker because a bare deep
# link has no draft, so the thread-settings sheet was never actually seen.
MUST_DIFFER: tuple[tuple[str, str], ...] = (("route:NewTaskBranch", "route:NewTaskThreadSettings"),)


def identical_captures(digests: dict[str, str]) -> list[tuple[str, str]]:
    """Cell-key pairs from MUST_DIFFER whose PNG digests match. `digests` maps cell key -> hash."""
    out: list[tuple[str, str]] = []
    for a, b in MUST_DIFFER:
        for key, digest in digests.items():
            sid, _, rest = key.partition("|")
            if sid != a:
                continue
            twin = f"{b}|{rest}"
            if digests.get(twin) == digest:
                out.append((key, twin))
    return out


def identical_cell_pngs(out: Path, cells: Sequence[dict]) -> list[tuple[str, str]]:
    """MUST_DIFFER pairs among recorded cells whose PNG files under `out` are byte-identical.

    Run by both the capture run and --check-complete, so a draft seed that never landed fails the run
    that captured it, not only a later offline gate."""
    digests = {
        c["cell"]: hashlib.md5((out / c["png"]).read_bytes()).hexdigest()
        for c in cells
        if c.get("png") and (out / c["png"]).exists()
    }
    return identical_captures(digests)


BOTTOM_FLINGS = 6
BOTTOM_SUFFIX = "#bottom"


def bottom_cell_key(surface_id: str, theme: str, scale: str) -> str:
    """Cell key of the scrolled-to-bottom capture of a surface (P1-3 SettingsLabs bottom-inset proof)."""
    return f"{surface_id}{BOTTOM_SUFFIX}|{theme}|{scale}"


# --- scrim/transition dim: never grade a frame that is still being dimmed -------------------------
# r36: ThreadWorkspace/GitCommit/NewTaskBranch/NewTaskThreadSettings (light) were screencapped while
# the sheet/route scrim (or transition) was still fading in. The a11y tree had already settled (that is
# all the readiness poll reads), but every pixel - sheet body included - was a darkened copy of the
# theme surface: dominant [148..188] grey instead of #fdf7fd, so real text measured 3.1:1 and the page
# "failed" bg-theme by 154. Those are not token defects (the tokens are >= 4.5:1; the audit proves it);
# they are unsettled frames. Detect the dim, re-capture, and only fail it (never pass it) if it persists.
DIM_MATCH_L1 = 40  # quantised dominant colour within this of a theme surface = undimmed
DIM_MIN_DARKEN = 0.93  # uniform channel ratio below this = a dim layer, not a different surface
DIM_UNIFORM_SPREAD = 0.08  # max-min of the per-channel ratios for "uniform scaling"
DIM_PROBE_BAND = (0.55, 0.90)  # rows probed: below any sheet top, above the nav bar


def dim_ratio(dominant: Sequence[int], surfaces: Iterable[Sequence[int]]) -> float | None:
    """Darkening ratio (<1) when `dominant` is a uniformly dimmed copy of one of `surfaces`, else None.

    None when it already matches a surface (undimmed), matches none by scaling (a genuinely different
    colour: leave it to the bg-theme check), or is not darker. Never weakens a threshold: it only
    decides whether a frame is fit to be graded at all.
    """
    cands = [tuple(s) for s in surfaces]
    if not cands or any(sum(abs(a - b) for a, b in zip(dominant, c)) <= DIM_MATCH_L1 for c in cands):
        return None
    best = None
    for c in cands:
        if min(c) < 32:  # near-black surfaces have no usable ratio
            continue
        ratios = [d / s for d, s in zip(dominant, c)]
        if max(ratios) - min(ratios) <= DIM_UNIFORM_SPREAD and sum(ratios) / 3 <= DIM_MIN_DARKEN:
            r = sum(ratios) / 3
            best = r if best is None else min(best, r)
    return None if best is None else round(best, 3)


def settle_verdict(history: Sequence[tuple[Sequence[int], float | None]]) -> str:
    """'settled' | 'dimmed' | 'moving' from the last probes [(dominant, dim_ratio)], newest last.

    settled = two consecutive probes with the same dominant colour and no dim; dimmed = latest probe is
    a dim layer; moving = otherwise (colour still changing).
    """
    if not history:
        return "moving"
    if history[-1][1] is not None:
        return "dimmed"
    if len(history) >= 2 and tuple(history[-1][0]) == tuple(history[-2][0]):
        return "settled"
    return "moving"
