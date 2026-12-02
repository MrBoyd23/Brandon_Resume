# Resume Server-Held Secrets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keys live only on the server, the contact form really sends, and a build fails if a secret would ship.

**Architecture:** The existing `server/` Express code becomes a testable app installed from the single root lockfile. The React pages call same-origin `/api/...`. A `postbuild` script guards the bundle.

**Tech Stack:** Node 22, Express 4, better-sqlite3 11, express-rate-limit, nodemailer 10, Vitest 5, React 18, Vite 7.

**Spec:** `docs/superpowers/specs/2026-12-02-resume-secrets-backend-design.md` (its "Corrections from the builder check" section overrides earlier sections).

## Global Constraints
- Two PRs: **PR A** = Tasks 1–4 (`feature/resume-backend`), **PR B** = Tasks 5–7 (`feature/resume-frontend-api`). Merge = deploy to Automations; the public BrandonBoyd copy is a manual sync.
- PR A merges only after Automations confirms: Node version, `better-sqlite3` installs under `npm ci`, free port, service user, DB write access, restart step, `qr.db-wal`/`-shm` protected.
- PR B merges only after `/api/health/ready` returns its JSON on Automations **and** on the public domain, and the BrandonBoyd copy cannot receive the new build before that.
- Commit/merge is authorized for this work once confirmed and tested. A failed or skipped essential check means stop and report. Key rotation and server cleanup are not authorized.
- Never print, log or commit secret values. Do not read `.env` values into output.
- No SSH, no manual deploy. Leave `public/Brandon_Boyd_Resume.pdf` in the main checkout untouched.
- Commits: `type: description`, with the session's attribution lines. Never squash.
- `ci-quality-gate-skill` and `copilot-review-skill` before each PR; semgrep is unavailable, report it as skipped. `format:check`/`lint:css` debt predates this work.

## Review Focus
1. Server env var missing (no TMDB/weather/captcha/SMTP): that route answers 503 with a plain error, `ready` is 503, process stays up. Test in Tasks 2–3.
2. Upstream timeout or non-200: 502, nothing cached, no key or upstream URL in body or logs. Task 2.
3. Newlines in contact `name`/`subject`/`email`: cannot add mail headers. Task 3.
4. `/api/` unreachable and the SPA's HTML comes back with 200: pages show "unavailable", form never shows success. Tasks 5–6.
5. Search text with `&`, `#`, `../`: encoded as a query value, never changes the upstream path. Task 2.

## File Structure
- `server/app.js` — `createApp(deps)`; middleware, health, mounts routers
- `server/server.js` — loads env, builds real deps, listens
- `server/lib/log.js`, `server/lib/cache.js`, `server/lib/report.js`
- `server/routes/proxy.js` (weather, TMDB), `routes/contact.js`, `routes/qr.js`
- `server/*.test.js` — node-environment tests
- `scripts/check-bundle-secrets.js` + test

---

### Task 1: App skeleton, single lockfile, health, QR
**Files:** Create `server/app.js`, `server/lib/log.js`, `server/lib/report.js`, `server/routes/qr.js`, `server/app.test.js`; rewrite `server/server.js`; modify `package.json`; delete `server/package.json`, `server/package-lock.json`; regenerate `public/Brandon_Boyd_Resume.pdf` (worktree only).

**Interfaces — Produces:** `createApp({ env, db, fetchImpl, sendMail, log }) -> express.Application`; `log(level, message, fields)` writing one JSON line with `timestamp, level, service:"resume", request_id, message`; `report(env, fetchImpl, message, opts)`; `qrRouter({ env, db, log })`; `openDb(path)` exported from `routes/qr.js` (existing schema and the two seed rows unchanged).

- [ ] Write tests (`// @vitest-environment node`, listen on port 0, in-memory db):
  `GET /health/live` and `/api/health/live` → 200 `{status:"ok"}`; `/api/health/ready` → 200 `{status:"ready"}` with full env, 503 `{status:"not_ready",missing:[names]}` otherwise; `GET /q/card` → 302 to `https://resume.brandonaboyd.com/` and one scan row; `/q/nope` → 404; `/api/qr/stats` → 401 without token, 401 when `QR_STATS_TOKEN` unset, 200 with `Authorization: Bearer <token>`; response carries `X-Request-Id`, echoing a supplied one matching `^[\w-]{1,64}$`; `/api/resume` → 404.
