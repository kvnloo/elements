# Full-App `z0code` UX Hill-Climb Architecture

This package brings **`kvnloo/dash`'s proven UX engineering and O15 Tester Army verification rigor** into **`kvnloo/z0code`** across **Web, Desktop, and Mobile**, bridged cleanly to the frozen device rubric (`app-hillclimb/CLIMB-RUBRIC.md`).

---

## 1. Why a Two-Tier Loop?

Previously, `app-hillclimb/decision.tsv` stayed at **0 rows** (`BASELINE.md`: Dash `61.3`, z0code `57.4`, with `A1` UX feel [20] and `A2` Motion/orb [10] completely unmeasured) because every round required slow APK rebuilds and S25 virtual-display runs, and missed the Web/Desktop app entirely.

The **Two-Tier UX Hill Climb** splits feedback into two honest gates:

1. **Tier 1 (`KEEP(bench)`, < 90s per round):**
   - Runs real Chromium Vite+ browser probes (`apps/web/src/z0/ux-climb/`) + package unit tests over a machine-checked journey inventory ([`journeys.json`](./journeys.json)).
   - Measures deterministic `A1_bench` and `A2_bench` proxies:
     - `>= 44px` hit targets (`auditHitTargets`)
     - Zero interactive bounding-box overlap at `1440px` desktop & `390px` phone widths (`auditZeroOverlap`)
     - True WCAG 2.1 contrast `>= 4.5:1` across dark and light modes (`auditContrastWcagAA`)
     - Interaction click-to-paint latency (`<= 100ms` target, `<= 300ms` hard cap)
     - **A29 Non-Accumulation** (`dash#530`): 20 rapid interaction cycles with bounded DOM node delta (`<= 5`)
     - **Root-Pin Mount Stability** (`dash#765`): drawers/docks never remount or wipe active composer state
     - **Explicit O15 Receipt (`ux-receipt.json`)**: ports Dash `laws/release/check.py` + `e2e/mbp-army/receipt.py` invariants (`coverage: "complete"` across all `active` journeys in scope, `failed === 0`, `unexplainedSkips === 0`, SHA-256 over runner + report).
   - **Rule:** Keep only if `delta >= max(1.5, 2 * aa_sigma)`, zero hard UX gates fail, and no sub-axis regresses by `> 2.0`.

2. **Tier 2 (`KEEP(phone)`, real S25/S22 virtual display `flags=0x1ddc9`):**
   - Promotions that earn `KEEP(bench)` + parity changes in `apps/mobile/src/z0/**` are certified by `W0.2` / `app-hillclimb/harness/vd_measure.py` against frozen `CLIMB-RUBRIC.md` (`K=100`, Perfetto `FrameTimeline <= 8.3ms`, G1/G3/G4/G7/G8, blind 2-vendor review by `director` + `z0-judge`) and appended to `app-hillclimb/decision.tsv`.
   - Never fabricate or relax metrics: bench results earn `KEEP(bench)`, phone results earn `KEEP(phone)`.

---

## 2. Dash -> Full-App `z0code` UX Migration & Climb Matrix

| Dash Provenance         | Capability / Principle                                                                                   | Surfaces                    | Status in `z0code`                                 | Next Climb Target                                                     |
| :---------------------- | :------------------------------------------------------------------------------------------------------- | :-------------------------- | :------------------------------------------------- | :-------------------------------------------------------------------- |
| `dash#773`, `dash#772`  | `z0live` microphone FGS + 4-style `lanes-kit` orb + 120Hz canvas                                         | Mobile                      | Landed (`z0code#86,#89,#91,#92`)                   | Port 4-style orb picker & WebRTC voice panel to Web/Desktop (`UX-06`) |
| `dash#774`, Glass v2    | 2-plane GPU RenderEffect + AGSL Glass + 5-step Pywal                                                     | Mobile                      | In `W0.1` (`t_cc11fb45`) -> `W1.2`                 | Tune contrast + thermal headroom on S25 VD (`UX-14`)                  |
| `dash#656`, `dash#778`  | Native/Web OpenUI cards + **Pinned Dock above composer**                                                 | Mobile, Web, Desktop        | Mobile `#93`; **Web/Desktop in this PR (`UX-04`)** | Add keyboard shortcut & persistence toggle across sessions            |
| `dash#776`              | **Ripple AODL Live Swarm Topology card**                                                                 | Web, Desktop (shared types) | **Landed in this PR (`UX-05`)**                    | Live stream hook into Hermes/T3 subagent status (`UX-05`)             |
| `dash#766` + `check.py` | **Sharded O15 Journey Army + Tamper-Evident Receipt**                                                    | Full App                    | **Tier-1 Bench landed in this PR**                 | Wire into `W0.2` scorecard + CI check (`UX-03..12`)                   |
| `dash#765`              | **Root-pinning stability** (covering panels never remount composer/root)                                 | Web, Desktop, Mobile        | **Pinned in `UX-12` (Web)**                        | Audit NavigationContainer + right-panel route swaps (`UX-12`)         |
| `dash#530`              | **A29 Non-Accumulation** (DOM/heap/latency stay flat over 20 cycles)                                     | Web, Desktop                | **Gated in `UX-11`**                               | Expand to Sidebar + Diff + Terminal switch cycles                     |
| `dash#767`, `dash#768`  | **Drop legacy voice bar, bubble-only Chats list, lane-tagged Voice Focus transcripts**                   | Mobile, Web, Desktop        | Queued (Wave 1/2)                                  | Implement + verify `UX-07`                                            |
| `dash/PROMPT-RAIL.md`   | **Scrubbable Decision Rail** (preview without scroll jump, commit on release, no Markdown parse in drag) | Web, Desktop, Mobile        | Queued (Wave 2)                                    | Implement + verify `UX-08`                                            |
| `dash/PRINCIPLES.md`    | **Needs-You Queue + Honest State + `next_action.v1` explicit feedback**                                  | Full App                    | Feedback hooks ready on `RippleSwarmTopologyCard`  | Unify across Approvals + Needs-You dock (`UX-13`)                     |
| `dash#751`, `dash#752`  | DeX workspace panes + Density dials + Autotelic tactile physics/micro-detents                            | Desktop, Web, Mobile        | Queued (Wave 3)                                    | Measure via `A1`/`A2` tactile + 120Hz trace                           |

---

## 3. Running Locally

```bash
# 1. Run package unit tests for O15 receipt & climb scorer
pnpm --filter @t3tools/z0-ux-climb test

# 2. Run Tier-1 Chromium UX probes and emit JSON report
pnpm --filter @t3tools/web exec vp test run --project browser src/z0/ux-climb/fullAppUx.browser.test.tsx src/z0/openui/OpenUiAppCards.browser.test.tsx --reporter=json --outputFile=/tmp/z0-ux-vitest.json

# 3. Compute O15 UX receipt + deterministic A1/A2 bench scorecard
node packages/z0-ux-climb/bin/ux-climb.mjs --report /tmp/z0-ux-vitest.json
```
