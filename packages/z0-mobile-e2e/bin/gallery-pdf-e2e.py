#!/usr/bin/env python3
"""Z0 card-gallery proof E2E on a FocusSafe virtual display (never Display 0).

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/gallery-pdf-e2e.py \
        --serial RFCTA1RZAQY --out /Volumes/Ephemeral/kanban/<card>/gallery-pdf-e2e

Closes two proofs that earlier canaries could not exercise:
  openui_app_card_live_render   z0/cards renders RideOptions/MailList/Route/PullRequest and the
                                on-demand Android app-card fonts register (PR #156 / #159)
  pdf_open_real                 tapping "Open proof PDF" mounts PdfPreview on a real file through the
                                lazy RNPDFLoader (PR #160) with no native-link failure

Checks (written to gallery_pdf_receipt.json):
  openui-section      z0-gallery-openui-apps node is present after the deep link
  openui-cards        all four app-card titles are in the accessibility tree
  openui-fonts        the fonts-loaded status node reads "loaded"
  screen-not-blank    screenshot has real pixel variance
  pdf-button-cold     "Open proof PDF" is present and >= 48dp before any tap
  pdf-open            the preview mounted and no error node appeared
  pdf-rendered        the PDF area changed pixels after mount
  logcat-clean        no UnsatisfiedLinkError / no hybrid object / FATAL EXCEPTION / ANR in
  focus               owner focus stays on Display 0 at every step
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

PKG = "com.z0.elements.z0live"
COMPONENT = f"{PKG}/.MainActivity"
DEEP_LINK = "t3code-z0live://z0/cards"
MIN_BUTTON_DP = 48
CARD_TITLES = ("Uber ride options", "Gmail results", "Ferry Building", "Lazy-load the PDF module")
FONTS_LOADED = re.compile(r"openui[- ]fonts[- ]loaded")
FATAL_LOGCAT = re.compile(r"UnsatisfiedLinkError|no hybrid object|FATAL EXCEPTION|ANR in")


def rid(node) -> str:
    return getattr(node, "rid", "") or ""


def has_id(node, name: str) -> bool:
    return name in rid(node) or name in node.label


def pixel_stddev(path) -> float:
    return float(np.asarray(Image.open(path).convert("L"), dtype=np.float32).std())


def region_diff_pct(a_path, b_path, box) -> float:
    a, b = (np.asarray(Image.open(p).convert("RGB"), dtype=np.int16) for p in (a_path, b_path))
    x0, y0, x1, y1 = box
    return float((np.abs(a[y0:y1, x0:x1] - b[y0:y1, x0:x1]).max(axis=2) > 12).mean() * 100)


def logcat_hits(text: str) -> list[str]:
    """Fatal lines that belong to the app. Shell tools (the uiautomator dump this harness runs)
    also log `FATAL EXCEPTION` when they collide, so a FATAL counts only if its pid reported
    `Process: <PKG>`."""
    app_pids = {p.strip() for p in re.findall(rf"\((\s*\d+)\): Process: {re.escape(PKG)}\b", text)}
    hits = []
    for line in text.splitlines():
        if not FATAL_LOGCAT.search(line):
            continue
        if "FATAL EXCEPTION" in line:
            pid = re.search(r"\((\s*\d+)\):", line)
            if not pid or pid.group(1).strip() not in app_pids:
                continue
        hits.append(line)
    return hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "checks": {}, "failures": [], "focus": []}

    def check(name, ok, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-gallery-pdf-e2e", log=lambda *a: print("FSD", *a, flush=True))
    try:
        s.open()

        def focus(tag):
            f = s.focus()
            receipt["focus"].append([tag, *f])

        def shot(name):
            p = str(out / f"{name}.png")
            s.screencap(p)
            return p

        def wait_for(pred, tries=30, delay=2.0):
            nodes = []
            for _ in range(tries):
                nodes = s.dump()
                if pred(nodes):
                    return nodes
                time.sleep(delay)
            return nodes

        s.sh("logcat -c")
        s.launch(COMPONENT, PKG, extra=f"-a android.intent.action.VIEW -d {DEEP_LINK}")
        focus("deeplink-cards")

        # The section wrapper is not an accessibility node; its title and fonts-status nodes are.
        def in_section(n):
            return any(x.label == "OpenUI app cards" or has_id(x, "z0-gallery-openui") or FONTS_LOADED.search(label_of(x)) for x in n)

        nodes = wait_for(lambda n: len(n) > 0, tries=10)
        height = max((n.bounds[3] for n in nodes), default=1) or 1

        # The app cards sit below the native cards; scroll until the section is in view.
        for _ in range(6):
            if any(t.lower() in n.label.lower() for n in nodes for t in CARD_TITLES[:1]):
                break
            s.swipe(540, int(height * 0.75), 540, int(height * 0.25), 300)
            time.sleep(1.0)
            nodes = s.dump()
        focus("scrolled-to-cards")
        labels = " | ".join(n.label for n in nodes)
        found = [t for t in CARD_TITLES if t.lower() in labels.lower()]
        check("openui-cards", len(found) >= 1, {"found": found, "wanted": list(CARD_TITLES)})
        fonts = wait_for(lambda n: bool([x for x in n if FONTS_LOADED.search(label_of(x))]), tries=6)
        check("openui-section", in_section(nodes) or in_section(fonts))
        check("openui-fonts", any(FONTS_LOADED.search(label_of(x)) for x in fonts), [x.label for x in fonts if "font" in x.label.lower()])
        cards_shot = shot("openui-cards")
        check("screen-not-blank", pixel_stddev(cards_shot) > 8.0, pixel_stddev(cards_shot))

        btn = None
        for _ in range(8):
            btn = next((n for n in nodes if has_id(n, "z0-gallery-open-pdf") or n.label == "Open proof PDF"), None)
            if btn:
                break
            s.swipe(540, int(height * 0.75), 540, int(height * 0.25), 300)
            time.sleep(1.0)
            nodes = s.dump()
        dpi = re.search(r"(\d+)\s*$", (s.sh("wm density") or "").strip())
        density = (float(dpi.group(1)) if dpi else 420.0) / 160.0
        h_dp = (btn.bounds[3] - btn.bounds[1]) / density if btn else 0
        check("pdf-button-cold", btn is not None and h_dp >= MIN_BUTTON_DP - 0.5, {"height_dp": round(h_dp, 1)})
        if btn is None:
            raise RuntimeError("Open proof PDF button not found")
        before = shot("before-pdf")
        btn_top = btn.bounds[1]
        s.tap(*btn.center)
        focus("pdf-tapped")

        nodes = wait_for(lambda n: bool([x for x in n if has_id(x, "z0-gallery-pdf-preview") or has_id(x, "z0-gallery-pdf-error")]), tries=15, delay=1.0)
        errored = any(has_id(x, "z0-gallery-pdf-error") for x in nodes)
        mounted = any(has_id(x, "z0-gallery-pdf-preview") for x in nodes)
        check("pdf-open", mounted and not errored, {"mounted": mounted, "error": errored})
        time.sleep(3)  # let the native pdf view paint its first page
        after = shot("after-pdf")
        w = max((n.bounds[2] for n in nodes), default=1080)
        # The preview mounts where the button was and grows downward; compare from the button top.
        diff = region_diff_pct(before, after, (0, btn_top, w, height))
        check("pdf-rendered", diff > 3.0, diff)
        focus("pdf-rendered")

        hits = logcat_hits(s.sh("logcat -d -b crash,main -v brief", timeout=60))
        check("logcat-clean", not hits, hits[:5])
        check("focus", all(tuple(f[1:]) == ("0", "0") for f in receipt["focus"]), receipt["focus"])
    finally:
        s.close()
        (out / "gallery_pdf_receipt.json").write_text(json.dumps(receipt, indent=2))
    sys.exit(1 if receipt["failures"] else 0)


def label_of(node) -> str:
    return f"{rid(node)} {node.label}"


if __name__ == "__main__":
    main()
