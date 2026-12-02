// @vitest-environment node
// The skill page lives at /api and the backend under /api/..., so proxies must not capture the page.
import fs from 'fs';
import config from '../vite.config.mjs';

const proxied = url => Object.keys(config.server.proxy).some(key => (key.startsWith('^') ? new RegExp(key).test(url) : url.startsWith(key)));

test.each(['/api', '/api/', '/api?x=1', '/api/?x=1'])('the dev proxy leaves the page %s alone', url => {
  expect(proxied(url)).toBe(false);
});

test.each(['/api/weather', '/api/health/ready', '/api/tmdb/search/tv?query=a', '/q/card'])('the dev proxy forwards %s', url => {
  expect(proxied(url)).toBe(true);
});

test.each(['location = /api {', 'location = /api/ {'])('nginx serves the page for `%s`', block => {
  const conf = fs.readFileSync(new URL('../deploy/nginx.conf', import.meta.url), 'utf8');
  expect(conf.split(block)[1]?.split('}')[0]).toContain('try_files /index.html');
});
