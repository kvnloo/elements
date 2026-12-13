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
import hashlib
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
import surface_matrix_poll as smp  # noqa: E402

LAST_RAW: list = [""]
_parse_dump_xml = fsd.parse_dump_xml


def _stash_raw(raw, display_id):
    LAST_RAW[0] = raw
    return _parse_dump_xml(raw, display_id)


fsd.parse_dump_xml = _stash_raw  # keep the XML so sheet nodes can be told apart structurally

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
DIM_RETRIES = 4  # extra re-captures while a scrim/transition dim is still fading (surface_matrix_checks.dim_ratio)
DIM_RETRY_S = 1.2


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


reach_link = smc.reach_link


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", default="RFCTA1RZAQY")
    ap.add_argument("--out", required=True)
    ap.add_argument("--themes", default="t3-chat-light,t3-chat-dark")
    ap.add_argument("--scales", default="0.65,1.0")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", default="", help="regex over surface id")
    ap.add_argument("--budget-min", type=float, default=15.0, help="release the lease after this long")
    ap.add_argument("--spec-matrix", action="store_true",
                    help="card spec preset: 10 themes at 1.0 + t3-chat-light/dark at 0.65,0.85,1.3,2.0 (18 combos)")
    ap.add_argument("--check-complete", action="store_true",
                    help="offline: read <out>/matrix.json, exit 1 unless every surface has every combo and 0 fail")
    ap.add_argument("--bottom-of", default="", help="regex over surface id: also capture each match scrolled to its "
                    "bottom as cell `<id>#bottom|theme|scale` (png `<id>_bottom_<theme>_<scale>`)")
    ap.add_argument("--flush-every", type=int, default=10, help="cells between matrix.json flushes")
    ap.add_argument("--no-poll", action="store_true",
                    help="keep the blind 5.0 s post-launch sleep (clean A/B baseline); default polls readiness, cap 5.0 s")
    ap.add_argument("--retry-failed", action="store_true",
                    help="re-capture cells recorded pass=false on resume (replaced in place, no duplicates)")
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
    if a.spec_matrix:
        combos = smc.spec_combos()
    else:
        combos = [(t, sc) for sc in a.scales.split(",") for t in a.themes.split(",")]
    if a.check_complete:
        return check_complete(out / "matrix.json", surfaces, combos)
    tokens = theme_tokens(APP_CSS)
    matrix_path = out / "matrix.json"
    matrix = json.loads(matrix_path.read_text()) if matrix_path.exists() else {"cells": []}
    matrix["pkg"], matrix["scheme"] = PKG, SCHEME
    done = smp.resume_done(matrix["cells"], a.retry_failed)
    captured = 0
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
            # Hermetic app state: the fixture's ports change every run and the app persists its paired
            # environments, so a stale one left every server-backed route on "Retrying connection…".
            if PAIR:
                adb(a.serial, "shell", "pm", "clear", PKG)
            dpi_scale = s.dpi / 160.0
            # Group by scale then theme so each font_scale / theme switch happens once.
            pending = sorted(set(combos), key=lambda c: (c[1], c[0]))
            cur_scale = cur_theme = None
            for theme, scale in pending:
                todo = [sf for sf in surfaces if f"{sf['id']}|{theme}|{scale}" not in done]
                if not todo:
                    continue
                if scale != cur_scale:
                    adb(a.serial, "shell", "settings", "put", "system", "font_scale", scale)
                    cur_scale, cur_theme = scale, None
                if theme != cur_theme:
                    set_theme(s, theme, tokens, out / "_set_theme.png")
                    cur_theme = theme
                for sf in todo:
                    cell = f"{sf['id']}|{theme}|{scale}"
                    if time.time() > deadline:
                        raise TimeoutError("lease budget used; rerun resumes")
                    smp.upsert_cell(matrix["cells"], capture(s, sf, theme, scale, cell, out, tokens, dpi_scale,
                                                             poll=not a.no_poll))
                    captured += 1
                    if a.bottom_of and re.search(a.bottom_of, sf["id"]):
                        bcell = smc.bottom_cell_key(sf["id"], theme, scale)
                        if bcell not in done:
                            smp.upsert_cell(matrix["cells"], capture(s, sf, theme, scale, bcell, out, tokens, dpi_scale,
                                                                     poll=not a.no_poll, bottom=True))
                            captured += 1
                    if captured % max(1, a.flush_every) == 0:
                        flush_matrix(matrix_path, matrix)
        except TimeoutError as e:
            print(e)
        finally:
            flush_matrix(matrix_path, matrix)
            adb(a.serial, "shell", "settings", "put", "system", "font_scale", orig_scale or "1.0")
            try:
                s.close()
            except Exception:
                pass
            print("restored font_scale", orig_scale, "->", adb(a.serial, "shell", "settings", "get", "system", "font_scale"))
    cells = matrix["cells"]
    print(f"{sum(c['pass'] for c in cells)}/{len(cells)} cells pass")
    if identical_pairs(out, cells):
        raise SystemExit(1)


def flush_matrix(path, matrix):
    """Compact + atomic: a crash mid-write must not corrupt the resume state."""
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(matrix, separators=(",", ":")))
    os.replace(tmp, path)


