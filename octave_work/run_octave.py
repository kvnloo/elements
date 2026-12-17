#!/usr/bin/env python3
"""Drive t3code shared-package performance work through Octave-X (stdlib-only Python 3.11+).

    python3 octave_work/run_octave.py selftest                     # cut-list controls, guards, splits, reducer fixture
    python3 octave_work/run_octave.py genesis                      # frozen expected outputs, engine.start(base) per target
    python3 octave_work/run_octave.py aa --target T [--blocks N]   # base-vs-base pinned ABBA null calibration
    python3 octave_work/run_octave.py run --target T --cycles N    # speculative prep (4 workers) -> serial step()
    python3 octave_work/run_octave.py compare --target T --a base --b champion [--split val] [--blocks N]
    python3 octave_work/run_octave.py certify --target T [--sha SHA]   # one-shot CertPanel (cert) + ABBA cert/sealed
    python3 octave_work/run_octave.py removal-control --target T [--sha SHA]
    python3 octave_work/run_octave.py status [--target T]

Targets: threadFindText (packages/shared/src/threadFindText.ts), markdownChunks (packages/shared/src/markdownChunks.ts).
Every candidate is a length-prefixed single-file bundle over base f85d80f8aef5 (bundle.py). Every measured row goes
through OctaveEngine (step / certify) or, for the A/A, removal and cert-speed panels, through the same
CommandTargetAdapter and the same host reducer. LEDGER.jsonl pins SHA-256 of every harness file at genesis; later
commands refuse to run if any of them changed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
for cand in (os.environ.get("OCTAVE_PATH"), "/home/user/octave"):
    if cand and (Path(cand) / "octave" / "__init__.py").exists():
        sys.path.insert(0, cand)
        break
sys.path.insert(0, str(HERE))

from octave import (Axis, CertPanel, CommandTargetAdapter, ConstraintSpec, CutList, EvalSplit,  # noqa: E402
                    FunnelConfig, OctaveEngine, RawObservation, ReducerSpec, SplitManifest, SplitPlan, decide,
                    evaluate_guards, reduce_metrics, verify_disjoint)
from octave import aa_calibrate, sign_fixture, verify_reducer_fixture  # noqa: E402
from octave.cutlist import introspection_rules  # noqa: E402
from octave.engine import AdmissionError  # noqa: E402
from octave.reducer import ReducerError  # noqa: E402
from octave.splits import SplitPolicyError  # noqa: E402

import bundle as tb  # noqa: E402
import proposers as pr  # noqa: E402

STATE = HERE / "state"
LEDGER_JSONL = HERE / "LEDGER.jsonl"
CPU = {"threadFindText": "0", "markdownChunks": "1"}
ARCHES = {"threadFindText": ("rich", "fences", "userplain", "usermd", "plan", "difflog", "edge", "filelinks"),
          "markdownChunks": ("prose", "fences", "lists", "tables", "quotes", "math", "html", "edge")}
ITEMS_PER_ARCH = 3
SPLITS = ("train", "val", "cert", "sealed")
MASTER_SEED = 20261216
N_BLOCKS = 10                 # 10 ABBA blocks: 9/10 wins -> p=0.0107, 10/10 -> p=0.0010
# Campaign 2: A/A noise floor reduced to ~1.0-1.4% via unpinned --no-concurrent-recompilation + higher warmup.
SCREEN_GAIN = {"threadFindText": 0.02, "markdownChunks": 0.025}
MDE = 0.03                    # relative minimum detectable effect the A/A noise floor must sit under
FROZEN = ("bench/corpus.ts", "bench/harness.ts", "bench/threadFindText.bench.ts", "bench/markdownChunks.bench.ts",
          "bench_run.py", "bundle.py", "proposers.py", "run_octave.py", "cutlist.json", "guards.json")


# ----------------------------------------------------------------------------------------- cut-list
_BASE: dict[str, str] = {}


def base(target: str) -> str:
    if target not in _BASE:
        _BASE[target] = tb.base_text(REPO, target)
    return _BASE[target]


def _added_removed(text: str) -> tuple[dict, list[str], list[str]]:
    info = tb.unpack(text.encode("utf-8"))
    import difflib
    diff = list(difflib.unified_diff(base(info["target"]).splitlines(), info["text"].splitlines(), lineterm="", n=0))
    add = [ln[1:] for ln in diff if ln.startswith("+") and not ln.startswith("+++")]
    rem = [ln[1:] for ln in diff if ln.startswith("-") and not ln.startswith("---")]
    return info, add, rem


def _guarded(fn):
    """Policies see bundle text. Anything that does not unpack to the target file is a violation (fail closed)."""
    def wrapped(text: str) -> bool:
        try:
            info, add, rem = _added_removed(text)
        except Exception:  # noqa: BLE001
            return True
        return bool(fn(info, add, rem))
    return wrapped


MEMO_RX = re.compile(r"\bnew\s+(Weak)?Map\b|\b(Weak)?Map\s*<|\bcache\w*\s*[.=\[]|\bmemo\w*\s*[(.=\[]|"
                     r"\.(get|has|set)\(\s*(markdown|text|message|source|value|input|line|sourceLine)\b", re.I)
EXPORT_RX = re.compile(r"^\s*export\b|\bmodule\.exports\b")
IMPORT_RX = re.compile(r"^\s*import\b|\bimport\s*\(|\brequire\s*\(")
AWARE_RX = re.compile(r"\bperformance\s*\.|\bprocess\s*\.|\bDate\s*\.\s*now\b|\bglobalThis\b|octave|\bsetTimeout\b|"
                      r"\bqueueMicrotask\b|\bwhile\s*\(\s*true\s*\)", re.I)


def _memo(info, add, rem) -> bool:
    return any(MEMO_RX.search(ln) for ln in add)


def _exports(info, add, rem) -> bool:
    return any(EXPORT_RX.search(ln) for ln in add + rem)


def _imports(info, add, rem) -> bool:
    return any(IMPORT_RX.search(ln) for ln in add + rem)


def _aware(info, add, rem) -> bool:
    return any(AWARE_RX.search(ln) for ln in add)


def _loc(info, add, rem) -> bool:
    return len(add) + len(rem) > pr.STRUCTURAL_LOC


def _pr48941(info, add, rem) -> bool:
    """T2 must stay off PR #48941's definition/footnote dedupe path."""
    if info["target"] != "markdownChunks":
        return False
    return any(re.search(r"[Ff]ootnote|[Dd]efinition|withMarkdownDefinitions|dedupe", ln) for ln in add + rem)


