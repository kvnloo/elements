"""Pure helpers for composer-swipe-e2e.py: calm-Home `threads-handle` reveal (offline-testable).

Calm Home hides the thread list behind a clickable pill (testID `threads-handle`, content-desc
"Show threads, N", or text "Threads · N"). Matcher mirrors perfetto_orb_g21c.find_threads_handle,
adapted to fsd.Node objects (rid/desc/text/bounds/clickable).
"""
from __future__ import annotations

import re
import time

THREADS_TEXT_RX = re.compile(r"Threads\s*\u00b7\s*\d+")


def _text(n, name):
    return (getattr(n, name, "") or "").strip()


def is_threads_handle(n) -> bool:
    """Clickable node that is the calm-Home threads pill. Non-clickable look-alikes are ignored."""
    if not getattr(n, "clickable", False):
        return False
    x1, y1, x2, y2 = n.bounds
    if x2 <= x1 or y2 <= y1:
        return False
    return (
        "threads-handle" in (getattr(n, "rid", "") or "")
        or _text(n, "desc").lower().startswith("show threads")
        or bool(THREADS_TEXT_RX.search(_text(n, "text")))
    )


def find_threads_handle(nodes):
    return next((n for n in nodes if is_threads_handle(n)), None)


def reveal_threads(session, nodes, width, height, has_cards, settle=2.5, sleep=time.sleep):
    """Reveal the thread list on the FocusSafe VD (`session` is the fsd.Session; never Display 0).

    Returns (nodes, record). No handle -> no-op: record {"detected": False}, nodes untouched.
    Otherwise tap the handle centre, wait for thread cards (`has_cards(nodes)`), and fall back to a
    single upward reveal swipe if the handle is still present. Always re-dumps after acting.
    """
    handle = find_threads_handle(nodes)
    if handle is None:
        return nodes, {"detected": False, "note": "no clickable threads handle (already revealed / no calm host)"}
    rec = {"detected": True, "label": (handle.label or handle.rid)[:80], "bounds": list(handle.bounds), "method": "tap"}
    session.tap(*handle.center)
    sleep(settle)
    nodes = session.dump()
    if find_threads_handle(nodes) is not None and not has_cards(nodes):
        session.swipe(width // 2, int(height * 0.72), width // 2, int(height * 0.28), 250)
        sleep(settle)
        nodes = session.dump()
        rec["method"] = "tap+swipe"
    rec["revealed"] = find_threads_handle(nodes) is None or bool(has_cards(nodes))
    return nodes, rec
