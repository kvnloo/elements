#!/usr/bin/env python3
"""Z0 J6 on a FocusSafe virtual display (never Display 0): <scheme>://z0/phantomat-demo.

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/phantomat-demo-e2e.py \
        --serial RFCTA1RZAQY --out <persistent runs dir>

Checks (written to phantomat_demo_receipt.json with ok + screenshots):
  demo-rendered   the fixture screen shows "Pending approvals: 3"
  hero-dock       the Needs-You hero dock is on screen
  z0-card         the z0_card fence rendered its metric card ("Approvals cleared")
  orb             the z0live orb is on screen
  orb-dock        dragging the orb onto the hero card flips it to "docked"
  bulk-approve    "Approve safe" clears the reads: pending 3 -> 1
  focus           owner focus stays on Display 0 at every step

Not driven here: pinch zoom needs two fingers and the ink stroke needs TOOL_TYPE_STYLUS;
FocusSafe injects single-finger touch only. Both are covered by unit tests.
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
URL = deep_link("z0/phantomat-demo")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "ok": False, "checks": {}, "failures": [], "focus": [], "screenshots": []}

    def check(name, ok, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-j6-e2e", log=lambda *a: print("FSD", *a, flush=True))
    try:
        s.open()
        s.launch(COMPONENT, PKG, extra=f"-a android.intent.action.VIEW -d {URL}")

        def focus(tag):
            receipt["focus"].append([tag, *s.focus()])

        def shot(name):
            p = str(out / f"{name}.png")
            s.screencap(p)
            receipt["screenshots"].append(p)

        def wait_for(pattern, tries=25):
            for _ in range(tries):
                time.sleep(3)
                ns = s.dump()
                if any(re.search(pattern, n.label, re.I) for n in ns):
                    return ns
            return s.dump()

        def find(ns, pattern):
            return [n for n in ns if re.search(pattern, n.label, re.I)]

        nodes = wait_for(r"Pending approvals")
        focus("launched")
        shot("demo-start")
        pending = find(nodes, r"Pending approvals: \d+")
        check("demo-rendered", bool(pending) and "3" in pending[0].label, [n.label for n in pending])
        check("hero-dock", bool(find(nodes, r"approve|needs you|deploy staging")), [n.label[:60] for n in find(nodes, r"approve|needs you|deploy")])
        check("z0-card", bool(find(nodes, r"Approvals cleared")), None)
        orb = find(nodes, r"z0live orb")
        check("orb", bool(orb), [n.label for n in orb])

        hero = find(nodes, r"deploy staging")
        if orb and hero:
            ox, oy = orb[0].center
            hx, hy = hero[0].center
            s.swipe(ox, oy, hx, hy, 600)
            time.sleep(2)
            focus("orb-drag")
            nodes = s.dump()
            shot("orb-docked")
            check("orb-dock", bool(find(nodes, r"orb, docked")), [n.label for n in find(nodes, r"z0live orb")])
        else:
            check("orb-dock", False, "orb or hero card not found")

        bulk = find(nodes, r"approve \d+ safe")
        if bulk:
            s.tap(*bulk[0].center)
            time.sleep(2)
            focus("bulk")
            nodes = s.dump()
            shot("bulk-approved")
            left = find(nodes, r"Pending approvals: \d+")
            check("bulk-approve", bool(left) and "1" in left[0].label, [n.label for n in left])
        else:
            check("bulk-approve", False, "no bulk-approve control")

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
    (out / "phantomat_demo_receipt.json").write_text(json.dumps(receipt, indent=2))
    print("OK" if receipt["ok"] else "FAILED", receipt["failures"])
    return 0 if receipt["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
