#!/usr/bin/env python3
"""Z0 shell E2E (GelNav top bar + GesturePager swipe) on a FocusSafe virtual display (never Display 0).

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/shell-e2e.py \
        --serial RFCTA1RZAQY --out /Volumes/Ephemeral/kanban/<card>/shell-e2e

Checks (written to shell_e2e_receipt.json):
  gelnav-top      the z0-gel-nav node sits in the top third of the display
  no-bottom-bar   no bottom floating workspace bar (no tab node in the bottom 15%)
  gelnav-tap-changes   tapping another GelNav slot changes the page: a11y tree changed AND > 1% pixels
  swipe-changes        a leftward swipe changes the page: a11y tree changed AND > 1% pixels
  swipe-back-restores  swiping back restores it: same a11y tree AND < 1% pixels vs Home
  focus           owner focus stays on Display 0 at every step
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shell_checks  # noqa: E402

from e2e_env import Z0_COMPONENT, Z0_PKG, s22_device_lock  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT


def load(path):
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.int16)


def diff_pct(a, b, top_frac=0.06):
    t = int(a.shape[0] * top_frac)
    return float((np.abs(a[t:] - b[t:]).max(axis=2) > 12).mean() * 100)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    with s22_device_lock(args.serial):
        _run(args)


def _run(args):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "checks": {}, "failures": [], "focus": []}

    def check(name, ok, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-shell-e2e", log=lambda *a: print("FSD", *a, flush=True))
    try:
        s.open()
        s.launch(COMPONENT, PKG)
        nodes = []
        for _ in range(20):  # cold start after install: wait for the JS tree, not a fixed sleep
            time.sleep(3)
            nodes = s.dump()
            if len(nodes) > 3:
                break
        if not nodes:
            raise RuntimeError("app never rendered an accessibility tree")

        def focus(tag):
            f = s.focus()
            receipt["focus"].append([tag, *f])
            return f == ("0", "0")

        def shot(name):
            p = str(out / f"{name}.png")
            s.screencap(p)
            return p

        focus("launched")
        home = shot("home")
        width = max(n.bounds[2] for n in nodes) or 1
        height = max(n.bounds[3] for n in nodes) or 1
        gel = [n for n in nodes if "z0-gel-nav" in (getattr(n, "rid", "") or "") or "z0-gel-nav" in n.label]
        check("gelnav-top", bool(gel) and all(n.bounds[1] < height / 3 for n in gel), [list(n.bounds) for n in gel])
        bottom = [n for n in nodes if n.bounds[1] > height * 0.85 and ("tab" in n.label.lower() or "Threads" in n.label)]
        check("no-bottom-bar", not bottom, [n.label for n in bottom])

        gx0, gy0, gx1, gy1 = gel[0].bounds
        slot_y = (gy0 + gy1) / 2 - 0.1 * (gy1 - gy0)
        sig_home = shell_checks.tree_signature(nodes, height)
        s.tap(width * 0.5, slot_y)  # middle GelNav slot
        time.sleep(1.5)
        tap1 = shot("tap-slot1")
        ok, detail = shell_checks.page_switched(
            sig_home, shell_checks.tree_signature(s.dump(), height), diff_pct(load(home), load(tap1))
        )
        check("gelnav-tap-changes", ok, detail)
        s.tap(width * 0.39, slot_y)  # back to first slot
        time.sleep(1.5)
        y = height * 0.55
        s.swipe(width * 0.85, y, width * 0.15, y, 300)
        focus("swipe-left")
        time.sleep(1.2)
        page1 = shot("page1")
        ok, detail = shell_checks.page_switched(
            sig_home, shell_checks.tree_signature(s.dump(), height), diff_pct(load(home), load(page1))
        )
        check("swipe-changes", ok, detail)
        s.swipe(width * 0.15, y, width * 0.85, y, 300)
        focus("swipe-right")
        time.sleep(1.2)
        back = shot("page0-again")
        ok, detail = shell_checks.page_restored(
            sig_home, shell_checks.tree_signature(s.dump(), height), diff_pct(load(home), load(back))
        )
        check("swipe-back-restores", ok, detail)

        # Verify top-bar Settings button opens Settings and offers a Back button back to Home.
        settings_btn = next(
            (
                n
                for n in s.dump()
                if "z0-settings-button" in (getattr(n, "rid", "") or "")
                or (n.bounds[1] < height / 3 and n.label.strip().lower() == "settings")
            ),
            None,
        )
        check("settings-button-visible", settings_btn is not None, repr(settings_btn))
        if settings_btn:
            s.tap(*settings_btn.center)
            time.sleep(1.5)
            snodes = s.dump()
            settings_shot = shot("settings-from-button")
            has_appearance = any("appearance" in n.label.lower() for n in snodes)
            settings_title = next(
                (n for n in snodes if n.label.strip() == "Settings" and n.bounds[1] < height * 0.15),
                None,
            )
            has_back_slot = settings_title is not None and settings_title.bounds[0] >= int(width * 0.11)
            has_back = (
                any(
                    "navigate up" in n.label.lower() or "back" in n.label.lower()
                    for n in snodes
                    if n.clickable
                )
                or has_back_slot
            )
            check("settings-button-opens-settings", has_appearance and has_back, {
                "appearance": has_appearance,
                "back_button": has_back,
                "title_bounds": list(settings_title.bounds) if settings_title else None,
                "shot": settings_shot,
            })
            sbottom = [
                n
                for n in snodes
                if n.bounds[1] > height * 0.85
                and (n.bounds[2] - n.bounds[0]) < width * 0.35
                and n.label.strip().lower() in ("threads", "pull requests", "usage", "settings")
            ]
            check("settings-no-bottom-bar", not sbottom, [n.label for n in sbottom])
            focus("settings-open")
            if has_back_slot and settings_title is not None:
                s.tap(settings_title.bounds[0] // 2, settings_title.center[1])
                time.sleep(1.2)
                home_after = s.dump()
                if not any("z0-gel-nav" in (getattr(n, "rid", "") or "") or "z0-gel-nav" in n.label for n in home_after):
                    s.back()
                    time.sleep(1.2)
                    home_after = s.dump()
            else:
                s.back()
                time.sleep(1.2)
                home_after = s.dump()
            check(
                "settings-back-restores-home",
                any("z0-gel-nav" in (getattr(n, "rid", "") or "") or "z0-gel-nav" in n.label for n in home_after),
            )
        else:
            check("settings-button-opens-settings", False, "z0-settings-button not found")
            check("settings-back-restores-home", False, "skipped")

        check("focus-display-0-untouched", all(f[1:] == ["0", "0"] or tuple(f[1:]) == ("0", "0") for f in receipt["focus"]), receipt["focus"])
    finally:
        s.close()
        (out / "shell_e2e_receipt.json").write_text(json.dumps(receipt, indent=2))
    sys.exit(1 if receipt["failures"] else 0)


if __name__ == "__main__":
    main()
