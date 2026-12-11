#!/usr/bin/env python3
"""Z0 UX Swarm Rubric Audit E2E on a FocusSafe virtual display (never Display 0).

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/ux-swarm-audit.py \
        --serial RFCTA1RZAQY --out <run dir>
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_env import Z0_COMPONENT, Z0_PKG  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT


def has(node, needle: str) -> bool:
    return needle in (getattr(node, "rid", "") or "") or needle in (node.label or "")


def dims(nodes):
    return max(n.bounds[2] for n in nodes) or 1, max(n.bounds[3] for n in nodes) or 1


def small_targets(nodes, height: int, density=2.625):
    min_px = 44 * density - 2
    bad = []
    for n in nodes:
        if not n.clickable:
            continue
        if n.bounds[1] <= 4 or n.bounds[3] >= height - 4:
            continue
        w = n.bounds[2] - n.bounds[0]
        h = n.bounds[3] - n.bounds[1]
        if w > 0 and h > 0 and (w < min_px or h < min_px):
            bad.append({"label": n.label, "rid": getattr(n, "rid", ""), "w": w, "h": h})
    return bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "checks": {}, "failures": [], "focus": [], "screenshots": []}

    def check(name: str, ok: bool, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-ux-audit", log=lambda *a: print("FSD", *a, flush=True))
    try:
        s.sh(f"am force-stop {PKG}")
        time.sleep(0.5)
        s.sh("logcat -c")
        s.open()
        s.launch(COMPONENT, PKG)
        nodes = []
        for _ in range(20):
            time.sleep(3)
            nodes = s.dump()
            if len(nodes) > 4:
                break
        if not nodes:
            raise RuntimeError("app never rendered an accessibility tree")

        def focus(tag: str):
            f = s.focus()
            receipt["focus"].append([tag, *f])
            return f == ("0", "0")

        def shot(name: str) -> str:
            p = str(out / f"{name}.png")
            s.screencap(p)
            receipt["screenshots"].append(p)
            return p

        focus("home")
        shot("home")
        width, height = dims(nodes)

        island = [n for n in nodes if has(n, "z0-gel-nav")]
        check("island-top", bool(island) and all(n.bounds[1] < height / 3 for n in island))

        dock_settings = [n for n in nodes if has(n, "z0-settings-button")]
        dock_voice = [n for n in nodes if has(n, "z0-voice-button")]
        check(
          "thumb-dock-bottom",
          bool(dock_settings) and dock_settings[0].bounds[1] > height * 0.55 and bool(dock_voice),
          [list(n.bounds) for n in dock_settings + dock_voice],
        )

        model_chip = [n for n in nodes if has(n, "z0-composer-model-chip")]
        check("composer-model-chip", bool(model_chip), [n.label for n in model_chip])

        one_ui = [n for n in nodes if has(n, "z0-one-ui-header")]
        check("one-ui-header-present", bool(one_ui))

        # Check tap-to-expand One UI reach header cleanly
        if one_ui:
            s.tap(*one_ui[0].center)
            time.sleep(0.8)
            shot("home-oneui-expanded")
            s.tap(*one_ui[0].center)
            time.sleep(0.6)

        # Swipe / tap into Usage tab (slot 2 of ElementsIsland)
        gx0, gy0, gx1, gy1 = island[0].bounds
        slot_y = (gy0 + gy1) / 2 - 0.1 * (gy1 - gy0)
        s.tap(width * 0.61, slot_y)
        time.sleep(1.5)
        focus("usage")
        unodes = s.dump()
        shot("usage")
        usage_cost = [n for n in unodes if has(n, "z0-usage-dock-cost")]
        usage_tokens = [n for n in unodes if has(n, "z0-usage-dock-tokens")]
        usage_limits = [n for n in unodes if has(n, "z0-usage-dock-limits")]
        check(
            "usage-bottom-dock",
            bool(usage_cost) and bool(usage_tokens) and bool(usage_limits) and usage_cost[0].bounds[1] > height * 0.55,
        )
        if usage_limits:
            s.tap(*usage_limits[0].center)
            time.sleep(1.2)
            shot("usage-limits")

        # Return home and open Settings via thumb dock button
        s.tap(width * 0.39, slot_y)
        time.sleep(1.2)
        hnodes = s.dump()
        settings_btn = next((n for n in hnodes if has(n, "z0-settings-button")), None)
        if settings_btn:
            s.tap(*settings_btn.center)
            time.sleep(1.4)
            focus("settings")
            snodes = s.dump()
            shot("settings")
            bad = small_targets(snodes, height)
            check("settings-touch-targets", len(bad) == 0, bad)
            ux_row = fsd.find(snodes, r"UX Feedback")
            for _ in range(3):
                if ux_row is not None:
                    break
                s.swipe(width // 2, int(height * 0.78), width // 2, int(height * 0.25), 350)
                time.sleep(0.8)
                snodes = s.dump()
                ux_row = fsd.find(snodes, r"UX Feedback")
            check("settings-ux-feedback-row", ux_row is not None)
            if ux_row:
                s.tap(*ux_row.center)
                time.sleep(1.2)
                focus("ux-feedback")
                shot("ux-feedback")
                s.back()
                time.sleep(0.8)
            s.back()
            time.sleep(0.8)
        else:
            check("settings-touch-targets", False, "z0-settings-button missing")
            check("settings-ux-feedback-row", False, "z0-settings-button missing")

        # Verify SurfaceFlinger / Samsung SemBlurInfo activity snapshot while Glass enabled
        blur_logs = s.sh("logcat -d -v brief | grep -iE 'semSetBlurInfo|SEC_SF_EFFECTS' | tail -n 15")
        if blur_logs.strip():
            receipt["surfaceflinger_blur_sample"] = blur_logs.splitlines()[:15]
        else:
            sf = s.sh("dumpsys SurfaceFlinger | grep -iE 'SemBlur|backgroundBlurRadius|blur' | head -n 30")
            receipt["surfaceflinger_blur_sample"] = sf.splitlines()[:15]

        log_dump = s.sh("logcat -d -v brief")
        lines = log_dump.splitlines()
        bad_logs = []
        for idx, ln in enumerate(lines):
            if (
                "Server configuration failed to decode" in ln
                or "incompatible server configuration" in ln
                or "SchemaError" in ln
                or "handleHostException" in ln
                or "[Worklets]" in ln
            ):
                bad_logs.append(ln)
            elif "RpcClientDefect" in ln and "config subscription failed." not in ln:
                bad_logs.append(ln)
            elif "FATAL EXCEPTION" in ln and PKG in "\n".join(lines[idx : idx + 12]):
                bad_logs.append(ln)
        check("zero-rpc-or-js-fatal-errors", not bad_logs, bad_logs[:4])

        check(
            "focus-display-0-untouched",
            all(tuple(f[1:]) == ("0", "0") for f in receipt["focus"]),
            receipt["focus"],
        )
    finally:
        s.close()
        (out / "ux_swarm_audit_receipt.json").write_text(json.dumps(receipt, indent=2))
    sys.exit(1 if receipt["failures"] else 0)


if __name__ == "__main__":
    main()
