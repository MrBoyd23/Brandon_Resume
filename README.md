# Brandon Anthony Boyd — Resume Site

Personal resume and skills showcase site built with React, served via nginx on WHM/cPanel.
Live at **[resume.brandonaboyd.com](https://resume.brandonaboyd.com)**

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, React Router v7 |
| Styling | CSS Modules + Global CSS |
| Backend | Express (contact form + API) |
| Resume Generation | Puppeteer (committed PDF) |
| Deployment | nginx, WHM/cPanel |
| Fonts | Inter, Poppins, Fira Code (Google Fonts) |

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

Copy `.env.example` to `.env` and fill in values:

```
REACT_APP_GITHUB_REPO=your-github-username/repo
SMTP_HOST=mail.yourdomain.com
SMTP_PORT=465
SMTP_USER=you@yourdomain.com
SMTP_PASS=yourpassword
CONTACT_RECIPIENT=you@yourdomain.com
SERVER_PORT=5000
REACT_APP_RECAPTCHA_SITE_KEY=your_recaptcha_site_key
RECAPTCHA_SECRET_KEY=your_recaptcha_secret_key
```

### 3. Start the React dev server

```bash
npm start
```

Runs on [http://localhost:3210](http://localhost:3210).
API calls to `/api/*` are proxied to the Express server on port 5000.

### 4. Start the Express backend (contact form)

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
| `/` | `Experience.js` | Homepage — professional timeline |
| `/Experience` | `Skills.js` | Skills grid, project cards, sites built |
| `/Education` | `Education.js` | Education history |
| `/Education` (tab) | `Certifications.js` | Certifications |
| `/skills/:id` | Dynamic skill pages | 30+ individual skill detail pages |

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
| `npm run build` | Builds the React app |
| `npm run server` | Start Express backend (port 5000) |
| `npm run generate-resume` | Regenerate the committed resume PDF |
| `npm test` | Run the Vitest suite |

---

## Checks

Before asking to merge, run `scripts/ci/gate.sh`. Weekly GitHub checks are described in
[docs/ci-workflows.md](docs/ci-workflows.md).

## Environment Notes

- Node.js 20.19 or newer (the server runs 20.20)
- Built and tested on Ubuntu (WSL2)
- Production: nginx and a Node backend service; the public domain serves a copy of the static build
