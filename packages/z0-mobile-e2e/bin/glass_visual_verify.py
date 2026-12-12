#!/usr/bin/env python3
"""glass_visual_verify: Elements-owned visual verification (replaces astra_video_gate.py).

Pure stdlib + ffmpeg/ffprobe. Three subcommands, one tri-state contract:

    exit 0  PASS        every required check ran on valid evidence and passed
    exit 2  FAIL        valid evidence proves a violated requirement
    exit 3  UNVERIFIED  missing/invalid evidence, malformed input, unmeasurable or
                        misregistered capture, analyzer error. NOT a product verdict.
    (exit 1 is reserved for an interpreter crash; every exception is mapped to 3)

Only PASS permits promotion. A crash is never a product regression and never a PASS.

passthrough  G-1/G-2  controlled complementary-wallpaper transmission experiment.
                      W+ = mu + dP, W- = mu - dP. X = H(ref+ - ref-), Y = H(cand+ - cand-)
                      on a predetermined tile grid. T = sum(XY)/sum(X^2) fitted on fit
                      tiles (or the first challenge set), R^2 / residual on held-out data,
                      per-tile coverage distribution, cross-channel agreement,
                      registration/drift/state-change/low-texture => UNVERIFIED.
video        G-3, G-5..G-9
                      spatially smoothed, noise-floor-aware, pts-based cadence over
                      DECLARED animation segments (static segments never fail),
                      AMOLED-safe black-frame, letterbox via expected bounds.
snapshot     G-4      exact 40-char git SHA, appId+variant, strict int versionCode,
                      artifact sha256 against an INDEPENDENT expected build record,
                      timezone-aware ISO-8601 timestamps.

kvnloo/elements owns these assertions. Do not copy this into home/tools.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
from typing import Any, Dict, List, Optional, Sequence, Tuple

PASS, FAIL, UNVERIFIED = 0, 2, 3
VERDICT_NAMES = {PASS: "PASS", FAIL: "FAIL", UNVERIFIED: "UNVERIFIED"}


class Unverified(Exception):
    """Evidence is missing/invalid or the experiment is unmeasurable. Maps to exit 3."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# ----------------------------------------------------------------------------- report


class Report:
    def __init__(self, gate: str):
        self.gate = gate
        self.checks: List[Dict[str, Any]] = []
        self.metrics: Dict[str, Any] = {}

    def add(self, name: str, status: str, value: Any, want: str) -> None:
        self.checks.append({"name": name, "status": status, "value": value, "want": want})

    def ok(self, name: str, cond: bool, value: Any, want: str) -> bool:
        self.add(name, "pass" if cond else "fail", value, want)
        return bool(cond)

    def unverified(self, name: str, value: Any, want: str) -> None:
        self.add(name, "unverified", value, want)

    def has_unverified(self) -> bool:
        return any(c["status"] == "unverified" for c in self.checks)

    def verdict(self) -> int:
        if any(c["status"] == "fail" for c in self.checks):
            return FAIL
        if not self.checks or self.has_unverified():
            return UNVERIFIED
        return PASS

    def emit(self) -> int:
        code = self.verdict()
        out = {
            "tool": "glass_visual_verify",
            "gate": self.gate,
            "verdict": VERDICT_NAMES[code],
            "exit": code,
            "checks": self.checks,
            "metrics": self.metrics,
        }
        sys.stdout.write(json.dumps(out, indent=2, default=_json_default) + "\n")
        sys.stdout.flush()
        return code


def _json_default(o: Any) -> Any:
    if isinstance(o, float) and not math.isfinite(o):
        return None
    return str(o)


def _emit_unverified(gate: str, reason: str, kind: str = "unverified_input") -> int:
    rep = Report(gate)
    rep.unverified(kind, reason, "valid evidence and a working analyzer")
    return rep.emit()


# ----------------------------------------------------------------------------- utils


def _is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v))


def _run(cmd: Sequence[str], binary: bool = False) -> Any:
    if shutil.which(cmd[0]) is None:
        raise Unverified("missing tool: %s" % cmd[0])
    try:
        proc = subprocess.run(list(cmd), capture_output=True, check=False)
    except OSError as exc:
        raise Unverified("cannot run %s: %s" % (cmd[0], exc))
    if proc.returncode != 0:
        tail = proc.stderr.decode(errors="replace")[-300:]
        raise Unverified("%s failed (exit %d): %s" % (cmd[0], proc.returncode, tail))
    return proc.stdout if binary else proc.stdout.decode(errors="replace")


def _load_json(path: str, what: str) -> Any:
    try:
        with open(path, "rb") as fh:
            return json.loads(fh.read().decode("utf-8"))
    except (OSError, ValueError) as exc:
        raise Unverified("%s: cannot read/parse JSON %r: %s" % (what, path, exc))


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _percentile(sorted_vals: List[float], q: float) -> float:
    if not sorted_vals:
        return float("nan")
    i = min(len(sorted_vals) - 1, max(0, int(round(q * (len(sorted_vals) - 1)))))
    return sorted_vals[i]


# ------------------------------------------------------------------- image decoding

SRGB_TO_LINEAR = [
    (c / 255 / 12.92) if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4
    for c in range(256)
]


def to_srgb8(v: float) -> int:
    v = min(1.0, max(0.0, v))
    s = v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
    return int(round(s * 255))


def write_ppm(path: str, w: int, h: int, rgb: bytes) -> None:
    with open(path, "wb") as fh:
        fh.write(("P6\n%d %d\n255\n" % (w, h)).encode())
        fh.write(rgb)


def _read_ppm(path: str, data: bytes) -> Tuple[int, int, bytes]:
    tokens: List[bytes] = []
    i = 0
    n = len(data)
    while len(tokens) < 4:
        while i < n and data[i:i + 1].isspace():
            i += 1
        if i < n and data[i:i + 1] == b"#":
            while i < n and data[i:i + 1] != b"\n":
                i += 1
            continue
        start = i
        while i < n and not data[i:i + 1].isspace():
            i += 1
        if start == i:
            raise Unverified("%s: truncated PPM header" % path)
        tokens.append(data[start:i])
    if tokens[0] != b"P6" or tokens[3] != b"255":
        raise Unverified("%s: only binary 8-bit PPM (P6) is decoded natively" % path)
    try:
        w, h = int(tokens[1]), int(tokens[2])
    except ValueError:
        raise Unverified("%s: bad PPM dimensions" % path)
    body = data[i + 1:i + 1 + w * h * 3]
    if w <= 0 or h <= 0 or len(body) != w * h * 3:
        raise Unverified("%s: PPM pixel payload length mismatch" % path)
    return w, h, body


def read_rgb(path: str) -> Tuple[int, int, bytes]:
    """Decode a still image to packed RGB24. PPM natively, everything else via ffmpeg."""
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError as exc:
        raise Unverified("cannot read image %r: %s" % (path, exc))
    if len(data) == 0:
        raise Unverified("%s: empty file" % path)
    if data[:2] == b"P6":
        return _read_ppm(path, data)
    probe = json.loads(_run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                             "stream=width,height", "-of", "json", path]) or "{}")
    streams = probe.get("streams") or []
    if not streams:
        raise Unverified("%s: not a decodable image" % path)
    w, h = int(streams[0]["width"]), int(streams[0]["height"])
    raw = _run(["ffmpeg", "-v", "error", "-i", path, "-frames:v", "1", "-f", "rawvideo",
                "-pix_fmt", "rgb24", "-"], binary=True)
    if len(raw) != w * h * 3:
        raise Unverified("%s: decoded %d bytes, expected %d" % (path, len(raw), w * h * 3))
    return w, h, raw


# ----------------------------------------------------------------------- passthrough


def box_blur(a: List[float], w: int, h: int, r: int) -> List[float]:
    """Separable box blur with edge-clamped (count-normalised) windows."""
    tmp = [0.0] * (w * h)
    for y in range(h):
        base = y * w
        cs = [0.0]
        s = 0.0
        for v in a[base:base + w]:
            s += v
            cs.append(s)
        for x in range(w):
            x0 = x - r if x - r > 0 else 0
            x1 = x + r + 1 if x + r + 1 < w else w
            tmp[base + x] = (cs[x1] - cs[x0]) / (x1 - x0)
    out = [0.0] * (w * h)
    for x in range(w):
        col = tmp[x::w]
        cs = [0.0]
        s = 0.0
        for v in col:
            s += v
            cs.append(s)
        for y in range(h):
            y0 = y - r if y - r > 0 else 0
            y1 = y + r + 1 if y + r + 1 < h else h
            out[y * w + x] = (cs[y1] - cs[y0]) / (y1 - y0)
    return out


def highpass(a: List[float], w: int, h: int, r: int) -> List[float]:
    bl = box_blur(a, w, h, r)
    return [x - y for x, y in zip(a, bl)]


