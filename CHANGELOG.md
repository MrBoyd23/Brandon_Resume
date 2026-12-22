# Change log

Major changes to the site, newest first. Dates are Arizona time; numbers are pull requests. Merging
to `main` deploys, so a merged entry was shipped. Commit history was rewritten on 2026-12-02, so
commit IDs from before then differ from older references.

## 2026-12-22

### Fixed
- The GitHub link in the menu showed `https://github.com/undefined` after a rebuild on the server ran without
  its public settings file. The build now fails when the four GitHub settings are missing, and the weekly
  public check also catches `undefined` in links (this change)

## 2026-12-21

### Fixed
- The weekly security checks pass again: two build and test tool dependencies (`semver`, and `jsdom`
  with its `parse5`) were updated to clear new advisories (#33 and this change). Nothing the site
  ships to visitors was affected

## 2026-12-08

### Fixed
- The public check now also fails while the third old build file (`assets/api-DrFq09M-.js`) is still downloadable

## 2026-12-02

### Fixed after release
- The contact form waits longer for a slow mail server, says when it timed out, and requires
  encryption when sending on port 587

### Added
- Express backend in `server/` that holds the third-party API keys: weather and TMDB lookups,
  contact mail, QR scan analytics and health endpoints (#19)
- `public/relay.php` for the public host, which has no Node backend: the same weather, TMDB and
  contact calls, with keys and mail settings in a private file outside the web folder (#27, #28)
- A contact form that really sends mail, and QR link forwarding for static hosts (#28; replaces #20)
- Weekly GitHub checks: pre-deploy gate, security audit and live site check (#23)
- Optimized Ansible playbooks: shared service check and restart playbooks and five new ones (#25)

### Changed
- Pages use the full width of wide screens (#21)
- Repository root reorganized into `deploy/`, `docs/` and `scripts/` (#22)
- The public check tests the public site only; backend readiness is monitored on the local
  network (#26)

### Fixed
- API keys are no longer read in the browser, and the build fails if a secret would ship (#19, #27)
- The contact form no longer reports "sent" without sending anything (#28)
- Playbooks that did not parse or did not work as described (#25)
- React Router and related dependency advisories (#18)
- Documentation matched to the deploy and review rules (#24)

## 2026-11-28
- Dependency updates resolving 25 security advisories (#17)

## 2026-10-02
- axios updated to resolve 12 security advisories (#16)

## 2026-09-28
- Security scan remediation, mobile-first CSS, a secret scan configuration and seven more sites in
  the portfolio (#14)
- Dependency security updates, including Vitest and Puppeteer (#15)

## 2026-08-02
- Self-hosted QR codes with scan analytics (#13)

## 2026-07-14
- Fallback globe icon when a site's favicon fails to load (#12)

## 2026-07-09
- Build moved from Create React App to Vite (#11)
- Copy button on code blocks across skill pages (#8)
- Security fixes in two phases, including Nodemailer (#9, #10)

## 2026-07-08
- Dark redesign and new skill pages (#4)
- Repository flattened to a single app (#5), code viewers pointed at this repository (#6) and
  React Router upgraded to v7 (#7)

## 2026-06-11
- Automated dependency updates (#1, #2, #3)

## 2024-06 to 2026-06
- First version uploaded 2024-06-28 and developed directly on `main`, before pull requests.
