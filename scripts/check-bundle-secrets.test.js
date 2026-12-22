// @vitest-environment node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check, loadEnv, missingPublicSettings } = require('./check-bundle-secrets');

function project({ src = '', built = '' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  for (const [dir, body] of [['src', src], ['build', built]]) {
    fs.mkdirSync(path.join(root, dir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'nested', 'a.js'), body);
  }
  return { srcDir: path.join(root, 'src'), buildDir: path.join(root, 'build') };
}
const SECRET = 'abcdef0123456789abcdef';
const jwt = ['eyJ' + 'a'.repeat(30), 'b'.repeat(30), 'c'.repeat(20)].join('.');

test('a clean project has no findings', () => {
  expect(check({ ...project({ src: 'const a = import.meta.env.REACT_APP_GITHUB_REPO;', built: 'mailto:me@test.dev' }), env: { CONTACT_RECIPIENT: 'me@test.dev' } })).toEqual([]);
});

test('reading an unlisted REACT_APP_ name fails', () => {
  const found = check({ ...project({ src: 'const k = import.meta.env.REACT_APP_TMDB_API_KEY;' }), env: {} });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain('REACT_APP_TMDB_API_KEY');
});

test('names inside comments and quoted code samples are ignored', () => {
  const src = "// import.meta.env.REACT_APP_SECRET\nconst sample = `fetch(process.env.REACT_APP_CONTACT_API)`;";
  expect(check({ ...project({ src }), env: {} })).toEqual([]);
});

test.each(['SMTP_PASS', 'REACT_APP_TMDB_API_KEY'])('the value of %s in the bundle fails without being printed', name => {
  const found = check({ ...project({ built: `var k="${SECRET}";` }), env: { [name]: SECRET } });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain(name);
  expect(found.join()).not.toContain(SECRET);
});

test('a token-shaped string in the bundle fails', () => {
  const found = check({ ...project({ built: `var t="${jwt}";` }), env: {} });
  expect(found).toHaveLength(1);
  expect(found.join()).not.toContain(jwt);
});

test('short values are not matched', () => {
  expect(check({ ...project({ built: 'port 465' }), env: { SMTP_PASS: '465' } })).toEqual([]);
});

test.each([
  "const k = import.meta.env['REACT_APP_X_SECRET'];",
  'const { REACT_APP_X_SECRET } = import.meta.env;',
  'console.log(JSON.stringify(import.meta.env));',
  'const u = "a //b"; const k = import.meta.env.REACT_APP_X_SECRET;',
  "const g = '/api/*'; const k = import.meta.env.REACT_APP_X_SECRET; /* end */",
])('an indirect or hidden env read fails: %s', src => {
  expect(check({ ...project({ src }), env: {} })).toHaveLength(1);
});

test('built-in Vite flags may be read', () => {
  expect(check({ ...project({ src: 'if (import.meta.env.DEV) go(import.meta.env.MODE);' }), env: {} })).toEqual([]);
});

test('any non-public REACT_APP_ value in the bundle fails', () => {
  const found = check({ ...project({ built: `x="${SECRET}"` }), env: { REACT_APP_SOMETHING_ELSE: SECRET, REACT_APP_GITHUB_REPO: 'owner/repository-name' } });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain('REACT_APP_SOMETHING_ELSE');
});

test('values are collected from every env file Vite reads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-env-'));
  fs.writeFileSync(path.join(root, '.env'), 'A=1\n');
  fs.writeFileSync(path.join(root, '.env.production.local'), 'REACT_APP_HIDDEN=zzzzzzzzzzzzzzzz\n');
  expect(loadEnv(root, {})).toMatchObject({ A: '1', REACT_APP_HIDDEN: 'zzzzzzzzzzzzzzzz' });
});

describe('missingPublicSettings', () => {
  const all = {
    REACT_APP_GITHUB_USERNAME: 'u', REACT_APP_GITHUB_REPO: 'u/r',
    REACT_APP_GITHUB_API_BASE: 'https://api.github.com', REACT_APP_GITHUB_RAW_BASE: 'https://raw.githubusercontent.com',
  };

  test('passes when every required name has a value', () => {
    expect(missingPublicSettings(all)).toEqual([]);
  });

  test.each(Object.keys(all))('fails and names %s when it is missing or blank', name => {
    for (const bad of [undefined, '', '  ']) {
      const found = missingPublicSettings({ ...all, [name]: bad });
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(name);
    }
  });

  test('is skipped in CI, which builds without a settings file', () => {
    expect(missingPublicSettings({ CI: 'true' })).toEqual([]);
  });
});