def _lin_channels(rgb: bytes) -> List[List[float]]:
    lin = SRGB_TO_LINEAR
    return [[lin[v] for v in rgb[c::3]] for c in range(3)]


def _luma(chs: List[List[float]]) -> List[float]:
    return [(a + b + c) / 3.0 for a, b, c in zip(chs[0], chs[1], chs[2])]


class PassthroughConfig:
    def __init__(self, **kw: Any):
        self.tile = 12
        self.hp_radius = 3
        self.min_transmission = 0.75
        self.transmission_eps = 0.10
        self.min_r2 = 0.90
        self.max_residual = 0.15
        self.min_body_coverage = 0.40
        self.min_ref_coverage = 0.60
        self.min_ref_rms = 0.004
        self.tile_floor = 0.50
        self.min_tile_fraction = 0.90
        self.max_channel_spread = 0.25
        self.configured_alpha: Optional[float] = None
        self.alpha_tol = 0.12
        self.fg_tol = 3.0
        self.fg_big_frac = 0.02
        self.max_shift = 4
        self.deterministic_replay = False
        self.drift_tol = 0.30
        self.complement_tol = 0.20
        self.denoise_radius = 1     # r=1 box on X and Y before scoring: 8-bit quantisation noise power / 9
        self.blur_radii = (0, 1, 2)  # candidate backdrop-blur radii (px) for the transfer model
        self.blur_gain = 0.01       # a blur radius must improve rho^2 by this much to be preferred
        self.min_signal = 0.02  # |Y|^2/|X|^2 below this = no transmitted signal
        for k, v in kw.items():
            if not hasattr(self, k):
                raise Unverified("unknown passthrough option %r" % k)
            setattr(self, k, v)


def _mask_from_image(path: str, w: int, h: int) -> List[bool]:
    mw, mh, rgb = read_rgb(path)
    if (mw, mh) != (w, h):
        raise Unverified("mask size %dx%d != capture size %dx%d" % (mw, mh, w, h))
    return [(rgb[i] + rgb[i + 1] + rgb[i + 2]) >= 384 for i in range(0, len(rgb), 3)]


def _best_shift(X: List[float], Y: List[float], valid: List[float], w: int, h: int,
                S: int) -> Tuple[float, int, int, float]:
    """Normalised cross-correlation of X (reference) with Y (candidate) over integer shifts.

    Returns (rho0, best_dx, best_dy, rho_best)."""
    Xm = [x * v for x, v in zip(X, valid)]
    Y2 = [y * y for y in Y]
    ex = sum(x * x for x in Xm)
    if ex <= 0:
        return 0.0, 0, 0, 0.0
    best = (-2.0, 0, 0)
    rho0 = 0.0
    for dy in range(-S, S + 1):
        for dx in range(-S, S + 1):
            num = 0.0
            ey = 0.0
            for y in range(S, h - S):
                xo = y * w + S
                yo = (y + dy) * w + S + dx
                n = w - 2 * S
                xr = Xm[xo:xo + n]
                num += sum(a * b for a, b in zip(xr, Y[yo:yo + n]))
                ey += sum(v * b for v, b in zip(valid[xo:xo + n], Y2[yo:yo + n]))
            rho = num / math.sqrt(ex * ey) if ey > 0 else 0.0
            if dx == 0 and dy == 0:
                rho0 = rho
            if rho > best[0]:
                best = (rho, dx, dy)
    return rho0, best[1], best[2], best[0]


