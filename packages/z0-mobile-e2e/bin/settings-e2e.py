#!/usr/bin/env python3
"""Settings & Appearance E2E on a FocusSafe virtual display (never Display 0).

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/settings-e2e.py \
        --serial RFCTA1RZAQY --out /Volumes/Ephemeral/kanban/<card>/settings-e2e

Drives the app through fsd.Session (chatgpt-driver): every launch is `am start --display <own id>`
and every input goes through the FocusSafeDisplay process. After each input Session.guard()
asserts owner focus is not on our display; this script also records focus (0,0) per step.

Assertions (all written to settings_e2e_receipt.json):
  themes   zero flicker (rest-frame diff < 1.0%), theme-to-theme delta > 3%
  glass    stays on Appearance, Laplacian variance of the preview strip strictly drops 0>50>100%
  hygiene  no crash/ANR in logcat, no action_bar, no clickable target < 44dp
  persist  force-stop + relaunch keeps theme, glass mode and blur strength (read from Settings row)
"""
from __future__ import annotations

import argparse
import json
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
from e2e_env import Z0_COMPONENT, Z0_PKG, deep_link, s22_device_lock  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT
THEMES = ["elements", "Material You", "Desktop", "T3 Chat", "Grove", "Ocean", "Ember", "Iris"]
GLASS = ["Solid", "Clear", "Frost", "Blurry", "Smoke", "Liquid"]
FLICKER_MAX_PCT = 1.0
THEME_DELTA_MIN_PCT = 3.0


def load(path):
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.int16)


def diff_pct(a, b, top_frac=0.06):
    """Percent of pixels (below the status bar) whose any channel moved by more than 12/255."""
    t = int(a.shape[0] * top_frac)
    d = np.abs(a[t:] - b[t:]).max(axis=2)
    return float((d > 12).mean() * 100)


def lap_var(img):
    g = img.mean(axis=2)
    lap = (-4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:])
    return float(lap.var())


