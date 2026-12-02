# Design: Resume — server-held secrets and a real backend

## Context / why
Security scans keep flagging Brandon's Resume and keys keep needing rotation. Goal: secrets never reach the browser, git, or a scanned web directory; what is scanned matches what runs; these failures can't silently return. Size: a **project**.

Verified today:
- Weather key, TMDB key and TMDB token are inlined into the built JS (`api2.js`, `api3.js` read `import.meta.env.REACT_APP_*`).
- `.env` has `REACT_APP_RECAPTCHA_SECRET_KEY` (public prefix on a secret; not in bundle today).
- Contact form (`src/components/skills/html.js` `handleSubmit`) sends nothing and reports success.
- Per Automations: no Resume backend runs; nginx `/api/` points at :5000 (AllADaStocks' listener); `server/` is never installed; legacy `/var/www/resume/my-resume-app/` holds stale `node_modules` and a `.env`.
- Public `/q/check` returned 200, so live nginx differs from `nginx.conf` or QR redirects aren't working.
- PR #18 (react-router + terser) is open, verified, unmerged.

## Goals / non-goals
Goals: no secret in bundle; secrets outside `/var/www`; one lockfile; live weather/TMDB, contact mail and QR tracking actually work; a failing build when a secret leaks.
Non-goals: new CI/CD or changing the deploy mechanism beyond restarting this service; fixing existing format/CSS lint debt; visual redesign; `publish.sh`/`auto-commit.sh`.
Anti-goals: an open proxy anyone can use to spend the keys; a form that claims success on failure.
Honest limit: new dependency advisories will still appear over time; this reduces surface and false/stale findings.

## Deployment constraints (from both CLAUDE.md files)
- Merge to `main` is the deploy (fleet poller, tier 3). Today: root `npm ci` on lockfile change, `npm run build`, rsync into `my-resume-app/build/`, nginx reload on port 3500. No service exists. A restart step is a pipeline change for Automations (owner has asked for their help).
- Protected files are `.env*`, `Thumbs.db`, `server/qr.db`; ask Automations to also protect `qr.db-wal` / `qr.db-shm` (gitignored, not in that list). `npm ci` removes `node_modules` under a running service, so restart must follow a successful install.
- **BrandonBoyd (owner, today):** it is the public server where the domain lives; the Automations/LAN copy is where the site will live in future. The copy to BrandonBoyd must remain part of deployment (manual "Deploy To BrandonBoyd?" step in `restart-sites.sh`). Merging alone therefore does not update the public site. (Automations earlier described a vhost for the domain on its side; which host answers today is to be confirmed.)
- **Chosen method (my call, owner delegated):** one Resume service and one set of keys on Automations; BrandonBoyd serves the static copy and forwards `/api/` and `/q/` to it over a private link only. Future cutover then needs no key migration. If no private link exists, stop and bring the owner the alternative (run the service on BrandonBoyd until cutover); never expose the service openly.
- The BrandonBoyd copy must not receive the new frontend until its `/api/` forwarding is verified. Keys are rotated only after the public copy no longer ships them.
- Update `Resume/CLAUDE.md` Production/Deployment sections (adds a service, drops the `server/` lockfile note).

## Approaches
- **Merge server deps into root (chosen):** one lockfile the poller already installs; scans match runtime. Cost: build and runtime deps share a list; deploy needs a service restart.
- Keep `server/` lockfile and extend the pipeline: two finding sets and a special case that can drift. Rejected.
(Scope choice, made earlier: real backend, over fully static or third-party services.)

## Design
**Secrets**
- Runtime secrets in `/etc/resume/resume.env` (root:root 600), loaded by systemd `EnvironmentFile`: `WEATHER_API_KEY`, `TMDB_ACCESS_TOKEN`, `RECAPTCHA_SECRET_KEY`, `SMTP_*`, `CONTACT_RECIPIENT`, `DATATRACKER_*`, `QR_IP_SALT`, `SERVER_PORT`.
- Repo/server `.env` keeps only public build values (`REACT_APP_GITHUB_*`, `REACT_APP_RECAPTCHA_SITE_KEY`, `REACT_APP_GA_MEASUREMENT_ID`). Local dev: server reads a gitignored `.env`; update `.env.example`.
- TMDB uses the bearer token only; the v3 API key is retired.

**Backend** (code stays in `server/`, so protected `server/qr.db` path is unchanged; delete `server/package.json` + lockfile)
- `GET /api/weather`: the fixed 5 cities, cached 30 min.
- `GET /api/tmdb/...`: explicit routes only (top rated movie/tv, popular people, search movie/tv/person, movie/tv detail, person credits); validated ids/query; cached; rate limited. No pass-through path.
- `POST /api/contact`: verify reCAPTCHA server-side, validate and length-limit fields, strip header newlines, rate limit, honest errors.
- `GET /q/:slug` unchanged; `/api/qr/stats` requires a token. Remove unused `/api/resume` (static PDF is served).
- `/health/live`, `/health/ready`, JSON logs with `request_id` (repo standing standards); keep `reportError`.
- Split into `server/app.js` (testable) + `server/server.js` (listen); listen on 127.0.0.1.

**Frontend**
- `api2.js` / `api3.js` call `/api/...`; drop `axios` if unused afterwards.
- Contact form posts to `/api/contact`; remove the attachment field (my call: avoids upload handling and abuse; email link stays).

**Dependencies**
- Root gets express, better-sqlite3, dotenv, express-rate-limit; body-parser replaced by `express.json()`.
- `puppeteer` moves to devDependencies; remove the `prebuild` PDF hook; PDF is generated locally and committed (my call: builds stop rewriting a tracked file, a likely but unconfirmed cause of the earlier `dirty_tree` deploy failures).

**Guards**
- `scripts/check-bundle-secrets.js` as `postbuild`: fail on any `REACT_APP_` name in `src/` outside a public allowlist; fail if any non-allowlisted env value or a JWT/`key=`-style literal appears in `build/`. Prints names and files, never values.
- Tests for server routes (allowlist, validation, captcha failure, mail failure) and for the guard.
- Update `CLAUDE.md`, `docs/architecture.md`, `.env.example`, `nginx.conf`.

## Rollout (order matters; merge = deploy)
**Authorization (owner, during planning):** commit and merge these updates once each is confirmed and tested; if server-side configuration is needed, ask the Automations session for help and the owner side handles it. This covers this work only (including PR #18); a failed or skipped essential check, or an unready server prerequisite, means stop and report instead of merging.

0. Merge PR #18.
1. Ask Automations (read-only): Node version, free port, live nginx vhost, whether better-sqlite3 installs, how to add a restart.
2. PR A — backend, merged deps, health, tests. Frontend untouched, no visitor-visible change.
3. Owner / Automations on server: env file, `resume.service`, nginx `/api/` + `/q/` to the new port, restart in the deploy step. Confirm `/health/ready` from outside.
4. PR B — frontend switch, contact form, guard, docs.
5. Owner rotates weather, TMDB, reCAPTCHA secret, SMTP (precaution); new values only in `/etc/resume/resume.env`; restart.
6. Server cleanup (owner approval): legacy `my-resume-app/node_modules`, `server/node_modules`, legacy `.env`, secrets in `/var/www/resume/.env`, old built assets. Keep `my-resume-app/build/`.
7. Rescan in DataTracker.

Claude never SSHes or deploys; server steps belong to the owner/Automations.

## Corrections from the builder check (override the sections above)
- **Guard:** match real `import.meta.env.X` reads only (code samples such as `github.js:63` don't count); scan `build/` for named secret variables with a minimum length, plus JWT patterns. Never match public values such as the contact mailto.
- **Health:** expose as `/api/health/live` and `/api/health/ready` too; assert on the JSON body, since unproxied paths fall through to the SPA with 200.
- **reCAPTCHA rotation** is a new key pair: update the public site key in the server `.env`, rebuild (needs a merge), and the secret in `resume.env` together.
- **PDF:** before removing `prebuild`, regenerate from current `resume-builder.js`, visually compare, and commit that, so the live PDF doesn't regress. Keep the existing uncommitted PDF out of PR #18.
- **Env:** add `QR_STATS_TOKEN` (Bearer; refuse if unset); add `REACT_APP_GITHUB_*`/GA names to `.env.example`; check GA ID in `index.html`.
- **Proxy:** use `CF-Connecting-IP`/trust proxy for limits; allow ~21 TMDB calls per list view (or aggregate server-side).
- **Hard gate before PR A merges:** Automations confirms Node version and that `better-sqlite3` installs (a failed `npm ci` breaks deploys); also service user, working directory, DB write access, restart permission, `-wal`/`-shm` protection.
- `CLAUDE.md` is gitignored: update it locally, not in a PR.
- Owner's commit/merge authorization does not cover key rotation or server cleanup.
- semgrep isn't installed/logged in; report that gate as skipped.

## After approval
Copy this design to `docs/superpowers/specs/2026-12-02-resume-secrets-backend-design.md`, then use `superpowers:writing-plans`. Merge PR #18 first.

## Verification
`npm ci && npm test && npm run build` in a clean copy; `npm audit` clean; guard fails on a planted fake secret; local server + Vite proxy: weather, TMDB, contact (test SMTP) and `/q/card` work; after deploy: `curl` health and endpoints, grep the live bundle for key patterns, DataTracker rescan. `ci-quality-gate-skill` and `copilot-review-skill` before each PR (semgrep isn't installed; will say so).

## Left to builder
Cache implementation, rate-limit numbers, log helper shape.
