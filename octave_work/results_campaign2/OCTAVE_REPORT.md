# Octave-X Campaign 2 Report: `pingdotgg/t3code` `packages/shared` (base `f85d80f8aef5`)

Campaign 2 ran in `boat.dev` `large` sandbox `bx_wjd67g5b` (8 vCPU AMD EPYC, 15 GiB RAM, `nr_throttled=0`) on 2026-12-16 (06:32–07:45 UTC), after root-causing and fixing Campaign 1's 8.3–8.6% measurement noise floor (`results_campaign1/OCTAVE_REPORT.md`). Campaign 1 receipts remain archived intact under `results_campaign1/`.

## Bottom line

- **Noise gate root-caused and PASSED (6×–11× tighter than Campaign 1):**
  - Root causes falsified experimentally: (1) `taskset -c 0` starved V8 background compiler/GC threads (unpinning cut CV in half), (2) `NODE_COMPILE_CACHE` + V8 Maglev tiering/deopt caused bimodal 14 ms vs 20 ms spikes across subprocesses (removing `NODE_COMPILE_CACHE` + passing `--no-concurrent-recompilation --no-maglev` cut single-process CV from 6.4% → 1.3%).
  - **A/A 12-block calibration (MDE = 3.0%):**
    - `markdownChunks`: **1.41% half-width** (`mean -0.14%`, `CI [-1.62%, +1.20%]`, `cvA 0.89%`, `cvDiff 2.51%`, `aa_calibrate.ok=true`, **`aa_pass=true`**)
    - `threadFindText`: **0.78% half-width** (`mean -0.06%`, `CI [-0.83%, +0.73%]`, `cvA 1.29%`, `cvDiff 1.39%`, `aa_calibrate.ok=true`, **`aa_pass=true`**)
- **Total real `OctaveEngine.step()` cycles across Campaign 1 + Campaign 2: 685** (500 in Campaign 1 + 185 in Campaign 2: 65 `markdownChunks` + 120 `threadFindText`).
- **Certified winners on held-out `cert + sealed` (20 ABBA blocks = 40 diffs, 100% SHA-256 exact output across all splits):**
  1. **`markdownChunks` full Octave-X champion `659759e9de04`** (`M01 + M02 + M03 + M07`, 114 LOC / 111 LOC after `vp fmt`):
     - **+24.04% faster** (`15.27 ms → 11.60 ms`, `95% CI [+22.98%, +25.18%]`, 20/20 wins, `sign_p = 9.54e-7`, `exact_all=true`, **`certified=true`**).
     - **Removal control (`val`, 10 blocks):** **PASS** (`+25.47%` with patch `p = 0.000977` vs `+1.76%` base-vs-base `INCONCLUSIVE`).
     - **`vp run check:changed`:** **6/6 PASS (exit 0)** after `vp fmt`.
  2. **`markdownChunks` upstream-ready `<= 45 LOC` Pareto extraction `c10de458f8bd`** (`opensNonParagraph` + `blockCloser` leading-char guard, **23 LOC `+17/−6` after `vp fmt`**, 1 hunk, 100% off PR `#48941`):
     - **+16.15% faster** (`14.73 ms → 12.34 ms`, `95% CI [+15.06%, +17.24%]`, 20/20 wins, `sign_p = 9.54e-7`, `exact_all=true`, **`certified=true`**, `upstream_ready=true`).
     - **Removal control (`val`, 10 blocks):** **PASS** (`+17.00%` with patch `p = 0.000977` vs `+1.31%` base-vs-base `INCONCLUSIVE`).
     - **`vp test run`:** 86/86 PASS (`markdownChunks.test.ts` 61 + `threadFindText.test.ts` 25).
     - **`vp run check:changed`:** **6/6 PASS (exit 0)** (`format`, `check` 8,607 files, `knip`, `i18n`, `astro check`, `test` 63/63).
  3. **`threadFindText` champion `af9aba985b01`** (`T02_lazy_parent_suffixes_guarded + T03_skip_matchInlineSkills_fast`, 55 LOC):
     - **+2.35% faster** on `cert + sealed` (`57.24 ms → 55.90 ms`, `CI [+1.45%, +3.16%]`, `p = 0.00129`, `certified=true`), matching the 5.2% + 1.3% profiled ceiling, but `val` removal control was `INCONCLUSIVE` (`+3.31%`, `p = 0.172`) → **not recommended** for an unvouched upstream PR slot.

