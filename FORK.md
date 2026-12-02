# FORK.md: kvnloo/t3code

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

## Differences from upstream that aren't features

- `.github/workflows/fork-ci.yml` replaces upstream `ci.yml` on this fork. It is `ci.yml` with Blacksmith runners mapped to free GitHub-hosted runners (`ubuntu-24.04`, `macos-latest`). Upstream `ci.yml` is **disabled in repo Actions settings**, not edited, so syncs never conflict. Regenerate `fork-ci.yml` from `ci.yml` after a sync that changes it. This replaces fork commit 618e8ca7.
- `README.md` differs from upstream by one pointer line.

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

The Hermes provider is ported from [NateWeav/t3code-hermes](https://github.com/NateWeav/t3code-hermes) (MIT, copyright retained). Source branches live at `port/NateWeav/*`.