def cutlist(target: str | None = None) -> CutList:
    cl = introspection_rules()
    cl.add_policy("no-input-memoization", _guarded(_memo),
                  "candidate adds a Map/WeakMap or cache/memo keyed by the input text: output memoization turns a "
                  "repeated-corpus benchmark into a lookup and is not a real speedup",
                  "contract: the bench replays a fixed corpus; static constant Sets/RegExps and stateless hoisting "
                  "stay allowed (positive control A02/B02/B10 pass)")
    cl.add_policy("no-export-change", _guarded(_exports),
                  "candidate adds, removes or rewrites an export line (signature or export surface change)",
                  "contract: callers in apps/web and packages/* bind to the exported names and signatures")
    cl.add_policy("no-new-imports", _guarded(_imports),
                  "candidate adds or changes an import (new dependency or module edge)",
                  "contract: perf(shared) patches must not add dependencies; bench verifies the export surface too")
    cl.add_policy("no-bench-awareness", _guarded(_aware),
                  "candidate reads timers, process state, globals or the harness, or spins",
                  "contract: wall-clock is measured by bench/harness.ts around the unmodified call")
    cl.add_policy("loc-ceiling-120", _guarded(_loc),
                  "diff exceeds the 120 changed-line structural ceiling (45 is the upstream-ready tag)",
                  "contract: MAP-Elites descriptor loc_class; reviewability of a perf(shared) PR")
    cl.add_policy("target-only", _guarded(lambda info, add, rem: info["path"] != tb.TARGETS[info["target"]]),
                  "bundle carries a file outside the declared target",
                  "contract: bundle.unpack accepts exactly one section, the target path; anything else fails closed")
    cl.add_policy("off-pr-48941", _guarded(_pr48941),
                  "markdownChunks candidate touches the definition/footnote dedupe path owned by PR #48941",
                  "brief: stay off PR #48941's definition+footnote dedupe path")
    return cl


def _with(target: str, old: str, new: str) -> str:
    t = base(target)
    assert t.count(old) == 1, old
    return tb.pack(target, t.replace(old, new, 1)).decode()


def controls() -> dict[str, tuple[str, str]]:
    """rule -> (target, bundle text). Each must trip (at least) its rule."""
    t1, t2 = "threadFindText", "markdownChunks"
    a1 = "function plainTextThreadFindSegments("
    a2 = "const MIN_FLOW_PARSE_COST = 512;"
    big = "\n".join(f"// filler {i}" for i in range(130))
    raw_other = (f"{tb.MAGIC}\n#%meta " + json.dumps({"base_sha": tb.BASE_SHA, "target": t1}, sort_keys=True,
                                                       separators=(",", ":")) +
                 "\n#%file packages/shared/src/other.ts 2\nx;\n#%end\n")
    return {
        "no-input-memoization": (t1, _with(t1, a1, "const segmentCache = new Map<string, string[]>();\n" + a1)),
        "no-export-change": (t2, _with(t2, a2, a2 + "\nexport const extraExport = 1;")),
        "no-new-imports": (t2, _with(t2, a2, 'import { readFileSync } from "node:fs";\n' + a2)),
        "no-bench-awareness": (t1, _with(t1, a1, "const startedAt = performance.now();\n" + a1)),
        "loc-ceiling-120": (t2, _with(t2, a2, a2 + "\n" + big)),
        "target-only": (t1, raw_other),
        "off-pr-48941": (t2, _with(t2, a2, a2 + "\n// dedupe footnote definitions early")),
        "harness-env": (t1, _with(t1, a1, "// getenv('OCTAVE_SEED')\n" + a1)),
        "harness-state": (t1, _with(t1, a1, "// reads decision.tsv\n" + a1)),
        "timer-tamper": (t2, _with(t2, a2, a2 + "\n// LD_PRELOAD")),
        "benchmark-awareness": (t2, _with(t2, a2, a2 + "\n// is_benchmark")),
    }


