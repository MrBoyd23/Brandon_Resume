# Brandon Anthony Boyd — Resume Site

Personal resume and skills showcase site built with React, served via nginx on WHM/cPanel.
Live at **[resume.brandonaboyd.com](https://resume.brandonaboyd.com)**

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, React Router v7 |
| Styling | CSS Modules + Global CSS |
| Backend | Express (weather and TMDB proxy, contact mail, QR tracking); `public/relay.php` on the static public host |
| Resume Generation | Puppeteer (committed PDF) |
| Deployment | nginx, WHM/cPanel |
| Fonts | Space Grotesk, IBM Plex Sans, IBM Plex Mono (Google Fonts) |

---

## Project Structure

```
.
├── src/                     # React app (components, css, config, hooks, lib)
├── server/                  # Express backend: API, contact mail, QR tracking
├── public/                  # Static assets, including the committed resume PDF
├── scripts/
│   ├── Ansible/             # Playbooks shown on the Ansible page
│   ├── Bash_Scripts/        # Scripts shown on the Bash Scripting page
│   ├── resume/              # Resume PDF generator
│   └── gen_qr.sh            # QR code asset generator
├── deploy/                  # nginx config and service unit example
├── CHANGELOG.md             # Major changes by date
├── docs/                    # Architecture, design system, contributing guide
├── index.html               # Vite entry page
├── vite.config.mjs
└── package.json             # One lockfile for the app and server; formatter/lint config
```

---

## Local Development

### 1. Install dependencies

```bash
npm install
```

### 2. Environment variables

Copy `.env.example` to `.env` and fill in values. The example file lists every setting:

- `REACT_APP_*` settings are public: anything with that prefix can end up in the browser bundle, so
  it must never hold a secret.
- Everything else (weather, TMDB, reCAPTCHA secret, SMTP, QR and error reporting settings) is read
  only by the backend.

### 3. Start the React dev server

```bash
npm start
```

Runs on [http://localhost:3210](http://localhost:3210).
Calls below `/api/` and `/q/` are proxied to the Express server on port 5000 (`/api` itself is a page).

### 4. Start the Express backend

In a separate terminal:

```bash
npm run server
```

Runs on [http://localhost:5000](http://localhost:5000).

---

## Building for Production

```bash
npm run build
```

The resume PDF in `public/` is committed. After editing `scripts/resume/resume-builder.js`, run
`npm run generate-resume` and commit the new PDF.

### Deploy

Merging a pull request into `main` deploys the site: the server builds it, restarts the backend and
copies the build to the public host. Nothing is copied or restarted by hand.

---

## Public Host

The public domain serves a copy of the static build and has no Node backend. There, weather, TMDB
and contact calls go to `public/relay.php`, which reads its keys and mail settings from a private file
outside the web folder. Setup: copy `public/resume-secrets.example.php` there and fill it in on that
host. Details: [docs/architecture.md](docs/architecture.md#public-host-relay).

---

## Resume Download

The **Download Resume** button serves the committed `public/Brandon_Boyd_Resume.pdf`.
After editing `scripts/resume/resume-builder.js`, regenerate it and commit the result:

```bash
npx puppeteer browsers install chrome   # first time only
npm run generate-resume
```

---

## Pages & Routes

| Route | Component | Description |
|---|---|---|
| `/` | `Experience.js` | Homepage: professional timeline |
| `/experience` | `Skills.js` | Skills overview, project cards, sites built |
| `/education` | `Education.js`, `Certifications.js`, `QrCode.js` | Education, certifications, QR codes, AI competencies |
| `/coding`, `/software` | `Coding.js`, `Software.js` | Skill category navigation |
| `/<skill_id>` | `src/components/skills/` | One page per skill in `src/config/skillsConfig.js` |
| `/q/<slug>` | backend, or `QrRedirect.js` | QR code links |

---

## nginx Configuration

The site uses a custom nginx config (`deploy/nginx.conf`) on port 3500, with:

- SPA fallback (`try_files $uri /index.html`) for React Router
- `/api/` proxied to Express (port 5050 in production, 5000 in local development)
- `/Brandon_Boyd_Resume.pdf` served directly (bypasses SPA fallback)
- Gzip compression enabled
- Aggressive caching for hashed static assets
- HTTP → HTTPS redirect handled via cPanel Force HTTPS toggle

The file here is a reference copy; the live server configuration is managed on the server, so a
change to it has to be requested from the owner.

---

## Key npm Scripts

| Script | Description |
|---|---|
| `npm start` | Vite dev server (port 3210) |
| `npm run build` | Builds the React app, then checks that no secret is in the bundle |
| `npm run server` | Start Express backend (port 5000) |
| `npm run generate-resume` | Regenerate the committed resume PDF |
| `npm test` | Run the Vitest suite |

---

## Checks

Before asking to merge, run `scripts/ci/gate.sh`. Weekly GitHub checks are described in
[docs/ci-workflows.md](docs/ci-workflows.md). The gate needs `php` on PATH.

Major changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## Environment Notes

- Node.js 20.19 or newer (the server runs 20.20)
- Built and tested on Ubuntu (WSL2)
- Production: nginx and a Node backend service; the public domain serves a copy of the static build and `relay.php`
