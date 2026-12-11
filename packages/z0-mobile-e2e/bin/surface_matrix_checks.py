"""Pure decision logic for surface-matrix.py (no adb, no fsd, no numpy).

The matrix reads a flat uiautomator node list, so a text node never knows whether its parent
button is disabled or whether it is a row cut by the screen edge. These helpers recover that from
bounds, and hold the one documented allowlist of surfaces the matrix cannot honestly grade.

Run tests: python3 -m unittest packages/z0-mobile-e2e/bin/test_surface_matrix_checks.py (stdlib only).
"""
from __future__ import annotations

import re
from typing import Iterable, Sequence

MIN_TOUCH_DP = 44
EDGE_TOLERANCE_PX = 2
NOT_FOUND_PROBE = "__surface-matrix-not-found__"

# Sample pairing URLs end in a literal ellipsis on purpose (`z0live://pair?url=...&token=...`).
_SAMPLE_URL = re.compile(r"^[a-z][a-z0-9+.-]*://\S", re.IGNORECASE)

ALL_CHECKS = ("blank", "bg-theme", "contrast", "touch", "clipped")

# Surfaces the matrix cannot grade honestly. Never add a surface here to hide an app defect:
# every entry needs a reason that says why the capture is not a rendering of the app's own UI.
ALLOWLIST: dict[str, dict] = {
    "route:ComponentCatalog": {
        "skip": ("blank", "bg-theme"),
        "reason": "Stack.tsx registers dev/components only when __DEV__; the preview/release "
        "build has no such route, so the link cannot render a catalog there.",
    },
    "route:ConnectOnboarding": {
        "skip": ALL_CHECKS,
        "reason": "Cloud-only route: without a signed-in T3 Connect session appLinking drops "
        "connect-onboarding and Android hands the URL to the browser (external legal WebView), "
        "which is not app UI.",
    },
    "route:SettingsAuth": {
        "skip": ("bg-theme", "contrast"),
        "reason": "Body is the native Clerk AuthView, themed once at build time from "
        "clerk-theme.json (light/dark by system scheme); it cannot follow the runtime theme. Its "
        "primary/primaryForeground pairs are 6.7:1 (light) and 4.6:1 (dark); the 2.4-2.8:1 the "
        "matrix sampled is the dimmed empty-form Continue. Phase 3 device check (open): confirm.",
    },
    "route:SettingsWaitlist": {
        "skip": ("bg-theme", "contrast"),
        "reason": "Same native Clerk AuthView as SettingsAuth.",
    },
}


def skipped_checks(surface_id: str) -> tuple[str, ...]:
    return tuple(ALLOWLIST.get(surface_id, {}).get("skip", ()))


def allowlist_reason(surface_id: str) -> str | None:
    entry = ALLOWLIST.get(surface_id)
    return entry["reason"] if entry else None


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


def touches_viewport_edge(node, height: int) -> bool:
    """A node cut by the top/bottom of the screen reports only its visible slice, not its size."""
    return node.bounds[3] >= height - EDGE_TOLERANCE_PX or node.bounds[1] <= -EDGE_TOLERANCE_PX


def small_touch_targets(nodes: Sequence, dpi_scale: float, height: int) -> list[list]:
    out = []
    for n in nodes:
        px = n.bounds[3] - n.bounds[1]
        if not getattr(n, "clickable", False) or px <= 0:
            continue
        dp = px / dpi_scale
        if dp >= MIN_TOUCH_DP - 0.5 or is_disabled(n, nodes) or touches_viewport_edge(n, height):
            continue
        out.append([n.label[:40], round(dp, 1)])
    return out


def is_intentional_ellipsis(node) -> bool:
    """A placeholder in an EditText, or a sample pairing URL spelled with a literal ellipsis."""
    return bool(node.editable) or bool(_SAMPLE_URL.match(node.label))


def ellipsis_nodes(nodes: Sequence) -> list[str]:
    return [
        n.label[:40]
        for n in nodes
        if (n.label.endswith("…") or n.label.endswith("...")) and not is_intentional_ellipsis(n)
    ]