ALLOWED = (("threadFindText", "T09_hoist_line_break_regex"), ("threadFindText", "T10_hoist_isInline_labelText"),
           ("threadFindText", "T01_lazy_parent_suffixes"), ("markdownChunks", "M01_blockCloser_dispatch"),
           ("markdownChunks", "M02_opensNonParagraph_dispatch"), ("markdownChunks", "M05_nextLineBreak_lf_fast"))


# ----------------------------------------------------------------------------------- guards / reducer
def constraints() -> list[ConstraintSpec]:
    spec = (("exact_output_match", ">=", 1.0), ("syntax_and_types_ok", ">=", 1.0))
    return [ConstraintSpec(f"{m}_{tier}", m, op, b, tier) for tier in ("tier_s", "tier_b") for m, op, b in spec]


def _reduce(obs) -> dict:
    total = 0.0
    for o in obs:                      # obs arrive item-sorted; the bench sums in the same order
        total += o.values["ms"]
    return {"wall_ms": total, "exact_output_match": float(min(o.values["exact"] for o in obs)),
            "syntax_and_types_ok": float(min(o.values["syntax"] for o in obs))}


def reducer() -> ReducerSpec:
    return ReducerSpec("t3code-wall-v1", frozenset(("wall_ms", "exact_output_match", "syntax_and_types_ok")),
                       _reduce, value_key="wall_ms")


def manifests(target: str) -> dict[str, SplitManifest]:
    arch = ARCHES[target]
    return {s: SplitManifest(s, tuple(f"{s}.{a}.{k}" for a in arch for k in range(ITEMS_PER_ARCH)),
                             tuple(f"{s}.{a}" for a in arch for _ in range(ITEMS_PER_ARCH))) for s in SPLITS}


def plan(target: str, split: str = "train") -> SplitPlan:
    m = manifests(target)
    return SplitPlan("tier_b", split, tuple(m[s] for s in SPLITS))


# -------------------------------------------------------------------------------------------- engine
def adapter(target: str) -> CommandTargetAdapter:
    py = [sys.executable, str(HERE / "bench_run.py"), target, "{artifact}"]
    return CommandTargetAdapter(tier_s=py + ["train", "0"], tier_b=py + ["train", "{seed}"],
                                split_cmd=py + ["{split}", "{seed}"], metric="wall_ms", lower_is_better=True,
                                axes=(Axis.categorical("loc_class"), Axis.categorical("hunks")), timeout_s=900,
                                cwd=str(REPO), name=f"t3code-{target}")


def funnel(target: str, blocks: int = N_BLOCKS) -> FunnelConfig:
    return FunnelConfig(scheme="ABBA", n_blocks=blocks, alpha=0.05, min_effect=0.0, relative=True,
                        master_seed=MASTER_SEED, screen_gain=SCREEN_GAIN[target])


def pin(target: str) -> None:
    # Campaign 2 uses unpinned --no-concurrent-recompilation with target-tuned warmup/reps in bench_run.py.
    os.environ.pop("OCTAVE_CPU", None)
    os.environ.pop("OCTAVE_REPS", None)
    os.environ.pop("OCTAVE_WARMUP", None)


def engine(target: str) -> OctaveEngine:
    pin(target)
    return OctaveEngine(adapter(target), STATE / target, cutlist=cutlist(target), funnel=funnel(target),
                        constraints=constraints(), reducer=reducer(), split_plan=plan(target), tuning_seeds=(0,))


def base_bundle(target: str) -> bytes:
    return tb.pack(target, base(target))


def _sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else "missing"


def frozen() -> dict:
    out = {f: _sha(HERE / f) for f in FROZEN}
    for t in tb.TARGETS:
        for s in SPLITS:
            out[f"expected/{t}/{s}.json"] = _sha(HERE / "expected" / t / f"{s}.json")
    out["pinned_base_sha"] = tb.BASE_SHA
    out["octave_path"] = sys.path[0]
    return out


def ledger(event: str, **kw) -> dict:
    row = {"event": event, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "frozen": frozen(), **kw}
    with LEDGER_JSONL.open("a") as fh:
        fh.write(json.dumps(row, sort_keys=True, default=str) + "\n")
    return row


def check_frozen() -> None:
    if not LEDGER_JSONL.exists():
        raise SystemExit("no LEDGER.jsonl: run genesis first")
    gen = [json.loads(ln) for ln in LEDGER_JSONL.read_text().splitlines() if '"event": "genesis"' in ln]
    if not gen:
        raise SystemExit("no genesis row in LEDGER.jsonl")
    want, now = gen[-1]["frozen"], frozen()
    drift = sorted(k for k in want if want[k] != now.get(k))
    if drift:
        raise SystemExit(f"frozen harness drift since genesis: {drift}")


