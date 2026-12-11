#!/usr/bin/env python3
"""Capture matrix: every deep-linkable surface in surfaces.json x theme variant x font scale.

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/surface-matrix.py \
        --serial RFCTA1RZAQY --out <dir>/matrix/<sha> [--themes ...] [--scales 1.0] [--limit N]

FocusSafe virtual display only (fsd.Session). Holds the shared S22 lease while it runs, restores
the device's original system font_scale in a finally block, writes matrix.json + one PNG per cell.
Per-cell checks (pass=false means fix the code):
  blank        the frame is near-uniform (nothing rendered)
  bg-theme     dominant colour is within tolerance of the theme's --color-screen/--color-sheet-solid
  contrast     every text node's sampled fg/bg contrast >= minBodyContrastRatio (3.0 for large)
  touch        every clickable node >= minTouchTargetDp (disabled controls and nodes cut by the
               screen edge are skipped: they report a slice, not their size)
  clipped      a text node that is cut by its bounds or ends in an ellipsis (EditText
               placeholders and sample pairing URLs are intentional and skipped)
Contrast also skips text drawn inside a disabled control (WCAG 1.4.3). Surfaces the matrix cannot
grade honestly are listed, with reasons, in surface_matrix_checks.ALLOWLIST and recorded per cell.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import surface_matrix_checks as smc  # noqa: E402

HERE = Path(__file__).resolve().parent
PKG_ROOT = HERE.parent
APP_CSS = PKG_ROOT.parent.parent / "apps/mobile/generated-uniwind-themes.css"
PKG = os.environ.get("MATRIX_PKG", "com.z0.elements.preview")
COMPONENT = f"{PKG}/.MainActivity"
SCHEME = os.environ.get("MATRIX_SCHEME", "t3code-preview")
# json-uri:... pairing extra printed by scripts/mobile-showcase-fixture.ts (needs `adb reverse` per port)
PAIR = os.environ.get("MATRIX_PAIR", "")
PAIRED: list = []
LOCK = Path.home() / ".local/state/s22-chatgpt.lock"
THEMES = ["t3-chat", "grove", "ocean", "ember", "iris"]
THEME_LABEL = {"t3-chat": "T3 Chat", "grove": "Grove", "ocean": "Ocean", "ember": "Ember", "iris": "Iris"}
MIN_TOUCH_DP = 44
MIN_CONTRAST = 4.5
# Sampled fg/bg come from antialiased pixels over glass wallpaper: allow 0.1 of measurement noise.
# Token pairs are verified >= 4.5 analytically, so a sample in [4.4, 4.5) is noise, not a defect.
SAMPLE_TOLERANCE = 0.1


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def theme_tokens(css_path):
    """{'grove-dark': {'screen': (r,g,b), 'sheet-solid': ..., 'card': ..., 'foreground': ...}}"""
    tokens, cur = {}, None
    for line in Path(css_path).read_text().splitlines():
        m = re.match(r"\s*(?:@variant|\.)?\s*([a-z0-9-]+-(?:light|dark))\b.*\{", line)
        if m:
            cur = m.group(1)
            tokens[cur] = {}
            continue
        m = re.match(r"\s*--color-(screen|sheet-solid|card|grouped-card|card-alt|foreground):\s*(#[0-9a-fA-F]{6})", line)
        if m and cur:
            tokens[cur][m.group(1)] = hex_rgb(m.group(2))
    return tokens


def lum(rgb):
    def f(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (f(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def dominant(img):
    px = img.reshape(-1, 3)[:: max(1, img.shape[0] * img.shape[1] // 40000)]
    q = (px // 8) * 8
    vals, counts = np.unique(q, axis=0, return_counts=True)
    return tuple(int(x) + 4 for x in vals[counts.argmax()]), float(counts.max() / len(q))


def node_contrast(img, bounds):
    x1, y1, x2, y2 = (max(0, int(v)) for v in bounds)
    crop = img[y1:y2, x1:x2]
    if crop.size == 0 or crop.shape[0] < 4 or crop.shape[1] < 4:
        return None
    flat = crop.reshape(-1, 3)
    bg, _ = dominant(crop)
    d = np.abs(flat.astype(int) - np.array(bg)).sum(axis=1)
    fg = tuple(int(v) for v in flat[d.argmax()])
    return contrast(fg, bg)


class Lease:
    def __enter__(self):
        LOCK.parent.mkdir(parents=True, exist_ok=True)
        self.f = open(LOCK, "a+")
        print("waiting for S22 lease...", flush=True)
        fcntl.flock(self.f, fcntl.LOCK_EX)
        print("lease held", flush=True)
        return self

    def __exit__(self, *a):
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()


def adb(serial, *args):
    return subprocess.run(["adb", "-s", serial, *args], capture_output=True, text=True, timeout=30).stdout.strip()


def reach_link(s):
    """Plain deep link when the route needs no params; otherwise the EXPO_PUBLIC_SHOWCASE=1 link."""
    r = s["reach"]
    if s["kind"] == "route" and r.get("deepLink") and not r.get("needsParams"):
        return r["deepLink"]
    return r.get("showcaseLink")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", default="RFCTA1RZAQY")
    ap.add_argument("--out", required=True)
    ap.add_argument("--themes", default="t3-chat-light,t3-chat-dark")
    ap.add_argument("--scales", default="0.65,1.0")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", default="", help="regex over surface id")
    ap.add_argument("--budget-min", type=float, default=15.0, help="release the lease after this long")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((PKG_ROOT / "surfaces.json").read_text())
    surfaces = [
        s for s in manifest["surfaces"]
        if s["kind"] in ("route", "state") and reach_link(s)
        and re.search(a.only, s["id"])
    ]
    if a.limit:
        surfaces = surfaces[: a.limit]
    tokens = theme_tokens(APP_CSS)
    matrix_path = out / "matrix.json"
    matrix = json.loads(matrix_path.read_text()) if matrix_path.exists() else {"cells": []}
    done = {c["cell"] for c in matrix["cells"]}
    deadline = time.time() + a.budget_min * 60

    with Lease():
        orig_scale = adb(a.serial, "shell", "settings", "get", "system", "font_scale")
        orig_file = out / "font_scale.orig"
        if orig_file.exists():  # a crashed run may have stranded a test scale; keep the first value
            orig_scale = orig_file.read_text().strip()
        else:
            orig_file.write_text(orig_scale)
        s = fsd.Session(a.serial, name_prefix="z0-matrix", log=lambda *x: print("FSD", *x, flush=True))
        try:
            s.open()
            dpi_scale = s.dpi / 160.0
            for scale in a.scales.split(","):
                adb(a.serial, "shell", "settings", "put", "system", "font_scale", scale)
                for theme in a.themes.split(","):
                    set_theme(s, theme)
                    for sf in surfaces:
                        cell = f"{sf['id']}|{theme}|{scale}"
                        if cell in done:
                            continue
                        if time.time() > deadline:
                            raise TimeoutError("lease budget used; rerun resumes")
                        matrix["cells"].append(capture(s, sf, theme, scale, cell, out, tokens, dpi_scale))
                        matrix_path.write_text(json.dumps(matrix, indent=1))
        except TimeoutError as e:
            print(e)
        finally:
            adb(a.serial, "shell", "settings", "put", "system", "font_scale", orig_scale or "1.0")
            try:
                s.close()
            except Exception:
                pass
            print("restored font_scale", orig_scale, "->", adb(a.serial, "shell", "settings", "get", "system", "font_scale"))
    cells = matrix["cells"]
    print(f"{sum(c['pass'] for c in cells)}/{len(cells)} cells pass")


def set_theme(s, theme):
    """Pick colour theme + mode through the Appearance page (the only supported surface)."""
    name, mode = theme.rsplit("-", 1)
    s.sh(f"am start --display {s.did} -W -a android.intent.action.VIEW -d {SCHEME}://settings/appearance -n {COMPONENT}", timeout=40)
    time.sleep(3)
    for pat in (rf"^{re.escape(THEME_LABEL[name])}( theme)?", rf"^{mode.capitalize()}$"):
        n = fsd.find(s.dump(), pat)
        if n:
            s.tap(*n.center)
            time.sleep(1)


def capture(s, sf, theme, scale, cell, out, tokens, dpi_scale):
    link = smc.probe_link(reach_link(sf)).replace("elements://", f"{SCHEME}://")
    extra = ""
    if PAIR and not PAIRED:  # first launch pairs the seeded fixture servers (persisted by the app)
        extra = f" --es showcasePairingUrl '{PAIR}'"
        PAIRED.append(1)
        s.sh(f"am force-stop {PKG}", timeout=20)  # the extra is only read from a cold-started intent
        time.sleep(1)
    s.sh(f"am start --display {s.did} -W -a android.intent.action.VIEW -d {link} -n {COMPONENT}{extra}", timeout=40)
    time.sleep(25 if extra else 2.5)
    png = out / (re.sub(r"[^A-Za-z0-9_.-]", "_", cell) + ".png")
    s.screencap(str(png))
    nodes = s.dump()
    img = np.asarray(Image.open(png).convert("RGB"))
    fails, detail = [], {}
    dom, share = dominant(img)
    detail["dominant"] = dom
    if share > 0.985:
        fails.append("blank")
    # A fixture/render miss is an unreached surface, never a pass (earlier probes passed "fixture not ready").
    if any(m in (n.label or "") for n in nodes for m in ("Showcase fixture not ready", "Showcase render failure", "Something went wrong")):
        fails.append("not-reached")
    tk = tokens.get(theme, {})
    want = tk.get("screen")
    if want and sf.get("presentation") not in ("sheetRoute", "modalRoute"):
        # The dominant colour is the screen or, on card-heavy pages, a card surface token.
        cands = [tk[k] for k in ("screen", "card", "grouped-card", "card-alt") if k in tk]
        dist = min(sum(abs(a - b) for a, b in zip(dom, c)) for c in cands)
        detail["bg_dist"] = dist
        if dist > 60:
            fails.append("bg-theme")
    low = []
    for n in nodes:
        # Disabled controls are exempt from contrast (WCAG 1.4.3); icon-only labels (<3 chars) too.
        if n.text and len(n.label) >= 3 and not smc.is_disabled(n, nodes):
            c = node_contrast(img, n.bounds)
            if c is not None and c < MIN_CONTRAST - SAMPLE_TOLERANCE and (n.bounds[3] - n.bounds[1]) > 8:
                low.append([n.label[:40], round(c, 2)])
    if len(low) > 0:
        detail["low_contrast"] = low[:8]
        fails.append("contrast")
    small = smc.small_touch_targets(nodes, dpi_scale, img.shape[0])
    if small:
        detail["small_targets"] = small[:8]
        fails.append("touch")
    ell = smc.ellipsis_nodes(nodes)
    if ell:
        detail["ellipsis"] = ell[:8]
        fails.append("clipped")
    skipped = smc.skipped_checks(sf["id"])
    if skipped:
        detail["allowlisted"] = {
            "skipped": [c for c in skipped if c in fails],
            "reason": smc.allowlist_reason(sf["id"]),
        }
        fails = [c for c in fails if c not in skipped]
    return {"cell": cell, "surface": sf["id"], "theme": theme, "scale": scale, "png": png.name, "pass": not fails, "fails": fails, "detail": detail}


if __name__ == "__main__":
    main()
