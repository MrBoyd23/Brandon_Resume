# Architecture

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, React Router v7, Vite 7.3 |
| Backend | Express 4, Nodemailer 10, better-sqlite3; `public/relay.php` (PHP) on the public host |
| Resume PDF | Puppeteer 25 (development only) |
| Styling | Vanilla CSS — global `styles.css` + CSS Modules per component |
| Testing | Vitest 5, Testing Library |
| Production | nginx (port 3500), static build + Express API on `127.0.0.1:5050`; static copy plus `relay.php` on the public host |

## Entry Flow

```
index.html (Vite entry)
  └─ src/index.js
       └─ App.js
            ├─ Header (eager)
            ├─ Experience (homepage, eager)
            └─ All other routes (React.lazy)
```

## Routing

Routes are **config-driven** — no manual route list in App.js.

1. `src/config/skillsConfig.js` defines:
   - `CUSTOM_SKILL_IDS` — Set of skill IDs with dedicated component files (45 today)
   - `codingSkills` — array of `{ id, label }` objects (23 skills)
   - `softwareSkills` — array of `{ id, label }` objects (22 skills)
   - `allSkills` — combined array with `category` tags ("coding" or "software")

2. `App.js` iterates `allSkills` to generate `<Route>` elements. Each skill ID is checked against `CUSTOM_SKILL_IDS`:
   - **Match** — renders the lazy-loaded component from the `customComponents` map
   - **No match** — renders the generic `SkillDetail` placeholder

Adding a new skill requires only config + component changes. See [skill-page-guide.md](skill-page-guide.md).

## Lazy Loading

All routes except Experience (homepage) and Header use `React.lazy()`:

- Each lazy route is wrapped in `<Suspense fallback={<PageLoader />}>`
- `PageLoader` renders a shimmer skeleton animation
- `src/config/skillPreloads.js` defines priority skill preloaders for faster navigation

## Error Handling

A class-based `ErrorBoundary` component provides two layers:

- **App-level** — wraps the entire Router, catches catastrophic failures
- **Route-level** — wraps each individual route, isolates per-page errors

The boundary renders a "Try Again" reset button and accepts a custom `fallback` prop.

## Component Inventory

| Component | File | Purpose |
|---|---|---|
| `App` | `src/App.js` | Router, route generation, analytics tracker |
| `Header` | `src/components/Header.js` | Sticky header with data-driven nav |
| `Experience` | `src/components/Experience.js` | Homepage — work history timeline |
| `Skills` | `src/components/Skills.js` | Skills overview with accordion categories |
| `Coding` | `src/components/Coding.js` | Category nav for coding skills |
| `Software` | `src/components/Software.js` | Category nav for software skills |
| `Education` | `src/components/Education.js` | Education page |
| `Certifications` | `src/components/Certifications.js` | Certifications section |
| `QrCode` | `src/components/QrCode.js` | QR code connect section |
| `QrRedirect` | `src/components/QrRedirect.js` | Forwards `/q/:slug` on static hosts |
| `NotFound` | `src/components/NotFound.js` | 404 catch-all |
| `PageLoader` | `src/components/PageLoader.js` | Suspense fallback skeleton |
| `ErrorBoundary` | `src/components/ErrorBoundary.js` | Error isolation with retry |

## Custom Hooks

| Hook | File | Purpose |
|---|---|---|
| `useDocTitle` | `src/hooks/useDocTitle.js` | Sets document title to `"<Name> \| Brandon Boyd"`, restores default on unmount |
| `useScrollReveal` | `src/hooks/useScrollReveal.js` | IntersectionObserver scroll-reveal animation with stagger. Respects `prefers-reduced-motion` |

## Express Backend

