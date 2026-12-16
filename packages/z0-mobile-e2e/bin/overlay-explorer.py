#!/usr/bin/env python3
"""Tap-everything overlay explorer: open a route, tap each clickable node, and judge whatever appears.

Overlays (popovers, sheets, menus, dialogs, toasts) are not deep-linkable, so surface-matrix.py cannot
reach them. This walks the live accessibility tree instead, so coverage comes from the screen, not
from a list someone chose. Reuses surface-matrix.py (lease, theme switching, contrast helpers).

Run: uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/overlay-explorer.py --out <dir>
Cell checks (pass=false means fix the code):
  bleed     the overlay's own region is busy (underlying content shows through) or its dominant
            colour is far from every theme surface token
  contrast  text inside the overlay < 4.5:1 against its local background
  touch     clickable inside the overlay < 44dp tall
  clipped   label ending in an ellipsis
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import time
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("sm", HERE / "surface-matrix.py")
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)
fsd = sm.fsd

SKIP = re.compile(r"^(system|light|dark)$|theme$|^(solid|clear|frost|blurry|smoke|liquid|obsidian|vibrant|expressive|fidelity)$|delete|remove|sign out|log ?out|reset|clear|archive|discard|disconnect|revoke|uninstall|wipe|erase|stop|kill|send|submit|pay|buy|upgrade", re.I)
ROUTES = ["", "elements://settings", "elements://settings/appearance", "elements://settings/general"]


def open_route(s, link):
    base = f"am start --display {s.did} -W -a android.intent.action.VIEW -n {sm.COMPONENT}"
    if link:
        link = link.replace("elements://", f"{sm.SCHEME}://")
        s.sh(f"{base} -d {link}", timeout=40)
    else:
        s.sh(f"am start --display {s.did} -W -n {sm.COMPONENT}", timeout=40)
    time.sleep(2.5)


def key(n):
    return (n.label, n.bounds)


def busy(img, bounds):
    """Fraction of pixels that differ from the region's dominant colour (text excluded by threshold)."""
    x1, y1, x2, y2 = (max(0, int(v)) for v in bounds)
    crop = img[y1:y2, x1:x2]
    if crop.size == 0:
        return 0.0
    dom, _ = sm.dominant(crop)
    d = np.abs(crop.astype(int) - np.array(dom)).sum(axis=2)
    return float((d > 90).mean())


# WCAG 1.4.3 exempts disabled controls. ShowcaseSurfaceScreen's popover fixture ships one disabled
# item ("Archive", opacity .45) whose child text node reports enabled=true to uiautomator.
DISABLED_FIXTURE_LABELS = {"Archive"}


def judge(img, pre, post, tokens, theme, dpi_scale):
    pre_keys = {key(n) for n in pre}
    new = [n for n in post if key(n) not in pre_keys and n.bounds[2] > n.bounds[0]]
    texty = [n for n in new if n.label and n.text]
    if len(texty) == 0:
        return None
    fails, detail = [], {}
    xs = [n.bounds for n in new]
    region = (min(b[0] for b in xs), min(b[1] for b in xs), max(b[2] for b in xs), max(b[3] for b in xs))
    if (region[2] - region[0]) * (region[3] - region[1]) > 0.9 * img.shape[0] * img.shape[1]:
        # Full-screen frame (bottom sheet over the page): the scrim-dimmed page above the sheet is
        # intentional, so judge only the lower part where the sheet surface sits.
        region = (region[0], int(img.shape[0] * 0.65), region[2], region[3])
    dom, share = sm.dominant(img[max(0, region[1]) : region[3], max(0, region[0]) : region[2]])
    detail["region"] = region
    detail["dominant"] = dom
    tk = tokens.get(theme, {})
    cands = [tk[k] for k in ("sheet-solid", "card", "screen") if k in tk]
    if cands:
        dist = min(sum(abs(a - b) for a, b in zip(dom, c)) for c in cands)
        detail["surface_dist"] = dist
        if dist > 90:
            fails.append("bleed")
    low = []
    for n in texty:
        if not n.enabled or n.label in DISABLED_FIXTURE_LABELS:
            continue
        c = sm.node_contrast(img, n.bounds)
        if c is not None and c < sm.MIN_CONTRAST and (n.bounds[3] - n.bounds[1]) > 8:
            low.append([n.label[:40], round(c, 2)])
    if low:
        detail["low_contrast"] = low[:8]
        fails.append("contrast")
    small = [
        [n.label[:40], round((n.bounds[3] - n.bounds[1]) / dpi_scale, 1)]
        for n in new
        if n.clickable and 0 < (n.bounds[3] - n.bounds[1]) / dpi_scale < sm.MIN_TOUCH_DP - 0.5
    ]
    if small:
        detail["small_targets"] = small[:8]
        fails.append("touch")
    ell = [n.label[:40] for n in texty if n.label.endswith(("…", "..."))]
    if ell:
        detail["ellipsis"] = ell[:8]
        fails.append("clipped")
    detail["new_labels"] = [n.label[:40] for n in texty][:12]
    return fails, detail


SHOWCASE_TS = HERE.parent.parent.parent / "apps/mobile/src/z0/showcase/showcaseFamilies.ts"


def showcase_families():
    """Family ids from the app's own table, so the explorer cannot drift from the screen."""
    m = re.search(r"SHOWCASE_FAMILIES = \[(.*?)\] as const", SHOWCASE_TS.read_text(), re.S)
    return [f for f in re.findall(r'"([a-z-]+)"', m.group(1)) if f != "catalog"]


