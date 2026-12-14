import importlib.util
import json
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("surface_coverage", Path(__file__).with_name("surface-coverage.py"))
sc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sc)


def surf(sid, kind, file="a.tsx", **reach):
    return {"id": sid, "kind": kind, "file": file, "reach": reach}


class CoverageTest(unittest.TestCase):
    def test_route_and_state_need_direct_capture(self):
        surfaces = [surf("route:A", "route", showcaseLink="x"), surf("state:b", "state", showcaseLink="y")]
        rows = sc.build_rows(surfaces, {"route:A": [{"pass": True}]}, {}, {"a.tsx": True})
        self.assertEqual([r["proof"] for r in rows], ["direct-pass", "none"])
        self.assertIn("showcase state link present", rows[1]["reason"])

    def test_static_verdict_never_credits_route_or_state(self):
        rows = sc.build_rows([surf("route:A", "route")], {}, {}, {"a.tsx": True})
        self.assertEqual(rows[0]["proof"], "none")

    def test_overlay_kind_static_callsite_and_no_family_proxy(self):
        surfaces = [surf("menu:m", "menu", "m.tsx"), surf("sheet:s", "sheet-component", "s.tsx")]
        rows = sc.build_rows(surfaces, {}, {}, {"m.tsx": True, "s.tsx": False})
        self.assertEqual([r["proof"] for r in rows], ["static-callsite", "none"])
        self.assertNotIn("family_proxy", rows[0] | rows[1])

    def test_pass_requires_zero_unreached(self):
        ok = sc.summarize(sc.build_rows([surf("menu:m", "menu", "m.tsx")], {}, {}, {"m.tsx": True}))
        bad = sc.summarize(sc.build_rows([surf("route:A", "route")], {}, {}, {}))
        self.assertTrue(ok["pass"])
        self.assertEqual((ok["direct_pass"], ok["direct_fail"], ok["static_callsite"], ok["unreached"]), (0, 0, 1, 0))
        self.assertFalse(bad["pass"])
        self.assertEqual(bad["unreached"], 1)

    def test_overlay_cell_is_direct_for_overlay_kinds(self):
        rows = sc.build_rows([surf("menu:m", "menu", "m.tsx")], {}, {"m.tsx": [{"cell": "c1", "pass": True}]}, {})
        self.assertEqual(rows[0]["proof"], "direct-pass")

    def test_failing_cells_are_never_direct_pass(self):
        surfaces = [surf("route:A", "route"), surf("route:B", "route"), surf("menu:m", "menu", "m.tsx")]
        by_surface = {"route:A": [{"pass": False}], "route:B": [{"pass": True}, {"pass": False}]}
        rows = sc.build_rows(surfaces, by_surface, {"m.tsx": [{"cell": "c", "pass": False}]}, {})
        self.assertEqual([r["proof"] for r in rows], ["direct-fail"] * 3)
        out = sc.summarize(rows)
        self.assertEqual((out["direct_pass"], out["direct_fail"], out["unreached"]), (0, 3, 0))
        self.assertFalse(out["pass"])

    def test_bare_cell_id_without_verdict_is_not_credited(self):
        rows = sc.build_rows([surf("menu:m", "menu", "m.tsx")], {}, {"m.tsx": ["c1"]}, {})
        self.assertEqual(rows[0]["proof"], "direct-fail")

    def test_exempt_surfaces_have_own_buckets_even_with_passing_cells(self):
        surfaces = [
            surf("route:ComponentCatalog", "route"),
            surf("route:ConnectOnboarding", "route"),
            surf("route:A", "route"),
            surf("menu:m", "menu", "m.tsx"),
            surf("route:Z", "route"),
        ]
        ok = {"pass": True, "fails": [], "detail": {"allowlisted": {"skipped": ["not-reached"]}}}
        by_surface = {"route:ComponentCatalog": [ok] * 3, "route:ConnectOnboarding": [ok] * 3, "route:A": [{"pass": True}]}
        rows = sc.build_rows(surfaces, by_surface, {}, {"m.tsx": True})
        self.assertEqual(
            [r["proof"] for r in rows], ["exempt_dev_only", "exempt_requires_auth", "direct-pass", "static-callsite", "none"]
        )
        out = sc.summarize(rows)
        self.assertEqual(
            (out["direct_pass"], out["static_callsite"], out["exempt_dev_only"], out["exempt_requires_auth"], out["unreached"]),
            (1, 1, 1, 1, 1),
        )
        buckets = ("direct_pass", "direct_fail", "static_callsite", "exempt_dev_only", "exempt_requires_auth", "unreached")
        self.assertEqual(sum(out[b] for b in buckets), out["total"])
        self.assertFalse(out["pass"])
        self.assertFalse(out["all_surfaces_proven"])

    def test_exempt_only_run_passes_but_is_not_fully_proven(self):
        rows = sc.build_rows([surf("route:ComponentCatalog", "route"), surf("route:ConnectOnboarding", "route")], {}, {}, {})
        out = sc.summarize(rows)
        self.assertTrue(out["pass"])
        self.assertEqual((out["direct_pass"], out["unreached"]), (0, 0))
        self.assertFalse(out["all_surfaces_proven"])

    def test_allowlisted_not_reached_cell_is_never_direct_pass(self):
        cell = {"pass": True, "detail": {"allowlisted": {"skipped": ["not-reached", "scrim-dim"]}}}
        rows = sc.build_rows([surf("route:Other", "route")], {"route:Other": [cell]}, {}, {})
        self.assertEqual(rows[0]["proof"], "none")
        out = sc.summarize(rows)
        self.assertEqual((out["direct_pass"], out["unreached"]), (0, 1))
        self.assertFalse(out["pass"])

    def test_real_surfaces_json_exempts(self):
        path = sc.ROOT / "packages/z0-mobile-e2e/surfaces.json"
        ids = {s["id"] for s in json.loads(path.read_text())["surfaces"]}
        self.assertEqual(set(sc.smc.EXEMPT), {"route:ComponentCatalog", "route:ConnectOnboarding"})
        self.assertTrue(set(sc.smc.EXEMPT) <= ids)
        self.assertEqual(sc.smc.exempt_kind("route:ComponentCatalog"), "exempt_dev_only")
        self.assertEqual(sc.smc.exempt_kind("route:ConnectOnboarding"), "exempt_requires_auth")


if __name__ == "__main__":
    unittest.main()
