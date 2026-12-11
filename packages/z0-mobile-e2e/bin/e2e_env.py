"""Shared package/scheme config for the z0live e2e scripts (override with Z0_PKG / Z0_SCHEME)."""
from __future__ import annotations

import os

Z0_PKG = os.environ.get("Z0_PKG", "com.z0.elements.z0live")
Z0_SCHEME = os.environ.get("Z0_SCHEME", "t3code-z0live")
Z0_COMPONENT = f"{Z0_PKG}/.MainActivity"


def deep_link(path: str) -> str:
    """`deep_link("z0/surfaces")` -> `<scheme>://z0/surfaces`."""
    return f"{Z0_SCHEME}://{path.lstrip('/')}"
