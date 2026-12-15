"""Pure helpers for composer-swipe-e2e.py: calm-Home `threads-handle` reveal (offline-testable).

Calm Home hides the thread list behind a clickable pill (testID `threads-handle`, content-desc
"Show threads, N", or text "Threads · N"). Matcher mirrors perfetto_orb_g21c.find_threads_handle,
adapted to fsd.Node objects (rid/desc/text/bounds/clickable).
"""
from __future__ import annotations

import json
import queue
import re
import shlex
import subprocess
import threading
import time

THREADS_TEXT_RX = re.compile(r"Threads\s*\u00b7\s*\d+")


def _text(n, name):
    return (getattr(n, name, "") or "").strip()


def is_threads_handle(n) -> bool:
    """Clickable node that is the calm-Home threads pill. Non-clickable look-alikes are ignored."""
    if not getattr(n, "clickable", False):
        return False
    x1, y1, x2, y2 = n.bounds
    if x2 <= x1 or y2 <= y1:
        return False
    return (
        "threads-handle" in (getattr(n, "rid", "") or "")
        or _text(n, "desc").lower().startswith("show threads")
        or bool(THREADS_TEXT_RX.search(_text(n, "text")))
    )


def find_threads_handle(nodes):
    return next((n for n in nodes if is_threads_handle(n)), None)


