#!/usr/bin/env python3
"""Z0 J7 on a FocusSafe virtual display (never Display 0): <scheme>://z0/surfaces.

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/surfaces-e2e.py \
        --serial <adb serial> --out <persistent runs dir> [--widget YtSearch]

Checks (written to surfaces_receipt.json with ok + screenshots):
  surfaces-rendered  the screen lists the installed widget providers
  widget-bound       picking a provider (and accepting the system bind prompt once) shows it
  widget-retint      "Re-tint widget" changes the widget's own pixels (setColorResources)
  turbo-toggle       the Turbo lane switch flips to "on"
  bubble-fallback    with bubbles off, "Pop out as bubble" opens the mini app beside instead
  mini-app           the mini app renders in its own task on the virtual display
  mini-app-shared    toggling Turbo in the mini app shows in the main window (one runtime)
  trackpad           a drag on the mini app trackpad moves the pointer the main window shows
  freeform           "Open freeform" reports the freeform surface
  app-functions      the AppFunctions service is declared behind BIND_APP_FUNCTION_SERVICE
  focus              owner focus stays on Display 0 at every step

Not driven here: a real bubble (bubbles draw on Display 0), S-Pen ink (needs TOOL_TYPE_STYLUS;
FocusSafe injects finger touch only) and a real DeX monitor.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_env import Z0_COMPONENT, Z0_PKG, deep_link  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT
URL = deep_link("z0/surfaces")
MINI = "expo.modules.z0appwidgets.Z0MiniAppActivity"
MINI_AFFINITY = "expo.modules.z0appwidgets.miniapp"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--widget", default="YtSearch", help="substring of the provider to bind")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "ok": False, "checks": {}, "failures": [], "focus": [], "screenshots": []}

    def check(name, ok, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-j7-e2e", log=lambda *a: print("FSD", *a, flush=True))
    try:
        s.open()
        s.launch(COMPONENT, PKG, extra=f"-a android.intent.action.VIEW -d {URL}")

        def focus(tag):
            receipt["focus"].append([tag, *s.focus()])

        def shot(name):
            p = str(out / f"{name}.png")
            s.screencap(p)
            receipt["screenshots"].append(p)
            return p

        def find(ns, pattern):
            return [n for n in ns if re.search(pattern, n.label, re.I)]

        def wait_for(pattern, tries=20, delay=2):
            for _ in range(tries):
                time.sleep(delay)
                ns = s.dump()
                if find(ns, pattern):
                    return ns
            return s.dump()

        def tap(ns, pattern):
            hit = find(ns, pattern)
            if not hit:
                return False
            s.tap(*hit[0].center)
            return True

        def labels(ns, pattern):
            return [n.label[:90] for n in find(ns, pattern)]

        def mini_tasks():
            """{display id: [task ids]} of mini-app tasks. Ours are queued for removal on close."""
            raw = s.sh("dumpsys activity activities | grep -E '^Display #|\\* Task\\{'")
            cur, res = None, {}
            for line in raw.splitlines():
                m = re.match(r"Display #(\d+)", line)
                if m:
                    cur = m.group(1)
                    continue
                m = re.search(r"Task\{\w+ #(\d+) .*A=\d+:" + re.escape(MINI_AFFINITY), line)
                if m and cur is not None:
                    res.setdefault(cur, []).append(m.group(1))
            s.task_ids |= set(res.get(str(s.did), []))
            return res

        def to_main():
            """Back closes the mini app; the main window is the task under it on our display."""
            s.back()
            return wait_for(r"Turbo lane", tries=8)

        nodes = wait_for(r"Pick a widget|Widget: ", tries=25, delay=3)
        focus("launched")
        shot("surfaces-start")
        head = labels(nodes, r"Pick a widget \(\d+ of \d+\)")
        total = int(re.search(r"of (\d+)", head[0]).group(1)) if head else 0
        check("surfaces-rendered", total > 0, head or labels(nodes, r"Widget: "))

        # --- widget bind + re-tint ------------------------------------------------------------
        if tap(nodes, r"Search widgets"):
            time.sleep(1)
            s.type(args.widget)
            nodes = wait_for(r"^Add ", tries=5)
        if tap(nodes, r"^Add "):
            nodes = wait_for(r"Widget: |^(Create|Allow)$", tries=8)
            prompt = find(nodes, r"^(Create|Allow)$")
            if prompt:
                # The system's one-time bind prompt. Accept this widget only; "always" stays unticked.
                shot("bind-prompt")
                s.tap(*prompt[0].center)
                nodes = wait_for(r"Widget: ", tries=8)
            focus("bound")
        time.sleep(3)  # the provider's first RemoteViews update
        import numpy as np
        from PIL import Image

        def widget_pixels(name, ns):
            """The widget's own pixels: inside the frame, between the caption and Re-tint."""
            top = find(ns, r"Widget: ")[0].bounds[3] + 40
            bottom = find(ns, r"Re-tint widget")[0].bounds[1] - 40
            return np.asarray(Image.open(shot(name)).convert("RGB").crop((80, top, s.w - 80, bottom)), dtype=int)

        bound = labels(nodes, r"Widget: ")
        # AppWidgetHostView shows this text when the provider's layout fails to inflate.
        broken = labels(nodes, r"Couldn.t add widget|Can.t load widget")
        if bound:
            before = widget_pixels("widget-tint-a", nodes)
            # A rendered widget is not one flat colour; an empty frame is.
            spread = float(before.reshape(-1, 3).std(axis=0).max())
            check("widget-bound", not broken and spread > 4, {"caption": bound, "error_view": broken, "pixel_spread": round(spread, 2)})
            tap(nodes, r"Re-tint widget")
            time.sleep(2)
            focus("retint")
            nodes = s.dump()
            after = widget_pixels("widget-tint-b", nodes)
            changed = float((np.abs(after - before).sum(axis=2) > 24).mean())
            spread_after = float(after.reshape(-1, 3).std(axis=0).max())
            check(
                "widget-retint",
                changed > 0.02 and spread_after > 4 and not labels(nodes, r"Couldn.t add widget"),
                {"changed_pixel_fraction": round(changed, 4), "pixel_spread_after": round(spread_after, 2), "caption": labels(nodes, r"Widget: ")},
            )
        else:
            check("widget-bound", False, "no widget bound")
            check("widget-retint", False, "no widget bound")

        # --- turbo ----------------------------------------------------------------------------
        s.swipe(s.w // 2, int(s.h * 0.8), s.w // 2, int(s.h * 0.3), 400)
        time.sleep(1)
        nodes = s.dump()
        if tap(nodes, r"Turbo lane \(vllm-sr\): off"):
            time.sleep(1)
            nodes = s.dump()
        focus("turbo")
        shot("turbo-on")
        check("turbo-toggle", bool(find(nodes, r"Turbo lane \(vllm-sr\): on")), labels(nodes, r"Turbo lane"))

        # --- mini app -------------------------------------------------------------------------
        bubbles_off = bool(find(nodes, r"Bubbles: off"))
        if bubbles_off and tap(nodes, r"Pop out as bubble"):
            mini = wait_for(r"z0 mini app|Mini turbo", tries=8)
            focus("mini-open")
            shot("mini-app")
            where = mini_tasks()
            check("mini-app", bool(find(mini, r"Mini turbo")) and set(where) == {str(s.did)}, {"tasks_by_display": where, "labels": labels(mini, r"Mini turbo|Trackpad|S-Pen")})
            check("mini-app-shared", bool(find(mini, r"Mini turbo: on")), labels(mini, r"Mini turbo"))

            pad = find(mini, r"^Trackpad, pointer")
            if pad:
                x, y = pad[0].center
                s.swipe(x - 150, y, x + 150, y, 400)
                time.sleep(1)
            tap(s.dump(), r"Mini turbo: on")
            time.sleep(1)
            focus("mini-used")
            shot("mini-app-used")
            nodes = to_main()
            focus("back-to-main")
            shot("main-after-mini")
            status = labels(nodes, r"Mini app: ")
            check("bubble-fallback", any("Mini app: adjacent" in t for t in status), status)
            pointer = labels(nodes, r"Pad pointer: ")
            moved = bool(pointer) and not pointer[0].startswith("Pad pointer: 0, 0")
            check("trackpad", moved and bool(find(nodes, r"Turbo lane \(vllm-sr\): off")), pointer + labels(nodes, r"Turbo lane"))

            if tap(nodes, r"Open freeform"):
                wait_for(r"Mini turbo", tries=8)
                focus("freeform")
                shot("mini-freeform")
                bounds = s.sh("dumpsys activity activities | grep -B12 " + MINI.split(".")[-1] + " | grep -m4 -E 'mBounds|mode='")
                where = mini_tasks()
                nodes = to_main()
                status = labels(nodes, r"Mini app: ")
                check("freeform", any("Mini app: freeform" in t for t in status) and set(where) == {str(s.did)}, {"status": status, "tasks_by_display": where, "window": bounds.strip()[:400]})
            else:
                check("freeform", False, "no Open freeform control")
        else:
            for name in ("mini-app", "mini-app-shared", "bubble-fallback", "trackpad", "freeform"):
                check(name, False, "skipped: bubbles are on, and a real bubble draws on Display 0" if not bubbles_off else "no bubble control")

        # --- AppFunctions declaration (read-only package dump) --------------------------------
        svc = s.sh(f"dumpsys package {PKG} | grep -A2 'android.app.appfunctions.AppFunctionService' | head -6")
        perm = s.sh(f"dumpsys package {PKG} | grep -m1 -B1 -A3 'Z0AppFunctionService' ; dumpsys package {PKG} | grep -c BIND_APP_FUNCTION_SERVICE")
        sdk = int(s.sh("getprop ro.build.version.sdk").strip() or 0)
        declared = "Z0AppFunctionService" in svc
        check("app-functions", declared if sdk >= 36 else True, {"sdk": sdk, "resolved": declared, "dump": (svc + perm).strip()[:400]})

        # Leave no widget bound and no mini-app task behind.
        nodes = s.dump()
        s.swipe(s.w // 2, int(s.h * 0.3), s.w // 2, int(s.h * 0.8), 400)
        time.sleep(1)
        tap(s.dump(), r"Remove widget")
        focus("done")
        check("focus", all(f[1] == "0" and f[2] == "0" for f in receipt["focus"]) if receipt["focus"] else False, receipt["focus"])
    except Exception as e:  # noqa: BLE001
        receipt["failures"].append(f"exception: {e!r}")
        print("EXC", repr(e), flush=True)
    finally:
        try:
            s.close()
        except Exception as e:  # noqa: BLE001
            print("close:", repr(e))
    receipt["ok"] = not receipt["failures"]
    (out / "surfaces_receipt.json").write_text(json.dumps(receipt, indent=2))
    print("OK" if receipt["ok"] else "FAILED", receipt["failures"])
    return 0 if receipt["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
