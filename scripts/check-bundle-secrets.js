// Runs after `vite build` and fails it if a secret could ship to browsers.
// Prints names and file paths only, never values.
const fs = require('fs');
const path = require('path');

const PUBLIC_NAMES = new Set([
  'REACT_APP_API_BASE', 'REACT_APP_GITHUB_USERNAME', 'REACT_APP_GITHUB_REPO', 'REACT_APP_GITHUB_API_BASE',
  'REACT_APP_GITHUB_RAW_BASE', 'REACT_APP_RECAPTCHA_SITE_KEY', 'REACT_APP_GA_MEASUREMENT_ID',
]);
// Without these the site builds with "undefined" links (for example "https://github.com/undefined").
// The build fails instead of shipping that. CI builds without a settings file, so it is skipped there.
const REQUIRED_PUBLIC_NAMES = [
  'REACT_APP_GITHUB_USERNAME', 'REACT_APP_GITHUB_REPO', 'REACT_APP_GITHUB_API_BASE', 'REACT_APP_GITHUB_RAW_BASE',
];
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

const VITE_FLAGS = new Set(['DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL']);

// Blank out comments and the text of strings, keeping `${...}` expressions, which are real code.
// Strings are matched in the same pass so that "//" or "/*" inside one cannot hide what follows.
function codeOnly(source) {
  return source.replace(
    /\/\*[\s\S]*?\*\/|(?<![\\:])\/\/.*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`/g,
    token => {
      if (token[0] === '`') return (token.match(/(?<!\\)\$\{[^}]*\}/g) || []).join(';');
      return token[0] === '/' ? ' ' : '""';
    }
  );
}

// Every file Vite reads for a production build; the process environment wins.
function loadEnv(root, processEnv) {
  const merged = {};
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) Object.assign(merged, require('dotenv').parse(fs.readFileSync(file)));
  }
  return { ...merged, ...processEnv };
}

function check({ srcDir, buildDir, env }) {
  const findings = [];
  for (const file of files(srcDir).filter(f => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f))) {
    for (const [, name] of codeOnly(fs.readFileSync(file, 'utf8')).matchAll(/import\.meta\.env(?:\.(\w+))?/g)) {
      if (!name) {
        findings.push(`import.meta.env is used as a whole or by index in ${file}; read one named variable instead`);
      } else if (!PUBLIC_NAMES.has(name) && !VITE_FLAGS.has(name)) {
        findings.push(`${name} is read in ${file} but is not an approved public variable`);
      }
    }
  }
  const secrets = [
    ...new Set([...SECRET_NAMES, ...Object.keys(env).filter(n => n.startsWith('REACT_APP_') && !PUBLIC_NAMES.has(n))]),
  ].filter(n => (env[n] || '').length >= 12);
  for (const file of files(buildDir).filter(f => /\.(js|html|css|json|map)$/.test(f))) {
    const body = fs.readFileSync(file, 'utf8');
    for (const name of secrets) {
      if (body.includes(env[name])) findings.push(`the value of ${name} is present in ${file}`);
    }
    if (JWT.test(body)) findings.push(`a token-shaped string is present in ${file}`);
  }
  return findings;
}

function missingPublicSettings(env) {
  if (env.CI) return [];
  return REQUIRED_PUBLIC_NAMES.filter(n => !(env[n] || '').trim()).map(
    n => `${n} is missing or empty, so the build would ship "undefined" links; add it to the .env next to package.json`
  );
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const findings = check({
    srcDir: path.join(root, 'src'),
    buildDir: path.join(root, 'build'),
    env: loadEnv(root, process.env),
  });
  findings.push(...missingPublicSettings(loadEnv(root, process.env)));
  if (findings.length) {
    console.error(`Bundle secret check failed:\n- ${findings.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Bundle secret check passed.');
}

module.exports = { check, loadEnv, missingPublicSettings };