def run_passthrough(challenges: List[Dict[str, str]], mask_path: Optional[str],
                    cfg: PassthroughConfig) -> Report:
    rep = Report("passthrough")
    if not challenges:
        raise Unverified("no challenge sets supplied")
    w = h = 0
    mask: Optional[List[bool]] = None
    ch_data: List[Dict[str, Any]] = []
    for k, c in enumerate(challenges):
        imgs = {}
        for key in ("ref_plus", "ref_minus", "cand_plus", "cand_minus"):
            if key not in c or not isinstance(c[key], str) or not c[key]:
                raise Unverified("challenge %d: missing %s" % (k, key))
            imgs[key] = read_rgb(c[key])
        for key in ("ref_plus_after", "ref_minus_after"):
            if c.get(key):
                imgs[key] = read_rgb(c[key])
        dims = {(v[0], v[1]) for v in imgs.values()}
        if len(dims) != 1:
            raise Unverified("challenge %d: capture sizes differ %s" % (k, sorted(dims)))
        cw, chh = next(iter(dims))
        if k == 0:
            w, h = cw, chh
            if w < cfg.tile * 3 or h < cfg.tile * 3:
                raise Unverified("capture %dx%d smaller than 3 tiles" % (w, h))
        elif (cw, chh) != (w, h):
            raise Unverified("challenge %d size differs from challenge 0" % k)
        ch_data.append(imgs)
    if mask_path:
        mask = _mask_from_image(mask_path, w, h)
    body = mask if mask is not None else [True] * (w * h)

    # eroded mask: pixel counts only if its whole high-pass window lies inside the body
    r = cfg.hp_radius
    bl = box_blur([1.0 if b else 0.0 for b in body], w, h, r)
    valid = [1.0 if v >= 0.999 else 0.0 for v in bl]

    ts = cfg.tile
    tiles_x, tiles_y = w // ts, h // ts
    n_tiles = tiles_x * tiles_y
    tile_of = [-1] * (w * h)
    tile_valid = [0] * n_tiles
    for ty in range(tiles_y):
        for tx in range(tiles_x):
            t = ty * tiles_x + tx
            for y in range(ty * ts, (ty + 1) * ts):
                base = y * w
                for x in range(tx * ts, (tx + 1) * ts):
                    if valid[base + x]:
                        tile_of[base + x] = t
                        tile_valid[t] += 1
    body_tiles = [t for t in range(n_tiles) if tile_valid[t] >= 0.5 * ts * ts]
    coverage = len(body_tiles) / n_tiles if n_tiles else 0.0
    rep.metrics["tiles_total"] = n_tiles
    rep.metrics["body_tiles"] = len(body_tiles)
    rep.metrics["body_coverage"] = round(coverage, 4)
    if coverage < cfg.min_body_coverage:
        rep.unverified("body_coverage", round(coverage, 4),
                       ">= %.2f of the screen (never certify a screen from one clear strip)" % cfg.min_body_coverage)
        return rep
    pix = [(p, tile_of[p]) for p in range(w * h) if tile_of[p] >= 0]

    # ---- per-challenge evidence integrity + H-filtered X/Y
    per_challenge: List[Dict[str, Any]] = []
    for k, imgs in enumerate(ch_data):
        rp, rm = _lin_channels(imgs["ref_plus"][2]), _lin_channels(imgs["ref_minus"][2])
        cp, cm = _lin_channels(imgs["cand_plus"][2]), _lin_channels(imgs["cand_minus"][2])
        if imgs["ref_plus"][2] == imgs["ref_minus"][2]:
            rep.unverified("reference_changed", "ref+ and ref- are byte-identical",
                           "the wallpaper challenge actually changed (challenge %d)" % k)
            return rep
        if imgs["cand_plus"][2] == imgs["cand_minus"][2]:
            rep.unverified("repeated_static_frame", "cand+ and cand- are byte-identical",
                           "candidate captures differ when the wallpaper differs (challenge %d); a repeated "
                           "static frame carries no evidence" % k)
            return rep
        Xd = [[a - b for a, b in zip(rp[c], rm[c])] for c in range(3)]
        Yd = [[a - b for a, b in zip(cp[c], cm[c])] for c in range(3)]
        X = [highpass(Xd[c], w, h, r) for c in range(3)]
        Y = [highpass(Yd[c], w, h, r) for c in range(3)]
        # complementary pair integrity: H(ref+ + ref-) must be ~0 (equal-mean challenge)
        Sd = [[a + b for a, b in zip(rp[c], rm[c])] for c in range(3)]
        Sh = [highpass(Sd[c], w, h, r) for c in range(3)]
        ex = sum(v * v for c in range(3) for v in X[c])
        dn = max(0, cfg.denoise_radius)
        Xc = [box_blur(X[c], w, h, dn) for c in range(3)] if dn else X
        Shc = [box_blur(Sh[c], w, h, dn) for c in range(3)] if dn else Sh
        exc = sum(v * v for c in range(3) for v in Xc[c])
        esc = sum(v * v for c in range(3) for v in Shc[c])
        comp = math.sqrt(esc / exc) if exc > 0 else float("inf")
        # interleaved bare->app->bare drift guard
        drift = None
        if "ref_plus_after" in imgs and "ref_minus_after" in imgs:
            ap, am = _lin_channels(imgs["ref_plus_after"][2]), _lin_channels(imgs["ref_minus_after"][2])
            Da = [[a - b for a, b in zip(ap[c], am[c])] for c in range(3)]
            Xa = [highpass(Da[c], w, h, r) for c in range(3)]
            # smooth both sides (r=2 box) so white sensor/quantisation noise (power / 25) cannot masquerade as
            # wallpaper drift on dark, low-contrast backdrops; real drift is mid/low-frequency and survives
            Dd = [box_blur([u - v for u, v in zip(Xa[c], X[c])], w, h, 2) for c in range(3)]
            Xs = [box_blur(X[c], w, h, 2) for c in range(3)]
            ed = sum(v * v for c in range(3) for v in Dd[c])
            es_ = sum(v * v for c in range(3) for v in Xs[c])
            drift = math.sqrt(ed / es_) if es_ > 0 else float("inf")
        # opaque-foreground consistency between the two candidate captures
        fg_mean = fg_big = None
        if mask is not None:
            cpb, cmb = imgs["cand_plus"][2], imgs["cand_minus"][2]
            n_op = 0
            s_op = 0
            n_big = 0
            for p in range(w * h):
                if not body[p]:
                    o = p * 3
                    d = (abs(cpb[o] - cmb[o]) + abs(cpb[o + 1] - cmb[o + 1]) + abs(cpb[o + 2] - cmb[o + 2])) / 3.0
                    n_op += 1
                    s_op += d
                    if d > 24:
                        n_big += 1
            if n_op:
                fg_mean, fg_big = s_op / n_op, n_big / n_op
        per_challenge.append({"X": X, "Y": Y, "comp": comp, "drift": drift, "fg_mean": fg_mean,
                              "fg_big": fg_big, "has_after": "ref_plus_after" in imgs})

    rep.metrics["complement_residual"] = [round(p["comp"], 4) for p in per_challenge]
    if any(p["comp"] > cfg.complement_tol for p in per_challenge):
        rep.unverified("reference_complementary", rep.metrics["complement_residual"],
                       "H(ref+ + ref-) energy <= %.2f of H(ref+ - ref-) (equal-mean complementary challenge)" % cfg.complement_tol)
        return rep
    if not cfg.deterministic_replay:
        if not all(p["has_after"] for p in per_challenge):
            rep.unverified("drift_guard", "no interleaved bare capture",
                           "ref_plus_after/ref_minus_after (bare->app->bare), or --deterministic-replay")
            return rep
        drifts = [p["drift"] for p in per_challenge]
        rep.metrics["wallpaper_drift"] = [round(d, 4) for d in drifts]
        if any(d > cfg.drift_tol for d in drifts):
            rep.unverified("wallpaper_drift", rep.metrics["wallpaper_drift"],
                           "bare reference unchanged across the experiment (<= %.2f)" % cfg.drift_tol)
            return rep
    if mask is not None:
        fgm = [p["fg_mean"] for p in per_challenge if p["fg_mean"] is not None]
        fgb = [p["fg_big"] for p in per_challenge if p["fg_big"] is not None]
        if fgm:
            rep.metrics["foreground_mean_abs_diff"] = [round(v, 3) for v in fgm]
            rep.metrics["foreground_big_frac"] = [round(v, 4) for v in fgb]
            if max(fgm) > cfg.fg_tol or max(fgb) > cfg.fg_big_frac:
                rep.unverified("foreground_state_consistent", {"mean_abs": rep.metrics["foreground_mean_abs_diff"],
                                                              "big_frac": rep.metrics["foreground_big_frac"]},
                               "opaque foreground identical across captures (state/scroll/exposure locked)")
                return rep

    # ---- blur-aware transfer model: Y = T * (B_r * X), B_r a normalised box blur (DC gain 1, so T stays
    # the transmission). One model-selection parameter chosen on all body pixels of challenge 0 by
    # explained-variance gain; R^2 / residual / coverage are still scored on independent held-out tiles.
    def _rho2(Xb: List[List[float]], Yc: List[List[float]]) -> float:
        nxy = nxx = nyy = 0.0
        for c in range(3):
            xb, yc = Xb[c], Yc[c]
            for p, _t in pix:
                nxy += xb[p] * yc[p]
                nxx += xb[p] * xb[p]
                nyy += yc[p] * yc[p]
        return (nxy * nxy) / (nxx * nyy) if nxx > 0 and nyy > 0 else 0.0
    if cfg.denoise_radius > 0:
        for pc in per_challenge:
            pc["X"] = [box_blur(pc["X"][c], w, h, cfg.denoise_radius) for c in range(3)]
            pc["Y"] = [box_blur(pc["Y"][c], w, h, cfg.denoise_radius) for c in range(3)]
    best_r, best_rho = 0, _rho2(per_challenge[0]["X"], per_challenge[0]["Y"])
    base_rho = best_rho
    for rb in cfg.blur_radii:
        if rb <= 0:
            continue
        xb = [box_blur(per_challenge[0]["X"][c], w, h, rb) for c in range(3)]
        rho = _rho2(xb, per_challenge[0]["Y"])
        if rho > best_rho + cfg.blur_gain and rho > base_rho + cfg.blur_gain:
            best_r, best_rho = rb, rho
    rep.metrics["blur_radius"] = best_r
    if best_r:
        for pc in per_challenge:
            pc["X"] = [box_blur(pc["X"][c], w, h, best_r) for c in range(3)]

    # ---- tile statistics
    # stat[(k, t)] = [sxx, sxy, syy, sy, n] per channel -> lists of 3
    stats: Dict[Tuple[int, int], List[List[float]]] = {}
    for k, pc in enumerate(per_challenge):
        X, Y = pc["X"], pc["Y"]
        acc: Dict[int, List[List[float]]] = {}
        for p, t in pix:
            a = acc.get(t)
            if a is None:
                a = acc[t] = [[0.0, 0.0, 0.0, 0.0, 0.0] for _ in range(3)]
            for c in range(3):
                x, y = X[c][p], Y[c][p]
                s = a[c]
                s[0] += x * x
                s[1] += x * y
                s[2] += y * y
                s[3] += y
                s[4] += 1
        for t, v in acc.items():
            stats[(k, t)] = v

    n_pix_tile = ts * ts
    elig: List[Tuple[int, int]] = []
    for k in range(len(per_challenge)):
        for t in body_tiles:
            v = stats.get((k, t))
            if not v:
                continue
            sxx = sum(v[c][0] for c in range(3))
            npx = sum(v[c][4] for c in range(3))
            if npx and math.sqrt(sxx / npx) >= cfg.min_ref_rms:
                elig.append((k, t))
    ref_cov = len(elig) / (len(body_tiles) * len(per_challenge))
    rep.metrics["reference_texture_coverage"] = round(ref_cov, 4)
    if ref_cov < cfg.min_ref_coverage:
        rep.unverified("reference_texture", round(ref_cov, 4),
                       ">= %.2f of body tiles carry reference texture rms >= %.4f (linear)" % (cfg.min_ref_coverage, cfg.min_ref_rms))
        return rep

    multi = len(per_challenge) > 1
    fit_set: List[Tuple[int, int]] = []
    held_set: List[Tuple[int, int]] = []
    for (k, t) in elig:
        if multi:
            (fit_set if k == 0 else held_set).append((k, t))
        else:
            tx, ty = t % tiles_x, t // tiles_x
            (fit_set if (tx + ty) % 2 == 0 else held_set).append((k, t))
    if len(fit_set) < 4 or len(held_set) < 4:
        rep.unverified("tile_split", {"fit": len(fit_set), "held_out": len(held_set)},
                       ">= 4 eligible fit tiles and >= 4 independent held-out tiles")
        return rep

    def agg(sel: List[Tuple[int, int]]) -> List[List[float]]:
        tot = [[0.0] * 5 for _ in range(3)]
        for key in sel:
            v = stats[key]
            for c in range(3):
                for j in range(5):
                    tot[c][j] += v[c][j]
        return tot

    fit, held = agg(fit_set), agg(held_set)
    sxx = sum(fit[c][0] for c in range(3))
    sxy = sum(fit[c][1] for c in range(3))
    T = sxy / sxx if sxx > 0 else 0.0
    chan_T = [fit[c][1] / fit[c][0] if fit[c][0] > 0 else 0.0 for c in range(3)]
    hxx = sum(held[c][0] for c in range(3))
    hxy = sum(held[c][1] for c in range(3))
    hyy = sum(held[c][2] for c in range(3))
    hy = sum(held[c][3] for c in range(3))
    hn = sum(held[c][4] for c in range(3))
    T_held = hxy / hxx if hxx > 0 else 0.0
    sse = hyy - 2 * T * hxy + T * T * hxx
    sst = hyy - (hy * hy / hn if hn else 0.0)
    r2 = 1.0 - sse / sst if sst > 1e-18 else None
    resid = sse / hyy if hyy > 1e-18 else None
    signal = (sum(fit[c][2] for c in range(3)) / sxx) if sxx > 0 else 0.0

    tile_T: List[float] = []
    for key in elig:
        v = stats[key]
        txx = sum(v[c][0] for c in range(3))
        txy = sum(v[c][1] for c in range(3))
        tile_T.append(txy / txx if txx > 0 else 0.0)
    ts_sorted = sorted(tile_T)
    frac_clear = sum(1 for t in tile_T if t >= cfg.tile_floor) / len(tile_T)
    rep.metrics.update({
        "T_hat": round(T, 4), "T_heldout": round(T_held, 4),
        "T_channels": [round(v, 4) for v in chan_T],
        "R2_heldout": None if r2 is None else round(r2, 4),
        "normalized_residual": None if resid is None else round(resid, 4),
        "tile_T_p10_p50_p90": [round(_percentile(ts_sorted, q), 4) for q in (0.1, 0.5, 0.9)],
        "tile_fraction_ge_floor": round(frac_clear, 4),
        "fit_tiles": len(fit_set), "heldout_tiles": len(held_set),
        "signal_energy_ratio": round(signal, 5),
    })
    # frequency-dependent transmission (diagnostic, not gating)
    try:
        pc0 = per_challenge[0]
        coarse_r = r * 2 + 1
        Xd0 = [[a - b for a, b in zip(_lin_channels(ch_data[0]["ref_plus"][2])[c],
                                      _lin_channels(ch_data[0]["ref_minus"][2])[c])] for c in range(3)]
        Yd0 = [[a - b for a, b in zip(_lin_channels(ch_data[0]["cand_plus"][2])[c],
                                      _lin_channels(ch_data[0]["cand_minus"][2])[c])] for c in range(3)]
        bands = {}
        for name, rad in (("fine_r%d" % max(1, r // 2 + 1), max(1, r // 2 + 1)), ("coarse_r%d" % coarse_r, coarse_r)):
            nx = ny = 0.0
            for c in range(3):
                hx = highpass(Xd0[c], w, h, rad)
                hy_ = highpass(Yd0[c], w, h, rad)
                nx += sum(a * b for a, b in zip(hx, hy_))
                ny += sum(a * a for a in hx)
            bands[name] = round(nx / ny, 4) if ny > 0 else None
        rep.metrics["T_by_band"] = bands
        del pc0
    except Exception:  # diagnostic only; never changes the verdict
        pass

    # ---- physical sanity before any pass/fail
    if T < -0.25:
        rep.unverified("polarity", round(T, 4), "T >= -0.25 (negative T means swapped/inverted references)")
        return rep
    if T > 1.0 + cfg.transmission_eps:
        rep.unverified("physical_upper_bound", round(T, 4),
                       "T <= 1 + %.2f (impossible gain => exposure/drift/state change)" % cfg.transmission_eps)
        return rep
    # ---- registration: only meaningful when there is a transmitted signal
    if signal >= cfg.min_signal:
        lx, ly = _luma(per_challenge[0]["X"]), _luma(per_challenge[0]["Y"])
        rho0, dx, dy, rho_b = _best_shift(lx, ly, valid, w, h, cfg.max_shift)
        rep.metrics["registration"] = {"rho0": round(rho0, 4), "best_shift": [dx, dy], "rho_best": round(rho_b, 4)}
        if (dx or dy) and rho_b >= 0.5 and rho_b - rho0 >= 0.15:
            rep.unverified("registration", {"best_shift_px": [dx, dy], "rho0": round(rho0, 3),
                                            "rho_best": round(rho_b, 3)},
                           "candidate registered to reference (best shift 0,0)")
            return rep

    # ---- verdict checks (FAIL = valid evidence proves a violation)
    rep.ok("transmission_floor", T >= cfg.min_transmission, round(T, 4), ">= %.2f" % cfg.min_transmission)
    rep.ok("transmitted_signal_present", signal >= cfg.min_signal and r2 is not None, round(signal, 5),
           "candidate carries reference texture (|Y|^2/|X|^2 >= %.2f)" % cfg.min_signal)
    if r2 is not None:
        rep.ok("heldout_r2", r2 >= cfg.min_r2, round(r2, 4), ">= %.2f" % cfg.min_r2)
        rep.ok("normalized_residual", resid is not None and resid <= cfg.max_residual,
               None if resid is None else round(resid, 4), "<= %.2f" % cfg.max_residual)
    rep.ok("per_tile_coverage", frac_clear >= cfg.min_tile_fraction, round(frac_clear, 4),
           ">= %.2f of eligible tiles have T_tile >= %.2f" % (cfg.min_tile_fraction, cfg.tile_floor))
    spread = max(chan_T) - min(chan_T)
    rep.ok("cross_channel_agreement", spread <= cfg.max_channel_spread, round(spread, 4),
           "R/G/B transmission spread <= %.2f" % cfg.max_channel_spread)
    if cfg.configured_alpha is not None:
        rep.ok("matches_configured_alpha", abs(T - cfg.configured_alpha) <= cfg.alpha_tol,
               {"measured": round(T, 4), "configured": cfg.configured_alpha},
               "|T - configured| <= %.2f" % cfg.alpha_tol)
    return rep


def _resolve(base: str, p: Any, what: str) -> str:
    if not isinstance(p, str) or not p:
        raise Unverified("%s must be a non-empty path string" % what)
    return p if os.path.isabs(p) else os.path.join(base, p)


def cmd_passthrough(args: argparse.Namespace) -> int:
    cfg_kw: Dict[str, Any] = {}
    for key in ("tile", "hp_radius", "min_transmission", "transmission_eps", "min_r2", "max_residual",
                "min_body_coverage", "min_ref_coverage", "min_ref_rms", "tile_floor", "min_tile_fraction",
                "max_channel_spread", "alpha_tol", "fg_tol", "max_shift", "drift_tol", "complement_tol"):
        v = getattr(args, key, None)
        if v is not None:
            cfg_kw[key] = v
    cfg_kw["deterministic_replay"] = bool(args.deterministic_replay)
    mask = args.mask
    alpha = args.configured_alpha
    challenges: List[Dict[str, str]] = []
    if args.evidence:
        ev = _load_json(args.evidence, "evidence")
        if not isinstance(ev, dict):
            raise Unverified("evidence must be a JSON object")
        base = os.path.dirname(os.path.abspath(args.evidence))
        chs = ev.get("challenges")
        if not isinstance(chs, list) or not chs:
            raise Unverified("evidence.challenges must be a non-empty list")
        for i, c in enumerate(chs):
            if not isinstance(c, dict):
                raise Unverified("evidence.challenges[%d] must be an object" % i)
            challenges.append({k: _resolve(base, c[k], "challenges[%d].%s" % (i, k))
                               for k in ("ref_plus", "ref_minus", "cand_plus", "cand_minus",
                                         "ref_plus_after", "ref_minus_after") if k in c and c[k]})
        if ev.get("mask") and not mask:
            mask = _resolve(base, ev["mask"], "evidence.mask")
        if "configuredAlpha" in ev and alpha is None:
            a = ev["configuredAlpha"]
            if not _is_num(a) or not 0.0 <= float(a) <= 1.0:
                raise Unverified("evidence.configuredAlpha must be a number in [0,1]")
            alpha = float(a)
        if ev.get("deterministicReplay") is True:
            cfg_kw["deterministic_replay"] = True
    else:
        need = ("ref_plus", "ref_minus", "cand_plus", "cand_minus")
        missing = [k for k in need if not getattr(args, k)]
        if missing:
            raise Unverified("missing evidence: %s (or pass --evidence)" % ", ".join(missing))
        ch = {k: getattr(args, k) for k in need}
        for k in ("ref_plus_after", "ref_minus_after"):
            if getattr(args, k):
                ch[k] = getattr(args, k)
        challenges.append(ch)
    cfg_kw["configured_alpha"] = alpha
    cfg = PassthroughConfig(**cfg_kw)
    return run_passthrough(challenges, mask, cfg).emit()


# ---------------------------------------------------------------------------- video

AW, AH = 72, 128          # analysis raster (portrait)
BS = 4                    # block size on the analysis raster -> 18 x 32 block grid
BW, BH = AW // BS, AH // BS


def probe_video(path: str) -> Dict[str, Any]:
    out = json.loads(_run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path]) or "{}")
    streams = [s for s in out.get("streams", []) if s.get("codec_type") == "video"]
    if not streams:
        raise Unverified("no video stream in %r" % path)
    s = streams[0]
    rotation = 0
    for sd in s.get("side_data_list", []) or []:
        if "rotation" in sd:
            rotation = int(float(sd["rotation"]))
    w, h = int(s["width"]), int(s["height"])
    if abs(rotation) % 180 == 90:
        w, h = h, w
    fmt = out.get("format", {})

    def rate(t: Any) -> float:
        try:
            a, b = str(t).split("/")
            return float(a) / float(b) if float(b) else 0.0
        except (ValueError, ZeroDivisionError):
            return 0.0

    dur = fmt.get("duration") or s.get("duration") or 0.0
    return {"format_name": fmt.get("format_name", ""), "codec": s.get("codec_name"), "width": w, "height": h,
            "duration": float(dur), "avg_fps": rate(s.get("avg_frame_rate")), "r_fps": rate(s.get("r_frame_rate"))}


def frame_times(path: str) -> List[float]:
    txt = _run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                "frame=best_effort_timestamp_time", "-of", "csv=p=0", path])
    times: List[float] = []
    for line in txt.splitlines():
        line = line.strip().rstrip(",")
        if not line:
            continue
        try:
            times.append(float(line))
        except ValueError:
            raise Unverified("unusable presentation timestamp %r" % line)
    return times


