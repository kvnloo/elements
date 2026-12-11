import importlib
import os
import re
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


if __name__ == "__main__":
    unittest.main()