Located in `server/`; its dependencies are in the root `package.json` (one lockfile, which the deploy installs).
`server/app.js` builds the app, `server/server.js` loads the environment and listens on `127.0.0.1`.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health/live`, `/api/health/ready` (also `/health/*`) | GET | Liveness and readiness; `ready` names missing variables. `/api/health/ready` is the address monitored on the LAN (`docs/ci-workflows.md`) |
| `/api/weather` | GET | Weather for five fixed cities (30-minute cache) |
| `/api/tmdb/...` | GET | Allowlisted TMDB lookups only (10-minute cache) |
| `/api/contact` | POST | Contact form — reCAPTCHA check, then SMTP; waits up to 45 s for the mail server and answers 504 if it times out (nginx needs a longer read timeout for this path) |
| `/q/:slug` | GET | QR code redirect with scan analytics logging |
| `/api/qr/stats` | GET | QR scan summary; needs `Authorization: Bearer $QR_STATS_TOKEN` |

API keys and mail settings stay on the server: in production they belong in
`/etc/resume/resume.env`, which systemd loads for `resume.service` (see
`deploy/resume.service.example`). `server/server.js` also reads a `.env` in the checkout, meant for
local work; it never overrides a value that is already set, so changing a value there does not update
the running service. After changing `/etc/resume/resume.env`, restart the service.
Logs are one JSON object per line with a `request_id`.

Additional features:
- SQLite database (`qr.db`, WAL mode) for QR tracking
- Bot detection via User-Agent regex matching
- Privacy-preserving IP logging (SHA-256 with salt)
- DataTracker integration for error reporting and heartbeat (5-minute interval)

Pages call the API through `src/lib/api.js`. `npm run build` ends with
`scripts/check-bundle-secrets.js`, which fails the build if a secret could ship to browsers. It also fails the build when the four `REACT_APP_GITHUB_*` public settings are missing or empty (skipped when `CI` is set), so a missing `.env` stops a deploy instead of shipping links such as `https://github.com/undefined`.

## Public host relay

The public host has no Node backend. There `/api/...` answers with the app's HTML, so
`src/lib/api.js` retries weather, TMDB and contact calls against `public/relay.php`
(`relay.php?path=/weather`, `?path=/tmdb/...`, `?path=/contact`, `?path=/health`). The relay mirrors
`server/routes/proxy.js` (allowlist) and `server/routes/contact.js` (validation, reCAPTCHA, mail);
change them together. It limits requests, caches lookups, sends mail over SMTP with TLS required (waiting up to 45 s, 504 on timeout; `SMTP_PORT` 465 or 587) and
writes one JSON error line per failure to the host's PHP error log. `?path=/health` names the first
problem (for example `key_file_not_found` or `key_file_incomplete`), never a path or value.

`/q/:slug` QR links are forwarded by `src/components/QrRedirect.js` only when `REACT_APP_API_BASE`
names a separate API host; without it the page says the link is unavailable. On the LAN, nginx sends
`/q/` to the backend.

| Keys live in | Used by |
|---|---|
| `/etc/resume/resume.env` on the production server (keys and mail settings; restart after a change) | the Node backend (LAN) |
| `/home/<account>/resume-secrets.php` on the public host, outside `public_html`, mode 600 (keys and mail settings) | `relay.php` |

To set up the public file, copy `public/resume-secrets.example.php` there and fill it in on that
host. The relay keeps its cache in `resume-relay-cache/` beside it. When a key changes, change both files.

## Build Pipeline

| Command | Action |
|---|---|
| `npm start` / `npm run dev` | Vite dev server on port 3210 |
| `npm run build` | Production build to `build/` |
| `npm test` | Vitest test suite |
| `npm run generate-resume` | Regenerate the committed resume PDF (first run `npx puppeteer browsers install chrome`) |
| `npm run server` | Express backend on port 5000 |

Vite config (`vite.config.mjs`):
- JSX in `.js` files via esbuild loader
- Dev proxy: paths below `/api/`, and `/q/`, forward to `http://localhost:5000` (`/api` itself is a page)
- `envPrefix: 'REACT_APP_'` (legacy CRA convention)
- No sourcemaps in production

## Production (nginx)

- Serves static build on port 3500
- SPA fallback: `try_files $uri $uri/ /index.html`
- Gzip compression for text, CSS, JS, JSON, XML, SVG, woff2
- Static assets (`/static/`): 1-year cache; images/fonts: 30-day cache
- `index.html`: `no-cache` header
- `/api/` and `/q/` proxied to Express backend on port 5050; exact matches serve the `/api` page
- `deploy/nginx.conf` is a reference copy: the live server configuration is managed on the server
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`

## Ansible Playbooks

`scripts/Ansible/` is not part of the build. The `/ansible` page lists the files in `scripts/Ansible/playbooks/` from the GitHub contents API (sub-folders are not listed). Setup and usage: `scripts/Ansible/README.md`.

## Google Analytics

- Tag: `G-PCR1VN8WRP`
- Loaded via deferred `<script>` in `index.html`
- Page views tracked by `useGtagPageView` hook in App.js on every route change
- Initial page view suppressed (`send_page_view: false`) to avoid double-counting