def decode_gray(path: str) -> List[bytes]:
    raw = _run(["ffmpeg", "-v", "error", "-i", path, "-fps_mode", "passthrough", "-vf",
                "scale=%d:%d:flags=area,format=gray" % (AW, AH), "-f", "rawvideo", "-"], binary=True)
    n = AW * AH
    return [raw[i:i + n] for i in range(0, len(raw) - n + 1, n)]


def to_blocks(frame: bytes) -> List[float]:
    """Spatial smoothing BEFORE any change detection: 4x4 block averages of the 10x10-area-averaged raster."""
    out: List[float] = []
    for by in range(BH):
        rows = [frame[(by * BS + k) * AW:(by * BS + k + 1) * AW] for k in range(BS)]
        colsum = [a + b + c + d for a, b, c, d in zip(*rows)]
        for bx in range(BW):
            i = bx * BS
            out.append((colsum[i] + colsum[i + 1] + colsum[i + 2] + colsum[i + 3]) / (BS * BS))
    return out


def _region_blocks(region: Optional[Sequence[float]]) -> List[int]:
    if region is None:
        x0, y0, x1, y1 = 0.0, 0.0, 1.0, 1.0
    else:
        x0, y0, x1, y1 = (float(v) for v in region)
    bx0, bx1 = int(math.floor(x0 * BW + 1e-9)), int(math.ceil(x1 * BW - 1e-9))
    by0, by1 = int(math.floor(y0 * BH + 1e-9)), int(math.ceil(y1 * BH - 1e-9))
    return [by * BW + bx for by in range(max(0, by0), min(BH, by1)) for bx in range(max(0, bx0), min(BW, bx1))]