class Run:
    def __init__(self, serial, out):
        self.serial, self.out = serial, Path(out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.s = fsd.Session(serial, name_prefix="z0-settings-e2e", log=lambda *a: print("FSD", *a, flush=True))
        self.focus_log, self.n = [], 0
        self.receipt = {"serial": serial, "checks": {}, "failures": []}

    # --- primitives -------------------------------------------------
    def check(self, name, ok, detail=None):
        self.receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            self.receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    def focus_ok(self, tag):
        f = self.s.focus()
        self.focus_log.append([tag, *f])
        return f == ("0", "0")

    def shot(self, name):
        p = str(self.out / f"{name}.png")
        self.s.screencap(p)
        return p

    def tap_node(self, pattern, exact=False, timeout=8):
        end = time.time() + timeout
        while time.time() < end:
            n = fsd.find(self.s.dump(), pattern, exact=exact)
            if n:
                self.s.tap(*n.center)
                self.focus_ok("tap " + pattern)
                time.sleep(0.8)
                return n
            time.sleep(0.6)
        raise RuntimeError(f"node not found: {pattern}")

    def has(self, pattern):
        return fsd.find(self.s.dump(), pattern) is not None

    def launch(self):
        self.s.launch(COMPONENT, PKG)
        time.sleep(4)

    def open_settings(self):
        """Home is the launch route; Settings is reached through the app's own <scheme>://settings
        deep link (the linking config the Stack registers), delivered to our display only."""
        self.s.sh(f"am start --display {self.s.did} -W -a android.intent.action.VIEW "
                  f"-d {deep_link('settings')} -n {COMPONENT}", timeout=40)
        time.sleep(3)
        self.focus_ok("deeplink-settings")

    def to_appearance(self):
        self.open_settings()
        self.tap_node(r"^Appearance")

    def settings_summary(self):
        """Trailing text of the Appearance row in the Settings list, e.g. 'Ember · frosted 50%'."""
        for n in self.s.dump():
            if "·" in n.label and re.search(r"\d+%|z0|Ember|Iris|Ocean|Grove|Chat|Desktop|You", n.label):
                return n.label
        return None

    # --- steps ------------------------------------------------------
    def themes(self):
        shots, rest_diffs, deltas, prev = [], [], [], None
        for name in THEMES + ["Light", "Dark"]:
            try:
                pat = rf"^{re.escape(name)}( theme)?" if name in THEMES else rf"^{name}$"
                self.tap_node(pat)
            except RuntimeError:
                self.check(f"theme-tap-{name}", False, "not found")
                continue
            time.sleep(1.0)
            a = load(self.shot(f"theme-{name.replace(' ', '_')}-a"))
            time.sleep(0.35)
            b = load(self.shot(f"theme-{name.replace(' ', '_')}-b"))
            rest_diffs.append((name, diff_pct(a, b)))
            if prev is not None:
                deltas.append((name, diff_pct(prev, a)))
            prev = a
        worst = max(d for _, d in rest_diffs)
        self.check("themes-zero-flicker", worst < FLICKER_MAX_PCT, {"rest_diff_pct": dict(rest_diffs)})
        self.check("themes-visibly-change", all(d > THEME_DELTA_MIN_PCT for n, d in deltas if n in THEMES),
                   {"delta_pct": dict(deltas)})

    def slider_set(self, frac):
        n = fsd.find(self.s.dump(), r"^Blur strength, \d+%")
        if not n:
            raise RuntimeError("Blur strength slider not found")
        want = round(frac * 100)
        for attempt in range(4):
            x1, y1, x2, y2 = n.bounds
            if frac <= 0:
                x = x1 + 12
            elif frac >= 1:
                x = x2 - 12
            else:
                x = x1 + (x2 - x1) * (0.02 + 0.96 * frac)
            x += (attempt % 2 * 2 - 1) * attempt * 6  # nudge on retry
            self.s.tap(x, (y1 + y2) / 2)
            self.focus_ok(f"slider {frac}")
            time.sleep(1.0)
            n = fsd.find(self.s.dump(), r"^Blur strength, \d+%")
            m = re.match(r"Blur strength, (\d+)%", n.label) if n else None
            if m and int(m.group(1)) == want:
                return
        raise RuntimeError(f"Blur strength slider could not reach {want}%")

    def preview_crop(self, img):
        nodes = self.s.dump()
        title = fsd.find(nodes, r"^Glass$", exact=False)
        mode = fsd.find(nodes, r"GLASS MODE")
        if title and mode and mode.bounds[1] > title.bounds[3]:
            return img[title.bounds[3]:mode.bounds[1]]
        return img

    def glass(self):
        modes_ok, stayed = [], True
        for name in GLASS:
            self.tap_node(rf"^{name}$")
            time.sleep(1.0)
            self.shot(f"glass-{name}")
            stayed &= self.has(r"GLASS MODE")
            modes_ok.append(name)
        self.check("glass-stays-on-appearance", stayed, modes_ok)
        self.tap_node(r"^Blurry$")  # a mode that exposes the Blur strength slider
        sharp = []
        for pct in (0, 50, 100):
            self.slider_set(pct / 100)
            img = load(self.shot(f"blur-{pct}"))
            sharp.append((pct, lap_var(self.preview_crop(img))))
        vals = [v for _, v in sharp]
        self.check("blur-laplacian-decreases", vals[0] > vals[1] > vals[2], {"laplacian_var": dict(sharp)})
        self.check("blur-stays-on-appearance", self.has(r"GLASS MODE"))

    def hygiene(self):
        dpi_scale = self.s.dpi / 160.0
        # Sample the page at several scroll offsets: a node clipped by the viewport edge reports a
        # short height, so only flag a target that is under 44dp in EVERY sighting.
        best, bar = {}, []
        w = self.s.dump()
        sw = max(n.bounds[2] for n in w) or 1080
        sh = max(n.bounds[3] for n in w) or 2340
        for step in range(5):
            for n in self.s.dump():
                x1, y1, x2, y2 = n.bounds
                if n.rid == "android:id/action_bar":
                    bar.append(n.rid)
                if n.clickable and n.enabled and (x2 - x1) > 0:
                    key = (n.label[:40], x1 // 8)
                    dp = min(x2 - x1, y2 - y1) / dpi_scale
                    best[key] = max(best.get(key, 0), dp)
            self.s.swipe(sw // 2, int(sh * 0.7), sw // 2, int(sh * 0.3), 400)
            time.sleep(0.8)
        small = [{"label": k[0], "dp": round(v)} for k, v in best.items() if v < 43.5]
        self.check("no-action-bar", not bar, bar)
        self.check("touch-targets-44dp", not small, small)

    def logcat_clean(self, since):
        out = subprocess.run(["adb", "-s", self.serial, "logcat", "-d", "-b", "crash,main", "-t", since, "-v", "brief"],
                             capture_output=True, text=True, timeout=60).stdout
        bad = [l for l in out.splitlines() if (PKG in l and ("FATAL EXCEPTION" in l or "ANR in" in l))
               or "RenderFailureView" in l]
        self.check("logcat-no-crash-anr", not bad, bad[:5])

    def persistence(self, want):
        self.s.sh(f"am force-stop {PKG}")
        time.sleep(1.5)
        self.launch()
        self.open_settings()
        got = self.settings_summary()
        self.shot("persist-settings-list")
        self.check("persist-after-cold-restart", bool(got) and all(w.lower() in got.lower() for w in want),
                   {"want": want, "got": got})

    def run(self):
        since = time.strftime("%m-%d %H:%M:%S.000", time.localtime(time.time() - 2))
        with self.s:
            self.check("display-not-zero", self.s.did != "0", self.s.did)
            self.check("focus-before", self.focus_ok("before"), self.s.focus())
            self.launch()
            self.shot("home")
            self.to_appearance()
            self.shot("appearance-top")
            self.themes()
            self.tap_node(r"^Ember( theme)?")
            self.glass()
            self.hygiene()
            self.persistence(["Ember", "Blurry", "100%"])
            self.check("focus-after", self.focus_ok("after") and all(f[1:] == ["0", "0"] for f in self.focus_log),
                       self.focus_log[-3:])
        # logcat after teardown (display closed) so the window is complete
        self.logcat_clean("5000")
        self.receipt["display_id"] = self.s.did
        self.receipt["ok"] = not self.receipt["failures"]
        (self.out / "settings_e2e_receipt.json").write_text(json.dumps(self.receipt, indent=2))
        print("RECEIPT", self.out / "settings_e2e_receipt.json", "ok=", self.receipt["ok"])
        return 0 if self.receipt["ok"] else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    with s22_device_lock(a.serial):
        rc = Run(a.serial, a.out).run()
    sys.exit(rc)
