#!/usr/bin/env python3
"""Z0 global composer + card swipe E2E on a FocusSafe virtual display (never Display 0).

Run:  uv run --with pillow --with numpy packages/z0-mobile-e2e/bin/composer-swipe-e2e.py \
        --serial RFCTA1RZAQY --out <persistent runs dir>

Checks (written to composer_swipe_receipt.json with ok + screenshots):
  composer-home      exactly one attached-composer on Home, pinned in the bottom third
  no-search-bar      no Search field/button in the top bar
  menu-at/slash/dollar  typing @ / / / $ opens a floating menu (screen changes above the composer)
  composer-in-thread opening a thread leaves exactly one composer (the thread's), never two
  reveal-threads     calm Home only: tap the clickable threads-handle on the VD to show the thread list
  swipe-short/long/cancel  short drag arms Snooze, long drag arms Settle, tiny drag cancels
  focus              owner focus stays on Display 0 at every step
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path.home() / "workspace/repos/chatgpt-driver"))
import fsd  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from composer_swipe_checks import (  # noqa: E402
    adb_reverse_setup,
    card_fingerprint,
    clean_app_state,
    cold_start_extra,
    dismiss_blockers,
    undo_swipe,
    reveal_threads,
    start_fixture,
    teardown_fixture,
    ensure_persisted_cards,
    receipt_ok,
    thread_cards,
    wait_for_thread_cards,
)

from e2e_env import Z0_COMPONENT, Z0_PKG, s22_device_lock  # noqa: E402

PKG = Z0_PKG
COMPONENT = Z0_COMPONENT
KEYCODE_DEL = 67
REPO_ROOT = Path(__file__).resolve().parents[3]


def adb_run(argv):
    subprocess.run(argv, check=True, capture_output=True, text=True, timeout=30)


def load(path):
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.int16)


def diff_pct(a, b, top=0.0, bottom=1.0):
    h = a.shape[0]
    a, b = a[int(h * top) : int(h * bottom)], b[int(h * top) : int(h * bottom)]
    return float((np.abs(a - b).max(axis=2) > 12).mean() * 100)


def has(n, needle):
    return needle in (n.rid or "") or needle in n.label


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument(
        "--showcase-fixture",
        action="store_true",
        help="opt-in: boot scripts/mobile-showcase-fixture.ts, adb-reverse its ports and cold-start the app with "
        "--es showcasePairingUrl so Home is populated. Default off (use when the device is already paired).",
    )
    args = ap.parse_args()
    with s22_device_lock(args.serial):
        _run(args)


def _run(args):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {"serial": args.serial, "ok": False, "checks": {}, "failures": [], "focus": [], "screenshots": []}

    def check(name, ok, detail=None):
        receipt["checks"][name] = {"ok": bool(ok), "detail": detail}
        if not ok:
            receipt["failures"].append(name)
        print(("PASS " if ok else "FAIL ") + name, detail if detail is not None else "", flush=True)

    s = fsd.Session(args.serial, name_prefix="z0-composer-e2e", log=lambda *a: print("FSD", *a, flush=True))
    fixture_proc, fixture_ports = None, []
    try:
        launch_extra = ""
        if args.showcase_fixture:
            fixture_dir = tempfile.mkdtemp(prefix="z0-composer-fixture-")
            fixture_proc, info = start_fixture(REPO_ROOT, fixture_dir, stderr_path=out / "fixture.stderr.log")
            fixture_ports = info["ports"]
            receipt["fixture"] = {"ports": fixture_ports}
            adb_reverse_setup(adb_run, args.serial, fixture_ports)
            launch_extra = cold_start_extra(info["extra"])
        s.sh(f"am force-stop {PKG}")  # the pairing extra is only read from a cold-started intent
        if args.showcase_fixture:
            # Only the fresh loopback fixture may be paired: dead environments from earlier runs break threads/preview.
            receipt["fixture"]["clean_state"] = clean_app_state(s.sh, PKG)
        time.sleep(0.5)
        s.sh("logcat -c")
        s.open()
        s.launch(COMPONENT, PKG, launch_extra)
        nodes = []
        for _ in range(20):
            time.sleep(3)
            nodes = s.dump()
            if len(nodes) > 3:
                break
        if not nodes:
            raise RuntimeError("app never rendered an accessibility tree")
        if args.showcase_fixture:
            nodes, tapped = dismiss_blockers(s, nodes)
            receipt["fixture"]["dismissed_modals"] = tapped

        def focus(tag):
            receipt["focus"].append([tag, *s.focus()])

        def shot(name):
            p = str(out / f"{name}.png")
            s.screencap(p)
            receipt["screenshots"].append(p)
            return p

        def dims(ns):
            return max(n.bounds[2] for n in ns) or 1, max(n.bounds[3] for n in ns) or 1

        focus("launched")
        width, height = dims(nodes)
        if args.showcase_fixture:
            nodes, cards_rec = wait_for_thread_cards(s, width, height)
            receipt["fixture"].update(cards_rec)
            check("fixture-thread-cards", cards_rec["ok"], cards_rec)
            width, height = dims(nodes) if nodes else (width, height)
        home = shot("home")
        composers = [n for n in nodes if has(n, "attached-composer") and not has(n, "attached-composer-")]
        check(
            "composer-home",
            len(composers) == 1 and composers[0].bounds[1] > height * 0.6,
            [list(n.bounds) for n in composers],
        )
        search = [n for n in nodes if n.bounds[1] < height * 0.2 and n.label.strip().lower().startswith("search")]
        check("no-search-bar", not search, [n.label for n in search])

        fab = [n for n in nodes if "new thread" in n.label.strip().lower()]
        overlap = [
            n for n in fab for c in composers
            if n.bounds[0] < c.bounds[2] and n.bounds[2] > c.bounds[0]
            and n.bounds[1] < c.bounds[3] and n.bounds[3] > c.bounds[1]
        ]
        check("no-fab-over-composer", not overlap, [list(n.bounds) for n in overlap])

        editor = next((n for n in nodes if n.editable), None)
        check("composer-editor-found", editor is not None, repr(editor))
        if editor:
            check(
                "composer-editor-visible",
                editor.bounds[3] - editor.bounds[1] >= 24 and editor.bounds[2] - editor.bounds[0] >= 100,
                list(editor.bounds),
            )
        if editor:
            def clear():
                for _ in range(24):
                    s.key(KEYCODE_DEL)

            for name, ch in (("menu-at", "@"), ("menu-slash", "/"), ("menu-dollar", "$")):
                s.tap(*editor.center)
                time.sleep(0.6)
                clear()
                before = shot(f"{name}-before")
                s.type(ch)
                time.sleep(1.5)
                after = shot(name)
                focus(name)
                # A floating menu paints above the composer: the region over it must change.
                pct = diff_pct(load(before), load(after), 0.3, 0.95)
                check(name, pct > 1.0, round(pct, 2))
            clear()
            s.key(4)  # dismiss the IME; with no IME up Back leaves the app, so relaunch if it did
            time.sleep(1.0)
            if len(s.dump()) <= 3:
                s.launch(COMPONENT, PKG)
                for _ in range(20):
                    time.sleep(3)
                    if len(s.dump()) > 3:
                        break

        # Card swipes. Edge guard is 36dp, so start at 22% of the width. S22+ is 2.625 px/dp.
        nodes = s.dump()
        width, height = dims(nodes)
        # Calm Home hides the thread list behind a threads-handle pill: reveal it (VD only) first.
        nodes, reveal = reveal_threads(s, nodes, width, height, lambda ns: bool(thread_cards(ns, width, height)))
        receipt["reveal-threads"] = reveal
        if reveal["detected"]:
            check("reveal-threads", reveal.get("revealed"), reveal)
            focus("after-reveal-threads")
            nodes = s.dump()
        nodes, scroll_rec = ensure_persisted_cards(s, nodes, width, height)
        receipt["scroll-to-persisted"] = scroll_rec
        cards = thread_cards(nodes, width, height)
        check("thread-card-found", bool(cards), [list(c.bounds) for c in cards[:2]])
        if cards:
            card = cards[0]
            y = (card.bounds[1] + card.bounds[3]) // 2
            x0 = int(width * 0.22)
            dp = width / 411.0
            base = shot("card-rest")
            s.swipe(x0, y, x0 + int(28 * dp), y, 180)  # past touch slop (< 380ms FORCE_TOUCH_HOLD_MS, under 64dp arm)
            time.sleep(0.8)
            cancel = shot("swipe-cancel")
            card_top = max(0.0, card.bounds[1] / height)
            card_bot = min(1.0, card.bounds[3] / height)
            cancel_diff = diff_pct(load(base), load(cancel), card_top, card_bot)
            cancel_receipts = [n for n in s.dump() if has(n, "z0-swipe-receipt")]
            check("swipe-cancel", cancel_diff < 3.0 and not cancel_receipts, round(cancel_diff, 2))
            swiped_fp = card_fingerprint(nodes, card)  # before the swipe: proves the row is back on a full viewport
            s.swipe(x0, y, x0 + int(100 * dp), y, 500)  # 64dp <= 100dp < 176dp: Snooze
            swiped_at = time.monotonic()
            time.sleep(0.25)  # FadeInDown is 120ms
            # The receipt auto-dismisses after RECEIPT_MS (8s). Capture it first (screencap ~1.5-2.5s), then dump FRESH
            # bounds and undo at once: Undo never taps bounds dumped before the screencap.
            shot("swipe-short-receipt")
            post_nodes = s.dump()
            receipt_nodes = [n for n in post_nodes if has(n, "z0-swipe-receipt")]
            # Undo restores the snoozed card so the settle swipe and the open-thread step still have one.
            nodes, undo_short = undo_swipe(s, width, height, nodes=post_nodes, swiped_fp=swiped_fp, swiped_at=swiped_at)
            check("swipe-short", bool(receipt_nodes), len(receipt_nodes))
            focus("after-short")
            receipt["undo-after-short"] = undo_short
            check("undo-restores-card-after-short", undo_short["restored"], undo_short)
            cards = thread_cards(nodes, width, height)
            if cards:
                y = (cards[0].bounds[1] + cards[0].bounds[3]) // 2
            swiped_fp = card_fingerprint(nodes, cards[0]) if cards else frozenset()
            s.swipe(x0, y, x0 + int(220 * dp), y, 500)  # >= 176dp: Settle
            swiped_at = time.monotonic()
            time.sleep(0.4)  # FadeInDown is 120ms, RETURN_MS is 160ms
            post_nodes = s.dump()
            receipt_nodes = [n for n in post_nodes if has(n, "z0-swipe-receipt")]
            if not receipt_nodes:
                shot("swipe-long-miss")
            nodes, undo_long = undo_swipe(s, width, height, nodes=post_nodes, swiped_fp=swiped_fp, swiped_at=swiped_at)
            check("swipe-long", bool(receipt_nodes), len(receipt_nodes))
            check("undo-receipt", bool(receipt_nodes), [n.label for n in receipt_nodes])
            focus("after-long")
            receipt["undo-after-long"] = undo_long
            check("undo-restores-card", undo_long["restored"], undo_long)

        # Thread: exactly one composer.
        nodes = s.dump()
        cards = thread_cards(nodes, width, height)
        if cards:
            s.tap(*cards[0].center)
            tnodes = []
            body_texts = []

            def thread_open(ns):
                # Home also has 12+ char text, so text alone cannot prove the route changed.
                return (
                    any((n.text or n.label).strip() for n in ns)  # blank dump must not pass
                    and not thread_cards(ns, width, height)
                    and not any(has(n, "threads-handle") for n in ns)
                    and not any(has(n, "attached-composer") and not has(n, "attached-composer-") for n in ns)
                )

            def poll_thread():
                ns = []
                opened = False
                for _ in range(8):
                    time.sleep(1.0)
                    ns = s.dump()
                    opened = thread_open(ns)
                    if opened:
                        break
                return ns, opened

            tnodes, opened = poll_thread()
            retried = False
            if not opened:
                retried = True
                s.swipe(*cards[0].center, *cards[0].center, 80)  # control: zero-move tap lost vs slow route
                tnodes, opened = poll_thread()
            check("thread-opened", opened, {"retried": retried})
            body_texts = [
                (n.text or n.label).strip()
                for n in tnodes
                if opened
                and height * 0.14 < n.bounds[1] < height * 0.80
                and len((n.text or n.label).strip()) >= 12
                and (n.text or n.label).strip().lower() != "load earlier activity"
            ]
            thread = shot("thread")
            shell_composers = [
                n for n in tnodes if has(n, "attached-composer") and not has(n, "attached-composer-")
            ]
            editors = [n for n in tnodes if n.editable]
            zero_kb_docks = [
                n for n in tnodes if has(n, "z0-zero-keyboard-dock") or has(n, "z0-zero-keyboard-orb")
            ]
            expanded_from_zero_kb = False
            if len(editors) == 0 and zero_kb_docks:
                type_btn = next(
                    (
                        n
                        for n in tnodes
                        if has(n, "z0-zero-keyboard-type") or "type instead" in n.label.lower()
                    ),
                    None,
                )
                if type_btn:
                    s.tap(*type_btn.center)
                    time.sleep(1.0)
                    tnodes_typed = s.dump()
                    editors = [n for n in tnodes_typed if n.editable]
                    shell_composers = [
                        n for n in tnodes_typed if has(n, "attached-composer") and not has(n, "attached-composer-")
                    ]
                    expanded_from_zero_kb = True
            check(
                "composer-in-thread",
                len(shell_composers) == 0 and len(editors) == 1,
                {"shell": len(shell_composers), "editors": len(editors), "zero_kb": len(zero_kb_docks)},
            )
            check("thread-messages-rendered", len(body_texts) >= 1, body_texts[:4])
            focus("thread")
            s.back()
            time.sleep(1.5)
            hnodes = s.dump()
            if not any(has(n, "attached-composer") for n in hnodes):
                s.back()
                time.sleep(1.2)
                hnodes = s.dump()
            check(
                "no-silent-attach-after-thread",
                not any(has(n, "attached-composer-target-bar") for n in hnodes),
            )
            hnodes, _ = reveal_threads(s, hnodes, width, height, lambda ns: bool(thread_cards(ns, width, height)))
            home_cards = thread_cards(hnodes, width, height)
            if home_cards:
                cx, cy = home_cards[0].center
                s.swipe(cx, cy, cx, cy, 900)
                time.sleep(1.0)
                hnodes = s.dump()
                attach_item = fsd.find(hnodes, r"^Message here$")
                if attach_item:
                    s.tap(*attach_item.center)
                    time.sleep(0.9)
                    hnodes = s.dump()
            preview_win = [n for n in hnodes if has(n, "z0-thread-preview-window")]
            attached_bar = [n for n in hnodes if has(n, "attached-composer-target-bar")]
            attached_icon = [n for n in hnodes if has(n, "attached-composer-icon")]
            composers_attached = [n for n in hnodes if has(n, "attached-composer") and not has(n, "attached-composer-")]
            shot("home-attached")
            check("force-touch-preview-opened", bool(preview_win), [n.label for n in preview_win])
            check("attached-bar-after-thread", bool(attached_bar), [n.label for n in attached_bar])
            check("attached-bar-icon-present", bool(attached_icon), [n.label for n in attached_icon])
            check(
                "attached-bar-unified-in-card",
                bool(attached_bar)
                and bool(composers_attached)
                and attached_bar[0].bounds[1] >= composers_attached[0].bounds[1] - 4
                and attached_bar[0].bounds[3] <= composers_attached[0].bounds[3],
                {
                    "bar": list(attached_bar[0].bounds) if attached_bar else None,
                    "composer": list(composers_attached[0].bounds) if composers_attached else None,
                },
            )
            detach_btn = next((n for n in hnodes if n.clickable and "detach from thread" in n.label.lower()), None)
            if detach_btn:
                s.tap(*detach_btn.center)
                time.sleep(0.8)
                hnodes2 = s.dump()
                check(
                    "detach-clears-attached-bar",
                    not any(has(n, "attached-composer-target-bar") for n in hnodes2)
                    and not any(has(n, "z0-thread-preview-window") for n in hnodes2),
                )
        else:
            check("composer-in-thread", False, "no thread card to open")
            check("thread-messages-rendered", False, "no thread card to open")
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
        focus("end")
        check("focus-display-0-untouched", all(f[1:] == ["0", "0"] or tuple(f[1:]) == ("0", "0") for f in receipt["focus"]), receipt["focus"])
    finally:
        try:
            s.close()
        finally:
            if args.showcase_fixture:
                failed = teardown_fixture(fixture_proc, adb_run, args.serial, fixture_ports)
                receipt.setdefault("fixture", {})["reverse_remove_failed"] = failed
        receipt["ok"] = receipt_ok(receipt)
        (out / "composer_swipe_receipt.json").write_text(json.dumps(receipt, indent=2))
    sys.exit(0 if receipt["ok"] else 1)


if __name__ == "__main__":
    main()
