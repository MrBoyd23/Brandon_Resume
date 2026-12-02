// Runs after `vite build` and fails it if a secret could ship to browsers.
// Prints names and file paths only, never values.
const fs = require('fs');
const path = require('path');

const PUBLIC_NAMES = new Set([
  'REACT_APP_API_BASE', 'REACT_APP_GITHUB_USERNAME', 'REACT_APP_GITHUB_REPO', 'REACT_APP_GITHUB_API_BASE',
  'REACT_APP_GITHUB_RAW_BASE', 'REACT_APP_RECAPTCHA_SITE_KEY', 'REACT_APP_GA_MEASUREMENT_ID',
]);
const SECRET_NAMES = [
  'WEATHER_API_KEY', 'TMDB_ACCESS_TOKEN', 'TMDB_API_KEY', 'RECAPTCHA_SECRET_KEY',
  'SMTP_PASS', 'DATATRACKER_TOKEN', 'QR_IP_SALT', 'QR_STATS_TOKEN',
];
const JWT = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/;

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : [full];
  });
}

// Drop comments and template-literal code samples, but keep `${...}` expressions, which are real code.
function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, literal => (literal.match(/(?<!\\)\$\{[^}]*\}/g) || []).join(';'));
}

function check({ srcDir, buildDir, env }) {
  const findings = [];
  for (const file of files(srcDir).filter(f => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f))) {
    for (const [, name] of codeOnly(fs.readFileSync(file, 'utf8')).matchAll(/import\.meta\.env\.(REACT_APP_\w+)/g)) {
      if (!PUBLIC_NAMES.has(name)) findings.push(`${name} is read in ${file} but is not an approved public variable`);
    }
  }
  const secrets = SECRET_NAMES.flatMap(n => [n, `REACT_APP_${n}`]).filter(n => (env[n] || '').length >= 12);
  for (const file of files(buildDir).filter(f => /\.(js|html|css|json|map)$/.test(f))) {
    const body = fs.readFileSync(file, 'utf8');
    for (const name of secrets) {
      if (body.includes(env[name])) findings.push(`the value of ${name} is present in ${file}`);
    }
    if (JWT.test(body)) findings.push(`a token-shaped string is present in ${file}`);
  }
  return findings;
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const envFile = path.join(root, '.env');
  const fromFile = fs.existsSync(envFile) ? require('dotenv').parse(fs.readFileSync(envFile)) : {};
  const findings = check({
    srcDir: path.join(root, 'src'),
    buildDir: path.join(root, 'build'),
    env: { ...fromFile, ...process.env },
  });
  if (findings.length) {
    console.error(`Bundle secret check failed:\n- ${findings.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Bundle secret check passed.');
}

module.exports = { check };