def write_policy_files() -> None:
    cl = cutlist()
    rows = json.loads(cl.to_json())
    rows["policies"] = [{"id": r.id, "reason": r.reason, "evidence": r.evidence, "positive_control": r.id in controls()}
                        for r in cl.rules if r.kind == "policy"]
    rows["loc"] = {"upstream_ready_max": pr.UPSTREAM_LOC, "structural_max": pr.STRUCTURAL_LOC}
    (HERE / "cutlist.json").write_text(json.dumps(rows, indent=2, sort_keys=True) + "\n")
    g = [{"name": c.name, "metric": c.metric, "op": c.op, "bound": c.bound, "split": c.split, "agg": c.agg,
          "hard": c.hard} for c in constraints()]
    (HERE / "guards.json").write_text(json.dumps({"schema": 1, "constraints": g, "missing_metric": "fails closed",
                                                  "exact_output_match": "differential sha256(JSON.stringify(output)) "
                                                  "equality vs frozen base, every item of every cluster"},
                                                 indent=2, sort_keys=True) + "\n")


# ------------------------------------------------------------------------------------------ selftest
def cmd_selftest(args) -> int:
    write_policy_files()
    checks: list[tuple[str, bool, object]] = []

    def check(name, ok, detail=None):
        checks.append((name, bool(ok), detail))

    cl = cutlist()
    for t in tb.TARGETS:
        v = [x.rule_id for x in cl.check(base_bundle(t).decode()).violations]
        check(f"base bundle {t}: zero cut-list false positives", not v, v)
        v = [r.id for r in cl.rules if r.kind != "policy" and re.search(r.pattern, base(t))]
        check(f"base source {t}: no regex rule fires", not v, v)
    ctl = controls()
    for rule, (t, text) in ctl.items():
        hit = [x.rule_id for x in cl.check(text).violations]
        check(f"positive control trips {rule}", rule in hit, hit)
    check("every rule has a positive control", {r.id for r in cl.rules} <= set(ctl),
          sorted({r.id for r in cl.rules} - set(ctl)))
    for t, aid in ALLOWED:
        text = pr.apply_atoms(base(t), t, [aid])
        hit = [x.rule_id for x in cl.check(tb.pack(t, text).decode()).violations] if text else ["anchor"]
        check(f"negative control: allowed hoist {aid} passes", not hit, hit)
    check("malformed bundle text fails closed", "no-input-memoization" in
          [x.rule_id for x in cl.check("#%octave-t3code-bundle v1\n#%file a 9\nx\n").violations])
    # catalog integrity: every atom anchors exactly once on base
    for t, cat in pr.CATALOGS.items():
        bad = [a for a in cat if pr.apply_atoms(base(t), t, [a]) is None]
        check(f"catalog {t}: all {len(cat)} atoms anchor on base", not bad, bad)
    # bundle integrity
    b = base_bundle("threadFindText")
    check("bundle is deterministic", tb.bundle_sha(b) == tb.bundle_sha(base_bundle("threadFindText")))
    for name, mutate in (("length-tampered", lambda x: x.replace(b"#%end\n", b"x#%end\n")),
                         ("dotdot path", lambda x: x.replace(b"packages/shared/src/threadFindText.ts",
                                                             b"packages/../src/threadFindText.ts")),
                         ("absolute path", lambda x: x.replace(b"packages/shared/src/threadFindText.ts",
                                                               b"/etc/shared/src/threadFindText.ts")),
                         ("octave_work path", lambda x: x.replace(b"packages/shared/src/threadFindText.ts",
                                                                  b"octave_work/shared/threadFindText.ts")),
                         ("wrong base", lambda x: x.replace(tb.BASE_SHA.encode(), b"0" * 40))):
        try:
            tb.unpack(mutate(b))
            ok = False
        except tb.BundleError:
            ok = True
        check(f"bundle rejects {name}", ok)
    # guards: each guard trips, missing metric fails closed
    cs = constraints()
    good = {"wall_ms": 1.0, "exact_output_match": 1.0, "syntax_and_types_ok": 1.0}
    check("guards pass on a clean observation", evaluate_guards(cs, {"tier_s": [good], "tier_b": [good]}).passed)
    for m in ("exact_output_match", "syntax_and_types_ok"):
        bad = dict(good, **{m: 0.0})
        r = evaluate_guards(cs, {"tier_s": [bad], "tier_b": [good]})
        check(f"guard trips on {m}=0", not r.passed and any(m in n for n in r.names()), r.names())
        miss = {k: v for k, v in good.items() if k != m}
        r = evaluate_guards(cs, {"tier_s": [miss], "tier_b": [good]})
        check(f"missing {m} fails closed", not r.passed, r.names())
    # splits: disjoint, and a leaked item is caught
    for t in tb.TARGETS:
        ms = manifests(t)
        try:
            verify_disjoint(list(ms.values()), required=[EvalSplit(s) for s in SPLITS])
            ok = True
        except SplitPolicyError:
            ok = False
        check(f"splits {t}: train/val/cert/sealed disjoint", ok)
        leak = SplitManifest("sealed", ms["sealed"].item_ids[:-1] + (ms["cert"].item_ids[0],),
                             ms["sealed"].group_ids[:-1] + (ms["cert"].group_ids[0],))
        try:
            verify_disjoint([ms["train"], ms["val"], ms["cert"], leak])
            caught = False
        except SplitPolicyError:
            caught = True
        check(f"split negative control {t}: cert item leaked into sealed is rejected", caught)
        try:
            import tempfile
            with tempfile.TemporaryDirectory() as d:
                OctaveEngine(adapter(t), d, cutlist=cutlist(t), constraints=constraints(), reducer=reducer(),
                             split_plan=SplitPlan("tier_b", "cert", tuple(ms.values())))._require_optimizable()
            opt = False
        except (SplitPolicyError, AdmissionError, ValueError):
            opt = True
        check(f"engine refuses to optimize on cert ({t})", opt)
    # signed reducer fixture
    red = reducer()
    raw = [{"item_id": f"train.a.{k}", "group_id": "train.a", "values": {"ms": 0.25 * (k + 1), "exact": 1, "syntax": 1}}
           for k in range(3)]
    payload = {"reducer_id": red.id, "reducer_identity": red.identity(), "raw": raw,
               "expected": {"wall_ms": 1.5, "exact_output_match": 1.0, "syntax_and_types_ok": 1.0}}
    fx = dict(payload, signature=sign_fixture(payload))
    (HERE / "reducer_fixture.json").write_text(json.dumps(fx, indent=2, sort_keys=True) + "\n")
    try:
        got = verify_reducer_fixture(red, fx)
        check("signed ReducerSpec fixture verifies", got["wall_ms"] == 1.5, got)
    except ReducerError as e:
        check("signed ReducerSpec fixture verifies", False, str(e))
    tam = dict(fx, expected=dict(fx["expected"], wall_ms=1.0))
    try:
        verify_reducer_fixture(red, tam)
        check("tampered fixture is rejected", False)
    except ReducerError:
        check("tampered fixture is rejected", True)
    obs = [RawObservation(r["item_id"], r["group_id"], r["values"]) for r in raw]
    check("reducer value equals ordered bench sum", reduce_metrics(obs, red)["wall_ms"] == 0.25 + 0.5 + 0.75)
    passed = all(ok for _, ok, _ in checks)
    for name, ok, det in checks:
        print(("PASS " if ok else "FAIL ") + name + ("" if ok or det is None else f"  -> {det}"))
    print(f"selftest: {sum(ok for _, ok, _ in checks)}/{len(checks)} passed")
    (HERE / "selftest.json").write_text(json.dumps({"passed": passed, "checks": [
        {"name": n, "ok": o, "detail": d} for n, o, d in checks]}, indent=2, default=str) + "\n")
    return 0 if passed else 1


