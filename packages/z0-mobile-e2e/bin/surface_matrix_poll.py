"""Bounded readiness poll + failed-cell resume helpers for surface-matrix.py (pure, offline-testable).

Replaces the blind `time.sleep(5.0)` after each deep-link launch. Zero check weakening: the cap is
the old 5.0 s, so the worst case is identical; the poll only returns EARLY when the screen is
provably settled. Ready requires ALL of:
  (a) elapsed >= FLOOR_S
  (b) two consecutive dumps with the exact same node signature (cls, text, desc, bounds), non-empty
  (c) the target package is present in the raw dump (not an empty launcher frame)
  (d) no ProgressBar / loading-spinner node
"""
from __future__ import annotations

import re
import time

FLOOR_S = 1.5
CAP_S = 5.0
INTERVAL_S = 0.5
_LOADING = re.compile(
    r"^\s*(loading|please wait|retrying connection|reconnecting to|checking file access|reading from)\b", re.I
)


def signature(nodes):
    return tuple((n.cls, n.text, n.desc, tuple(n.bounds)) for n in nodes)


def has_spinner(nodes):
    return any("ProgressBar" in n.cls or _LOADING.match(n.label or "") for n in nodes)


def package_present(raw, pkg):
    return bool(raw) and f'package="{pkg}"' in raw


def wait_ready(dump, raw, pkg, *, floor=FLOOR_S, cap=CAP_S, interval=INTERVAL_S,
               clock=time.monotonic, sleep=time.sleep):
    """Poll until ready or `cap`. `dump()` -> nodes; `raw()` -> raw XML of the last dump.

    Returns (waited_seconds, reason) with reason "ready" or "cap" (cap == old blind-sleep behaviour).
    """
    start = clock()
    prev = None
    while True:
        nodes = dump()
        elapsed = clock() - start
        sig = signature(nodes)
        if (elapsed >= floor and nodes and sig == prev
                and package_present(raw(), pkg) and not has_spinner(nodes)):
            return elapsed, "ready"
        prev = sig
        remaining = cap - (clock() - start)
        if remaining <= 0:
            return clock() - start, "cap"
        sleep(min(interval, remaining))


def resume_done(cells, retry_failed=False):
    """Cell keys to skip on resume. With retry_failed, pass=False cells are re-captured."""
    return {c["cell"] for c in cells if not (retry_failed and not c.get("pass"))}


def upsert_cell(cells, new):
    """Replace the entry with the same key in place (no duplicate), else append."""
    for i, c in enumerate(cells):
        if c.get("cell") == new["cell"]:
            cells[i] = new
            return
    cells.append(new)
