import fcntl
import importlib
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import e2e_env

HERE = Path(__file__).resolve().parent
SCRIPTS = [
    "voice-parity-ephemeral-e2e.py", "settings-e2e.py", "phantomat-demo-e2e.py", "surfaces-e2e.py",
    "ux-swarm-audit.py", "shell-e2e.py", "composer-swipe-e2e.py",
]


def reload_env(**env):
    keys = {"Z0_PKG", "Z0_SCHEME"}
    clean = {k: v for k, v in os.environ.items() if k not in keys}
    clean.update(env)
    with mock.patch.dict(os.environ, clean, clear=True):
        return importlib.reload(e2e_env)


class E2eEnvTests(unittest.TestCase):
    def tearDown(self):
        importlib.reload(e2e_env)

    def test_defaults(self):
        m = reload_env()
        self.assertEqual(m.Z0_PKG, "com.z0.elements.z0live")
        self.assertEqual(m.Z0_SCHEME, "t3code-z0live")
        self.assertEqual(m.Z0_COMPONENT, "com.z0.elements.z0live/.MainActivity")
        self.assertEqual(m.deep_link("z0/surfaces"), "t3code-z0live://z0/surfaces")
        self.assertEqual(m.deep_link("/settings"), "t3code-z0live://settings")

    def test_overrides(self):
        m = reload_env(Z0_PKG="com.z0.elements.preview", Z0_SCHEME="t3code-preview")
        self.assertEqual(m.Z0_COMPONENT, "com.z0.elements.preview/.MainActivity")
        self.assertEqual(m.deep_link("settings"), "t3code-preview://settings")

    def test_scripts_have_no_hardcoded_literals(self):
        for name in SCRIPTS:
            src = (HERE / name).read_text()
            self.assertNotIn("com.t3tools.t3code.z0live", src, name)
            self.assertNotIn("t3code-z0live://", src, name)
            self.assertIsNone(re.search(r'"com\.z0\.elements\.[a-z0-9.]+"', src), name)
            self.assertIn("from e2e_env import", src, name)


S22 = "RFCTA1RZAQY"
S25 = "100.117.226.39:5555"


class S22DeviceLockTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "nested" / "s22.lock"
        env = {k: v for k, v in os.environ.items() if k not in ("Z0_S22_LOCK_HELD", "Z0_SKIP_S22_LOCK")}
        env["Z0_S22_LOCK_PATH"] = str(self.path)
        p = mock.patch.dict(os.environ, env, clear=True)
        p.start()
        self.addCleanup(p.stop)

    def _try_lock(self):
        f = open(self.path, "a+")
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(f, fcntl.LOCK_UN)
        finally:
            f.close()

    def test_exclusive_contention_and_release(self):
        with e2e_env.s22_device_lock(S22):
            self.assertTrue(self.path.exists())  # parent dir created
            with self.assertRaises(BlockingIOError):
                self._try_lock()
        self._try_lock()

    def test_sets_and_restores_held_flag(self):
        self.assertNotIn("Z0_S22_LOCK_HELD", os.environ)
        with e2e_env.s22_device_lock(S22):
            self.assertEqual(os.environ["Z0_S22_LOCK_HELD"], "1")
        self.assertNotIn("Z0_S22_LOCK_HELD", os.environ)

    def test_reentrant_nested_does_not_deadlock(self):
        with e2e_env.s22_device_lock(S22):
            with e2e_env.s22_device_lock(S22):
                self.assertEqual(os.environ["Z0_S22_LOCK_HELD"], "1")
                with self.assertRaises(BlockingIOError):
                    self._try_lock()
            self.assertEqual(os.environ["Z0_S22_LOCK_HELD"], "1")
            with self.assertRaises(BlockingIOError):
                self._try_lock()
        self._try_lock()

    def test_inherited_held_flag_skips_lock(self):
        os.environ["Z0_S22_LOCK_HELD"] = "1"
        with e2e_env.s22_device_lock(S22):
            self.assertFalse(self.path.exists())
        self.assertEqual(os.environ["Z0_S22_LOCK_HELD"], "1")

    def test_released_on_exception(self):
        with self.assertRaises(RuntimeError):
            with e2e_env.s22_device_lock(S22):
                raise RuntimeError("boom")
        self.assertNotIn("Z0_S22_LOCK_HELD", os.environ)
        self._try_lock()

    def test_noop_for_other_serial(self):
        with e2e_env.s22_device_lock(S25):
            self.assertFalse(self.path.exists())
            self.assertNotIn("Z0_S22_LOCK_HELD", os.environ)

    def test_noop_when_skip_env(self):
        os.environ["Z0_SKIP_S22_LOCK"] = "1"
        with e2e_env.s22_device_lock(S22):
            self.assertFalse(self.path.exists())
            self.assertNotIn("Z0_S22_LOCK_HELD", os.environ)

    def test_device_scripts_take_the_lock(self):
        for name in ("composer-swipe-e2e.py", "shell-e2e.py", "settings-e2e.py", "surface-matrix.py"):
            self.assertIn("s22_device_lock(", (HERE / name).read_text(), name)


if __name__ == "__main__":
    unittest.main()