- [ ] Run `npx vitest run server` — expect FAIL (modules missing).
- [ ] Implement. `express.json({limit:"16kb"})`; error handler logs stack and `error_type`, returns `{error, request_id}`; `trust proxy` = `loopback`; client IP = `cf-connecting-ip` || `req.ip`; listen on `127.0.0.1:${SERVER_PORT||5000}`; keep the DataTracker heartbeat in `server.js`; `QR_DB_PATH` defaults to `server/qr.db`; refuse default salt: missing `QR_IP_SALT` counts as not ready.
- [ ] `package.json`: add `express@^4`, `better-sqlite3@^11`, `dotenv`, `express-rate-limit` to dependencies; move `puppeteer` and the `@testing-library/*` packages to devDependencies; remove `prebuild` and `server:install`. Run `npm run generate-resume` first on the unchanged `resume-builder.js`, render both PDFs, compare visually, commit the fresh one.
- [ ] `npm install && npx vitest run && npm audit` — all pass, 0 vulnerabilities.
- [ ] Commit `feat: add testable resume backend with health checks`.

### Task 2: Weather and TMDB proxy
**Files:** Create `server/lib/cache.js`, `server/routes/proxy.js`, `server/proxy.test.js`; modify `server/app.js`.

**Interfaces — Produces:** `proxyRouter({ env, fetchImpl, log })`; env `WEATHER_API_KEY`, `TMDB_ACCESS_TOKEN`.
- `GET /api/weather` → `{cities:[{display,state,timezone,tempmax,tempmin,temp,conditions,icon}]}`, the five cities from `api2.js`; TTL 30 min.
- `GET /api/tmdb/{movie/top_rated, tv/top_rated, person/popular}`, `/search/{movie|tv|person}?query=` (1–100 chars), `/movie/:id` (adds `append_to_response=release_dates,credits`), `/tv/:id` (`content_ratings,credits`), `/person/:id/combined_credits`; `:id` matches `^\d{1,10}$`; upstream JSON passed through; TTL 10 min; cache max 500 entries. Bearer token only, no `api_key`.
- Rate limits per IP per 10 min: TMDB 300, weather 60.

- [ ] Tests: each route builds the expected upstream URL; unlisted path (`/api/tmdb/account`) → 404 with no fetch; bad id/empty/101-char query → 400; `query=a%26api_key%3Dx%23../` stays one encoded `query` value; second call is cached; upstream 500 or thrown timeout → 502, not cached, body and logs contain no token/key; missing key → 503; 61st weather call → 429.
- [ ] Run, expect FAIL. Implement with `AbortSignal.timeout(8000)`. Run, expect PASS.
- [ ] Commit `feat: proxy weather and tmdb through the server`.

### Task 3: Contact endpoint
**Files:** Create `server/routes/contact.js`, `server/contact.test.js`; modify `server/app.js`, `server/server.js`.

**Interfaces — Produces:** `POST /api/contact` JSON `{name,email,phone,subject,message,inquiryType,captchaToken}` → 200 `{ok:true}`; errors `{error, request_id}`. `contactRouter({ env, fetchImpl, sendMail, log })`; env `RECAPTCHA_SECRET_KEY`, `SMTP_HOST/PORT/USER/PASS`, `CONTACT_RECIPIENT`.
- Limits: name 1–100, email 3–254 and address-shaped, phone 0–30, subject 0–150, message 1–1200; `inquiryType` one of `Praise Submission|Technical|Resume Inquiry|General Request`. Single-line fields reject `\r\n`. `replyTo` = email. 5 per hour per IP.

- [ ] Tests: valid → 200, one mail; each bad field → 400, no mail; CRLF in name/subject/email → 400; captcha false or siteverify error → 400/502, no mail; `sendMail` throws → 500 and report called; missing env → 503; 6th request → 429.
- [ ] Run FAIL, implement, run PASS. Commit `feat: add verified contact endpoint`.