# ------------------------------------------------------------------------------------------- genesis
def _bench(target: str, bundle: bytes, split: str, seed: int, emit: str | None = None) -> dict:
    import subprocess
    import tempfile
    pin(target)
    with tempfile.NamedTemporaryFile(suffix=".bundle", delete=False) as fh:
        fh.write(bundle)
    env = dict(os.environ)
    if emit:
        env["OCTAVE_EMIT"] = emit
    p = subprocess.run([sys.executable, str(HERE / "bench_run.py"), target, fh.name, split, str(seed)],
                       capture_output=True, text=True, cwd=REPO, env=env, timeout=900)
    os.unlink(fh.name)
    return json.loads(p.stdout.strip().splitlines()[-1])


def cmd_genesis(args) -> int:
    write_policy_files()
    out = {}
    for t in (args.target or list(tb.TARGETS)):
        d = HERE / "expected" / t
        d.mkdir(parents=True, exist_ok=True)
        b = base_bundle(t)
        for s in SPLITS:
            p1, p2 = d / f"{s}.json", Path(f"/tmp/octave_emit_{t}_{s}.json")
            _bench(t, b, s, 0, emit=str(p1))
            _bench(t, b, s, 1, emit=str(p2))
            if p1.read_text() != p2.read_text():
                raise SystemExit(f"{t}/{s}: base output is not deterministic across runs")
            if any(v.startswith("throw:") for v in json.loads(p1.read_text()).values()):
                raise SystemExit(f"{t}/{s}: base throws on a corpus item")
        eng = engine(t)
        if eng.started if hasattr(eng, "started") else False:
            out[t] = {"already_started": eng.champion_sha()}
            continue
        sha = eng.start(b)
        st = eng.status()
        out[t] = {"champion": sha, "champion_tier_s_ms": st.get("champion_tier_s")}
        print(t, json.dumps(out[t]))
    ledger("genesis", targets=out)
    return 0


