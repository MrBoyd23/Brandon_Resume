// Deploys run `npm ci` with dev dependencies; don't download Chromium there.
// To generate the resume PDF locally: npx puppeteer browsers install chrome
module.exports = { skipDownload: true };
