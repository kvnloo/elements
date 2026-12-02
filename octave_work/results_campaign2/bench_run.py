#!/usr/bin/env python3
"""CommandTargetAdapter wrapper: unpack + validate the bundle, materialize, run the stabilized node bench.

argv: bench_run.py <target> <artifact> <split> <seed>
Root-cause stabilization from Campaign 1 -> Campaign 2:
  - Do NOT pin single-core (`taskset -c 0` starved V8 background compiler/GC threads -> 8.6% A/A floor).
  - Pass `--no-concurrent-recompilation` so V8 finishes TurboFan tier-up synchronously during warmup
    instead of randomly measuring Maglev (24 ms) vs TurboFan (15 ms) across subprocesses.
  - Use target-tuned warmup/reps (T2: w=12, r=15; T1: w=5, r=10) so A/A half-width sits under 1.5% (< 3% MDE).
The last stdout line of the bench (RawObservation JSON) is passed through unchanged.
"""
import difflib
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))
from bundle import BundleError, base_text, materialize, unpack  # noqa: E402

DEFAULTS = {
    "markdownChunks": ("10", "14"),
    "threadFindText": ("5", "10"),
}


def descriptor(target: str, text: str) -> dict:
    """MAP-Elites cell: diff-size class (upstream-ready <=45 LOC, structural <=120) x hunk count."""
    diff = list(difflib.unified_diff(base_text(REPO, target).splitlines(), text.splitlines(), lineterm="", n=0))
    loc = sum(1 for ln in diff if ln[:1] in "+-" and not ln.startswith(("+++", "---")))
    hunks = sum(1 for ln in diff if ln.startswith("@@"))
    size = "base" if loc == 0 else "upstream_le45" if loc <= 45 else "structural_le120" if loc <= 120 else "over120"
    return {"loc_class": size, "hunks": "0" if hunks == 0 else "1" if hunks == 1 else "2-3" if hunks <= 3 else "4+"}


def main() -> int:
    target, artifact, split, seed = sys.argv[1:5]
    def_warm, def_reps = DEFAULTS.get(target, ("8", "12"))
    warmup = os.environ.get("OCTAVE_WARMUP", def_warm)
    reps = os.environ.get("OCTAVE_REPS", def_reps)
    data = Path(artifact).read_bytes()
    try:
        info = unpack(data)
        if info["target"] != target:
            raise BundleError("bundle target mismatch")
        mod = materialize(REPO, data)
    except BundleError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 2
    env = dict(os.environ)
    env.pop("NODE_COMPILE_CACHE", None)
    cmd = [
        "node",
        "--disable-warning=ExperimentalWarning",
        "--no-concurrent-recompilation",
        "--no-maglev",
        str(HERE / "bench" / f"{target}.bench.ts"),
        "--mod",
        str(mod),
        "--split",
        split,
        "--seed",
        str(seed),
        "--reps",
        reps,
        "--warmup",
        warmup,
        "--expected",
        str(HERE / "expected" / target / f"{split}.json"),
    ]
    if os.environ.get("OCTAVE_EMIT"):
        cmd += ["--emit-hashes", os.environ["OCTAVE_EMIT"]]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=600, env=env)
    lines = [ln for ln in p.stdout.splitlines() if ln.strip()]
    if p.returncode != 0 or not lines:
        print(json.dumps({"ok": False, "error": f"bench exit {p.returncode}: {p.stderr[-400:]}"}))
        return 3
    try:
        obj = json.loads(lines[-1])
    except json.JSONDecodeError:
        print(json.dumps({"ok": False, "error": "bench emitted non-JSON last line"}))
        return 4
    obj["descriptor"] = descriptor(target, info["text"])
    print(json.dumps(obj))
    return 0


if __name__ == "__main__":
    sys.exit(main())