def identical_pairs(out, cells):
    same = smc.identical_cell_pngs(out, cells)
    for a, b in same:
        print(f"  identical capture {a} == {b}")
    return same


def check_complete(path, surfaces, combos):
    """Offline completeness gate over an existing matrix.json (no device, no lease)."""
    cells = json.loads(path.read_text())["cells"] if path.exists() else []
    r = smc.completeness([s["id"] for s in surfaces], cells, combos)
    if identical_pairs(path.parent, cells):
        r["complete"] = False
    print(f"{r['expected'] - len(r['missing'])}/{r['expected']} cells captured; "
          f"{len(r['failing'])} failing across {len(r['failing_surfaces'])} surfaces; "
          f"{'COMPLETE' if r['complete'] else 'INCOMPLETE'}")
    for key in (r["missing"][:20]):
        print("  missing", key)
    for sid in r["failing_surfaces"][:50]:
        print("  failing", sid)
    raise SystemExit(0 if r["complete"] else 1)


THEME_TRIES = 3
THEME_DIST = 60  # summed |dRGB| from the target theme's surface tokens, same bar as the bg-theme check


def theme_applied(img, want_tokens):
    """True when the Appearance page's dominant colour is a surface of the requested theme."""
    return smc.theme_matches(dominant(img)[0], want_tokens, THEME_DIST)


def set_theme(s, theme, tokens, tmp_png):
    """Pick colour theme + mode through the Appearance page, then PROVE it took.

    Raises RuntimeError when a button is missing or the screen never switched: a silently wrong
    theme made 95 bg-theme fails (t3-chat-dark @0.85 captured light). CLEAR_TASK|NEW_TASK so a
    stale task cannot hide the page; larger font scales push the buttons below the fold, so scroll.
    """
    name, mode = theme.rsplit("-", 1)
    pats = (rf"^{re.escape(THEME_LABEL[name])}( theme)?", rf"^{mode.capitalize()}$")
    why = "never ran"
    for attempt in range(1, THEME_TRIES + 1):
        s.sh(f"am start --display {s.did} -W -f 0x10008000 -a android.intent.action.VIEW -d {SCHEME}://settings/appearance -n {COMPONENT}", timeout=40)
        smp.wait_ready(s.dump, lambda: LAST_RAW[0], PKG)
        missing = []
        for pat in pats:
            n = None
            for _ in range(4):  # scroll Appearance until the button is on screen
                n = fsd.find(s.dump(), pat)
                if n:
                    break
                s.swipe(540, 1700, 540, 700, 300)
                time.sleep(0.5)
            if not n:
                missing.append(pat)
                continue
            s.tap(*n.center)
            time.sleep(1)
        time.sleep(1.5)  # let the theme transition finish before sampling pixels
        s.screencap(str(tmp_png))
        if missing:
            why = f"buttons not found: {missing}"
        elif theme_applied(np.asarray(Image.open(tmp_png).convert("RGB")), tokens.get(theme, {})):
            return
        else:
            why = f"dominant {dominant(np.asarray(Image.open(tmp_png).convert('RGB')))[0]} is not a {theme} surface"
        print(f"set_theme {theme} attempt {attempt}/{THEME_TRIES}: {why}", flush=True)
    raise RuntimeError(f"set_theme({theme}) failed after {THEME_TRIES} tries: {why}")