def showcase_cell(s, family, theme, scale, out, tokens, dpi_scale):
    """Deep-link `showcase/surface?id=<family>` (EXPO_PUBLIC_SHOWCASE=1 build) and judge the frame.

    Nothing is tapped, so an overlay that auto-opens (alert, popover, sheet) is judged against an
    empty baseline; everything on screen counts as new.
    """
    # Dialogs live in a global host and survive navigation; a cold start is the only clean baseline.
    s.sh(f"am force-stop {sm.PKG}")
    time.sleep(1)
    open_route(s, f"elements://showcase/surface?id={family}")
    time.sleep(2)
    post = s.dump()
    cell = f"showcase:{family}|{theme}|{scale}"
    png = out / (re.sub(r"[^A-Za-z0-9_.-]", "_", cell) + ".png")
    s.screencap(str(png))
    img = np.asarray(Image.open(png).convert("RGB"))
    r = judge(img, [], post, tokens, theme, dpi_scale)
    if r is None:
        return {"cell": cell, "route": "showcase", "tap": family, "theme": theme, "scale": scale, "png": png.name, "pass": False, "fails": ["blank"], "detail": {"new_labels": []}, "family": family}
    fails, detail = r
    return {"cell": cell, "route": "showcase", "tap": family, "theme": theme, "scale": scale, "png": png.name, "pass": not fails, "fails": fails, "detail": detail, "family": family}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--showcase", action="store_true", help="deep-link each showcase family instead of tapping routes")
    ap.add_argument("--serial", default="RFCTA1RZAQY")
    ap.add_argument("--out", required=True)
    ap.add_argument("--themes", default="t3-chat-dark,t3-chat-light")
    ap.add_argument("--scales", default="0.65,1.0")
    ap.add_argument("--routes", default=",".join(ROUTES))
    ap.add_argument("--max-taps", type=int, default=25)
    ap.add_argument("--budget-min", type=float, default=15.0)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    tokens = sm.theme_tokens(sm.APP_CSS)
    mp = out / "overlays.json"
    res = json.loads(mp.read_text()) if mp.exists() else {"cells": []}
    done = {c["cell"] for c in res["cells"]}
    deadline = time.time() + a.budget_min * 60
    with sm.s22_device_lock(a.serial):
        orig = sm.adb(a.serial, "shell", "settings", "get", "system", "font_scale")
        orig_file = out / "font_scale.orig"
        if orig_file.exists():
            orig = orig_file.read_text().strip()
        else:
            orig_file.write_text(orig)
        s = fsd.Session(a.serial, name_prefix="z0-overlay", log=lambda *x: print("FSD", *x, flush=True))
        try:
            s.open()
            dpi_scale = s.dpi / 160.0
            for scale in a.scales.split(","):
                sm.adb(a.serial, "shell", "settings", "put", "system", "font_scale", scale)
                for theme in a.themes.split(","):
                    sm.set_theme(s, theme)
                    if a.showcase:
                        for family in showcase_families():
                            cell = f"showcase:{family}|{theme}|{scale}"
                            if cell in done:
                                continue
                            if time.time() > deadline:
                                raise TimeoutError("lease budget used; rerun resumes")
                            sm.set_theme(s, theme)
                            res["cells"].append(showcase_cell(s, family, theme, scale, out, tokens, dpi_scale))
                            mp.write_text(json.dumps(res, indent=1))
                            done.add(cell)
                        continue
                    for route in a.routes.split(","):
                        sm.set_theme(s, theme)  # a tapped control may have changed it; re-pin
                        open_route(s, route)
                        pre = s.dump()
                        targets, seen = [], set()
                        for n in pre:
                            if n.clickable and n.enabled and n.label and not SKIP.search(n.label) and n.label not in seen:
                                seen.add(n.label)
                                targets.append(n.label)
                        for label in targets[: a.max_taps]:
                            cell = f"overlay:{route or 'home'}>{label[:40]}|{theme}|{scale}"
                            if cell in done:
                                continue
                            if time.time() > deadline:
                                raise TimeoutError("lease budget used; rerun resumes")
                            node = fsd.find(pre, "^" + re.escape(label) + "$", clickable=True)
                            if not node:
                                continue
                            s.tap(*node.center)
                            time.sleep(1.2)
                            post = s.dump()
                            png = out / (re.sub(r"[^A-Za-z0-9_.-]", "_", cell) + ".png")
                            s.screencap(str(png))
                            img = np.asarray(Image.open(png).convert("RGB"))
                            r = judge(img, pre, post, tokens, theme, dpi_scale)
                            if r is None:
                                png.unlink(missing_ok=True)
                            else:
                                fails, detail = r
                                res["cells"].append({"cell": cell, "route": route or "home", "tap": label, "theme": theme, "scale": scale, "png": png.name, "pass": not fails, "fails": fails, "detail": detail})
                                mp.write_text(json.dumps(res, indent=1))
                            done.add(cell)
                            s.back()
                            time.sleep(0.8)
                            if {n.label for n in s.dump()} != {n.label for n in pre}:
                                open_route(s, route)
        except TimeoutError as e:
            print(e)
        finally:
            sm.adb(a.serial, "shell", "settings", "put", "system", "font_scale", orig or "1.0")
            try:
                s.close()
            except Exception:
                pass
            print("restored font_scale", orig, "->", sm.adb(a.serial, "shell", "settings", "get", "system", "font_scale"))
    cells = res["cells"]
    print(f"{sum(c['pass'] for c in cells)}/{len(cells)} overlay cells pass")


if __name__ == "__main__":
    main()
