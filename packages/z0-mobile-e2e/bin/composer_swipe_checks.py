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
CARD_BAND = (0.15, 0.7)
WIDE_BAND_BOTTOM = 0.86  # above the attached composer (~0.88h); only used to detect rows hidden below CARD_BAND


def thread_cards(nodes, width, height, bottom=CARD_BAND[1]):
    """Persisted thread rows only: Draft, Unsent, onboarding banner and Hermes session rows are not ThreadCardSwipe rows."""

    def skipped(n):
        inside = [m for m in nodes if m.bounds[0] >= n.bounds[0] and m.bounds[1] >= n.bounds[1] and m.bounds[2] <= n.bounds[2] and m.bounds[3] <= n.bounds[3]]
        return any(k in f"{m.label} {getattr(m, 'text', '')}".lower() for m in inside for k in SKIP_ROWS)

    return [
        n
        for n in nodes
        if n.clickable and (n.bounds[2] - n.bounds[0]) > width * 0.8 and 120 < (n.bounds[3] - n.bounds[1]) < 520
        and height * CARD_BAND[0] < n.bounds[1] < height * bottom and not skipped(n)
    ]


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


def start_fixture(repo_root, root_dir, popen=subprocess.Popen, timeout=FIXTURE_TIMEOUT_S, clock=time.monotonic):
    """Boot `node scripts/mobile-showcase-fixture.ts <root_dir>`; return (proc, {"ports", "extra"}).

    Kills the subprocess and raises RuntimeError if no valid JSON line arrives within `timeout`.
    """
    proc = popen(
        ["node", "scripts/mobile-showcase-fixture.ts", str(root_dir)],
        cwd=str(repo_root), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
    )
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


def find_undo(nodes):
    """The swipe receipt's clickable Undo control (SwipeReceiptBar), or None."""
    return next((n for n in nodes if n.clickable and (n.label or "").strip().lower() == "undo"), None)


def undo_swipe(session, width, height, nodes=None, settle=1.2, sleep=time.sleep):
    """Tap Undo on the swipe receipt and report whether a thread card came back.

    The snooze/settle swipes are destructive: on a fixture with only two cards they would leave
    nothing for the open-thread step ("no thread card to open"). Undo restores the swiped card.
    Returns (nodes, {"undone": bool, "cards_before": int, "cards_after": int, "restored": bool}).
    """
    nodes = session.dump() if nodes is None else nodes
    before = len(thread_cards(nodes, width, height))
    btn = find_undo(nodes)
    if btn is None:
        return nodes, {"undone": False, "cards_before": before, "cards_after": before, "restored": False}
    session.tap(*btn.center)
    sleep(settle)
    nodes = session.dump()
    after = len(thread_cards(nodes, width, height))
    return nodes, {"undone": True, "cards_before": before, "cards_after": after, "restored": after > before}


def teardown_fixture(proc, run, serial, ports):
    """finally-block teardown: stop the fixture subprocess, then remove adb reverse bindings."""
    stop_fixture(proc)
    return adb_reverse_remove(run, serial, ports or [])