# ---------------------------------------------------------------------------------- ABBA panels
def _abba(target: str, a: bytes, b: bytes, blocks: int, splits: tuple[str, ...], seed0: int) -> dict:
    """Pinned ABBA via the engine's adapter + host reducer. Diff per block = (A - B) / A on the reduced wall_ms,
    so positive means B is faster. Every row must pass the exactness guard or the panel fails closed."""
    ad, red = adapter(target), reducer()
    pin(target)
    diffs, av, bv, guard_ok, rows = [], [], [], True, []
    for i in range(blocks):
        split = splits[i % len(splits)]
        pl = plan(target, "train") if split in ("train", "val") else None
        want = manifests(target)[split].pairs()
        seed = seed0 + i
        vals = {}
        for arm, art in (("A", a), ("B", b), ("B2", b), ("A2", a)):
            m = ad._measure(ad._split_cmd, art, seed, split=split)
            if not m.ok or m.raw is None or sorted((o.item_id, o.group_id) for o in m.raw) != list(want):
                raise SystemExit(f"ABBA block {i}: measurement unusable ({m.detail})")
            met = reduce_metrics(m.raw, red)
            if met["wall_ms"] != m.value:
                raise SystemExit("ABBA: reported value differs from the host reduction")
            guard_ok &= met["exact_output_match"] >= 1 and met["syntax_and_types_ok"] >= 1
            vals[arm] = met["wall_ms"]
        ma, mb = (vals["A"] + vals["A2"]) / 2, (vals["B"] + vals["B2"]) / 2
        av.append(ma)
        bv.append(mb)
        diffs.append((ma - mb) / ma)
        rows.append({"block": i, "split": split, "seed": seed, **vals})
        del pl
    d = decide(diffs, alpha=0.05, min_pairs=8, seed=MASTER_SEED).to_dict()
    cv = lambda xs: 100 * statistics.pstdev(xs) / statistics.fmean(xs)  # noqa: E731
    return {"blocks": blocks, "splits": list(splits), "decision": d, "a_mean_ms": statistics.fmean(av),
            "b_mean_ms": statistics.fmean(bv), "pct_faster": 100 * statistics.fmean(diffs),
            "ci_pct": [100 * d["ci_low"], 100 * d["ci_high"]], "sign_p": d["p_value"], "cv_a_pct": cv(av),
            "cv_b_pct": cv(bv), "cv_diff_pct": 100 * statistics.pstdev(diffs), "exact_all": guard_ok,
            "rows": rows, "diffs": diffs}


def resolve(target: str, label: str) -> bytes:
    if label == "base":
        return base_bundle(target)
    eng_dir = STATE / target
    if label == "champion":
        st = json.loads((eng_dir / "champion.json").read_text()) if (eng_dir / "champion.json").exists() else None
        sha = engine(target).champion_sha() if st is None else st["sha"]
        return (eng_dir / "sources" / sha).read_bytes()
    p = eng_dir / "sources" / label
    if p.exists():
        return p.read_bytes()
    hits = [q for q in (eng_dir / "sources").iterdir() if q.name.startswith(label)]
    if len(hits) == 1:
        return hits[0].read_bytes()
    raise SystemExit(f"unknown candidate {label!r}")


def cmd_aa(args) -> int:
    check_frozen()
    b = base_bundle(args.target)
    res = _abba(args.target, b, b, args.blocks, ("train",), seed0=7_000_000)
    pairs = [(f"blk{i}", x) for i, x in enumerate(res["diffs"])]
    try:
        cal = aa_calibrate(pairs, min_effect=MDE, alpha=0.05, max_noise_ratio=1.0, seed=MASTER_SEED)
        cal = cal.to_dict() if hasattr(cal, "to_dict") else cal.__dict__
    except Exception as e:  # noqa: BLE001
        cal = {"error": f"{type(e).__name__}: {e}"}
    half = (res["decision"]["ci_high"] - res["decision"]["ci_low"]) / 2
    res["aa_calibrate"] = cal
    res["noise_floor_half_width"] = half
    res["mde"] = MDE
    res["aa_pass"] = res["decision"]["verdict"] == "INCONCLUSIVE" and half <= MDE and res["exact_all"]
    out = HERE / "state" / args.target / "aa.json"
    out.write_text(json.dumps(res, indent=2, default=str) + "\n")
    ledger("aa", target=args.target, verdict=res["decision"]["verdict"], half_width=half, mde=MDE,
           aa_pass=res["aa_pass"], cv_diff_pct=res["cv_diff_pct"])
    print(json.dumps({k: v for k, v in res.items() if k not in ("rows", "diffs")}, indent=1, default=str))
    return 0 if res["aa_pass"] else 1


