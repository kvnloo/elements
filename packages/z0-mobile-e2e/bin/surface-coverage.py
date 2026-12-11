#!/usr/bin/env python3
"""Coverage ledger: every surfaces.json id -> how it was proven, or an explicit reason it was not.

A surface that was not reached is a FAIL (never a skip). Family-proxy gets ZERO credit.

  direct-pass     route + state surfaces: >=1 matrix.json cell whose `surface` equals the id and
                  EVERY such cell has pass == true. Other kinds count when overlay-explorer cells
                  rendered text owned by the surface's file (labels grepped in apps/mobile/src)
                  and all of those cells passed.
  direct-fail     the surface was captured but at least one captured cell failed. Reached is not
                  passing: reported separately, and makes `pass` false.
  static-callsite non-route/non-state surfaces whose source overlayCallSites.test.ts judged ok
                  (--callsites <json>, written by `Z0_CALLSITES_OUT=<json> vp test run
                  src/overlayCallSites.test.ts`).

`pass` is true only when 0 surfaces are unreached AND 0 are direct-fail.
Run: surface-coverage.py --matrix <dir>/matrix.json [--overlays <dir>/overlays.json ...]
     [--callsites callsites.json] --out coverage.json
"""
from __future__ import annotations

import argparse
import json
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "apps/mobile/src"
DIRECT_ONLY_KINDS = ("route", "state")


def owner_files(label: str, cache: dict) -> set[str]:
    if label in cache:
        return cache[label]
    files: set[str] = set()
    if len(label) >= 4:
        r = subprocess.run(["grep", "-rlF", "--include=*.tsx", "--include=*.ts", label, str(SRC)], capture_output=True, text=True)
        files = {str(Path(p).relative_to(ROOT)) for p in r.stdout.split()}
    if len(files) > 3:  # generic label (Cancel, Done...): owns nothing in particular
        files = set()
    cache[label] = files
    return files


def unreached_reason(s: dict) -> str:
    kind, reach = s["kind"], s.get("reach", {})
    if kind == "route":
        if reach.get("deepLink"):
            return "deep-linkable but absent from matrix.json (run incomplete)"
        if reach.get("showcaseLink"):
            return "showcase route link present but no matrix cell captured it"
        return "navigate()-only route with no showcase route link"
    if kind == "state":
        if reach.get("showcaseLink"):
            return "showcase state link present but no matrix cell captured it"
        return "state has no showcase state link"
    return "no overlay-explorer cell rendered text owned by " + s["file"] + " and no passing static verdict"


def _passed(cell) -> bool:
    """Cells are dicts with `pass`; a bare id carries no verdict and is never credited."""
    return bool(cell.get("pass")) if isinstance(cell, dict) else False


def _direct_row(row: dict, got: list) -> dict:
    ok = bool(got) and all(_passed(c) for c in got)
    proof = "direct-pass" if ok else "direct-fail"
    reason = "" if ok else f"captured but {sum(not _passed(c) for c in got)}/{len(got)} cell(s) failed"
    row.update(status=proof, proof=proof, reason=reason)
    return row


def build_rows(surfaces: list[dict], by_surface: dict, by_file: dict, callsites: dict[str, bool]) -> list[dict]:
    rows = []
    for s in surfaces:
        sid, kind = s["id"], s["kind"]
        if kind in DIRECT_ONLY_KINDS:
            got = by_surface.get(sid, [])
            row = {"id": sid, "kind": kind, "cells": len(got), "cell_pass": sum(_passed(c) for c in got)}
            if got:
                _direct_row(row, got)
            else:
                row.update(status="not-reached", proof="none", reason=unreached_reason(s))
        else:
            hits = by_file.get(s["file"], [])
            row = {"id": sid, "kind": kind, "cells": len(hits), "cell_pass": sum(_passed(c) for c in hits)}
            if hits:
                _direct_row(row, hits)
            elif callsites.get(s["file"]) is True:
                row.update(status="static-callsite", proof="static-callsite", reason="")
            else:
                row.update(status="not-reached", proof="none", reason=unreached_reason(s))
        rows.append(row)
    return rows


def summarize(rows: list[dict]) -> dict:
    n = len(rows)
    direct_pass = sum(r["proof"] == "direct-pass" for r in rows)
    direct_fail = sum(r["proof"] == "direct-fail" for r in rows)
    static = sum(r["proof"] == "static-callsite" for r in rows)
    unreached = n - direct_pass - direct_fail - static
    return {
        "total": n,
        "direct_pass": direct_pass,
        "direct_fail": direct_fail,
        "static_callsite": static,
        "unreached": unreached,
        "pass": unreached == 0 and direct_fail == 0,
        "surfaces": rows,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--matrix", required=True)
    ap.add_argument("--overlays", nargs="*", default=[])
    ap.add_argument("--callsites", help="JSON {file: ok} from overlayCallSites.test.ts")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    surfaces = json.loads((ROOT / "packages/z0-mobile-e2e/surfaces.json").read_text())["surfaces"]
    cells = json.loads(Path(a.matrix).read_text())["cells"]
    by_surface = defaultdict(list)
    for c in cells:
        by_surface[c["surface"]].append(c)
    ov_cells = []
    for p in a.overlays:
        ov_cells += json.loads(Path(p).read_text())["cells"]
    cache: dict = {}
    by_file = defaultdict(list)
    for c in ov_cells:
        owners: set[str] = set()
        for lab in c["detail"].get("new_labels", []):
            owners |= owner_files(lab, cache)
        for f in owners:
            by_file[f].append(c)
    callsites = json.loads(Path(a.callsites).read_text()) if a.callsites else {}
    out = summarize(build_rows(surfaces, by_surface, by_file, callsites))
    Path(a.out).write_text(json.dumps(out, indent=1))
    print(
        f"surfaces direct-pass {out['direct_pass']} + static-callsite {out['static_callsite']} / {out['total']}; "
        f"direct-fail (FAIL) {out['direct_fail']}; unreached (FAIL) {out['unreached']}"
    )
    kinds = defaultdict(lambda: [0, 0])
    for r in out["surfaces"]:
        kinds[r["kind"]][1] += 1
        kinds[r["kind"]][0] += r["proof"] in ("direct-pass", "static-callsite")
    for k, (c, t) in sorted(kinds.items()):
        print(f"  {k}: {c}/{t}")
    raise SystemExit(0 if out["pass"] else 1)


if __name__ == "__main__":
    main()