def capture(s, sf, theme, scale, cell, out, tokens, dpi_scale, poll=True, bottom=False):
    link = smc.probe_link(reach_link(sf)).replace("elements://", f"{SCHEME}://")
    extra = ""
    if PAIR and not PAIRED:  # first launch pairs the seeded fixture servers (persisted by the app)
        extra = f" --es showcasePairingUrl '{PAIR}'"
        PAIRED.append(1)
        s.sh(f"am force-stop {PKG}", timeout=20)  # the extra is only read from a cold-started intent
        time.sleep(1)
    # CLEAR_TASK|NEW_TASK: recreate MainActivity so earlier cells' sheets are not stacked under this
    # one (their hidden nodes would be graded as this surface's foreground).
    s.sh(f"am start --display {s.did} -W -f 0x10008000 -a android.intent.action.VIEW -d {link} -n {COMPONENT}{extra}", timeout=40)
    if extra or not poll:
        time.sleep(25 if extra else 5.0)
    else:  # bounded readiness poll: early exit only on a settled tree, cap == the old 5.0 s
        smp.wait_ready(s.dump, lambda: LAST_RAW[0], PKG)
    png = out / (re.sub(r"[^A-Za-z0-9_.-]", "_", cell) + ".png")
    if bottom:  # P1-3: prove the bottom inset of a long page (SettingsLabs) by flinging to its end first
        s.screencap(str(png))
        h, w = np.asarray(Image.open(png).convert("RGB")).shape[:2]
        for _ in range(smc.BOTTOM_FLINGS):
            s.swipe(w // 2, int(h * 0.78), w // 2, int(h * 0.22), 250)
            time.sleep(0.4)
        time.sleep(1.0)
    tk = tokens.get(theme, {})
    surfaces = [tk[k] for k in ("screen", "sheet-solid", "card", "grouped-card", "card-alt") if k in tk]
    # The a11y tree settles before the scrim/transition pixels do (r36: dominant 148-188 grey over a light
    # sheet). Re-capture until two consecutive frames agree and are not a dimmed copy of a theme surface.
    # A frame still dimmed after DIM_RETRIES is graded as-is plus a "scrim-dim" fail: never a silent pass.
    history, verdict, tries = [], "moving", 0
    while True:
        s.screencap(str(png))
        nodes = s.dump()
        (out / (png.stem + ".xml")).write_text(LAST_RAW[0])
        img = np.asarray(Image.open(png).convert("RGB"))
        band = img[int(img.shape[0] * smc.DIM_PROBE_BAND[0]) : int(img.shape[0] * smc.DIM_PROBE_BAND[1])]
        probe, _ = dominant(band)
        history.append((probe, smc.dim_ratio(probe, surfaces)))
        verdict = smc.settle_verdict(history)
        if verdict == "settled" or tries >= DIM_RETRIES or not surfaces:
            break
        tries += 1
        time.sleep(DIM_RETRY_S)
    fails, detail = [], {}
    if tries:
        detail["dim_retries"] = tries
    if verdict == "dimmed":
        detail["dim_ratio"] = history[-1][1]
        fails.append("scrim-dim")
    wv = smc.webview_indices(LAST_RAW[0], s.did)
    webview_ids = {id(nodes[i]) for i in wv if i < len(nodes)}
    dom, share = dominant(img)
    detail["dominant"] = dom
    if smc.is_blank(share, nodes):
        fails.append("blank")
    # A fixture/render miss, or nothing rendered, is an unreached surface, never a pass.
    fails += smc.reach_failures(sf["id"], nodes)
    # Grade the foreground only: drop nodes wholly behind a modal/sheet scrim, and scrolled content
    # drawn under the floating tab bar. Both lists are recorded so nothing is hidden silently.
    if sf.get("presentation") in ("sheetRoute", "modalRoute"):
        rows = np.median(img[:, :: max(1, img.shape[1] // 24)], axis=1)
        found = smc.sheet_indices(LAST_RAW[0], s.did, img.shape[1], img.shape[0])
        if found:
            keep, top = found
            behind = [n.label[:40] for i, n in enumerate(nodes) if i not in keep and n.label]
            nodes = [n for i, n in enumerate(nodes) if i in keep]
            detail["sheet_top"] = top
        else:
            nodes, behind = smc.drop_behind_sheet(nodes, smc.sheet_top_px(rows.astype(int).tolist()))
        if behind:
            detail["behind_scrim"] = behind[:12]
    else:
        tb = smc.tab_bar_indices(LAST_RAW[0], s.did, img.shape[1], img.shape[0])
        if tb:
            nodes, occluded = smc.drop_behind_tab_bar(nodes, tb[1], tb[0])
            if occluded:
                detail["under_tab_bar"] = occluded[:12]
    # A non-Home surface whose foreground is Home fell back (or its sheet never mounted).
    if "not-reached" not in fails:
        fails += smc.landed_on_home(sf["id"], nodes)
    want = tk.get("screen")
    if want and sf.get("presentation") not in ("sheetRoute", "modalRoute"):
        # The dominant colour is the screen or, on card-heavy pages, a card surface token.
        cands = [tk[k] for k in ("screen", "card", "grouped-card", "card-alt") if k in tk]
        dist = min(sum(abs(a - b) for a, b in zip(dom, c)) for c in cands)
        detail["bg_dist"] = dist
        if dist > 60:
            fails.append("bg-theme")
    if webview_ids:  # third-party HTML (SettingsLegal) is not the app's UI; the app's own header stays graded
        nodes = [n for n in nodes if id(n) not in webview_ids]
        detail["webview_nodes_excluded"] = len(webview_ids)
    scrollers = smc.scroll_viewports(LAST_RAW[0], s.did)
    low = []
    for n in nodes:
        # Disabled controls are exempt from contrast (WCAG 1.4.3); icon-only labels (<3 chars) too, and
        # so is a text sliver cut by the screen/scroll edge: its pixels are the row's visible 11 px.
        if smc.low_contrast_candidate(n, nodes, img.shape[0], scrollers):
            c = node_contrast(img, n.bounds)
            if c is not None and c < MIN_CONTRAST - SAMPLE_TOLERANCE and (n.bounds[3] - n.bounds[1]) > 8:
                low.append([n.label[:40], round(c, 2)])
    if sf["id"] == "route:GitCommit":
        # Read-only telemetry: the placeholder's measured ratio; the gate above is unchanged.
        ph = [node_contrast(img, n.bounds) for n in nodes if n.editable and n.label]
        ph = [round(c, 2) for c in ph if c is not None]
        if ph:
            detail["placeholder_contrast"] = min(ph)
    if len(low) > 0:
        detail["low_contrast"] = low[:8]
        fails.append("contrast")
    small = smc.small_touch_targets(nodes, dpi_scale, img.shape[0], scrollers)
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