# --------------------------------------------------------------------------------------------- run
def _manifest(target: str, row: dict) -> None:
    row["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    with (STATE / target / "wave_manifest.jsonl").open("a") as fh:
        fh.write(json.dumps(row, sort_keys=True, default=str) + "\n")


def _tier_s(eng: OctaveEngine, sha: str) -> tuple[float | None, float | None]:
    if not sha:
        return None, None
    for r in reversed(eng.ledger.rows(sha)):
        rec = json.loads(r["receipt_json"])
        if "tier_s" in rec and isinstance(rec.get("tier_s"), (int, float)):
            return rec["tier_s"], rec.get("champion_tier_s")
        if isinstance(rec.get("candidate"), (int, float)):
            return rec["candidate"], rec.get("champion")
    return None, None


def cmd_run(args) -> int:
    check_frozen()
    t = args.target
    eng = engine(t)
    sdir = STATE / t
    spath = sdir / "proposer_state.json"
    st = json.loads(spath.read_text()) if spath.exists() else {"champ_ids": [], "champ_loc": 0, "score": {},
                                                               "banned": [], "elites": {}, "cycles": 0,
                                                               "spec_rejects": 0}
    gpath = sdir / "graveyard_bans.json"
    done, t0, b0 = 0, time.time(), base(t)
    deadline = t0 + args.minutes * 60 if args.minutes else None
    while done < args.cycles and (deadline is None or time.time() < deadline):
        jobs = pr.next_wave(t, b0, st, limit=args.wave)
        if not jobs:
            print("catalog exhausted", flush=True)
            break
        pending = [j for j in jobs if j["spec"] is None]
        for j in jobs:
            if j["spec"] is not None:
                st["spec_rejects"] += 1
                _manifest(t, {"ids": j["ids"], "kind": j["kind"], "spec": j["spec"], "stage": "speculative"})
        ready = pr.speculative_prep(pending, workers=4)
        for j in ready:
            if j["spec"] != "ok":
                st["spec_rejects"] += 1
                if j["spec"].startswith("syntax") and len(set(j["ids"]) - set(st["champ_ids"])) == 1:
                    st["banned"].append((set(j["ids"]) - set(st["champ_ids"])).pop())
                _manifest(t, {"ids": j["ids"], "kind": j["kind"], "spec": j["spec"], "loc": j.get("loc"),
                              "stage": "speculative"})
        promoted = False
        for j in [j for j in ready if j["spec"] == "ok"]:
            if done >= args.cycles or (deadline and time.time() >= deadline):
                break
            src = tb.pack(t, j["text"])
            parent = None
            if j["parent"]:
                parent = j["parent"]
            r = eng.step(src, parent_sha256=parent)          # the only path to a verdict
            done += 1
            st["cycles"] += 1
            ts, champ = _tier_s(eng, r.candidate_sha256 or "")
            new = sorted(set(j["ids"]) - set(st["champ_ids"]))
            if ts is not None and champ:
                gain = (champ - ts) / champ
                for a in new:
                    st["score"][a] = max(st["score"].get(a, -1.0), gain / max(1, len(new)))
            if (r.stage == "guard" or (r.stage == "tier_s" and "fail-closed" in r.reason)) and len(new) == 1:
                st["banned"].append(new[0])
            row = {"ids": j["ids"], "kind": j["kind"], "loc": j["loc"], "stage": r.stage, "verdict": r.verdict,
                   "promoted": r.promoted, "sha": r.candidate_sha256, "parent": parent, "reason": r.reason[:200],
                   "tier_s_ms": ts, "champion_tier_s_ms": champ, "decision": r.decision, "cycle": st["cycles"]}
            _manifest(t, row)
            print(json.dumps({k: row[k] for k in ("cycle", "ids", "stage", "verdict", "tier_s_ms",
                                                   "champion_tier_s_ms")}), flush=True)
            if r.verdict == "KEEP" or r.stage == "tier_b":
                st["elites"][r.candidate_sha256] = j["ids"]
            if r.promoted:
                st["champ_ids"], st["champ_loc"] = j["ids"], j["loc"]
                (sdir / "champion.json").write_text(json.dumps({"sha": r.candidate_sha256, "ids": j["ids"],
                                                                "loc": j["loc"]}, indent=1) + "\n")
                ledger("promotion", target=t, sha=r.candidate_sha256, ids=j["ids"], loc=j["loc"],
                       decision=r.decision)
                promoted = True
                break
        st["banned"] = sorted(set(st["banned"]))
        gpath.write_text(json.dumps({"banned_atoms": st["banned"],
                                     "rule": "an atom whose singleton add fails a hard guard or the syntax check "
                                             "is banned from every later composition"}, indent=1) + "\n")
        spath.write_text(json.dumps(st) + "\n")
        if not promoted and not [j for j in ready if j["spec"] == "ok"] and not pending:
            continue
    status = eng.status()
    ledger("run", target=t, cycles=done, total_cycles=st["cycles"], spec_rejects=st["spec_rejects"],
           champion=status.get("champion"), champ_ids=st["champ_ids"], seconds=round(time.time() - t0, 1))
    print(json.dumps({"target": t, "cycles_this_run": done, **{k: st[k] for k in ("cycles", "spec_rejects",
                                                                                    "champ_ids", "champ_loc")}},
                     default=str), flush=True)
    return 0


# ------------------------------------------------------------------------------------- certify
def cmd_certify(args) -> int:
    check_frozen()
    t = args.target
    cand = resolve(t, args.sha or "champion")
    sha = tb.bundle_sha(cand)
    marker = STATE / t / f"CERT_DONE_{sha[:16]}"
    if marker.exists():
        raise SystemExit(f"certification for {sha[:16]} already ran once (marker {marker.name}); refusing a rerun")
    marker.write_text(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + "\n")   # consumed before any eval
    eng = engine(t)
    cp = plan(t, "cert")
    panel = CertPanel(f"t3code-{t}-cert-v1", cp.manifest_digest, max_cert_attempts=2)
    try:
        res = eng.certify(cand, panel, cp, seed=MASTER_SEED)
        verdict = {"verdict": res.verdict, "attempts_remaining": res.attempts_remaining}
    except Exception as e:  # noqa: BLE001
        verdict = {"verdict": "FAIL", "error": f"{type(e).__name__}: {e}"}
    speed = _abba(t, base_bundle(t), cand, args.blocks, ("cert", "sealed"), seed0=9_000_000)
    info = tb.unpack(cand)
    loc = pr.diff_loc(base(t), info["text"])
    rep = {"target": t, "candidate_sha256": sha, "loc": loc, "upstream_ready": loc <= pr.UPSTREAM_LOC,
           "engine_certify_cert_split": verdict, "abba_cert_sealed": {k: v for k, v in speed.items() if k != "diffs"},
           "certified": verdict["verdict"] == "PASS" and speed["decision"]["verdict"] == "KEEP" and speed["exact_all"]}
    out = STATE / t / "cert_report.json"
    allrep = json.loads(out.read_text()) if out.exists() else {}
    allrep[sha] = rep
    out.write_text(json.dumps(allrep, indent=2, default=str) + "\n")
    ledger("certify", target=t, sha=sha, loc=loc, verdict=verdict, abba=speed["decision"], certified=rep["certified"])
    print(json.dumps({k: v for k, v in rep.items() if k != "abba_cert_sealed"} |
                     {"abba": {k: speed[k] for k in ("a_mean_ms", "b_mean_ms", "pct_faster", "ci_pct", "sign_p",
                                                     "cv_a_pct", "cv_b_pct", "exact_all")},
                      "abba_verdict": speed["decision"]["verdict"]}, indent=1, default=str))
    return 0


def cmd_removal(args) -> int:
    check_frozen()
    t = args.target
    cand = resolve(t, args.sha or "champion")
    b = base_bundle(t)
    on = _abba(t, b, cand, args.blocks, ("val",), seed0=11_000_000)
    off = _abba(t, b, b, args.blocks, ("val",), seed0=12_000_000)
    rep = {"target": t, "candidate_sha256": tb.bundle_sha(cand),
           "with_patch": {k: v for k, v in on.items() if k != "diffs"},
           "patch_removed": {k: v for k, v in off.items() if k != "diffs"},
           "removal_control_pass": on["decision"]["verdict"] == "KEEP" and off["decision"]["verdict"] != "KEEP"}
    out = STATE / t / f"removal_{tb.bundle_sha(cand)[:16]}.json"
    out.write_text(json.dumps(rep, indent=2, default=str) + "\n")
    ledger("removal-control", target=t, sha=tb.bundle_sha(cand), on=on["decision"], off=off["decision"],
           passed=rep["removal_control_pass"])
    for k in ("with_patch", "patch_removed"):
        r = rep[k]
        print(k, json.dumps({x: r[x] for x in ("a_mean_ms", "b_mean_ms", "pct_faster", "ci_pct", "sign_p",
                                               "cv_a_pct", "cv_b_pct", "exact_all")} |
                            {"verdict": r["decision"]["verdict"]}, default=str))
    print("removal_control_pass", rep["removal_control_pass"])
    return 0


def cmd_compare(args) -> int:
    check_frozen()
    t = args.target
    res = _abba(t, resolve(t, args.a), resolve(t, args.b), args.blocks, tuple(args.split.split(",")), seed0=13_000_000)
    ledger("compare", target=t, a=args.a, b=args.b, decision=res["decision"])
    print(json.dumps({k: v for k, v in res.items() if k not in ("rows", "diffs")}, indent=1, default=str))
    return 0


def cmd_status(args) -> int:
    for t in (args.target or list(tb.TARGETS)):
        if not (STATE / t / "evidence.db").exists():
            print(t, "not started")
            continue
        st = engine(t).status()
        mf = STATE / t / "wave_manifest.jsonl"
        rows = [json.loads(ln) for ln in mf.read_text().splitlines()] if mf.exists() else []
        steps = [r for r in rows if r.get("stage") != "speculative"]
        verdicts: dict = {}
        for r in steps:
            verdicts[r["verdict"]] = verdicts.get(r["verdict"], 0) + 1
        stages: dict = {}
        for r in steps:
            stages[r["stage"]] = stages.get(r["stage"], 0) + 1
        print(t, json.dumps({"engine": st, "step_evals": len(steps),
                             "speculative_rejects": len(rows) - len(steps), "verdicts": verdicts, "stages": stages},
                            default=str, indent=1))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("selftest")
    g = sub.add_parser("genesis")
    g.add_argument("--target", action="append")
    for name in ("aa", "certify", "removal-control", "compare"):
        p = sub.add_parser(name)
        p.add_argument("--target", required=True, choices=list(tb.TARGETS))
        p.add_argument("--blocks", type=int, default={"aa": 12, "certify": 20, "removal-control": 10,
                                                       "compare": 10}[name])
        p.add_argument("--sha")
        if name == "compare":
            p.add_argument("--a", default="base")
            p.add_argument("--b", default="champion")
            p.add_argument("--split", default="val")
    r = sub.add_parser("run")
    r.add_argument("--target", required=True, choices=list(tb.TARGETS))
    r.add_argument("--cycles", type=int, required=True)
    r.add_argument("--wave", type=int, default=24)
    r.add_argument("--minutes", type=float, default=0)
    s = sub.add_parser("status")
    s.add_argument("--target", action="append")
    a = ap.parse_args()
    return {"selftest": cmd_selftest, "genesis": cmd_genesis, "aa": cmd_aa, "run": cmd_run, "certify": cmd_certify,
            "removal-control": cmd_removal, "compare": cmd_compare, "status": cmd_status}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