def reveal_threads(session, nodes, width, height, has_cards, settle=2.5, sleep=time.sleep):
    """Reveal the thread list on the FocusSafe VD (`session` is the fsd.Session; never Display 0).

    Returns (nodes, record). No handle -> no-op: record {"detected": False}, nodes untouched.
    Otherwise tap the handle centre, wait for thread cards (`has_cards(nodes)`), and fall back to a
    single upward reveal swipe if the handle is still present. Always re-dumps after acting.
    """
    handle = find_threads_handle(nodes)
    if handle is None:
        return nodes, {"detected": False, "note": "no clickable threads handle (already revealed / no calm host)"}
    rec = {"detected": True, "label": (handle.label or handle.rid)[:80], "bounds": list(handle.bounds), "method": "tap"}
    session.tap(*handle.center)
    sleep(settle)
    nodes = session.dump()
    if find_threads_handle(nodes) is not None and not has_cards(nodes):
        session.swipe(width // 2, int(height * 0.72), width // 2, int(height * 0.28), 250)
        sleep(settle)
        nodes = session.dump()
        rec["method"] = "tap+swipe"
    rec["revealed"] = find_threads_handle(nodes) is None or bool(has_cards(nodes))
    return nodes, rec


# "sends on reconnect" is the subtitle of an Unsent outbox row (its "Unsent" header is a sibling node, not inside the
# row bounds), so match the subtitle too; an Unsent row is not a ThreadCardSwipe row and swiping it moves nothing.
SKIP_ROWS = ("draft", "unsent", "sends on reconnect", "set up your sparks", "hermes \u00b7")
# "2 working threads" / "2 snoozed threads" / "4 settled threads" shelf headers are full-width clickable rows; at font
# scale 2.0 they grow to ~127px and pass the 120px row-height gate, so they must never be counted as cards.
_SHELF_RX = re.compile(r"^\d+ (working|snoozed|settled) threads?\b", re.I)
CARD_BAND = (0.15, 0.7)
WIDE_BAND_BOTTOM = 0.86  # above the attached composer (~0.88h); only used to detect rows hidden below CARD_BAND


def thread_cards(nodes, width, height, bottom=CARD_BAND[1]):
    """Persisted thread rows only: Draft, Unsent, onboarding banner and Hermes session rows are not ThreadCardSwipe rows."""

    return [
        n
        for n in nodes
        if _row_shaped(n, width) and height * CARD_BAND[0] < n.bounds[1] < height * bottom and not _skipped_row(n, nodes)
    ]


def _skipped_row(n, nodes):
    """True for rows that are not swipeable thread cards: Draft/Unsent/onboarding/Hermes rows and shelf headers."""
    if _SHELF_RX.match(_label(n)):
        return True
    inside = [m for m in nodes if m.bounds[0] >= n.bounds[0] and m.bounds[1] >= n.bounds[1] and m.bounds[2] <= n.bounds[2] and m.bounds[3] <= n.bounds[3]]
    return any(k in f"{m.label} {getattr(m, 'text', '')}".lower() for m in inside for k in SKIP_ROWS)


def _row_shaped(n, width):
    return n.clickable and (n.bounds[2] - n.bounds[0]) > width * 0.8 and 120 < (n.bounds[3] - n.bounds[1]) < 520


def ensure_persisted_cards(session, nodes, width, height, attempts=3, settle=1.2, sleep=time.sleep):
    """Make sure a persisted (swipeable) thread row is inside the CARD_BAND, scrolling the Home list if needed.

    r36 regression: Hermes + Unsent rows filled the band above 0.7*height while the real fixture rows
    ("Make remote coding feel local", ...) sat below it, so the harness swiped the Unsent row (no-op).
    When the narrow band has no persisted row but more list is visible below it (a persisted row in the widened
    band, or a skipped Unsent row), scroll up (VD only, never Display 0) and re-dump, at most `attempts` times.
    Returns (nodes, {"scrolls": int, "found": bool}).
    """
    scrolls = 0
    while not thread_cards(nodes, width, height) and scrolls < attempts:
        hidden_below = thread_cards(nodes, width, height, WIDE_BAND_BOTTOM) or any(
            _row_shaped(n, width) and height * CARD_BAND[0] < n.bounds[1] < height * WIDE_BAND_BOTTOM for n in nodes
        )
        if not hidden_below:
            break  # nothing to scroll to: an empty Home is not fixed by scrolling
        session.swipe(width // 2, int(height * 0.78), width // 2, int(height * 0.3), 350)
        sleep(settle)
        nodes = session.dump()
        scrolls += 1
    return nodes, {"scrolls": scrolls, "found": bool(thread_cards(nodes, width, height))}


REQUIRED_CHECKS = ("composer-in-thread", "thread-messages-rendered")


def receipt_ok(receipt):
    """True only when the run proved something: non-empty checks, no failures, required thread checks present + passing.

    An empty `checks` map used to give ok=true (`not failures`), e.g. when the run died before the first check.
    """
    checks = receipt.get("checks") or {}
    if not checks or receipt.get("failures"):
        return False
    if any(not v.get("ok") for v in checks.values()):
        return False
    return all(name in checks and checks[name].get("ok") for name in REQUIRED_CHECKS)


# --- --showcase-fixture pairing (offline-testable; every device/process call is injected) -------------------

FIXTURE_TIMEOUT_S = 90.0
CARDS_TIMEOUT_S = 30.0


def parse_fixture_line(line):
    """Parse the one JSON line scripts/mobile-showcase-fixture.ts prints: {ports:[int], pairingUrls, extra}.

    Returns {"ports": [int, ...], "extra": str}; raises ValueError on anything else (never guess a pairing).
    """
    try:
        data = json.loads(line)
    except (TypeError, ValueError) as e:
        raise ValueError(f"fixture line is not JSON: {str(line)[:120]!r}") from e
    if not isinstance(data, dict):
        raise ValueError("fixture JSON is not an object")
    ports, extra = data.get("ports"), data.get("extra")
    if not isinstance(ports, list) or not ports or not all(isinstance(p, int) and not isinstance(p, bool) and 0 < p < 65536 for p in ports):
        raise ValueError(f"fixture ports invalid: {ports!r}")
    if not isinstance(extra, str) or not extra.strip():
        raise ValueError("fixture extra (showcasePairingUrl) missing or empty")
    return {"ports": list(ports), "extra": extra}


def start_fixture(repo_root, root_dir, popen=subprocess.Popen, timeout=FIXTURE_TIMEOUT_S, clock=time.monotonic, stderr_path=None):
    """Boot `node scripts/mobile-showcase-fixture.ts <root_dir>`; return (proc, {"ports", "extra"}).

    Kills the subprocess and raises RuntimeError if no valid JSON line arrives within `timeout`.
    The fixture's stderr goes to `stderr_path` (e.g. <out>/fixture.stderr.log) so a crash or disconnect is never
    silent; the open handle is exposed as `proc.stderr_log` and closed by `stop_fixture`. Without a path it is DEVNULL.
    """
    err_log = open(stderr_path, "ab") if stderr_path else None
    proc = popen(
        ["node", "scripts/mobile-showcase-fixture.ts", str(root_dir)],
        cwd=str(repo_root), stdout=subprocess.PIPE, stderr=err_log if err_log else subprocess.DEVNULL, text=True,
    )
    try:
        proc.stderr_log = err_log
    except AttributeError:
        pass
    lines = queue.Queue()

    def pump():
        for ln in proc.stdout:
            lines.put(ln)
        lines.put(None)

    threading.Thread(target=pump, daemon=True).start()
    deadline = clock() + timeout
    while True:
        try:
            ln = lines.get(timeout=0.2)
        except queue.Empty:
            if clock() >= deadline:
                stop_fixture(proc)
                raise RuntimeError(f"showcase fixture printed no pairing JSON within {timeout}s")
            continue
        if ln is None:
            raise RuntimeError("showcase fixture exited before printing pairing JSON")
        ln = ln.strip()
        if not ln.startswith("{"):
            continue
        try:
            return proc, parse_fixture_line(ln)
        except ValueError:
            stop_fixture(proc)
            raise


def stop_fixture(proc, grace=5.0):
    """SIGTERM then SIGKILL the fixture subprocess. Idempotent; never raises."""
    if proc is None:
        return
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=grace)
            except Exception:
                proc.kill()
    except Exception:
        pass
    try:
        log = getattr(proc, "stderr_log", None)
        if log:
            log.close()
    except Exception:
        pass


def adb_reverse_setup(run, serial, ports):
    """`adb -s <serial> reverse tcp:<port> tcp:<port>` per port. `run(argv_list)` executes adb."""
    for p in ports:
        run(["adb", "-s", serial, "reverse", f"tcp:{p}", f"tcp:{p}"])


def adb_reverse_remove(run, serial, ports):
    """Remove each reverse binding; one failure never skips the rest. Returns the ports that failed."""
    failed = []
    for p in ports:
        try:
            run(["adb", "-s", serial, "reverse", "--remove", f"tcp:{p}"])
        except Exception:
            failed.append(p)
    return failed


def cold_start_extra(extra):
    """Intent extra string for `am start`: `--es showcasePairingUrl '<extra>'` (shell-quoted)."""
    return f"--es showcasePairingUrl {shlex.quote(extra)}"


def wait_for_thread_cards(session, width, height, timeout=CARDS_TIMEOUT_S, interval=2.0, sleep=time.sleep, clock=time.monotonic):
    """Poll until `thread_cards > 0` (revealing calm-Home threads on the VD), bounded by `timeout`.

    Returns (nodes, {"ok": bool, "thread_cards": int, "polls": int, "elapsed_s": float}).
    """
    t0 = clock()
    nodes, n_cards, polls = [], 0, 0
    while True:
        polls += 1
        nodes = session.dump()
        nodes, _ = reveal_threads(session, nodes, width, height, lambda ns: bool(thread_cards(ns, width, height)), sleep=sleep)
        nodes, _ = ensure_persisted_cards(session, nodes, width, height, sleep=sleep)
        n_cards = len(thread_cards(nodes, width, height))
        if n_cards > 0 or clock() - t0 >= timeout:
            break
        sleep(interval)
    return nodes, {"ok": n_cards > 0, "thread_cards": n_cards, "polls": polls, "elapsed_s": round(clock() - t0, 2)}


def _label(n):
    return " ".join(x for x in (_text(n, "label"), _text(n, "text"), _text(n, "desc")) if x)


def _undo_text(n):
    return any(v.lower() == "undo" for v in (_text(n, "label"), _text(n, "text"), _text(n, "desc")) if v)


def _inside(m, n):
    return m.bounds[0] >= n.bounds[0] and m.bounds[1] >= n.bounds[1] and m.bounds[2] <= n.bounds[2] and m.bounds[3] <= n.bounds[3]


def _is_receipt(n):
    return "z0-swipe-receipt" in f"{getattr(n, 'rid', '')} {_label(n)}"


def has_receipt(nodes):
    return any(_is_receipt(n) for n in nodes)


def find_undo(nodes):
    """The swipe receipt's Undo control (SwipeReceiptBar), or None.

    1. a clickable node whose label/text/desc is "undo" (case-insensitive, exact: "Undone" never matches);
    2. else inside a `z0-swipe-receipt` node: an "undo"-text child, returned as its smallest clickable ancestor
       inside the receipt (the Pressable) or the child itself. A non-clickable "Undo" outside a receipt is ignored.
    """
    direct = next((n for n in nodes if n.clickable and _undo_text(n)), None)
    if direct is not None:
        return direct
    for rec in (n for n in nodes if _is_receipt(n)):
        kids = [m for m in nodes if m is not rec and _inside(m, rec)]
        child = next((m for m in kids if _undo_text(m)), None)
        if child is None:
            continue
        holders = [m for m in kids if m.clickable and _inside(child, m)]
        return min(holders, key=lambda m: (m.bounds[2] - m.bounds[0]) * (m.bounds[3] - m.bounds[1])) if holders else child
    return None


# Relative age badges ("9m", "1h", "just now") and their ", 9m" suffix on a card's accessibility label tick over on
# minute boundaries mid-swipe, which caused false-negative fingerprint mismatches on full 0.65x viewports (2 -> 2).
# ThreadCardSwipe also renders clipped sibling underlay labels ("Snooze", "Settle") geometrically inside card.bounds
# that FsdDump/uiautomator intermittently emit depending on animation/idle fallback state.
_REL_TIME_TOKEN_RX = re.compile(r"^(?:now|just now|\d+[smhdw])$", re.I)
_REL_TIME_SUFFIX_RX = re.compile(r",\s*(?:now|just now|\d+[smhdw])$", re.I)
_SWIPE_UNDERLAY_LABELS = frozenset({"snooze", "settle"})


def _stable_card_line(val: str) -> str:
    s = _REL_TIME_SUFFIX_RX.sub("", val.strip()).strip().lower()
    return "" if not s or _REL_TIME_TOKEN_RX.match(s) or s in _SWIPE_UNDERLAY_LABELS else s


def card_fingerprint(nodes, card):
    """Frozenset of stable lower-cased text/label lines inside `card.bounds` (ticking relative timestamps stripped)."""
    lines = (
        _stable_card_line(v)
        for m in nodes if m is card or _inside(m, card)
        for v in (_text(m, "label"), _text(m, "text"), _text(m, "desc")) if v
    )
    return frozenset(s for s in lines if s)


def _normalize_fp(fp):
    return frozenset(s for v in (fp or ()) if (s := _stable_card_line(v)))


def fingerprint_present(fp, nodes, width, height):
    """True when some visible thread card carries every stable line of `fp` (an empty fingerprint is never present)."""
    # Wider than thread_cards' band on purpose: after Undo the restored row 0 sits at ~0.09h at font scale 2.0, above
    # CARD_BAND's 0.15h top edge. Presence only; swipe targeting still uses thread_cards.
    norm = _normalize_fp(fp)
    if not norm:
        return False
    rows = [
        n for n in nodes
        if _row_shaped(n, width) and n.bounds[3] > 0 and n.bounds[1] < height * WIDE_BAND_BOTTOM and not _skipped_row(n, nodes)
    ]
    return any(norm <= card_fingerprint(nodes, c) for c in rows)


RECEIPT_MS = 8.0  # keep equal to RECEIPT_MS in apps/mobile/src/z0/swipe/swipeReceipt.ts (a unit test enforces it)
UNDO_BUDGET_S = 6.5  # latest elapsed time after the swipe at which Undo may still be tapped (RECEIPT_MS minus a tap margin)


def undo_swipe(session, width, height, nodes=None, settle=1.2, sleep=time.sleep, swiped_fp=None,
               swiped_at=None, clock=time.monotonic):
    """Tap Undo on the swipe receipt and report whether the swiped thread card came back.

    Pass a FRESH dump of the post-swipe `nodes` (dumped after any screenshot): SwipeReceiptBar auto-dismisses after
    RECEIPT_MS and a screencap alone takes 1.5-2.5s, so bounds dumped before it can point at a bar that is already gone
    and the tap lands on the list underneath (R51b attempt0-flaky: cards_before=2, cards_after=0).
    `swiped_at` = clock() right after the swipe. When more than UNDO_BUDGET_S has passed, nothing is tapped and the
    record carries `window_missed` + `elapsed_s` so a blown budget is reported as that, not as a missing card.
    `swiped_fp` = card_fingerprint() of the swiped row taken BEFORE the swipe.
    `restored` = undone AND receipt gone AND (cards_after > cards_before OR the fingerprint is back). The count alone
    cannot hold on a full viewport (settling row 0 pulls row 7 up, undo pushes it off again: 7 -> 7). The fingerprint
    only counts when it was absent right after the swipe (duplicate-titled rows cannot prove anything).
    Returns (nodes, {"undone", "cards_before", "cards_after", "restored", "fingerprint_back", "receipt_gone"}).
    """
    nodes = session.dump() if nodes is None else nodes
    before = len(thread_cards(nodes, width, height))
    rec = {"undone": False, "cards_before": before, "cards_after": before, "restored": False,
           "fingerprint_back": False, "receipt_gone": not has_receipt(nodes), "window_missed": False}
    if swiped_at is not None:
        rec["elapsed_s"] = round(clock() - swiped_at, 2)
        if rec["elapsed_s"] > UNDO_BUDGET_S:
            rec["window_missed"] = True
            return nodes, rec
    btn = find_undo(nodes)
    if btn is None:
        return nodes, rec
    unambiguous = bool(swiped_fp) and not fingerprint_present(swiped_fp, nodes, width, height)
    session.tap(*btn.center)
    sleep(settle)
    nodes = session.dump()
    after = len(thread_cards(nodes, width, height))
    back = unambiguous and fingerprint_present(swiped_fp, nodes, width, height)
    gone = not has_receipt(nodes) and find_undo(nodes) is None
    rec.update(undone=True, cards_after=after, fingerprint_back=back, receipt_gone=gone, restored=gone and (after > before or back))
    return nodes, rec


BLOCKER_LABELS = ("allow", "while using the app", "don't allow", "not now", "skip", "got it", "dismiss", "ok")


def find_blocker(nodes):
    """A clickable system/onboarding modal button (permission dialog, onboarding skip) or None. Exact label match."""
    return next((n for n in nodes if n.clickable and _text(n, "label").lower() in BLOCKER_LABELS and n.bounds[3] > n.bounds[1]), None)


def clean_app_state(sh, pkg):
    """`pm clear` + re-grant POST_NOTIFICATIONS (the pair scripts/mobile-showcase.ts runs before its Android capture).

    Only for --showcase-fixture: stale paired environments from dead fixtures left 36 duplicate threads and a
    disconnected env (triageOnly list, no force-touch preview). Returns the sh outputs for the receipt.
    """
    return {"pm_clear": sh(f"pm clear {pkg}").strip(), "grant": sh(f"pm grant {pkg} android.permission.POST_NOTIFICATIONS").strip()}


def dismiss_blockers(session, nodes, attempts=3, settle=1.0, sleep=time.sleep):
    """After a pm-clear cold start, tap away permission/onboarding modals (max `attempts`). Returns (nodes, [labels])."""
    tapped = []
    for _ in range(attempts):
        b = find_blocker(nodes)
        if b is None:
            break
        tapped.append(b.label)
        session.tap(*b.center)
        sleep(settle)
        nodes = session.dump()
    return nodes, tapped


def teardown_fixture(proc, run, serial, ports):
    """finally-block teardown: stop the fixture subprocess, then remove adb reverse bindings."""
    stop_fixture(proc)
    return adb_reverse_remove(run, serial, ports or [])
