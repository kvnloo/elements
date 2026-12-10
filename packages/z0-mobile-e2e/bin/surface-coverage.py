#!/usr/bin/env python3
"""Coverage ledger: every surfaces.json id -> captured cells, or an explicit reason it was not reached.

A surface that was not reached is a FAIL (never a skip).

  routes        covered by matrix.json cells whose `surface` equals the id.
  overlays etc  covered by overlay-explorer cells (overlays.json): the labels that appeared in the
                overlay are grepped in apps/mobile/src; the file that owns them is the surface's file.
Run: surface-coverage.py --matrix <dir>/matrix.json [--overlays <dir>/overlays.json ...] --out coverage.json
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "apps/mobile/src"


SHOWCASE_TS = ROOT / "apps/mobile/src/z0/showcase/showcaseFamilies.ts"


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--matrix", required=True)
    ap.add_argument("--overlays", nargs="*", default=[])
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
        owners = set()
        for lab in c["detail"].get("new_labels", []):
            owners |= owner_files(lab, cache)
        for f in owners:
            by_file[f].append(c["cell"])
    rows = []
    for s in surfaces:
        sid = s["id"]
        if s["kind"] == "route":
            got = by_surface.get(sid, [])
            if got:
                status, why = "captured", ""
            elif s["reach"].get("needsParams"):
                status, why = "not-reached", "route needs params; no deep link without a seeded thread/env id"
            elif not s["reach"].get("deepLink"):
                bound = re.match(r"route:(Thread|PullRequest|Git|Issue|Workflow|LinkedThread|NewTask(Project|File))", sid)
                status = "not-reached"
                why = (
                    "navigate()-only route bound to a live thread/PR/issue/workflow; needs a connected environment with seeded data (none on the device)"
                    if bound
                    else "navigate()-only route; no deep link and no recorded tap path"
                )
            else:
                status, why = "not-reached", "deep-linkable but absent from matrix.json (run incomplete)"
            rows.append({"id": sid, "kind": s["kind"], "status": status, "reason": why, "cells": len(got), "cell_pass": sum(c["pass"] for c in got)})
        else:
            hits = by_file.get(s["file"], [])
            if hits:
                status, why = "captured", ""
            else:
                status, why = "not-reached", "no overlay-explorer cell rendered text owned by " + s["file"]
            rows.append({"id": sid, "kind": s["kind"], "status": status, "reason": why, "cells": len(hits)})
    # Showcase cells prove the shared PRIMITIVE for a kind renders legibly, not that each file's own
    # content does. Reported beside `captured`, never added to it, so per-file coverage stays honest.
    families = {c["family"]: [] for c in ov_cells if c.get("family")}
    for c in ov_cells:
        if c.get("family"):
            families[c["family"]].append(c["pass"])
    kind_family = dict(re.findall(r'"?([a-z-]+)"?: "([a-z]+)"', SHOWCASE_TS.read_text().split("SHOWCASE_KIND_FAMILY", 1)[-1].split("};", 1)[0])) if SHOWCASE_TS.exists() else {}
    for r in rows:
        fam = kind_family.get(r["kind"])
        if r["status"] != "captured" and fam in families:
            r["family_proxy"] = {"family": fam, "cells": len(families[fam]), "pass": all(families[fam])}
    n = len(rows)
    cap = sum(r["status"] == "captured" for r in rows)
    proxy = sum(1 for r in rows if r.get("family_proxy", {}).get("pass"))
    out = {"total": n, "captured": cap, "not_reached": n - cap, "family_proxy_pass": proxy, "pass": cap == n, "surfaces": rows}
    Path(a.out).write_text(json.dumps(out, indent=1))
    print(f"surfaces captured {cap} / {n}; not reached (FAIL) {n - cap}")
    kinds = defaultdict(lambda: [0, 0])
    for r in rows:
        kinds[r["kind"]][1] += 1
        kinds[r["kind"]][0] += r["status"] == "captured"
    for k, (c, t) in sorted(kinds.items()):
        print(f"  {k}: {c}/{t}")


if __name__ == "__main__":
    main()