def _check_region(v: Any, what: str) -> List[float]:
    if (not isinstance(v, (list, tuple)) or len(v) != 4 or not all(_is_num(a) for a in v)):
        raise Unverified("%s must be [x0,y0,x1,y1] fractions" % what)
    x0, y0, x1, y1 = (float(a) for a in v)
    if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
        raise Unverified("%s must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1" % what)
    return [x0, y0, x1, y1]


def _span(v: Any, what: str) -> Tuple[float, float]:
    if not isinstance(v, dict) or not _is_num(v.get("start")) or not _is_num(v.get("end")):
        raise Unverified("%s needs numeric start/end" % what)
    s, e = float(v["start"]), float(v["end"])
    if not (0.0 <= s < e):
        raise Unverified("%s must satisfy 0 <= start < end" % what)
    return s, e


def parse_video_manifest(m: Any, duration: float, default_fps: float) -> Dict[str, Any]:
    if not isinstance(m, dict):
        raise Unverified("manifest must be a JSON object")
    segs_raw = m.get("segments")
    if not isinstance(segs_raw, list) or not segs_raw:
        raise Unverified("manifest.segments must be a non-empty list")
    segs: List[Dict[str, Any]] = []
    prev_end = 0.0
    for i, s in enumerate(segs_raw):
        a, b = _span(s, "segments[%d]" % i)
        if a < prev_end - 1e-6:
            raise Unverified("segments[%d] overlaps or is out of order" % i)
        if b > duration + 0.25:
            raise Unverified("segments[%d] ends after the video (%.2f > %.2f)" % (i, b, duration))
        prev_end = b
        kind = s.get("kind", "static")
        if kind not in ("animation", "static"):
            raise Unverified("segments[%d].kind must be 'animation' or 'static'" % i)
        fps = s.get("fps", default_fps)
        if kind == "animation" and (not _is_num(fps) or float(fps) <= 0):
            raise Unverified("segments[%d].fps must be a positive number" % i)
        region = _check_region(s["region"], "segments[%d].region" % i) if s.get("region") is not None else None
        segs.append({"start": a, "end": b, "kind": kind, "fps": float(fps), "region": region,
                     "screen": str(s.get("screen", "")).lower()})
    excl = [_check_region(r, "excludeRegions[%d]" % i) for i, r in enumerate(m.get("excludeRegions", []) or [])]
    bounds_declared = m.get("expectedContentBounds") is not None
    bounds = _check_region(m["expectedContentBounds"], "expectedContentBounds") \
        if bounds_declared else [0.0, 0.0, 1.0, 1.0]
    bands_raw = m.get("expectedBlackBands", {}) or {}
    if not isinstance(bands_raw, dict):
        raise Unverified("expectedBlackBands must be an object")
    bands = {}
    for side in ("top", "bottom", "left", "right"):
        v = bands_raw.get(side, 0.0)
        if not _is_num(v) or not 0.0 <= float(v) < 0.5:
            raise Unverified("expectedBlackBands.%s must be a fraction in [0, 0.5)" % side)
        bands[side] = float(v)
    dark = []
    for i, d in enumerate(m.get("intendedDark", []) or []):
        dark.append(_span(d, "intendedDark[%d]" % i))
    lms = []
    for i, lm in enumerate(m.get("landmarks", []) or []):
        if not isinstance(lm, dict):
            raise Unverified("landmarks[%d] must be an object" % i)
        reg = _check_region(lm.get("region"), "landmarks[%d].region" % i)
        mn = lm.get("minStd", 1.5)
        if not _is_num(mn) or float(mn) <= 0:
            raise Unverified("landmarks[%d].minStd must be positive" % i)
        win = None
        if "start" in lm or "end" in lm:
            win = _span(lm, "landmarks[%d]" % i)
        lms.append({"name": str(lm.get("name", "lm%d" % i)), "region": reg, "minStd": float(mn), "window": win})
    return {"segments": segs, "exclude": excl, "bounds": bounds, "bounds_declared": bounds_declared, "bands": bands, "dark": dark, "landmarks": lms}


def _std_mean(vals: List[float]) -> Tuple[float, float]:
    n = len(vals)
    if not n:
        return 0.0, 0.0
    m = sum(vals) / n
    return m, math.sqrt(sum((v - m) ** 2 for v in vals) / n)


def _adjacent_pair(idx: List[int]) -> bool:
    s = set(idx)
    for b in idx:
        if (b + 1) in s and (b % BW) != BW - 1:
            return True
        if (b + BW) in s:
            return True
    return False