## Campaign 1 vs Campaign 2 Comparison

| Metric | Campaign 1 (`bx_s5xpjeyb`, 4 vCPU / 7 GB) | Campaign 2 (`bx_wjd67g5b`, 8 vCPU / 15 GB) |
|---|---|---|
| `markdownChunks` A/A half-width (MDE 3.0%) | 8.27% (FAIL) | **1.41% (PASS)** |
| `threadFindText` A/A half-width (MDE 3.0%) | 8.60% (FAIL) | **0.78% (PASS)** |
| `selftest` | 45/45 PASS | **45/45 PASS** |
| Real `OctaveEngine.step()` cycles | 500 (220 T1 + 280 T2) | **185** (120 T1 + 65 T2, T2 catalog exhausted at 114/120 LOC) |
| Speculative rejects | 26 | 194 (158 T2 + 36 T1) |
| Sequential `train` promotions | 1 (T2 `ee7a9f51`) | **4** (3 on T2 + 1 on T1) |
| Certified held-out wins (`cert + sealed`) | 0 (`ee7a9f51`: +0.09%, `p=0.563`) | **3** (`659759e9`: **+24.04%**, `c10de458`: **+16.15%**, `af9aba98`: **+2.35%**) |
| Removal-control PASS (`val`) | 0 | **2** (`659759e9`: **+25.47%**, `c10de458`: **+17.00%**) |
| `vp run check:changed` | FAIL (format + OOM lint + knip) | **6/6 PASS (exit 0)** on both `pareto25` & `full114` |
| Upstream-ready `<= 45 LOC` PR candidate | None | **`markdownChunks_c10de458f8bd_pareto25_fmt.patch`** (23 LOC, +16.15%) |

## Promotion Ladder (`markdownChunks`, Campaign 2)

| Step | SHA | Atoms | LOC | Train ABBA vs parent | Tier-S ms |
|---|---|---|---:|---|---:|
| Genesis | `047fafdbc34a` | base | 0 | — | 14.52 |
| Promo #1 (cyc 1) | `5cce6510ec94` | `M01_blockCloser_dispatch` | 55 | **+9.73%** (`CI [+8.45, +10.91]`, 10/10, `p=0.00098`) | 12.54 |
| Promo #2 (cyc 9) | `7cc819064af8` | `M01 + M02 + M03` | 104 | **+14.75%** (`CI [+12.82, +16.74]`, 10/10, `p=0.00098`) | 11.48 |
| Promo #3 (cyc 12) | `659759e9de04` | `M01 + M02 + M03 + M07` | 114 | **+3.64%** (`CI [+2.36, +5.02]`, 10/10, `p=0.00098`) | 10.69 |
| Pareto extraction | `c10de458f8bd` | `M01 + M02` zero-reindent | **25 (23 fmt)** | Cert **+16.15%** (`20/20`, `p=9.54e-7`), Val **+17.00%** | — |

## Integrity & Artifacts

- Every search verdict passed through `OctaveEngine.step()` and every certification attempt passed through `OctaveEngine.certify()` with one-shot SHA markers (`CERT_DONE_<sha>`) and frozen genesis SHA-256 checks (`check_frozen()`).
- Anti-cheat `CutList` bans input-keyed output memoization, export/import changes, bench awareness, LOC > 120, and PR `#48941`'s definition/footnote dedupe path (all 11 positive controls verified in `selftest.json`).
- Archive: `results_campaign2/octave_c2_results.tgz`, sha256 `9e4dd4c3a2efe9533238c93497efcb801277d0131285c1a376e2d7c92f9f0917` (verified byte-for-byte match between sandbox and local).
- Formatted upstream-ready patch: `results_campaign2/patches/markdownChunks_c10de458f8bd_pareto25_fmt.patch` (mirrored to `~/.hermes/profiles/tek/workspace/oss-kitchen/t3code/octave_runs/campaign2_patches/`).
- Sandboxes: `bx_s5xpjeyb` and `bx_wjd67g5b` both stopped (`$0` idle). Zero upstream writes made.
