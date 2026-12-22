# GitHub Checks

All run weekly on Sunday (Arizona time). They have `workflow_dispatch` and no `pull_request` or
`push` triggers. They run on schedule. Only the owner may start one by hand, including by answering
yes to a prompt in server-ops; Claude sessions never start runs. A failed check fails the run, and
a change to the site updates the matching workflow in the same change.

| Workflow | Sunday MST (cron, UTC) | Question | Runs |
|---|---|---|---|
| `pre-deploy-check.yml` (the gate) | 04:19 (`19 11 * * 0`) | Is `main` safe to deploy? | `scripts/ci/gate.sh` |
| `security-audit.yml` | 04:29 (`29 11 * * 0`) | Known vulnerabilities or secrets? | `scripts/ci/security.sh` |
| `live-site-check.yml` | 04:39 (`39 11 * * 0`) | Does the public site work and leak nothing? | `scripts/ci/live-check.mjs` |

Scheduled runs only see `main`. **Before asking to merge a branch, run the gate on it locally:**

```bash
scripts/ci/gate.sh              # SKIP_NGINX=1 if nginx is not installed
scripts/ci/security.sh          # needs semgrep 1.187.0 and gitleaks 8.30.1 on PATH
node scripts/ci/live-check.mjs  # public site; SITE_URL overrides the address
```

## Two status checks

| Check | Covers | Runs | Owner |
|---|---|---|---|
| Public | The public site: pages, scripts, public settings, secrets, old leaked files, stale home page, `relay.php` health | GitHub, weekly (`live-site-check.yml`) | This repo |
| LAN (live since 2026-12-02) | `/api/health/ready` (HTTP 200 with `"status":"ready"`, no redirects) and the front page `/` | Automations' health-check runner, every 5 minutes | Automations |

The LAN check alerts after two failures in a row (about 10 minutes), and again on recovery, to the
deploy pipeline's Discord channel and the DataTracker error channel. It is also the post-deploy
health check. Whether a missed backend heartbeat in DataTracker notifies anyone is not verified.

The public host has no Node backend, so the public check does not test it. Changes to the
LAN check go to Automations through Sites Management; this repo adds no timers or crons for it, and
no private address is recorded here. When the public domain gets a route to the backend, restore a
backend readiness test in `scripts/ci/live-check.mjs`.

## What a failure means

The gate also needs `php` on PATH (for `php -l` and the relay tests).

| Check | Meaning and action |
|---|---|
| `one-lockfile` | A second lockfile appeared; the deploy installs only the root one |
| `build-leaves-tree-clean` | The build edits a tracked file, which blocks the next deploy (`dirty_tree`) |
| `relay-syntax` | A PHP file in `public/` does not parse, or `php` is missing |
| `relay` | The public relay is shown as text, its key file is missing or incomplete, or it lacks curl or a writable folder; open `relay.php?path=/health` for the reason |
| `server-smoke` | The backend does not start or answer its health and QR routes |
| `nginx-config` | `deploy/nginx.conf` has a syntax error (the live server config is managed separately) |
| `dependency-audit` | An npm advisory of any severity |
| `lint-css`, `lint-format` | Lint debt rose above `.github/lint-baseline.json`; lower the numbers as debt is fixed |
| `semgrep`, `gitleaks` | A code or secret finding; a leaked secret must be rotated, not just deleted |
| `public-config` | The public build was made without its `REACT_APP_*` public settings: a script contains `undefined/repos`, or a link such as `https://github.com/undefined` |
| `leaked-files` | Old files that carried API keys are still downloadable; delete them on the host |
| `stale-home` | `/` serves an older build than a cache-busted request; purge the host cache |

Each check prints one JSON line; failed runs keep their log for seven days. Matched secret values
are never printed. Not covered: type checking (no TypeScript) and ESLint (not configured).

GitHub may start scheduled runs late, and pauses schedules in a public repository after 60 days
without activity.