def analyse_cadence(times: List[float], blocks: List[List[float]], man: Dict[str, Any],
                    tau_min: float, tau_max: float, noise_k: float) -> Dict[str, Any]:
    n = len(blocks)
    excl: set = set()
    for r in man["exclude"]:
        excl.update(_region_blocks(r))
    all_idx = [b for b in range(BW * BH) if b not in excl]
    # per-pair absolute block diffs (restricted to non-excluded blocks)
    diffs: List[Optional[List[float]]] = [None] * n
    medians: List[float] = []
    for i in range(1, n):
        a, b = blocks[i - 1], blocks[i]
        d = [abs(a[k] - b[k]) for k in range(BW * BH)]
        diffs[i] = d
        sd = sorted(d[k] for k in all_idx)
        medians.append(sd[len(sd) // 2])
    sm = sorted(medians)
    sigma = 1.4826 * _percentile(sm, 0.25) if sm else 0.0
    tau = min(tau_max, max(tau_min, noise_k * sigma))
    segs_out = []
    for seg in man["segments"]:
        if seg["kind"] != "animation":
            segs_out.append({"start": seg["start"], "end": seg["end"], "kind": "static", "evaluated": False})
            continue
        region = [b for b in _region_blocks(seg["region"]) if b not in excl]
        if len(region) < 2:
            raise Unverified("animation region contains < 2 analysable blocks (excluded?)")
        m_min = min(3, len(region))
        state_times: List[float] = []
        for i in range(n):
            t = times[i]
            if t < seg["start"] - 1e-9 or t >= seg["end"] - 1e-9:
                continue
            if i == 0:
                state_times.append(t)
                continue
            d = diffs[i]
            ch = [b for b in region if d[b] > tau]  # type: ignore[index]
            if len(ch) >= m_min and (len(ch) < 2 or _adjacent_pair(ch)):
                state_times.append(t)
        dur = seg["end"] - seg["start"]
        F = seg["fps"]
        edges = [seg["start"]] + state_times + [seg["end"]]
        hold = max(b - a for a, b in zip(edges, edges[1:]))
        cadence = len(state_times) / dur if dur > 0 else 0.0
        segs_out.append({"start": seg["start"], "end": seg["end"], "kind": "animation", "target_fps": F,
                         "unique_states": len(state_times), "states_per_s": round(cadence, 3),
                         "need_states_per_s": round(0.90 * F, 3), "longest_hold_s": round(hold, 4),
                         "max_hold_s": round(2.5 / F, 4), "evaluated": True,
                         "ok": cadence >= 0.90 * F and hold <= 2.5 / F + 1e-9,
                         "_state_times": state_times})
    return {"noise_sigma": round(sigma, 4), "tau": round(tau, 4), "segments": segs_out}


def _in_any(t: float, spans: List[Tuple[float, float]]) -> bool:
    return any(a <= t < b for a, b in spans)


def analyse_black_letterbox(frames: List[bytes], blocks: List[List[float]], times: List[float],
                            man: Dict[str, Any]) -> Dict[str, Any]:
    bx0, by0, bx1, by1 = man["bounds"]
    bands = man["bands"]
    x0, y0, x1, y1 = bx0 + bands["left"] * (bx1 - bx0), by0 + bands["top"] * (by1 - by0), \
        bx1 - bands["right"] * (bx1 - bx0), by1 - bands["bottom"] * (by1 - by0)
    active = _region_blocks([x0, y0, x1, y1])
    excl: set = set()
    for r in man["exclude"]:
        excl.update(_region_blocks(r))
    active = [b for b in active if b not in excl]
    if len(active) < 4:
        raise Unverified("active content region has < 4 analysable blocks")
    dark_spans = man["dark"]
    stats = []
    for i, bl in enumerate(blocks):
        mean, std = _std_mean([bl[b] for b in active])
        stats.append((mean, std))
    live = [i for i in range(len(blocks)) if not _in_any(times[i], dark_spans)]
    ref_std = _percentile(sorted(stats[i][1] for i in live), 0.5) if live else 0.0
    landmark_ok: Dict[str, float] = {}
    lm_vis: Dict[str, List[bool]] = {}
    for lm in man["landmarks"]:
        idx = _region_blocks(lm["region"])
        vis = []
        for i in range(len(blocks)):
            t = times[i]
            w = lm["window"]
            if _in_any(t, dark_spans) or (w and not (w[0] <= t < w[1])):
                vis.append(True)  # not evaluated for this frame
                continue
            _, s = _std_mean([blocks[i][b] for b in idx])
            vis.append(s >= lm["minStd"])
        lm_vis[lm["name"]] = vis
        evaluated = [vis[i] for i in range(len(blocks))
                     if not _in_any(times[i], dark_spans) and not (lm["window"] and not (lm["window"][0] <= times[i] < lm["window"][1]))]
        landmark_ok[lm["name"]] = (sum(evaluated) / len(evaluated)) if evaluated else 1.0
    black: List[int] = []
    for i in live:
        mean, std = stats[i]
        uniform_dark = mean < 12.0 and std < 1.0
        if not uniform_dark:
            continue
        if man["landmarks"]:
            missing = all(not lm_vis[lm["name"]][i] for lm in man["landmarks"])
        else:
            missing = ref_std >= 2.5 and std < 0.25 * ref_std
        if missing:
            black.append(i)
    uniform_all = bool(live) and sum(1 for i in live if stats[i][0] < 12.0 and stats[i][1] < 1.0) / len(live) >= 0.9
    # letterbox: judged by GEOMETRY against declared expectations, never by luminance alone.
    #  (a) a landmark covered by an over-declared black band and not visible  -> violation
    #  (b) explicitly declared expectedContentBounds: the union of non-black content over the live frames must
    #      reach the expected edges (a pad/letterbox leaves the edge rows/cols permanently black) -> violation
    #  (c) nothing declared but uniform black bands exist: dark UI vs letterbox is undecidable -> UNVERIFIED,
    #      never an average-luminance FAIL.
    sample = [i for i in live][::max(1, len(live) // 120)] or []
    tol = 0.015
    obs: Dict[str, List[float]] = {"top": [], "bottom": [], "left": [], "right": []}
    rows_any = [False] * AH
    cols_any = [False] * AW
    violating = 0
    over_frames = 0
    for i in sample:
        f = frames[i]

        def row_dark(r: bytes) -> bool:
            return max(r) <= 14 and (max(r) - min(r)) <= 3
        rows_dark = [row_dark(f[y * AW:(y + 1) * AW]) for y in range(AH)]
        cols_dark = [row_dark(f[x::AW]) for x in range(AW)]
        for y in range(AH):
            if max(f[y * AW:(y + 1) * AW]) > 14:
                rows_any[y] = True
        for x in range(AW):
            if max(f[x::AW]) > 14:
                cols_any[x] = True
        top = bot = left = right = 0
        while top < AH and rows_dark[top]:
            top += 1
        while bot < AH and rows_dark[AH - 1 - bot]:
            bot += 1
        while left < AW and cols_dark[left]:
            left += 1
        while right < AW and cols_dark[AW - 1 - right]:
            right += 1
        fr = {"top": top / AH, "bottom": bot / AH, "left": left / AW, "right": right / AW}
        for k, v in fr.items():
            obs[k].append(v)
        over = {k: fr[k] > bands[k] + tol for k in fr}
        if any(over.values()):
            over_frames += 1
        bad = False
        for lm in man["landmarks"]:
            if lm["window"] and not (lm["window"][0] <= times[i] < lm["window"][1]):
                continue
            x0_, y0_, x1_, y1_ = lm["region"]
            cx, cy = (x0_ + x1_) / 2, (y0_ + y1_) / 2
            hidden = not lm_vis[lm["name"]][i]
            if hidden and ((over["top"] and cy < fr["top"]) or (over["bottom"] and cy > 1 - fr["bottom"])
                           or (over["left"] and cx < fr["left"]) or (over["right"] and cx > 1 - fr["right"])):
                bad = True
        violating += 1 if bad else 0
    letterboxed: Dict[str, Any] = {"violating_frame_fraction": round(violating / len(sample), 3) if sample else 0.0,
                                   "over_declared_frame_fraction": round(over_frames / len(sample), 3) if sample else 0.0}
    bounds_ok: Optional[bool] = None
    if man["bounds_declared"] and sample:
        first_r = next((y for y in range(AH) if rows_any[y]), AH)
        last_r = next((y for y in range(AH - 1, -1, -1) if rows_any[y]), -1)
        first_c = next((x for x in range(AW) if cols_any[x]), AW)
        last_c = next((x for x in range(AW - 1, -1, -1) if cols_any[x]), -1)
        obs_b = [first_c / AW, first_r / AH, (last_c + 1) / AW, (last_r + 1) / AH]
        bx0_, by0_, bx1_, by1_ = man["bounds"]
        bounds_ok = (obs_b[0] <= bx0_ + tol and obs_b[1] <= by0_ + tol and obs_b[2] >= bx1_ - tol and obs_b[3] >= by1_ - tol)
        letterboxed["observed_content_bounds"] = [round(v, 3) for v in obs_b]
        letterboxed["expected_content_bounds"] = [round(v, 3) for v in man["bounds"]]
    letterboxed["bounds_ok"] = bounds_ok
    return {"active_blocks": len(active), "reference_active_std": round(ref_std, 3),
            "black_frames": black[:20], "black_frame_count": len(black), "uniform_dark_everywhere": uniform_all,
            "landmark_visible_fraction": {k: round(v, 3) for k, v in landmark_ok.items()},
            "letterbox_over_fraction": letterboxed,
            "observed_black_band_median": {k: round(sorted(v)[len(v) // 2], 3) if v else None for k, v in obs.items()}}


def _trace_correspondence(state_times: List[float], trace: List[float], F: float) -> Tuple[float, float]:
    tol = 1.5 / F
    if not state_times or not trace:
        return 0.0, 0.0
    ts = sorted(trace)

    def near(t: float, arr: List[float]) -> bool:
        import bisect
        j = bisect.bisect_left(arr, t)
        for k in (j - 1, j):
            if 0 <= k < len(arr) and abs(arr[k] - t) <= tol:
                return True
        return False

    st = sorted(state_times)
    visible_matched = sum(1 for t in st if near(t, ts)) / len(st)
    submitted_matched = sum(1 for t in ts if near(t, st)) / len(ts)
    return visible_matched, submitted_matched


def cmd_video(args: argparse.Namespace) -> int:
    rep = Report("video")
    path = args.video
    try:
        with open(path, "rb") as fh:
            magic = fh.read(16)
    except OSError as exc:
        raise Unverified("cannot read video %r: %s" % (path, exc))
    if not (magic[4:8] == b"ftyp" or magic[:4] == b"\x1aE\xdf\xa3"):
        raise Unverified("%r is not an MP4/MOV/WebM container (got %r)" % (path, magic[:12]))
    if not args.manifest:
        raise Unverified("missing evidence: --manifest with declared animation/static segments")
    p = probe_video(path)
    manifest = parse_video_manifest(_load_json(args.manifest, "manifest"), p["duration"], args.target_fps)
    times = frame_times(path)
    if len(times) < 2:
        raise Unverified("fewer than 2 decodable frames")
    for a, b in zip(times, times[1:]):
        if b <= a:
            raise Unverified("non-monotonic/duplicate presentation timestamps")
    frames = decode_gray(path)
    if len(frames) != len(times):
        raise Unverified("decoded %d frames but container lists %d presentation timestamps" % (len(frames), len(times)))
    rep.metrics["probe"] = p
    rep.ok("min_width", p["width"] >= args.min_width, p["width"], ">= %d" % args.min_width)
    if args.min_duration is not None or args.max_duration is not None:
        lo = args.min_duration if args.min_duration is not None else 0.0
        hi = args.max_duration if args.max_duration is not None else float("inf")
        rep.ok("duration", lo <= p["duration"] <= hi, round(p["duration"], 3), "%.1f..%s s" % (lo, hi))
    blocks = [to_blocks(f) for f in frames]
    cad = analyse_cadence(times, blocks, manifest, args.tau_min, args.tau_max, args.noise_k)
    anim = [s for s in cad["segments"] if s.get("evaluated")]
    dts = sorted(b - a for a, b in zip(times, times[1:]))
    rep.metrics["frames"] = len(frames)
    rep.metrics["pts_dt_median_p99_max"] = [round(dts[len(dts) // 2], 5), round(_percentile(dts, 0.99), 5),
                                             round(dts[-1], 5)]
    rep.metrics["noise"] = {"sigma": cad["noise_sigma"], "tau": cad["tau"]}
    if not anim:
        rep.unverified("animation_declared", None, "at least one declared kind='animation' segment")
    for s in anim:
        rep.ok("cadence[%.2f-%.2f]" % (s["start"], s["end"]), s["states_per_s"] >= s["need_states_per_s"],
               s["states_per_s"], ">= %.2f unique meaningful states/s (0.90 x %.0f fps)" % (s["need_states_per_s"], s["target_fps"]))
        rep.ok("hold[%.2f-%.2f]" % (s["start"], s["end"]), s["longest_hold_s"] <= s["max_hold_s"] + 1e-9,
               s["longest_hold_s"], "<= %.4f s (2.5/F)" % s["max_hold_s"])
    rep.metrics["segments"] = [{k: v for k, v in s.items() if not k.startswith("_")} for s in cad["segments"]]
    # app-side submission trace correspondence (defeats timestamp overlays / blended interpolation)
    if args.trace:
        tr = _load_json(args.trace, "trace")
        subs = tr.get("submissions") if isinstance(tr, dict) else None
        if not isinstance(subs, list) or not subs or not all(_is_num(v) for v in subs):
            raise Unverified("trace.submissions must be a non-empty list of seconds")
        off = tr.get("offset", 0.0)
        if not _is_num(off):
            raise Unverified("trace.offset must be a number")
        subs = [float(v) + float(off) for v in subs]
        for s in anim:
            sub_in = [t for t in subs if s["start"] <= t < s["end"]]
            vis, subm = _trace_correspondence(s["_state_times"], sub_in, s["target_fps"])
            sub_rate = len(sub_in) / (s["end"] - s["start"])
            rep.ok("trace_cadence[%.2f-%.2f]" % (s["start"], s["end"]), sub_rate >= 0.90 * s["target_fps"],
                   round(sub_rate, 3), ">= 0.90F app frame submissions/s")
            rep.ok("trace_matches_pixels[%.2f-%.2f]" % (s["start"], s["end"]), vis >= 0.9 and subm >= 0.9,
                   {"visible_states_with_submission": round(vis, 3), "submissions_with_visible_state": round(subm, 3)},
                   "both >= 0.90 within 1.5/F")
    # black frame / letterbox / landmarks (AMOLED-safe)
    bl = analyse_black_letterbox(frames, blocks, times, manifest)
    rep.metrics["screen_quality"] = bl
    if manifest["landmarks"]:
        rep.ok("black_frames", bl["black_frame_count"] == 0, bl["black_frames"],
               "no uniform-dark frame with all expected landmarks missing")
        for nm, v in bl["landmark_visible_fraction"].items():
            rep.ok("landmark[%s]" % nm, v >= 0.95, v, ">= 0.95 of frames show the expected content")
    else:
        if bl["uniform_dark_everywhere"]:
            rep.unverified("black_frames", "active region uniformly dark in >= 90% frames",
                           "declare landmarks so intended-dark content can be told from a missing render")
        else:
            rep.ok("black_frames", bl["black_frame_count"] == 0, bl["black_frames"],
                   "no collapse of expected content into a uniform black frame")
    lb = bl["letterbox_over_fraction"]
    rep.ok("letterbox_landmarks", lb["violating_frame_fraction"] < 0.2, lb["violating_frame_fraction"],
           "no declared landmark hidden under an over-declared black band in >= 20% of frames")
    if lb["bounds_ok"] is not None:
        rep.ok("letterbox_bounds", lb["bounds_ok"], {k: lb.get(k) for k in ("observed_content_bounds", "expected_content_bounds")},
               "observed active content reaches the declared expectedContentBounds")
    elif lb["over_declared_frame_fraction"] >= 0.5 and not manifest["landmarks"]:
        rep.unverified("letterbox_undecidable", lb["over_declared_frame_fraction"],
                       "declare expectedContentBounds or landmarks: uniform black margins alone cannot "
                       "separate an AMOLED dark UI from a letterbox")
    # screen-time requirements (generic)
    by_screen: Dict[str, float] = {}
    for s in manifest["segments"]:
        by_screen[s["screen"]] = by_screen.get(s["screen"], 0.0) + (s["end"] - s["start"])
    rep.metrics["screen_seconds"] = {k: round(v, 2) for k, v in by_screen.items()}
    for spec in args.require_screen or []:
        name, _, sec = spec.partition("=")
        try:
            need = float(sec)
        except ValueError:
            raise Unverified("--require-screen expects NAME=SECONDS, got %r" % spec)
        rep.ok("screen_seconds[%s]" % name, by_screen.get(name.lower(), 0.0) >= need,
               round(by_screen.get(name.lower(), 0.0), 2), ">= %s" % need)
    return rep.emit()


# -------------------------------------------------------------------------- snapshot

_SHA40 = re.compile(r"^[0-9a-f]{40}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


def parse_aware_iso(value: Any, what: str) -> _dt.datetime:
    if not isinstance(value, str) or not value:
        raise Unverified("%s must be an ISO-8601 string with a timezone offset" % what)
    txt = value.strip()
    if txt.endswith(("Z", "z")):
        txt = txt[:-1] + "+00:00"
    try:
        dt = _dt.datetime.fromisoformat(txt)
    except ValueError:
        raise Unverified("%s is not valid ISO-8601: %r" % (what, value))
    if dt.tzinfo is None or dt.tzinfo.utcoffset(dt) is None:
        raise Unverified("%s is timezone-naive (%r); a timezone offset is required" % (what, value))
    return dt


def _strict_int(v: Any) -> bool:
    return type(v) is int and v > 0


def _expected_record(rec: Any) -> Dict[str, Any]:
    if not isinstance(rec, dict):
        raise Unverified("expected build record must be a JSON object")
    sha = rec.get("gitSha")
    if not isinstance(sha, str) or not _SHA40.match(sha):
        raise Unverified("expected.gitSha must be the full 40-char lowercase hex object id")
    for k in ("appId", "variant"):
        if not isinstance(rec.get(k), str) or not rec[k]:
            raise Unverified("expected.%s must be a non-empty string" % k)
    if not _strict_int(rec.get("versionCode")):
        raise Unverified("expected.versionCode must be a strict positive integer")
    for k in ("artifactSha256", "bundleSha256"):
        d = rec.get(k)
        if not isinstance(d, str) or not _SHA256.match(d):
            raise Unverified("expected.%s must be a 64-char lowercase hex digest" % k)
    if not isinstance(rec.get("buildSessionId"), str) or not rec["buildSessionId"]:
        raise Unverified("expected.buildSessionId must be a non-empty string")
    return rec


def cmd_snapshot(args: argparse.Namespace) -> int:
    rep = Report("snapshot")
    if not args.expected:
        raise Unverified("missing evidence: --expected independent build record")
    if os.path.abspath(args.snapshot) == os.path.abspath(args.expected):
        raise Unverified("expected build record must be a different file from the snapshot")
    try:
        if _sha256_file(args.snapshot) == _sha256_file(args.expected):
            raise Unverified("expected record is byte-identical to the snapshot (not independent)")
    except OSError as exc:
        raise Unverified("cannot read evidence: %s" % exc)
    snap = _load_json(args.snapshot, "snapshot")
    exp = _expected_record(_load_json(args.expected, "expected build record"))
    if not isinstance(snap, dict):
        raise Unverified("snapshot must be a JSON object")
    now = parse_aware_iso(args.now, "--now") if args.now else _dt.datetime.now(_dt.timezone.utc)
    captured = parse_aware_iso(snap.get("capturedAt"), "snapshot.capturedAt")
    age = (now - captured).total_seconds()
    rep.metrics["age_s"] = round(age, 3)
    rep.ok("fresh", -args.max_skew <= age <= args.max_age, round(age, 3),
           "-%.0f..%.0f s old" % (args.max_skew, args.max_age))
    # git object id: exact equality; prefixes are a violation, absence is missing evidence
    sha = snap.get("buildRevision", snap.get("gitSha"))
    if sha is None:
        raise Unverified("snapshot has no buildRevision/gitSha")
    if not isinstance(sha, str):
        raise Unverified("snapshot.buildRevision must be a string")
    rep.ok("git_sha_exact", sha == exp["gitSha"], sha, "== %s (full 40-char, no prefix matching)" % exp["gitSha"])
    app = snap.get("appId", snap.get("package"))
    if app is None:
        raise Unverified("snapshot has no appId/package")
    rep.ok("app_id", app == exp["appId"], app, "== %s" % exp["appId"])
    if "variant" not in snap:
        raise Unverified("snapshot has no variant")
    rep.ok("variant", snap["variant"] == exp["variant"], snap["variant"], "== %s" % exp["variant"])
    vc = snap.get("versionCode")
    if vc is None:
        raise Unverified("snapshot has no versionCode")
    if not _strict_int(vc):
        raise Unverified("snapshot.versionCode must be a strict integer (got %s %r)" % (type(vc).__name__, vc))
    rep.ok("version_code", vc == exp["versionCode"], vc, "== %d" % exp["versionCode"])
    art = snap.get("artifactSha256")
    if art is None:
        raise Unverified("snapshot has no artifactSha256")
    if not isinstance(art, str):
        raise Unverified("snapshot.artifactSha256 must be a string")
    rep.ok("artifact_sha256", art == exp["artifactSha256"], art, "== expected installed-artifact digest")
    if args.artifact:
        try:
            actual = _sha256_file(args.artifact)
        except OSError as exc:
            raise Unverified("cannot read artifact %r: %s" % (args.artifact, exc))
        rep.ok("artifact_file_digest", actual == exp["artifactSha256"], actual, "file digest == expected")
    # loaded bundle identity + build session association (both required, both independent)
    bun = snap.get("bundleSha256")
    if bun is None:
        raise Unverified("snapshot has no bundleSha256 (confirmed loaded application bundle identity)")
    if not isinstance(bun, str):
        raise Unverified("snapshot.bundleSha256 must be a string")
    rep.ok("bundle_sha256", bun == exp["bundleSha256"], bun, "== expected loaded-bundle digest")
    sess = snap.get("buildSessionId")
    if sess is None:
        raise Unverified("snapshot has no buildSessionId (evidence cannot be tied to the build)")
    rep.ok("build_session", sess == exp["buildSessionId"], sess, "== %s" % exp["buildSessionId"])
    # monotonic ordering of the evidence chain: builtAt <= installedAt <= launchedAt <= capturedAt
    chain: List[Tuple[str, _dt.datetime]] = []
    if "builtAt" in exp:
        chain.append(("expected.builtAt", parse_aware_iso(exp["builtAt"], "expected.builtAt")))
    for key in ("installedAt", "launchedAt"):
        if key in snap:
            chain.append(("snapshot." + key, parse_aware_iso(snap[key], "snapshot." + key)))
    chain.append(("snapshot.capturedAt", captured))
    bad = [(a[0], b[0]) for a, b in zip(chain, chain[1:]) if b[1] < a[1]]
    rep.ok("monotonic_order", not bad, bad or [n for n, _ in chain],
           " <= ".join(n for n, _ in chain))
    return rep.emit()


# ------------------------------------------------------------------------------ main


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> None:  # argparse would exit 2 == FAIL; usage is UNVERIFIED
        raise Unverified("usage: %s" % message)


def build_parser() -> argparse.ArgumentParser:
    ap = _Parser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True, parser_class=_Parser)

    p = sub.add_parser("passthrough", help="G-1/G-2 controlled complementary-wallpaper transmission")
    p.add_argument("--evidence", help="JSON {challenges:[{ref_plus,ref_minus,cand_plus,cand_minus,"
                                      "ref_plus_after?,ref_minus_after?}], mask?, configuredAlpha?, deterministicReplay?}")
    for k in ("ref_plus", "ref_minus", "cand_plus", "cand_minus", "ref_plus_after", "ref_minus_after"):
        p.add_argument("--" + k.replace("_", "-"), dest=k)
    p.add_argument("--mask", help="body mask image (white = glass body; black = opaque foreground)")
    p.add_argument("--tile", type=int)
    p.add_argument("--hp-radius", type=int, dest="hp_radius")
    p.add_argument("--min-transmission", type=float, dest="min_transmission")
    p.add_argument("--transmission-eps", type=float, dest="transmission_eps")
    p.add_argument("--min-r2", type=float, dest="min_r2")
    p.add_argument("--max-residual", type=float, dest="max_residual")
    p.add_argument("--min-body-coverage", type=float, dest="min_body_coverage")
    p.add_argument("--min-ref-coverage", type=float, dest="min_ref_coverage")
    p.add_argument("--min-ref-rms", type=float, dest="min_ref_rms")
    p.add_argument("--tile-floor", type=float, dest="tile_floor")
    p.add_argument("--min-tile-fraction", type=float, dest="min_tile_fraction")
    p.add_argument("--max-channel-spread", type=float, dest="max_channel_spread")
    p.add_argument("--configured-alpha", type=float, dest="configured_alpha")
    p.add_argument("--alpha-tol", type=float, dest="alpha_tol")
    p.add_argument("--fg-tol", type=float, dest="fg_tol")
    p.add_argument("--max-shift", type=int, dest="max_shift")
    p.add_argument("--drift-tol", type=float, dest="drift_tol")
    p.add_argument("--complement-tol", type=float, dest="complement_tol")
    p.add_argument("--deterministic-replay", action="store_true",
                   help="wallpaper frames are a deterministic replay: no interleaved bare capture required")
    p.set_defaults(fn=cmd_passthrough)

    v = sub.add_parser("video", help="G-3/G-5..9 cadence, black-frame, letterbox over declared segments")
    v.add_argument("video")
    v.add_argument("--manifest", help="JSON {segments:[{start,end,kind,fps?,region?,screen?}], excludeRegions?, "
                                      "expectedContentBounds?, expectedBlackBands?, intendedDark?, landmarks?}")
    v.add_argument("--trace", help="JSON {submissions:[seconds...], offset?} app-side frame submission trace")
    v.add_argument("--target-fps", type=float, default=30.0)
    v.add_argument("--min-width", type=int, default=360)
    v.add_argument("--min-duration", type=float)
    v.add_argument("--max-duration", type=float)
    v.add_argument("--tau-min", type=float, default=0.3)
    v.add_argument("--tau-max", type=float, default=3.0)
    v.add_argument("--noise-k", type=float, default=5.0)
    v.add_argument("--require-screen", action="append", metavar="NAME=SECONDS")
    v.set_defaults(fn=cmd_video)

    s = sub.add_parser("snapshot", help="G-4 exact build identity vs an independent expected record")
    s.add_argument("snapshot")
    s.add_argument("--expected", help="independent build record JSON {gitSha,appId,variant,versionCode,artifactSha256,bundleSha256,buildSessionId,builtAt?}")
    s.add_argument("--artifact", help="optional installed artifact file to digest")
    s.add_argument("--max-age", type=float, default=120.0)
    s.add_argument("--max-skew", type=float, default=5.0)
    s.add_argument("--now", help="override 'now' (timezone-aware ISO-8601; tests)")
    s.set_defaults(fn=cmd_snapshot)
    return ap


def main(argv: Optional[List[str]] = None) -> int:
    gate = "unknown"
    try:
        args = build_parser().parse_args(argv)
        gate = args.cmd
        return args.fn(args)
    except Unverified as exc:
        return _emit_unverified(gate, exc.reason)
    except SystemExit:
        raise
    except KeyboardInterrupt:
        raise
    except BaseException as exc:  # analyzer bug / OOM / anything else: never a PASS, never a regression
        return _emit_unverified(gate, "%s: %s" % (type(exc).__name__, exc), kind="analyzer_error")


if __name__ == "__main__":
    sys.exit(main())
