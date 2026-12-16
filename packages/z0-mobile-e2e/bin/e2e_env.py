"""Shared package/scheme config for the z0live e2e scripts (override with Z0_PKG / Z0_SCHEME)."""
from __future__ import annotations

import contextlib
import fcntl
import os
from pathlib import Path

Z0_PKG = os.environ.get("Z0_PKG", "com.z0.elements.z0live")
Z0_SCHEME = os.environ.get("Z0_SCHEME", "t3code-z0live")
Z0_COMPONENT = f"{Z0_PKG}/.MainActivity"


def deep_link(path: str) -> str:
    """`deep_link("z0/surfaces")` -> `<scheme>://z0/surfaces`."""
    return f"{Z0_SCHEME}://{path.lstrip('/')}"


S22_SERIAL = "RFCTA1RZAQY"


@contextlib.contextmanager
def s22_device_lock(serial: str):
    """Exclusive, re-entrant lease on the S22+ (`s22-chatgpt.lock`); no-op for other serials.

    Skipped when Z0_SKIP_S22_LOCK=1 or when an outer process already holds it (Z0_S22_LOCK_HELD=1),
    so wrappers that call these scripts never deadlock. Z0_S22_LOCK_HELD is exported while held so
    child processes inherit it; the prior value is restored on exit.
    """
    if serial != S22_SERIAL or os.environ.get("Z0_SKIP_S22_LOCK") == "1" or os.environ.get("Z0_S22_LOCK_HELD") == "1":
        yield
        return
    path = Path(os.environ.get("Z0_S22_LOCK_PATH", str(Path.home() / ".local/state/s22-chatgpt.lock")))
    path.parent.mkdir(parents=True, exist_ok=True)
    prior = os.environ.get("Z0_S22_LOCK_HELD")
    f = open(path, "a+")
    try:
        print("waiting for S22 lease...", flush=True)
        fcntl.flock(f, fcntl.LOCK_EX)
        print("lease held", flush=True)
        os.environ["Z0_S22_LOCK_HELD"] = "1"
        yield
    finally:
        if prior is None:
            os.environ.pop("Z0_S22_LOCK_HELD", None)
        else:
            os.environ["Z0_S22_LOCK_HELD"] = prior
        try:
            fcntl.flock(f, fcntl.LOCK_UN)
        finally:
            f.close()