### Task 4: Config, docs, PR A
**Files:** `.env.example`, `nginx.conf`, `vite.config.mjs` (proxy `/api`, `/q/`, `/health`), `docs/architecture.md`, create `deploy/resume.service.example`; local-only `CLAUDE.md` (gitignored).
- [ ] `.env.example`: public block (`REACT_APP_GITHUB_USERNAME/REPO/API_BASE/RAW_BASE`, `REACT_APP_RECAPTCHA_SITE_KEY`, `REACT_APP_GA_MEASUREMENT_ID`); server block (every Task 1–3 var, `QR_STATS_TOKEN`, `SERVER_PORT`). Old `REACT_APP_WEATHER/TMDB` names stay until PR B.
- [ ] Example unit uses `EnvironmentFile=/etc/resume/resume.env`; port and user as confirmed by Automations.
- [ ] Clean copy: `npm ci && npm test && npm run build`; start server with dummy env, `curl` health and `/q/card`. Run both review skills.
- [ ] Gate on Automations answers (Global Constraints); send them the unit, env var **names**, nginx locations. Then PR, checks, merge; confirm deploy with Automations.

### Task 5: Frontend uses `/api`
**Files:** new branch from `main`; modify `src/components/skills/api2.js`, `api3.js`; create `src/lib/api.js`, `src/lib/api.test.js`; `package.json` (remove `axios`).
**Interfaces — Produces:** `apiGet(path) -> Promise<object>`, `apiPost(path, body) -> Promise<object>`; both throw on non-2xx or non-JSON content type.
- [ ] Tests: 200 JSON resolves; 200 `text/html` rejects; 500 rejects.
- [ ] Implement; replace all TMDB and weather fetches, remove `API_KEY`/`ACCESS_TOKEN`, pass search text through `encodeURIComponent`; keep existing error boxes.
- [ ] Test, commit `refactor: load weather and tmdb data from the api`.

### Task 6: Real contact form
**Files:** modify `src/components/skills/html.js`; create `src/components/skills/html.test.js`.
- [ ] Tests (mock `react-google-recaptcha`): success shown only after 200 JSON and body includes `captchaToken`; rejected request shows the existing error with the mailto link and keeps typed values.
- [ ] Replace the TODO block with `apiPost('/api/contact', …)`; remove attachment state, field and the page text that describes it; reset captcha after each attempt.
- [ ] Test, commit `fix: send contact form messages`.

### Task 7: Bundle guard, docs, PR B
**Files:** create `scripts/check-bundle-secrets.js`, `scripts/check-bundle-secrets.test.js`; `package.json` (`postbuild`); `.env.example`, docs, local `CLAUDE.md`.
**Interfaces — Produces:** `check({ srcDir, buildDir, env }) -> string[]` findings; CLI exits 1 if non-empty, printing names and files only.
- Rule 1: `import.meta.env.REACT_APP_X` read in `src/` with X outside the Task 4 public list fails (comment lines and quoted samples ignored).
- Rule 2: values of `WEATHER_API_KEY, TMDB_ACCESS_TOKEN, TMDB_API_KEY, RECAPTCHA_SECRET_KEY, SMTP_PASS, DATATRACKER_TOKEN, QR_IP_SALT, QR_STATS_TOKEN` (also with `REACT_APP_` prefix), length ≥ 12, found in `build/` fail.
- Rule 3: JWT-shaped string (`eyJ…{20,}.…{20,}.…{10,}`) in `build/` fails.
- [ ] Tests: planted value/JWT/forbidden read each fail; `github.js` code sample and public mailto pass; output never contains the value.
- [ ] Implement, add `postbuild`, remove old key names from `.env.example`. `npm run build` passes with the real local `.env`; grep of `build/` for the three old key values finds nothing (report names only).
- [ ] Review skills; gate on `/api/health/ready` on both hosts; PR, merge, verify live bundle, tell owner to sync BrandonBoyd, rotate, and clean up.
