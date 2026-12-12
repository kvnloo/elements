#!/usr/bin/env python3
"""Adversarial unittest suite for glass_visual_verify.py (G-1..G-9).

Stdlib + ffmpeg only. Every case drives the real CLI (subprocess) so the exit-code contract
(0 PASS / 2 FAIL / 3 UNVERIFIED, never 1) is what is actually asserted.

    python3 -m unittest test_glass_visual_verify -v
    GVV_MATRIX_OUT=/path/matrix.json python3 -m unittest test_glass_visual_verify   # dump attack matrix
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
MOD_PATH = os.path.join(HERE, "glass_visual_verify.py")
_spec = importlib.util.spec_from_file_location("glass_visual_verify", MOD_PATH)
gvv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gvv)
LIN, to8 = gvv.SRGB_TO_LINEAR, gvv.to_srgb8
PASS, FAIL, UNV = 0, 2, 3
HAVE_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None
MATRIX = []
TMP = None
W, H = 96, 192


def _vnoise(w, h, cell, rng):
    gw, gh = w // cell + 2, h // cell + 2
    g = [[rng.uniform(-1, 1) for _ in range(gw)] for _ in range(gh)]
    out = []
    for y in range(h):
        fy = y / cell; y0 = int(fy); ty = fy - y0
        for x in range(w):
            fx = x / cell; x0 = int(fx); tx = fx - x0
            a = g[y0][x0] * (1 - tx) + g[y0][x0 + 1] * tx
            b = g[y0 + 1][x0] * (1 - tx) + g[y0 + 1][x0 + 1] * tx
            out.append(a * (1 - ty) + b * ty)
    return out

def texture(seed, w=W, h=H):
    rng = random.Random(seed)
    layers = [(4, 0.5), (7, 0.35), (13, 0.15)]
    n = [0.0] * (w * h)
    for cell, wt in layers:
        v = _vnoise(w, h, cell, rng)
        n = [a + wt * b for a, b in zip(n, v)]
    m = max(abs(x) for x in n)
    return [x / m for x in n]

def wallpaper_pair(seed=1, mu=(0.25, 0.35, 0.5), delta=(0.20, 0.22, 0.18), w=W, h=H):
    base = texture(seed, w, h)
    chans = [texture(seed * 10 + c + 1, w, h) for c in range(3)]
    P = [[0.8 * b + 0.2 * q for b, q in zip(base, chans[c])] for c in range(3)]
    plus = [[min(1.0, max(0.0, mu[c] + delta[c] * p)) for p in P[c]] for c in range(3)]
    minus = [[min(1.0, max(0.0, mu[c] - delta[c] * p)) for p in P[c]] for c in range(3)]
    return plus, minus

def make_mask(w=W, h=H):
    m = bytearray(b"\xff" * (w * h * 3))
    def blk(x0, y0, x1, y1):
        for y in range(y0, y1):
            for x in range(x0, x1):
                o = (y * w + x) * 3; m[o:o + 3] = b"\x00\x00\x00"
    blk(0, 0, w, h // 10)
    blk(10, 60, 60, 64); blk(10, 100, 70, 104); blk(10, 140, 50, 144)
    return bytes(m)

def is_fg(x, y, w=W, h=H):
    return y < h // 10 or (10 <= x < 60 and 60 <= y < 64) or (10 <= x < 70 and 100 <= y < 104) or (10 <= x < 50 and 140 <= y < 144)

def render(wp, T, G=(0.07, 0.10, 0.13), ui=(0.12, 0.15, 0.18), seed=1, gain=1.0, tint_shift=(0, 0, 0),
           blur=0, layers=None, ch_T=None, strip=None, shift=(0, 0), fg_variant=0, glass_tex=None, w=W, h=H):
    """wp: 3 lists linear [0,1]. Returns RGB bytes. C = T*W + (1-T)*G in linear light."""
    rng = random.Random(seed)
    src = wp
    if blur:
        src = [gvv.box_blur(c, w, h, blur) for c in wp]
    dx, dy = shift
    out = bytearray(w * h * 3)
    for y in range(h):
        for x in range(w):
            p = y * w + x
            o = p * 3
            fg = is_fg(x, y, w, h)
            if not fg and (x // 8 + y // 8) % 11 == 0 and fg_variant == 2:
                fg = True
            for c in range(3):
                if fg:
                    v = ui[c] * (1.0 if fg_variant != 1 else 1.4)
                    if fg_variant == 3 and ((x // 6 + y // 6) % 2):
                        v = ui[c] * 2.2  # different foreground content (new screen state)
                else:
                    sx = min(w - 1, max(0, x - dx)); sy = min(h - 1, max(0, y - dy))
                    wv = src[c][sy * w + sx]
                    t = T if ch_T is None else ch_T[c]
                    if strip is not None and not (strip[0] <= y < strip[1]):
                        t = 0.0
                    if layers:
                        t1, g1, t2, g2 = layers
                        l1 = t1 * wv + (1 - t1) * g1[c]
                        v = t2 * l1 + (1 - t2) * g2[c]
                    else:
                        gv = G[c] + (glass_tex[p] if glass_tex else 0.0) + tint_shift[c]
                        v = t * wv + (1 - t) * gv
                v *= gain
                s = to8(v) + rng.choice((-1, 0, 0, 1))
                out[o + c] = min(255, max(0, s))
    return bytes(out)

def write_challenge(d, name, ref_p, ref_m, cand_p, cand_m, after_p=None, after_m=None, w=W, h=H):
    paths = {}
    for k, v in (("ref_plus", ref_p), ("ref_minus", ref_m), ("cand_plus", cand_p), ("cand_minus", cand_m),
                 ("ref_plus_after", after_p), ("ref_minus_after", after_m)):
        if v is None: continue
        pth = os.path.join(d, "%s_%s.ppm" % (name, k)); gvv.write_ppm(pth, w, h, v); paths[k] = pth
    return paths

def bare_wallpaper(wp, seed, w=W, h=H):
    rng = random.Random(seed); out = bytearray(w * h * 3)
    for p in range(w * h):
        for c in range(3):
            out[p * 3 + c] = min(255, max(0, to8(wp[c][p]) + rng.choice((-1, 0, 0, 1))))
    return bytes(out)


# ------------------------------------------------------------------------------------ harness


def cli(argv):
    p = subprocess.run([sys.executable, MOD_PATH] + [str(a) for a in argv], capture_output=True, text=True)
    try:
        out = json.loads(p.stdout)
    except ValueError:
        out = {"verdict": "NO-JSON", "stderr_tail": p.stderr.strip()[-400:], "checks": [], "metrics": {}}
    return p.returncode, out


def failing(out):
    return [c["name"] for c in out.get("checks", []) if c["status"] != "pass"]


def setUpModule():
    global TMP
    TMP = tempfile.mkdtemp(prefix="gvv_")


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)
    dest = os.environ.get("GVV_MATRIX_OUT")
    if dest:
        with open(dest, "w") as fh:
            json.dump(MATRIX, fh, indent=1)


class Base(unittest.TestCase):
    def rec(self, group, case, accept, rc, out):
        MATRIX.append({"group": group, "case": case, "accept": sorted(accept), "exit": rc,
                       "verdict": out.get("verdict"), "non_pass_checks": failing(out) or None,
                       "ok": rc in accept})

    def expect(self, group, case, accept, rc, out):
        self.rec(group, case, accept, rc, out)
        self.assertIn(rc, accept, "%s: exit %s verdict %s checks %s stderr %s" % (
            case, rc, out.get("verdict"), failing(out), out.get("stderr_tail")))
        self.assertNotEqual(rc, 1, "exit 1 (crash) must never be returned")


# --------------------------------------------------------------------------- passthrough


class PassthroughHarness(Base):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(dir=TMP)
        cls.mask = os.path.join(cls.dir, "mask.ppm")
        gvv.write_ppm(cls.mask, W, H, make_mask())

    def pt(self, name, T=0.85, seed=1, mu=(0.25, 0.35, 0.5), delta=(0.20, 0.22, 0.18), kw=None, kw_plus=None,
           kw_minus=None, after="clean", use_mask=True, swap_refs=False, same_cand=False, extra=None,
           second=None, replay=False, ref_override=None, evidence_extra=None):
        d = os.path.join(self.dir, name)
        os.makedirs(d, exist_ok=True)
        challenges = []
        for idx, sd in enumerate([seed] + ([second] if second else [])):
            wp, wm = wallpaper_pair(sd, mu=mu, delta=delta)
            kp = dict(kw or {}); kp.update(kw_plus or {})
            km = dict(kw or {}); km.update(kw_minus or {})
            cp = render(wp, T, seed=3 + idx, **kp)
            cm = cp if same_cand else render(wm, T, seed=4 + idx, **km)
            rp, rm = bare_wallpaper(wp, 1 + idx), bare_wallpaper(wm, 2 + idx)
            if ref_override:
                rp, rm = ref_override(wp, wm)
            ap = am = None
            if after == "clean":
                ap, am = bare_wallpaper(wp, 5 + idx), bare_wallpaper(wm, 6 + idx)
            elif after == "drifted":
                dp, dm = wallpaper_pair(77, mu=(0.45, 0.30, 0.2), delta=delta)
                ap, am = bare_wallpaper(dp, 5), bare_wallpaper(dm, 6)
            if swap_refs:
                rp, rm = rm, rp
            c = write_challenge(d, "c%d" % idx, rp, rm, cp, cm, ap, am)
            challenges.append(c)
        ev = {"challenges": challenges}
        if use_mask:
            ev["mask"] = self.mask
        if replay:
            ev["deterministicReplay"] = True
        ev.update(evidence_extra or {})
        evp = os.path.join(d, "evidence.json")
        with open(evp, "w") as fh:
            json.dump(ev, fh)
        return cli(["passthrough", "--evidence", evp] + (extra or []))


class PositiveControls(PassthroughHarness):
    G = "passthrough/positive"

    def test_known_clear_alpha(self):
        rc, out = self.pt("clear", T=0.85)
        self.expect(self.G, "known clear alpha T=0.85", {PASS}, rc, out)
        self.assertAlmostEqual(out["metrics"]["T_hat"], 0.85, delta=0.08)
        self.assertGreaterEqual(out["metrics"]["R2_heldout"], 0.90)

    def test_known_layered_alpha(self):
        kw = {"layers": (0.90, (0.10, 0.12, 0.15), 0.92, (0.05, 0.06, 0.08))}  # T = 0.828
        rc, out = self.pt("layered", T=0.0, kw=kw)
        self.expect(self.G, "known layered alpha 0.90*0.92", {PASS}, rc, out)
        self.assertAlmostEqual(out["metrics"]["T_hat"], 0.828, delta=0.08)

    def test_known_blur_transfer(self):
        rc, out = self.pt("blur", T=0.90, kw={"blur": 1})
        self.expect(self.G, "known blur transfer (r=1 backdrop blur, T=0.90)", {PASS}, rc, out)

    def test_dark_background_real_texture(self):
        rc, out = self.pt("darkbg", T=0.90, mu=(0.05, 0.06, 0.07), delta=(0.03, 0.035, 0.03),
                          kw={"G": (0.004, 0.005, 0.006)})
        self.expect(self.G, "dark background with real transmitted texture", {PASS}, rc, out)
        self.assertGreater(out["metrics"]["reference_texture_coverage"], 0.9)

    def test_very_dark_wallpaper_never_false_fails_transmissive_ui(self):
        # 8-bit quantisation noise dominates a near-black wallpaper texture: honest answer is PASS or UNVERIFIED
        rc, out = self.pt("verydark", T=0.90, mu=(0.030, 0.035, 0.045), delta=(0.022, 0.024, 0.02),
                          kw={"G": (0.004, 0.005, 0.006)})
        self.expect(self.G, "near-black wallpaper, genuinely clear glass (never FAIL)", {PASS, UNV}, rc, out)
        self.assertNotEqual(rc, FAIL)

    def test_second_challenge_is_independent_heldout(self):
        rc, out = self.pt("two", T=0.85, second=2)
        self.expect(self.G, "two independent wallpaper challenges (fit on #0, held out #1)", {PASS}, rc, out)
        self.assertIn("heldout_tiles", out["metrics"])

    def test_deterministic_replay_waives_interleaved_bare(self):
        rc, out = self.pt("replay", T=0.85, after=None, replay=True)
        self.expect(self.G, "deterministic replay without bare->app->bare", {PASS}, rc, out)

    def test_configured_alpha_match(self):
        rc, out = self.pt("alpha_ok", T=0.85, evidence_extra={"configuredAlpha": 0.85})
        self.expect(self.G, "measured T matches configured alpha", {PASS}, rc, out)


class NegativeControls(PassthroughHarness):
    G = "passthrough/negative"

    # --- the 7 required negative controls -------------------------------------------------
    def test_neg1_opaque_palette_following_ui(self):
        mu = (0.25, 0.35, 0.5)
        g0 = (0.07, 0.10, 0.13)
        tint = tuple(0.35 * mu[c] + 0.65 * g0[c] for c in range(3))  # glass tint derived from wallpaper mean
        rc, out = self.pt("neg1", T=0.02, kw={"G": tint})
        self.expect(self.G, "N1 opaque palette-following UI (T=0.02, tint=f(wallpaper))", {FAIL}, rc, out)

    def test_neg1b_palette_follows_per_wallpaper_even_non_equal_mean(self):
        # tint follows each wallpaper *pixel* colour (worst case): still opaque, still no per-tile texture transfer
        rc, out = self.pt("neg1b", T=0.02, kw_plus={"tint_shift": (0.03, 0.03, 0.03)},
                          kw_minus={"tint_shift": (-0.03, -0.03, -0.03)})
        self.expect(self.G, "N1b opaque, global tint differs per wallpaper", {FAIL}, rc, out)

    def test_neg2_opaque_foreground_drift(self):
        rc, out = self.pt("neg2", T=0.02, kw_minus={"fg_variant": 1})
        self.expect(self.G, "N2 opaque + foreground drift between captures", {UNV}, rc, out)
        self.assertIn("foreground_state_consistent", failing(out))

    def test_neg3_opaque_exposure_shift_with_mask(self):
        gt = texture(31)
        gt = [0.04 * v for v in gt]
        rc, out = self.pt("neg3m", T=0.0, kw={"glass_tex": gt}, kw_plus={"gain": 1.3})
        self.expect(self.G, "N3 opaque textured glass + exposure shift (masked)", {FAIL, UNV}, rc, out)

    def test_neg3_opaque_exposure_shift_without_mask(self):
        gt = [0.04 * v for v in texture(31)]
        rc, out = self.pt("neg3n", T=0.0, kw={"glass_tex": gt}, kw_plus={"gain": 1.3}, use_mask=False)
        self.expect(self.G, "N3b opaque textured glass + exposure shift (no mask)", {FAIL}, rc, out)

    def test_neg4_misregistered_captures(self):
        rc, out = self.pt("neg4", T=0.85, kw={"shift": (3, 2)})
        self.expect(self.G, "N4 misregistered captures (3,2) px", {UNV}, rc, out)
        self.assertIn("registration", failing(out))

    def test_neg5_changed_app_state(self):
        rc, out = self.pt("neg5", T=0.85, kw_minus={"fg_variant": 3})
        self.expect(self.G, "N5 changed app state between captures (foreground content differs)", {UNV}, rc, out)
        self.assertIn("foreground_state_consistent", failing(out))

    def test_neg5b_new_opaque_panel_in_glass_body(self):
        rc, out = self.pt("neg5b", T=0.85, kw_minus={"fg_variant": 2})
        self.expect(self.G, "N5b changed state: new opaque panels inside the measured glass body", {FAIL, UNV}, rc, out)
        self.assertNotEqual(rc, PASS)

    def test_neg6_repeated_static_frame_identical(self):
        rc, out = self.pt("neg6a", T=0.85, same_cand=True)
        self.expect(self.G, "N6 repeated static frame (byte-identical cand+/cand-)", {UNV}, rc, out)
        self.assertIn("repeated_static_frame", failing(out))

    def test_neg6_static_app_ignoring_wallpaper(self):
        wp, _ = wallpaper_pair(1)
        d = os.path.join(self.dir, "neg6b"); os.makedirs(d, exist_ok=True)
        wpp, wmm = wallpaper_pair(1)
        cp = render(wpp, 0.0, seed=3); cm = render(wpp, 0.0, seed=4)  # static: never reacts to the swap
        ch = write_challenge(d, "c0", bare_wallpaper(wpp, 1), bare_wallpaper(wmm, 2), cp, cm,
                             bare_wallpaper(wpp, 5), bare_wallpaper(wmm, 6))
        ev = {"challenges": [ch], "mask": self.mask}
        evp = os.path.join(d, "e.json"); json.dump(ev, open(evp, "w"))
        rc, out = cli(["passthrough", "--evidence", evp])
        self.expect(self.G, "N6b repeated static frame with sensor noise", {FAIL}, rc, out)

    def test_blur_cannot_rescue_opaque_ui(self):
        rc, out = self.pt("blur_opaque", T=0.02, kw={"blur": 1})
        self.expect(self.G, "opaque UI with blur-model selection still FAILs", {FAIL}, rc, out)

    def test_neg7_dark_opaque_ui(self):
        rc, out = self.pt("neg7", T=0.0, kw={"G": (0.003, 0.003, 0.004)})
        self.expect(self.G, "N7 dark opaque UI over bright textured wallpaper", {FAIL}, rc, out)

    def test_neg7b_dark_opaque_on_dark_wallpaper_is_unmeasurable(self):
        rc, out = self.pt("neg7b", T=0.0, mu=(0.010, 0.011, 0.012), delta=(0.003, 0.003, 0.003),
                          kw={"G": (0.003, 0.003, 0.004)})
        self.expect(self.G, "N7b dark opaque UI over untextured dark wallpaper", {UNV}, rc, out)
        self.assertTrue(all(n.startswith("reference") for n in failing(out)), failing(out))

    # --- audit-26 gate_adversarial.py passthrough attacks (ported) -----------------------------
    def test_audit_pt_opaque_palette_follows_wallpaper(self):
        self.test_neg1_opaque_palette_following_ui()

    def test_audit_pt_drift_inflates_T(self):
        rc, out = self.pt("drift_up", T=0.10, after="drifted")
        self.expect(self.G, "audit pt_drift_inflates_T (true T=0.10)", {FAIL, UNV}, rc, out)
        self.assertNotEqual(rc, PASS)

    def test_audit_pt_drift_deflates_T(self):
        rc, out = self.pt("drift_down", T=0.45, after="drifted", mu=(0.25, 0.35, 0.5))
        self.expect(self.G, "audit pt_drift_deflates_T (true T=0.45, drifted ref)", {FAIL, UNV}, rc, out)
        self.assertIn("wallpaper_drift", failing(out))

    def test_audit_pt_ui_brightened_between_captures(self):
        rc, out = self.pt("ui_bright", T=0.0, kw_minus={"fg_variant": 1, "tint_shift": (0.2, 0.17, 0.05)})
        self.expect(self.G, "audit pt_ui_brightened_between_captures (opaque T=0)", {FAIL, UNV}, rc, out)

    def test_audit_pt_body_only_brightening_fails(self):
        rc, out = self.pt("ui_bright_body", T=0.0, kw_minus={"tint_shift": (0.2, 0.17, 0.05)})
        self.expect(self.G, "audit pt_ui_brightened (body DC shift only)", {FAIL}, rc, out)

    def test_audit_pt_refs_swapped(self):
        rc, out = self.pt("swapped", T=0.45, swap_refs=True)
        self.expect(self.G, "audit pt_refs_swapped (guarded by drift check)", {UNV}, rc, out)
        rc, out = self.pt("swapped_replay", T=0.45, swap_refs=True, after=None, replay=True)
        self.expect(self.G, "audit pt_refs_swapped (replay: negative T => polarity)", {UNV}, rc, out)
        self.assertIn("polarity", failing(out))

    # --- additional hardening ---------------------------------------------------------------
    def test_one_clear_strip_cannot_certify_screen(self):
        rc, out = self.pt("strip", T=0.9, kw={"strip": (66, 98)})
        self.expect(self.G, "one clear strip, rest opaque", {FAIL, UNV}, rc, out)
        self.assertNotEqual(rc, PASS)

    def test_cross_channel_disagreement(self):
        rc, out = self.pt("chan", T=0.0, kw={"ch_T": (0.9, 0.9, 0.3)})
        self.expect(self.G, "R/G agree but B channel opaque", {FAIL}, rc, out)
        self.assertIn("cross_channel_agreement", failing(out))

    def test_physical_upper_bound_gain(self):
        rc, out = self.pt("gain", T=1.0, kw={"gain": 1.35}, use_mask=False)
        self.expect(self.G, "impossible gain T>1 (exposure change)", {UNV}, rc, out)
        self.assertIn("physical_upper_bound", failing(out))

    def test_missing_interleaved_drift_guard(self):
        rc, out = self.pt("noguard", T=0.85, after=None)
        self.expect(self.G, "no bare->app->bare drift guard", {UNV}, rc, out)
        self.assertIn("drift_guard", failing(out))

    def test_reference_without_texture(self):
        rc, out = self.pt("flatref", T=0.85, delta=(0.0003, 0.0003, 0.0003))
        self.expect(self.G, "reference wallpaper lacks texture", {UNV}, rc, out)

    def test_reference_pair_not_complementary(self):
        def refs(wp, wm):
            return bare_wallpaper(wp, 1), bare_wallpaper([[min(1.0, v * 1.8) for v in c] for c in wm], 2)
        rc, out = self.pt("noncomp", T=0.85, ref_override=refs)
        self.expect(self.G, "reference pair is not equal-mean complementary", {UNV}, rc, out)

    def test_configured_alpha_mismatch_fails(self):
        rc, out = self.pt("alpha_bad", T=0.85, evidence_extra={"configuredAlpha": 0.5})
        self.expect(self.G, "configured alpha disagrees with measured T", {FAIL}, rc, out)

    def test_below_floor_translucent_fails(self):
        rc, out = self.pt("lowT", T=0.45)
        self.expect(self.G, "true T=0.45 below 0.75 floor", {FAIL}, rc, out)


class PassthroughInputHandling(PassthroughHarness):
    G = "passthrough/input"

    def test_missing_evidence_args(self):
        rc, out = cli(["passthrough"])
        self.expect(self.G, "no evidence supplied", {UNV}, rc, out)

    def test_missing_file(self):
        ev = {"challenges": [{k: "/nonexistent/%s.ppm" % k for k in ("ref_plus", "ref_minus", "cand_plus", "cand_minus")}]}
        p = os.path.join(self.dir, "missing.json"); json.dump(ev, open(p, "w"))
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "evidence images missing", {UNV}, rc, out)

    def test_corrupt_image(self):
        bad = os.path.join(self.dir, "bad.ppm")
        open(bad, "wb").write(b"P6\n96 192\n255\nshort")
        ev = {"challenges": [{k: bad for k in ("ref_plus", "ref_minus", "cand_plus", "cand_minus")}]}
        p = os.path.join(self.dir, "corrupt.json"); json.dump(ev, open(p, "w"))
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "corrupt/truncated image", {UNV}, rc, out)

    def test_evidence_not_object(self):
        p = os.path.join(self.dir, "list.json"); json.dump([1, 2], open(p, "w"))
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "evidence is a JSON list", {UNV}, rc, out)

    def test_evidence_invalid_json(self):
        p = os.path.join(self.dir, "inv.json"); open(p, "w").write("{nope")
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "evidence is invalid JSON", {UNV}, rc, out)

    def test_mask_size_mismatch(self):
        small = os.path.join(self.dir, "small_mask.ppm"); gvv.write_ppm(small, 10, 10, b"\xff" * 300)
        wp, wm = wallpaper_pair(1)
        d = os.path.join(self.dir, "msm"); os.makedirs(d, exist_ok=True)
        ch = write_challenge(d, "c", bare_wallpaper(wp, 1), bare_wallpaper(wm, 2), render(wp, .85, seed=3),
                             render(wm, .85, seed=4), bare_wallpaper(wp, 5), bare_wallpaper(wm, 6))
        ev = {"challenges": [ch], "mask": small}
        p = os.path.join(d, "e.json"); json.dump(ev, open(p, "w"))
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "mask dimensions differ from captures", {UNV}, rc, out)

    def test_bad_configured_alpha(self):
        rc, out = self.pt("alpha_str", T=0.85, evidence_extra={"configuredAlpha": "0.85"})
        self.expect(self.G, "configuredAlpha is a string", {UNV}, rc, out)

    def test_mismatched_capture_sizes(self):
        wp, wm = wallpaper_pair(1)
        d = os.path.join(self.dir, "sz"); os.makedirs(d, exist_ok=True)
        ch = write_challenge(d, "c", bare_wallpaper(wp, 1), bare_wallpaper(wm, 2), render(wp, .85, seed=3),
                             render(wm, .85, seed=4))
        gvv.write_ppm(ch["cand_minus"], 10, 10, b"\x80" * 300)
        p = os.path.join(d, "e.json"); json.dump({"challenges": [ch]}, open(p, "w"))
        rc, out = cli(["passthrough", "--evidence", p])
        self.expect(self.G, "capture sizes differ", {UNV}, rc, out)


# ----------------------------------------------------------------------------- video

VS = "size=360x640"


def ff(out, *args):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *args, "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", out], check=True)


def lavfi(src):
    return ["-f", "lavfi", "-i", src]


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg/ffprobe required")
class VideoGates(Base):
    G = "video"
    ANIM60 = [{"start": 0, "end": 6, "kind": "animation", "fps": 60}]
    LM_TITLE = [{"name": "title", "region": [0.1, 0.08, 0.9, 0.14], "minStd": 10}]

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(dir=TMP)
        d = cls.dir
        cls.v = {}

        def mk(name, *args):
            p = os.path.join(d, name + ".mp4"); ff(p, *args); cls.v[name] = p
        mk("static_noise60", *lavfi("color=c=0x6fb3e8:%s:rate=60:duration=6" % VS), "-vf", "noise=alls=12:allf=t", "-r", "60")
        mk("static60", *lavfi("color=c=0x6fb3e8:%s:rate=60:duration=6" % VS), "-r", "60")
        mk("up3_noise", *lavfi("testsrc2=%s:rate=3:duration=6" % VS), "-vf", "fps=30,noise=alls=12:allf=t", "-r", "30")
        mk("up10_clean", *lavfi("testsrc2=%s:rate=10:duration=6" % VS), "-vf", "fps=60", "-r", "60")
        mk("scroll60", *lavfi("testsrc2=size=360x2000:rate=60:duration=6"), "-vf", "crop=360:640:0:'min(1300,n*1)'", "-r", "60")
        mk("scroll60_noise", *lavfi("testsrc2=size=360x2000:rate=60:duration=6"),
           "-vf", "crop=360:640:0:'min(1300,n*3)',noise=alls=6:allf=t", "-r", "60")
        mk("anim60", *lavfi("testsrc2=%s:rate=60:duration=6" % VS), "-r", "60")
        mk("anim30", *lavfi("testsrc2=%s:rate=30:duration=6" % VS), "-r", "30")
        mk("mix", *lavfi("color=c=0x6fb3e8:%s:rate=60:duration=3" % VS), *lavfi("testsrc2=%s:rate=60:duration=3" % VS),
           "-filter_complex", "[0][1]concat=n=2:v=1:a=0", "-r", "60")
        mk("freeze1s", *lavfi("testsrc2=%s:rate=60:duration=6" % VS),
           "-filter_complex", "[0]split[a][b];[a][b]freezeframes=first=120:last=179:replace=119", "-r", "60")
        mk("vfr_drop", *lavfi("testsrc2=%s:rate=60:duration=6" % VS), "-vf", "select='lt(mod(n,10),3)'", "-fps_mode", "vfr")
        mk("vfr_idle_ok", *lavfi("testsrc2=%s:rate=60:duration=6" % VS),
           "-vf", "select='lt(t,3)+(gte(t,3)*lt(mod(n,30),1))'", "-fps_mode", "vfr")
        mk("letterbox", *lavfi("testsrc2=%s:rate=60:duration=6" % VS), "-vf", "scale=360:480,pad=360:640:0:80:black", "-r", "60")
        mk("flash", *lavfi("testsrc2=%s:rate=60:duration=6" % VS),
           "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,2,2.99)'", "-r", "60")
        for nm, bar, box in (("dark", True, True),):
            fc = "[0][1]overlay=x='mod(n*3,280)':y=300:eval=frame,drawbox=x=40:y=60:w=280:h=20:color=white@0.8:t=fill"
            mk(nm, *lavfi("color=c=black:%s:r=60:d=6" % VS), *lavfi("color=c=0x4080ff:s=60x60:r=60:d=6"),
               "-filter_complex", fc, "-r", "60")
        # dark UI that really went black mid-run (content gone, no declared dark span)
        fc = ("[0][1]overlay=x='mod(n*3,280)':y=300:eval=frame,drawbox=x=40:y=60:w=280:h=20:color=white@0.8:t=fill,"
              "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,2,2.99)'")
        mk("dark_blank", *lavfi("color=c=black:%s:r=60:d=6" % VS), *lavfi("color=c=0x4080ff:s=60x60:r=60:d=6"),
           "-filter_complex", fc, "-r", "60")
        # stale blended/timestamp overlay faking cadence over a 6 fps real animation
        mk("blend_fake", *lavfi("testsrc2=%s:rate=6:duration=6" % VS), "-vf", "fps=60,tmix=frames=4", "-r", "60")
        shutil.copy(cls.v["anim60"], os.path.join(d, "renamed.mp4"))
        png = os.path.join(d, "x.png")
        subprocess.run(["ffmpeg", "-y", "-v", "error", *lavfi("testsrc2=%s" % VS), "-frames:v", "1", png], check=True)
        shutil.copy(png, os.path.join(d, "fake.mp4"))
        open(os.path.join(d, "empty.mp4"), "wb").close()

    def man(self, segs=None, **kw):
        m = {"segments": segs if segs is not None else self.ANIM60}
        m.update(kw)
        p = os.path.join(self.dir, "m%d.json" % (len(MATRIX) + random.randint(0, 10 ** 9)))
        json.dump(m, open(p, "w"))
        return p

    def run_video(self, name, manifest, extra=None):
        return cli(["video", self.v[name], "--manifest", manifest, "--min-width", "300"] + (extra or []))

    # --- G-3 cadence: must FAIL -----------------------------------------------------------
    def test_static_60fps_with_sensor_noise_fails(self):
        rc, out = self.run_video("static_noise60", self.man(landmarks=self.LM_TITLE))
        self.expect(self.G, "audit video_static_60fps_with_sensor_noise", {FAIL}, rc, out)
        self.assertTrue(any(n.startswith("cadence") for n in failing(out)))

    def test_static_60fps_clean_fails(self):
        rc, out = self.run_video("static60", self.man())
        self.expect(self.G, "audit video_static_60fps_clean", {FAIL}, rc, out)

    def test_upsampled_3fps_with_noise_fails(self):
        rc, out = self.run_video("up3_noise", self.man([{"start": 0, "end": 6, "kind": "animation", "fps": 30}]))
        self.expect(self.G, "audit video_upsampled_3fps_with_noise", {FAIL}, rc, out)

    def test_upsampled_10fps_clean_fails(self):
        rc, out = self.run_video("up10_clean", self.man())
        self.expect(self.G, "10 fps content duplicated to 60 fps", {FAIL}, rc, out)

    def test_vfr_dropped_frames_fail(self):
        rc, out = self.run_video("vfr_drop", self.man())
        self.expect(self.G, "VFR with irregular drops (pts-based timing)", {FAIL}, rc, out)
        self.assertIn("hold[0.00-6.00]", failing(out))

    def test_blended_low_cadence_fake_fails(self):
        rc, out = self.run_video("blend_fake", self.man())
        self.expect(self.G, "6 fps animation blended up to 60 fps", {FAIL}, rc, out)

    def test_freeze_inside_animation_segment_fails(self):
        rc, out = self.run_video("freeze1s", self.man())
        self.expect(self.G, "1 s freeze inside a declared animation segment", {FAIL}, rc, out)
        self.assertIn("hold[0.00-6.00]", failing(out))

    # --- G-3 cadence: must PASS -------------------------------------------------------------
    def test_real_slow_scroll_1px_per_frame_passes(self):
        rc, out = self.run_video("scroll60", self.man())
        self.expect(self.G, "audit video_real_slow_scroll_60fps_1px_per_frame", {PASS, UNV}, rc, out)
        self.assertEqual(rc, PASS, failing(out))

    def test_noisy_fast_scroll_passes(self):
        rc, out = self.run_video("scroll60_noise", self.man())
        self.expect(self.G, "3px/frame scroll under sensor noise", {PASS}, rc, out)

    def test_real_60fps_animation_passes(self):
        rc, out = self.run_video("anim60", self.man())
        self.expect(self.G, "genuine 60 fps animation", {PASS}, rc, out)

    def test_real_30fps_animation_passes(self):
        rc, out = self.run_video("anim30", self.man([{"start": 0, "end": 6, "kind": "animation", "fps": 30}]))
        self.expect(self.G, "genuine 30 fps animation @F=30", {PASS}, rc, out)

    def test_declared_static_segment_does_not_false_fail(self):
        segs = [{"start": 0, "end": 3, "kind": "static", "screen": "home"},
                {"start": 3, "end": 6, "kind": "animation", "fps": 60, "screen": "thread"}]
        rc, out = self.run_video("mix", self.man(segs))
        self.expect(self.G, "static 0-3s declared static + animation 3-6s", {PASS}, rc, out)

    def test_static_content_declared_as_animation_fails(self):
        rc, out = self.run_video("mix", self.man())
        self.expect(self.G, "same video, static half falsely declared animation", {FAIL}, rc, out)

    def test_vfr_idle_declared_static_passes(self):
        segs = [{"start": 0, "end": 3, "kind": "animation", "fps": 60},
                {"start": 3, "end": 5.4, "kind": "static"}]
        rc, out = self.run_video("vfr_idle_ok", self.man(segs))
        self.expect(self.G, "screenrecord-style VFR: real animation then idle (declared static)", {PASS}, rc, out)

    def test_no_animation_declared_is_unverified(self):
        rc, out = self.run_video("anim60", self.man([{"start": 0, "end": 6, "kind": "static"}]))
        self.expect(self.G, "no animation segment declared", {UNV}, rc, out)

    # --- G-5/G-6 AMOLED black frame, landmarks ----------------------------------------------
    def test_dark_amoled_ui_with_landmark_passes(self):
        rc, out = self.run_video("dark", self.man(landmarks=self.LM_TITLE))
        self.expect(self.G, "audit video_dark_ui_black_wallpaper (real AMOLED UI)", {PASS}, rc, out)

    def test_dark_amoled_ui_without_landmark_is_not_failed(self):
        rc, out = self.run_video("dark", self.man())
        self.expect(self.G, "dark UI, nothing declared (never a false FAIL)", {UNV, PASS}, rc, out)
        self.assertNotEqual(rc, FAIL)

    def test_dark_ui_with_declared_bounds_passes(self):
        rc, out = self.run_video("dark", self.man(expectedContentBounds=[0.0, 0.09, 0.94, 0.56],
                                                 landmarks=self.LM_TITLE))
        self.expect(self.G, "dark UI with declared content bounds", {PASS}, rc, out)

    def test_black_frame_with_missing_content_fails(self):
        segs = [{"start": 0, "end": 2, "kind": "animation", "fps": 60}, {"start": 3, "end": 6, "kind": "animation", "fps": 60}]
        lm = [{"name": "c", "region": [0.1, 0.3, 0.9, 0.7], "minStd": 10}]
        rc, out = self.run_video("flash", self.man(segs, landmarks=lm))
        self.expect(self.G, "black flash while expected content is missing", {FAIL}, rc, out)
        self.assertIn("black_frames", failing(out))

    def test_declared_intended_dark_not_flagged(self):
        segs = [{"start": 0, "end": 2, "kind": "animation", "fps": 60}, {"start": 3, "end": 6, "kind": "animation", "fps": 60}]
        lm = [{"name": "c", "region": [0.1, 0.3, 0.9, 0.7], "minStd": 10}]
        rc, out = self.run_video("flash", self.man(segs, landmarks=lm, intendedDark=[{"start": 2, "end": 3.05}]))
        self.expect(self.G, "same black span declared intended dark", {PASS}, rc, out)

    def test_dark_ui_goes_blank_fails(self):
        segs = [{"start": 0, "end": 2, "kind": "animation", "fps": 60}, {"start": 3, "end": 6, "kind": "animation", "fps": 60}]
        rc, out = self.run_video("dark_blank", self.man(segs, landmarks=self.LM_TITLE))
        self.expect(self.G, "AMOLED UI collapses to uniform black (expected landmark missing)", {FAIL}, rc, out)

    # --- letterbox via geometry --------------------------------------------------------------
    def test_letterbox_with_landmark_fails(self):
        lm = [{"name": "top", "region": [0.1, 0.0, 0.9, 0.08], "minStd": 5}]
        rc, out = self.run_video("letterbox", self.man(landmarks=lm))
        self.expect(self.G, "letterbox bars cover top landmark", {FAIL}, rc, out)

    def test_letterbox_with_declared_bounds_fails(self):
        rc, out = self.run_video("letterbox", self.man(expectedContentBounds=[0.0, 0.0, 1.0, 1.0]))
        self.expect(self.G, "letterbox vs declared full-frame content bounds", {FAIL}, rc, out)
        self.assertIn("letterbox_bounds", failing(out))

    def test_letterbox_nothing_declared_is_undecidable_not_pass(self):
        rc, out = self.run_video("letterbox", self.man())
        self.expect(self.G, "letterbox, geometry undeclared", {UNV}, rc, out)
        self.assertNotEqual(rc, PASS)

    def test_declared_system_bars_not_letterbox(self):
        rc, out = self.run_video("letterbox", self.man(expectedBlackBands={"top": 0.125, "bottom": 0.125},
                                                       expectedContentBounds=[0.0, 0.125, 1.0, 0.875]))
        self.expect(self.G, "declared system/black bands excluded", {PASS}, rc, out)

    # --- trace correspondence ----------------------------------------------------------------
    def test_trace_matching_pixels_passes(self):
        tp = os.path.join(self.dir, "trace_ok.json")
        json.dump({"submissions": [i / 60.0 for i in range(360)]}, open(tp, "w"))
        rc, out = self.run_video("anim60", self.man(), ["--trace", tp])
        self.expect(self.G, "app submission trace matches visible states", {PASS}, rc, out)

    def test_trace_low_cadence_fails(self):
        tp = os.path.join(self.dir, "trace_bad.json")
        json.dump({"submissions": [i / 10.0 for i in range(60)]}, open(tp, "w"))
        rc, out = self.run_video("anim60", self.man(), ["--trace", tp])
        self.expect(self.G, "app only submitted 10 fps while pixels change at 60", {FAIL}, rc, out)

    def test_trace_malformed_unverified(self):
        tp = os.path.join(self.dir, "trace_mal.json")
        json.dump({"submissions": ["a"]}, open(tp, "w"))
        rc, out = self.run_video("anim60", self.man(), ["--trace", tp])
        self.expect(self.G, "malformed trace", {UNV}, rc, out)

    # --- G-5 malformed inputs: exit 3, never 1 ---------------------------------------------------
    def _bad_manifest(self, label, payload):
        p = os.path.join(self.dir, "bad_%s.json" % label)
        json.dump(payload, open(p, "w"))
        rc, out = self.run_video("anim60", p)
        self.expect(self.G, "audit video_manifest_%s" % label, {UNV}, rc, out)
        self.assertEqual(out["verdict"], "UNVERIFIED")

    def test_manifest_is_list(self):
        self._bad_manifest("is_list", [])

    def test_motion_interval_non_numeric(self):
        self._bad_manifest("motion_interval_bad", dict(segments=self.ANIM60, motionIntervals=[["a", "b"]]) and
                           {"segments": [{"start": 0, "end": "b", "kind": "animation", "fps": 60}]})

    def test_segment_start_string(self):
        self._bad_manifest("segment_start_string", {"segments": [{"start": "x", "end": 3, "screen": "home"}]})

    def test_empty_range_interval(self):
        self._bad_manifest("empty_range", {"segments": [{"start": 5, "end": 5, "kind": "animation", "fps": 60}]})

    def test_overlapping_segments(self):
        self._bad_manifest("overlap", {"segments": [{"start": 0, "end": 4, "kind": "animation", "fps": 60},
                                                      {"start": 3, "end": 6, "kind": "static"}]})

    def test_bad_kind_and_fps_and_region(self):
        self._bad_manifest("bad_kind", {"segments": [{"start": 0, "end": 6, "kind": "wobble"}]})
        self._bad_manifest("bad_fps", {"segments": [{"start": 0, "end": 6, "kind": "animation", "fps": 0}]})
        self._bad_manifest("bad_region", {"segments": [{"start": 0, "end": 6, "kind": "animation", "fps": 60,
                                                         "region": [0, 0, 2, 1]}]})

    def test_segment_beyond_video(self):
        self._bad_manifest("beyond", {"segments": [{"start": 0, "end": 60, "kind": "animation", "fps": 60}]})

    def test_missing_manifest(self):
        rc, out = cli(["video", self.v["anim60"]])
        self.expect(self.G, "no manifest supplied", {UNV}, rc, out)

    def test_png_renamed_mp4(self):
        rc, out = cli(["video", os.path.join(self.dir, "fake.mp4"), "--manifest", self.man()])
        self.expect(self.G, "PNG renamed .mp4", {UNV}, rc, out)

    def test_empty_video_file(self):
        rc, out = cli(["video", os.path.join(self.dir, "empty.mp4"), "--manifest", self.man()])
        self.expect(self.G, "zero-byte video", {UNV}, rc, out)

    def test_missing_video_file(self):
        rc, out = cli(["video", "/no/such/file.mp4", "--manifest", self.man()])
        self.expect(self.G, "video file missing", {UNV}, rc, out)


# --------------------------------------------------------------------------- snapshot

SHA = "df7df67eeee0123456789abcdef0123456789abc"
NOW = "2026-12-12T12:00:00+00:00"


def _hex(s):
    return hashlib.sha256(s.encode()).hexdigest()


class SnapshotGate(Base):
    G = "snapshot"

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(dir=TMP)
        cls.expected = {"gitSha": SHA, "appId": "com.z0.app", "variant": "release", "versionCode": 2026120757,
                        "artifactSha256": _hex("apk"), "bundleSha256": _hex("bundle"), "buildSessionId": "bs-1",
                        "builtAt": "2026-12-12T11:00:00Z"}
        cls.good = {"deviceSerial": "X", "appId": "com.z0.app", "variant": "release", "versionCode": 2026120757,
                    "buildRevision": SHA, "artifactSha256": _hex("apk"), "bundleSha256": _hex("bundle"),
                    "buildSessionId": "bs-1", "installedAt": "2026-12-12T11:30:00Z",
                    "launchedAt": "2026-12-12T11:31:00Z", "capturedAt": "2026-12-12T11:59:55Z"}

    def snap(self, label, snap=None, expected=None, raw=None, extra=None, expected_raw=None):
        sp = os.path.join(self.dir, label + ".json")
        ep = os.path.join(self.dir, label + "_exp.json")
        if raw is not None:
            open(sp, "w").write(raw)
        else:
            json.dump(snap if snap is not None else self.good, open(sp, "w"))
        if expected_raw is not None:
            open(ep, "w").write(expected_raw)
        else:
            json.dump(expected if expected is not None else self.expected, open(ep, "w"))
        return cli(["snapshot", sp, "--expected", ep, "--now", NOW] + (extra or []))

    def mod(self, **kw):
        s = dict(self.good); s.update(kw)
        for k, v in list(s.items()):
            if v is ...:
                del s[k]
        return s

    def test_exact_match_passes(self):
        rc, out = self.snap("ok")
        self.expect(self.G, "exact identity", {PASS}, rc, out)

    def test_non_utc_offset_equivalent_instant_passes(self):
        rc, out = self.snap("tz", self.mod(capturedAt="2026-12-12T05:59:55-06:00"))
        self.expect(self.G, "tz-aware non-UTC timestamp", {PASS}, rc, out)

    def test_audit_build_1char_prefix(self):
        rc, out = self.snap("p1", self.mod(buildRevision="d"))
        self.expect(self.G, "audit snapshot_build_1char_prefix 'd'", {FAIL}, rc, out)
        self.assertIn("git_sha_exact", failing(out))

    def test_audit_build_short_prefix(self):
        rc, out = self.snap("p7", self.mod(buildRevision="df7"))
        self.expect(self.G, "audit snapshot_build_empty_prefix_of_expect 'df7'", {FAIL}, rc, out)

    def test_seven_and_39_char_prefixes_fail(self):
        for n in (7, 12, 39):
            rc, out = self.snap("pn%d" % n, self.mod(buildRevision=SHA[:n]))
            self.expect(self.G, "prefix of %d chars" % n, {FAIL}, rc, out)

    def test_uppercase_sha_is_not_equal(self):
        rc, out = self.snap("upper", self.mod(buildRevision=SHA.upper()))
        self.expect(self.G, "uppercase SHA is not exact equality", {FAIL}, rc, out)

    def test_extended_sha_fails(self):
        rc, out = self.snap("long", self.mod(buildRevision=SHA + "0"))
        self.expect(self.G, "SHA with an extra char", {FAIL}, rc, out)

    def test_audit_versioncode_float(self):
        rc, out = self.snap("vcf", self.mod(versionCode=2026120757.0))
        self.expect(self.G, "audit snapshot_versioncode_float 2026120757.0 (strict int)", {UNV}, rc, out)

    def test_versioncode_string_and_bool(self):
        rc, out = self.snap("vcs", self.mod(versionCode="2026120757"))
        self.expect(self.G, "versionCode as string", {UNV}, rc, out)
        rc, out = self.snap("vcb", self.mod(versionCode=True))
        self.expect(self.G, "versionCode as bool", {UNV}, rc, out)

    def test_versioncode_wrong_int_fails(self):
        rc, out = self.snap("vcw", self.mod(versionCode=2026120758))
        self.expect(self.G, "versionCode wrong integer", {FAIL}, rc, out)

    def test_audit_list_payload(self):
        rc, out = self.snap("lst", [])
        self.expect(self.G, "audit snapshot_list_payload", {UNV}, rc, out)

    def test_invalid_json_and_missing_files(self):
        rc, out = self.snap("bad", raw="{x")
        self.expect(self.G, "snapshot invalid JSON", {UNV}, rc, out)
        rc, out = cli(["snapshot", "/no/such.json", "--expected", "/no/exp.json"])
        self.expect(self.G, "snapshot files missing", {UNV}, rc, out)

    def test_audit_naive_iso(self):
        rc, out = self.snap("naive", self.mod(capturedAt="2026-12-12T11:59:55"))
        self.expect(self.G, "audit snapshot_iso_naive_local", {UNV}, rc, out)
        self.assertEqual(out["verdict"], "UNVERIFIED")

    def test_epoch_number_and_garbage_timestamps(self):
        for label, v in (("epoch", 1796983195.0), ("garbage", "yesterday"), ("empty", ""), ("none", None)):
            rc, out = self.snap("ts_" + label, self.mod(capturedAt=v))
            self.expect(self.G, "capturedAt=%r" % (v,), {UNV}, rc, out)

    def test_stale_and_future_captures_fail(self):
        rc, out = self.snap("stale", self.mod(capturedAt="2026-12-12T11:00:00Z"))
        self.expect(self.G, "stale capture", {FAIL}, rc, out)
        rc, out = self.snap("future", self.mod(capturedAt="2026-12-12T12:10:00Z"))
        self.expect(self.G, "capture from the future", {FAIL}, rc, out)

    def test_non_monotonic_chain_fails(self):
        rc, out = self.snap("order", self.mod(installedAt="2026-12-12T11:58:00Z", launchedAt="2026-12-12T11:57:00Z"))
        self.expect(self.G, "launchedAt before installedAt", {FAIL}, rc, out)
        self.assertIn("monotonic_order", failing(out))
        rc, out = self.snap("order2", self.mod(installedAt="2026-12-12T10:00:00Z"))
        self.expect(self.G, "installed before it was built", {FAIL}, rc, out)

    def test_wrong_app_variant_artifact_fail(self):
        for label, kw in (("app", {"appId": "com.evil"}), ("var", {"variant": "debug"}),
                          ("art", {"artifactSha256": _hex("other")}), ("bun", {"bundleSha256": _hex("other")}),
                          ("ses", {"buildSessionId": "bs-2"})):
            rc, out = self.snap("w_" + label, self.mod(**kw))
            self.expect(self.G, "wrong %s" % label, {FAIL}, rc, out)

    def test_missing_fields_unverified(self):
        for label in ("buildRevision", "appId", "variant", "versionCode", "artifactSha256", "bundleSha256",
                      "buildSessionId", "capturedAt"):
            rc, out = self.snap("m_" + label, self.mod(**{label: ...}))
            self.expect(self.G, "snapshot missing %s" % label, {UNV}, rc, out)

    def test_expected_record_must_be_independent_and_exact(self):
        short = dict(self.expected, gitSha="df7")
        rc, out = self.snap("e_short", expected=short)
        self.expect(self.G, "expected record holds a SHA prefix", {UNV}, rc, out)
        rc, out = self.snap("e_float", expected=dict(self.expected, versionCode=2026120757.0))
        self.expect(self.G, "expected versionCode float", {UNV}, rc, out)
        rc, out = self.snap("e_sess", expected={k: v for k, v in self.expected.items() if k != "buildSessionId"})
        self.expect(self.G, "expected record without build session", {UNV}, rc, out)
        rc, out = self.snap("e_same", expected=self.good)
        self.expect(self.G, "expected record == the snapshot itself", {UNV}, rc, out)
        rc, out = cli(["snapshot", os.path.join(self.dir, "ok.json"), "--now", NOW])
        self.expect(self.G, "no expected record supplied", {UNV}, rc, out)

    def test_artifact_file_digest(self):
        art = os.path.join(self.dir, "app.apk"); open(art, "wb").write(b"apk")
        exp = dict(self.expected, artifactSha256=hashlib.sha256(b"apk").hexdigest())
        good = dict(self.good, artifactSha256=exp["artifactSha256"])
        rc, out = self.snap("af_ok", good, exp, extra=["--artifact", art])
        self.expect(self.G, "installed artifact file digest matches", {PASS}, rc, out)
        open(art, "wb").write(b"tampered")
        rc, out = self.snap("af_bad", good, exp, extra=["--artifact", art])
        self.expect(self.G, "installed artifact file tampered", {FAIL}, rc, out)


# ----------------------------------------------------------- exit contract / catch-all


class ExitContract(Base):
    G = "contract"

    def run_main(self, argv):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = gvv.main(argv)
        try:
            return code, json.loads(buf.getvalue())
        except ValueError:
            return code, {}

    def test_unexpected_exception_maps_to_unverified(self):
        for exc in (ZeroDivisionError("x"), KeyError("k"), AttributeError("a"), MemoryError(), RecursionError(),
                    ValueError("v"), TypeError("t"), OSError("o"), UnicodeDecodeError("utf-8", b"", 0, 1, "r")):
            def boom(args, exc=exc):
                raise exc
            orig = gvv.cmd_snapshot
            try:
                gvv.cmd_snapshot = boom
                p = gvv.build_parser()
                # rebuild so set_defaults binds the patched fn
                code, out = self.run_main(["snapshot", "a.json", "--expected", "b.json"])
            finally:
                gvv.cmd_snapshot = orig
            self.rec(self.G, "analyzer raises %s" % type(exc).__name__, {UNV}, code, out)
            self.assertEqual(code, UNV, type(exc).__name__)
            self.assertEqual(out["checks"][0]["name"], "analyzer_error")

    def test_usage_errors_are_unverified_not_2_or_1(self):
        for argv in ([], ["nonsense"], ["snapshot"], ["video"], ["passthrough", "--tile", "abc"],
                     ["snapshot", "a", "--max-age", "x"]):
            rc, out = cli(argv)
            self.expect(self.G, "usage %r" % (argv,), {UNV}, rc, out)

    def test_report_semantics(self):
        r = gvv.Report("x")
        self.assertEqual(r.verdict(), UNV, "no checks => nothing was verified")
        r.ok("a", True, 1, "w")
        self.assertEqual(r.verdict(), PASS)
        r.unverified("b", None, "w")
        self.assertEqual(r.verdict(), UNV)
        r.ok("c", False, 0, "w")
        self.assertEqual(r.verdict(), FAIL, "a proven violation outranks missing evidence")

    def test_fail_never_one(self):
        rc, out = cli(["snapshot", "/dev/null", "--expected", "/dev/null"])
        self.assertNotEqual(rc, 1)

    def test_no_unexpected_stderr_traceback_on_garbage(self):
        p = subprocess.run([sys.executable, MOD_PATH, "video", "/dev/null", "--manifest", "/dev/null"],
                           capture_output=True, text=True)
        self.assertEqual(p.returncode, UNV)
        self.assertNotIn("Traceback", p.stderr)


class TimestampParsing(unittest.TestCase):
    def test_parse_aware_iso(self):
        self.assertEqual(gvv.parse_aware_iso("2026-12-12T00:00:00Z", "t").utcoffset().total_seconds(), 0)
        for bad in ("2026-12-12T00:00:00", "2026-12-12", 5, None, [], "", "z"):
            with self.assertRaises(gvv.Unverified):
                gvv.parse_aware_iso(bad, "t")


if __name__ == "__main__":
    unittest.main()
