# Octave-X campaign report: t3code `packages/shared` (base `f85d80f8aef5`)

The campaign ran in boat.dev sandbox `bx_s5xpjeyb` (4 vCPU, about 7 GB RAM) on 2026-12-16 from 05:17 to 06:28 UTC. Tags: `[measured]` = read from a harvested receipt, `[source]` = read from harness or engine code, `[inferred]` = my interpretation.

## Bottom line

- **No certified win.** [measured] Over 500 real `OctaveEngine.step()` cycles there was one promotion, a 13-LOC `markdownChunks` change. The one-shot cert panel over cert and sealed failed to replicate it: +0.09%, CI [-3.28%, +3.40%], sign-test p 0.563, 20 wins and 20 losses. Removal-control also failed.
- **No `perf(shared):` PR candidate.** [measured] No PR body was drafted, because the rule needs a certified ≤45 LOC win.
- **The noise gate failed.** [measured] The A/A noise floor was about 8.3–8.6% against a 3% MDE on both targets after the one allowed stabilization and retry. The search could only resolve effects of roughly 8% or more on `train`. [inferred] The train-time KEEP (p 0.035, one of 36 tier-B tests on T2) is consistent with a false positive at alpha 0.05 under that noise.

## Totals

| | threadFindText (T1) | markdownChunks (T2) | total |
|---|---|---|---|
| `step()` cycles [measured] | 220 | 280 (130 + 150 continuation) | **500** |
| speculative rejects (cut-list or `node --check` before step) [measured] | 6 | 20 | 26 |
| verdict KEEP / REJECT / INCONCLUSIVE [measured] | 0 / 194 / 26 | 1 / 244 / 35 | 1 / 438 / 61 |
| stage counts [measured] | tier_s 194, tier_b 26 | tier_s 244, tier_b 35, admission 1 | |
| promotions beyond genesis [measured] | 0 | 1 (`ee7a9f51…`) | 1 |
| MAP-Elites archive cells filled [measured] | 1 (genesis only) | 2 (genesis + `loc_class=upstream_le45|hunks=2-3`) | |
| wave kinds [measured] | pair 135, triple 39, single 17, quad 15, elite 14 | pair 228, single 34, triple 18 | |
| diff LOC explored (min–max) [measured] | 2–48 | 1–23 | |
| graveyard bans [measured] | none | none | |
| wall time [measured] | 3033.7 s | 766.0 + 532.8 s | |
| best tier-B result [measured] | mean +11.98%, min p 0.145, INCONCLUSIVE | KEEP p 0.035 (the promotion) | |

Verdicts come only from `step()` (`wave_manifest.jsonl` rows equal the engine `evidence.db` ledger rows: T1 220; T2 280 plus the genesis row) [measured].

## A/A calibration (noise gate)

| run | target | verdict | mean diff | 95% CI | half-width | CV A / B / diff | gate |
|---|---|---|---|---|---|---|---|
| attempt 1 (concurrent, median of 3 reps, warmup 1) [measured] | T1 | INCONCLUSIVE | -0.48% | [-7.76, +6.29]% | 0.0703 | 16.7 / 23.1 / 12.6% | FAIL (>0.03) |
| attempt 1 [measured] | T2 | INCONCLUSIVE (aa_calibrate null_verdict **KEEP**) | +9.59% | [+0.37, +20.31]% | 0.0997 | 39.3 / 52.0 / 18.0% | FAIL |
| attempt 2 (serial, min of 7 reps, warmup 2) [measured] | T1 | INCONCLUSIVE | -8.17% | [-16.90, +0.31]% | 0.0860 | 11.4 / 14.1 / 15.9% | FAIL |
| attempt 2 [measured] | T2 | INCONCLUSIVE | -0.35% | [-8.93, +7.61]% | 0.0827 | 5.1 / 15.0 / 14.9% | FAIL |

- **Requirement met:** the A/A verdict is INCONCLUSIVE on the final attempt [measured].
- **Requirement not met:** noise floor ≤ MDE (3%) [measured].
- The budget was "stabilize once and retry once at most". The stabilization (min-of-reps, REPS 7, WARMUP 2, serial A/A) was spent, so there was no third attempt.
- The campaign went ahead with the failure recorded. Screen gain was raised to the measured floors (T1 0.09, T2 0.08) to stop spending tier-B on noise [source: `run_octave.py` SCREEN_GAIN].
- Tier-S itself is noisy. The same T2 base champion re-measured at 17.16 ms, then 13.50 ms, then 14.68 ms on three engine constructions [measured]. T1's champion tier-S read 68.85 ms during the run against 86.28 ms at final status [measured].

## T2 champion `ee7a9f51384c4cf9` (atoms B01_indexed_line_loop + B13_flush_literal_chunk + B15_bom_check_charcode)

Diff: 13 LOC across 2 hunks [measured]. It is an indexed `for` loop instead of `sourceLines.entries()`, a `charCodeAt` BOM check instead of the regex replace, and a direct chunk literal instead of a spread. It stays off the Footnote/Definition dedupe path, and cut-list rule `off-pr-48941` passed [source: patch, cutlist]. Patch: `patches/markdownChunks_ee7a9f51384c4cf9.patch`.

