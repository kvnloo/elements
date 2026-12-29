# FORK.md: kvnloo/elements

Fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code).

## Branch roles

| Branch                              | What it is                                               | Rules                                 |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------- |
| `main`                              | Exact copy of upstream                                   | Never commit here. Fast-forward only. |
| `staging`                           | Our code                                                 | Default target for all PRs.           |
| `backup/main-pre-ff-20261202` (tag) | Old `main` before the upstream reset                     | Read-only safety.                     |
| `port/<owner>/*`                    | MIT-licensed branches from other forks, kept for porting | Source only. Never merged as-is.      |

## What this fork adds

- Hermes Agent provider, behind a flag (port from NateWeav/t3code-hermes, MIT). See [Credits](#credits).
  - Landed: ACP provider, driver, adapter, text generation, usage, icons, and the shared ACP/provider-core hooks it needs. The `hermes` driver is disabled by default (`DEFAULT_DISABLED_PROVIDER_DRIVERS`); enable it per instance in settings.
  - Panels and cron-as-thread: Hermes Skills, Tasks (cron), and Memory (Hermes's own MEMORY.md and USER.md) panels on web (`/hermes`, Settings → Hermes) and mobile (`SettingsHermes`); `HermesSkillsService`, `HermesCronService`, `HermesMemoryService`, `HermesRunService`; the `hermesRun` field and `thread.hermes-run.set` command on the V2 thread. Everything is inert until an environment enables the `hermes` driver. The panels are English-only and exempt from the i18n lint rule (see `vite.config.ts`).
  - Not yet ported: the Hermes patch bundle (`hermesPatchFiles.generated.ts` is an empty stub), GitHub-release update lookup, Hindsight memory, gateway chat hubs, Kanban, cron notifications, and the legacy V1 `hermes_run_json` importer.
- z0live call mode for Android, behind `EXPO_PUBLIC_Z0LIVE=1` (port from kvnloo/dash, MIT). See [z0live call mode](#z0live-call-mode).
- Social Wave 1: GitHub social accounts, a tappable Collaborator Card on pull request and issue surfaces (web and mobile), a draft-only Draft DM, Pair in Guest Thread, and an optional Wavelength bridge. See [Social](#social).
- Social Wave 2 adds Settings → Wavelength on web and mobile, with an inbox for owed replies, Pulse for active builders, Radar for new repositories, and expandable playbooks on GitHub pull requests.

## Differences from upstream that aren't features

- **`packages/z0-brand/` (`@t3tools/z0-brand`)** owns the `elements` rebrand (`brand.json`, geometric `z0` SVG wordmark/icon sources, runtime string/catalog overrides with `Z0_BRAND_*` env overrides, and `scripts/apply-brand.mjs`). Upstream asset _filenames_, `@t3tools/*` workspace package names, Clerk/T3 Connect auth domains (`clerk.t3.codes`, `relay.t3.codes`), mobile default bundle IDs, `i18n/translations/*.json` catalogs, and the default `~/.t3` state directory remain unchanged so upstream syncs stay isolated.
  - Refresh generated branding, manifests, and raster icons after editing `packages/z0-brand/brand.json` or syncing upstream: `pnpm --filter @t3tools/z0-brand apply` (or `node packages/z0-brand/scripts/apply-brand.mjs`).
  - Verify zero branding drift in CI: `pnpm --filter @t3tools/z0-brand check` (`node packages/z0-brand/scripts/apply-brand.mjs --check`).
  - Apply `packages/z0-brand/workflows.patch` (`git apply packages/z0-brand/workflows.patch` using a `workflow`-scoped token) to enable auto-reapply in `.github/workflows/fork-sync.yml` (`kvnloo/elements`) and branding drift checking in `.github/workflows/fork-ci.yml`.
- `.github/workflows/fork-ci.yml` replaces upstream `ci.yml` on this fork. It is `ci.yml` with Blacksmith runners mapped to free GitHub-hosted runners (`ubuntu-24.04`, `macos-latest`). Upstream `ci.yml` is **disabled in repo Actions settings**, not edited, so syncs never conflict. Regenerate `fork-ci.yml` from `ci.yml` after a sync that changes it. This replaces fork commit 618e8ca7.
- **`packages/z0-intent/` (`@t3tools/z0-intent`)** is the intent ledger: `INTENT_LEDGER.yaml` records each product decision, the paths that own it and, for locked decisions, the test that keeps it true. `node packages/z0-intent/src/check.mjs` validates the ledger; `node packages/z0-intent/src/touched.mjs --base origin/staging` lists the decisions a change touches (paste it in the sync PR body); `node packages/z0-intent/src/cards.mjs` prints calibration cards for guessed decisions.
  - Apply `packages/z0-intent/workflows.patch` (`git apply packages/z0-intent/workflows.patch` using a `workflow`-scoped token) to enable the `z0_invariants` job in `.github/workflows/fork-ci.yml`, fix the `kvnloo/elements` repo gate in `.github/workflows/fork-sync.yml`, and switch `.github/workflows/fork-layout-baseline.yml` to `kvnloo/elements` report-only mode with per-PR delta output until `.github/fork-layout-baseline.txt` is re-based against a refreshed `origin/main`.
- `README.md` replaces the upstream header block via `<!-- z0-brand:start --> ... <!-- z0-brand:end -->` markers managed by `apply-brand.mjs`.

## z0live call mode

All new code lives in `apps/mobile/src/z0/` (fork-owned). The feature is off unless the build sets `EXPO_PUBLIC_Z0LIVE=1`; only the preview and nightly channel builds do. Tap **Call** (mic icon, thread header) to open `Z0Call`: pair with a z0live device link (`z0live://pair?url=…&token=…`, stored in expo-secure-store), mint `/v1/realtime/session` with `client: "t3code"`, talk over WebRTC to the provider, see the orb, captions and answering lanes, hang up. It is a separate transport and never touches the t3code server connection. v1 is call mode only; approvals by voice are v2.

Needs the z0live broker to accept `client: "t3code"` (today its enum is `lawnchair|assistant|dash|web`).

### Background calls (Android foreground service)

A call survives switching apps and locking the screen. `apps/mobile/modules/z0-call-service/` (fork-owned Expo module, autolinked; no upstream file touched) runs a `microphone`-type foreground service with an ongoing **Mute / Hang up** notification and a partial wakelock (4 h cap, renewed on each refresh). `src/z0/call-service.ts` starts it when a call goes live and stops it when the call ends; notification taps drive `hangUp()` / `setMuted()` in JS. Nothing stops the call on background. The service is only ever started when the flag is on, but the module's manifest (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, one `<service>`) merges into every Android build. Dash can reuse the module as is (copy the directory; rename the package if both apps need distinct ids).

### Touch points (upstream files edited)

| File                                                | Change                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `apps/mobile/package.json`                          | `react-native-webrtc` 155.0.1 (autolinked; no config plugin; `RECORD_AUDIO` already comes from `expo-audio`) |
| `apps/mobile/src/Stack.tsx`                         | import + `...Z0_SCREENS` in the root stack (empty when the flag is off)                                      |
| `apps/mobile/src/features/threads/ThreadHeader.tsx` | `useZ0CallAction()` pushes one header action (null when the flag is off)                                     |

`pnpm-lock.yaml` also changes. On a conflict take ours, then `pnpm install --lockfile-only --ignore-scripts`. Check the budget with `git diff origin/main...HEAD --stat -- . ':!apps/mobile/src/z0' ':!pnpm-lock.yaml' ':!FORK.md'` (at most 6 files).

Provenance and licenses for the Dash port are in `apps/mobile/src/z0/vendor/`.

## Social

Fork-owned code lives in `apps/server/src/social/`, `apps/web/src/components/social/`, `apps/mobile/src/features/social/`, `packages/contracts/src/social.ts` and `packages/client-runtime/src/state/social*.ts`. The social RPCs require `orchestration:operate` because profiles, drafts, feeds and playbooks can include private Wavelength data.

- Profiles come from the GitHub `user(login)` GraphQL query (cached about 5 minutes), normalized and deduped into `SocialAccountLink[]`. Drivers without `readUserSocialProfile` return no profile.
- Draft DM is human-in-the-loop. It generates, edits, copies, opens a deep link or hands off to Beeper. It never sends a DM, email or GitHub write.
- Open replies appear on the collaborator card on web and mobile. Selecting a reply opens the original conversation without marking it resolved.
- Open Wavelength from Settings → Code or the command palette and select the machine that runs the service. Inbox opens the original conversation, Pulse opens a collaborator card for a GitHub handle, and Radar opens the repository on GitHub. Refresh retries all three feeds independently. Each device can disable playbook lookups.
- Wavelength is optional. `WAVELENGTH_API_URL` (default `http://127.0.0.1:7742`) is called by the Elements server with a 1 s timeout. Background lookups pause for 30 s after a connection failure. Opening or refreshing the feeds retries immediately.
- Set `WAVELENGTH_RIPPLE_URL` and `WAVELENGTH_HERMES_MEETINGS_URL` on the Elements server to offer one-tap HTTPS room links to operators. A Wavelength profile can override them with `ripple_url` and `hermes_meetings_url`. Use operator-safe landing pages, never owner tokens. Opening a room does not invite anyone or include draft text. Stopped or paused contacts have no draft, room or guest pairing action.
- Pair in Guest Thread reuses the existing guest share. On web it needs a thread in scope. On mobile the PR and issue routes have no thread, so the button stays hidden until a surface passes `threadId`.
- Social paths are exempt from the i18n lint rule (see `vite.config.ts`).

Upstream touch points: `pullRequestPresentation.tsx`, `PullRequestDetailPanel.tsx`, `PullRequestTimelineTab.tsx`, `IssueDetailPanel.tsx` (web); `PullRequestRouteScreen.tsx`, `PullRequestTimeline.tsx`, `PullRequestDiscussionScreen.tsx`, `IssueRouteScreen.tsx` (mobile); the RPC wiring in `rpc.ts`, `ws.ts`, `server.ts`, `RpcAuthorization.ts`, `RpcInstrumentation.ts`; and the GitHub driver.

## History bridge

On 2026-12-02 `main` was reset to upstream `8d1f3d46`. Old `staging` (`16b1d929`, ~6100 commits behind) was joined with `git merge -s ours`, so its history and every open PR base stay reachable. The tree is upstream's plus the files listed above. Nothing was force-pushed.

## Syncing with upstream

Fast-forward `main` to upstream, then bring it in as a PR:

    git fetch origin
    git switch -c sync/upstream-YYYY-MM-DD origin/staging
    git merge origin/main        # README: take upstream + re-add the pointer line
    git push -u origin HEAD      # open a PR into staging

On a `pnpm-lock.yaml` conflict take upstream's, then run `pnpm install --lockfile-only`.

## Release / promotion

Cut from `staging` only when the owner says so.

## Credits

The z0live call mode is ported from [kvnloo/dash](https://github.com/kvnloo/dash) (MIT, same owner) at `f4e08e86` (`feat/voice-lanes-kit`).

The Hermes provider is ported from [NateWeav/t3code-hermes](https://github.com/NateWeav/t3code-hermes) (MIT, copyright retained). Source branches live at `port/NateWeav/*`.
