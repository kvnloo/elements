"""Pure decision logic for shell-e2e.py page-switch checks (no adb, no fsd import).

On calm empty-first Home (PR #166) switching Threads -> Pulls only repaints ~1.9% of pixels, so a
>3% pixel gate false-fails a valid switch. A page switch must now be proven by BOTH signals:
  * the accessibility tree (visible labelled nodes below the status bar) changed, and
  * a meaningful pixel diff (> PIXEL_CHANGE_PCT).
A frozen screen (same tree, same pixels) fails both; a pixel-only flicker with an identical tree
fails the tree half; a tree-only change with no repaint fails the pixel half.
"""
from __future__ import annotations

from typing import Iterable

PIXEL_CHANGE_PCT = 1.0  # switch must repaint more than this share of pixels
PIXEL_RESTORE_PCT = 1.0  # restore must be within this share of the original screen


def tree_signature(nodes: Iterable, height: int, status_frac: float = 0.06) -> frozenset:
    """Set of labels for labelled nodes below the status bar.

    Nodes with no text/description (layout containers) carry no page identity and are skipped.
    Bounds are excluded so small layout jitter does not read as a page change.
    """
    cutoff = height * status_frac
    sig = set()
    for n in nodes:
        label = (getattr(n, "label", "") or "").strip()
        if not label or n.bounds[3] <= cutoff:
            continue
        sig.add(label)
    return frozenset(sig)


def tree_changed(before: frozenset, after: frozenset) -> bool:
    return before != after


def page_switched(sig_before: frozenset, sig_after: frozenset, pixel_pct: float) -> tuple[bool, dict]:
    changed = tree_changed(sig_before, sig_after)
    ok = changed and pixel_pct > PIXEL_CHANGE_PCT
    return ok, {
        "pixel_pct": pixel_pct,
        "pixel_gate": f"> {PIXEL_CHANGE_PCT}",
        "tree_changed": changed,
        "tree_delta": len(sig_before ^ sig_after),
    }


def page_restored(sig_home: frozenset, sig_back: frozenset, pixel_pct: float) -> tuple[bool, dict]:
    same = not tree_changed(sig_home, sig_back)
    ok = same and pixel_pct < PIXEL_RESTORE_PCT
    return ok, {
        "pixel_pct": pixel_pct,
        "pixel_gate": f"< {PIXEL_RESTORE_PCT}",
        "tree_restored": same,
        "tree_delta": len(sig_home ^ sig_back),
    }
