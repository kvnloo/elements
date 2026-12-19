"""t3code candidate bundles for Octave-X (single-target text overlay over the pinned base).

    #%octave-t3code-bundle v1
    #%meta {"base_sha": "<full sha>", "target": "<target name>"}
    #%file <path> <nbytes>          (exactly one section: the target file; <nbytes> utf-8 bytes follow)
    <body>
    #%end

The bundle carries no label, so identical source always packs to identical bytes (identical sha256):
OctaveEngine's duplicate check and the proposer hash dedupe both key on content. Sections are
length-prefixed, so a body can never be mistaken for a header. Fail closed on anything unexpected.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

MAGIC = "#%octave-t3code-bundle v1"
BASE_SHA = "f85d80f8aef5ef4b7fc741dd0b34b1638911cafc"
TARGETS = {
    "threadFindText": "packages/shared/src/threadFindText.ts",
    "markdownChunks": "packages/shared/src/markdownChunks.ts",
}


class BundleError(ValueError):
    pass


def _safe_path(rel: str, target: str | None = None) -> str:
    p = Path(rel)
    if (not rel or p.is_absolute() or ".." in p.parts or rel.startswith("octave_work") or "\n" in rel
            or " " in rel or "\\" in rel):
        raise BundleError(f"bad bundle path {rel!r}")
    if target is not None and rel != TARGETS[target]:
        raise BundleError(f"path {rel!r} outside target {target}")
    return p.as_posix()


def pack(target: str, text: str, base_sha: str = BASE_SHA) -> bytes:
    if target not in TARGETS:
        raise BundleError(f"unknown target {target!r}")
    rel = _safe_path(TARGETS[target], target)
    data = text.encode("utf-8")
    meta = json.dumps({"base_sha": base_sha, "target": target}, sort_keys=True, separators=(",", ":"))
    return (f"{MAGIC}\n#%meta {meta}\n#%file {rel} {len(data)}\n").encode() + data + b"\n#%end\n"


def unpack(bundle: bytes) -> dict:
    """-> {base_sha, target, path, text}. Raises BundleError on any malformation."""
    try:
        first, _, rest = bytes(bundle).partition(b"\n")
        if first.decode() != MAGIC:
            raise BundleError("not an octave-t3code bundle")
        line, _, rest = rest.partition(b"\n")
        if not line.startswith(b"#%meta "):
            raise BundleError("missing #%meta")
        meta = json.loads(line[7:])
        if set(meta) != {"base_sha", "target"} or meta["target"] not in TARGETS:
            raise BundleError(f"bad meta {meta}")
        if meta["base_sha"] != BASE_SHA:
            raise BundleError("bundle base_sha does not match pinned base")
        head, _, rest = rest.partition(b"\n")
        kind, _, tail = head.decode().partition(" ")
        if kind != "#%file":
            raise BundleError(f"bad section header {head[:40]!r}")
        rel, _, size = tail.rpartition(" ")
        rel = _safe_path(rel, meta["target"])
        n = int(size)
        body = rest[:n]
        if len(body) != n or rest[n:] != b"\n#%end\n":
            raise BundleError("section length mismatch, extra sections or trailing data")
        return {"base_sha": meta["base_sha"], "target": meta["target"], "path": rel, "text": body.decode("utf-8")}
    except (ValueError, KeyError, UnicodeDecodeError) as exc:
        if isinstance(exc, BundleError):
            raise
        raise BundleError(f"malformed bundle: {type(exc).__name__}: {exc}") from None


def bundle_sha(bundle: bytes) -> str:
    return hashlib.sha256(bundle).hexdigest()


def base_text(repo: Path, target: str) -> str:
    """The frozen base file (read from git at the pinned sha, never from the working tree)."""
    import subprocess
    out = subprocess.run(["git", "-C", str(repo), "show", f"{BASE_SHA}:{TARGETS[target]}"],
                         check=True, capture_output=True)
    return out.stdout.decode("utf-8")


def materialize(repo: Path, bundle: bytes) -> Path:
    """Materialize a candidate as packages/shared/.octave_mat/<sha16>/src/ (siblings symlinked, target real)."""
    info = unpack(bundle)
    src = repo / "packages/shared/src"
    mat = repo / "packages/shared/.octave_mat" / bundle_sha(bundle)[:16] / "src"
    target_file = mat / Path(info["path"]).name
    if target_file.exists():
        return target_file
    tmp = mat.parent / f"src.tmp{os.getpid()}"
    tmp.mkdir(parents=True, exist_ok=True)
    for entry in src.iterdir():
        if entry.name != target_file.name:
            os.symlink(entry, tmp / entry.name)
    (tmp / target_file.name).write_text(info["text"], encoding="utf-8")
    try:
        os.rename(tmp, mat)
    except OSError:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)  # lost a race; the other writer's copy is identical
    return target_file