| stage | split | base ms | candidate ms | % faster | 95% CI | sign p | CV A / B | verdict |
|---|---|---|---|---|---|---|---|---|
| tier-S screen [measured] | train | 13.50 (champion tier-S) | 11.90 | 11.8 | – | – | – | pass (> 8%) |
| tier-B 8 ABBA blocks [measured] | train | – | – | 8.15 | [+3.12, +13.23]% | 0.035 | – | **KEEP**, 7W/1L → promoted |
| CertPanel, `OctaveEngine.certify` [measured] | cert | – | – | – | – | – | – | PASS (guards: exact output + syntax), attempts_remaining 1 |
| one-shot ABBA, 20 blocks × 2 splits = 40 diffs [measured] | cert + sealed | 12.974 | 12.897 | +0.09 | [-3.28, +3.40]% | 0.563 | 14.8 / 15.1% (diff 10.7%) | **INCONCLUSIVE**, 20W/20L → `certified: false` |
| removal-control, with patch, 10 blocks [measured] | val | 14.513 | 13.720 | +4.70 | [-1.88, +12.81]% | 0.011 | 11.1 / 11.4% | INCONCLUSIVE |
| removal-control, patch removed (base vs base) [measured] | val | 17.526 | 18.368 | -6.47 | [-16.71, +2.45]% | 0.623 | 18.1 / 15.2% | INCONCLUSIVE |

`removal_control_pass: false` [measured]. The marker `CERT_DONE_ee7a9f51384c4cf9` blocks any rerun of cert for this candidate [source]. Cert ran exactly once [measured: one `certify` ledger row].

- [inferred] The cert panel had about ±3.3% resolution, and the effect was +0.09% there. The 8% train effect did not transfer, so it is most likely a selection artifact: the best of 36 noisy tier-B tests.

Repo checks on the champion. For each, the change was applied to the sandbox tree, then reverted with `git checkout`:

- `pnpm exec vp test run packages/shared/src/threadFindText.test.ts packages/shared/src/markdownChunks.test.ts`: **exit 0**, 86 tests passed (61 + 25) [measured].
- `pnpm exec vp run check:changed`: **exit 1** in all three runs [measured]:
  1. Bare: "no merge base with origin/main" (shallow sandbox clone).
  2. With `HEAD` as the ref: `RangeError: Maximum call stack size exceeded` in `ignoredCheckInputs`. The cause was the harness's ignored 276 MB `.octave_mat` tree of 502 materialized dirs.
  3. With `HEAD` and the harness dirs moved out of the tree (`state/markdownChunks/check_changed_clean_tree.log`):
     - **format FAIL**: `markdownChunks.ts` is not oxfmt-formatted. This is real, and the patch would need `vp fmt`.
     - **check FAIL**: "Linting could not start … broken pipe" plus a worker `ERR_WORKER_OUT_OF_MEMORY`. [inferred] This is the small sandbox (about 7 GB), not the patch.
     - **knip FAIL**: cause not inspected.
     - i18n, astro check and the 2 test files passed.

## T1 threadFindText

- 220 cycles, no promotion, champion = base `cd3d740a…` [measured].
- 26 candidates reached tier-B and all were INCONCLUSIVE. The best mean was +11.98% with min p 0.145 [measured].
- The `A01_lazy_parent_suffixes` family dominated the tier-B entries [measured].
- With no champion there was nothing to certify, so there is no cert, removal-control or Pareto variant for T1 [measured].

## Harness integrity

- **selftest** 45/45 PASS [measured: `selftest.json`]. It covers:
  - the positive controls for all 11 cut-list rules (input memoization, export change, new imports, bench awareness, LOC ceiling, target-only, off-PR-48941, the 4 introspection rules)
  - the negative controls
  - the split refusal for cert and sealed
  - the reducer fixture
- **genesis** froze the hashes of every bench, corpus, driver, policy and expected-output file. It was re-run after each harness edit, and all edits came before any campaign data. The final freeze was at 05:27:09Z, and every later command passed `check_frozen()` [measured: LEDGER.jsonl].
- Every verdict came through `OctaveEngine.step()` and the one cert through `OctaveEngine.certify()`. No ledger rows were written by hand, and input-keyed memoization is banned by cut-list rule plus positive control [source].
- The exact-output guard (sha256 of output vs frozen base per item) held for every ABBA panel (`exact_all: true`) [measured].

## Files

- Results (local): `<private:local-path>/workspace/wt/neon-t3code-octave/octave_work/results/`, containing:
  - `LEDGER.jsonl`, `selftest.json`, `cutlist.json`, `guards.json`, `reducer_fixture.json`, `expected/`, `logs/`, `patches/`
  - `state/<target>/`: `evidence.db`, `decision.tsv`, `wave_manifest.jsonl`, `archive.json`, `aa.json`, `cert_report.json`, `removal_*.json`, `vp_*.json`, `sources/`, `graveyard_bans.json`, `proposer_state.json`
  - `state/aa_attempt1/`
  - `octave_results.tgz`, sha256 `f8d0a0ee7edc1603385d457ea32fc9386a2a358c07ceb68dbb2799a8e9a5e774`, which matches the sandbox copy
- Copies: `<private:local-path>/.hermes/profiles/<private:profile-name>/workspace/oss-kitchen/t3code/octave_runs/`
- Sandbox `bx_s5xpjeyb`: **stopped** at 2026-12-16T06:28:01Z [measured: `boat list --all --json`].

## What would make the next run decisive [inferred]

The noise floor (about 8%) is larger than the effects these atoms plausibly have (low single digits). To fix that before running more cycles:

- Use a quieter host: a dedicated or isolated core, not a 4-vCPU shared VM where T1 block means drifted from 95 to 198 ms.
- Use more items per tier-S, or a tier-S that is itself paired against a co-measured champion rather than a once-measured `_champ_s`.
- Run both targets serially rather than concurrently.
