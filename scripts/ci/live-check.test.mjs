// @vitest-environment node
import { liveChecks, LEAKED_FILES } from './live-check.mjs';

const html = index => `<script src="/assets/${index}.js"></script>`;
const js = body => ({ status: 200, type: 'text/javascript', body });
const page = body => ({ status: 200, type: 'text/html', body });

function site(overrides = {}) {
  const files = {
    '/': page(html('index-AAAAAAAA')),
    '/?fresh': page(html('index-AAAAAAAA')),
    '/experience': page(html('index-AAAAAAAA')),
    '/assets/index-AAAAAAAA.js': js('import("./ansible-BBBBBBBB.js")'),
    '/assets/ansible-BBBBBBBB.js': js('fetch("https://api.github.com/repos/o/r")'),
    '/relay.php?path=/health': { status: 200, type: 'application/json', body: '{"status":"ready"}' },
    ...overrides,
  };
  return async path => files[path.replace(/\?cb=\d+/, '?fresh')] || page(html('index-AAAAAAAA'));
}
const failures = async overrides => (await liveChecks(site(overrides))).filter(r => r.status === 'fail');

test('a healthy site has no failures', async () => {
  expect(await failures()).toEqual([]);
});

const secret = 'abcdef0123456789abcdef0123456789';
test.each([
  ['page-status', { '/experience': { status: 500, type: 'text/html', body: '' } }],
  ['chunks', { '/assets/ansible-BBBBBBBB.js': page('<html>') }],
  ['public-config', { '/assets/ansible-BBBBBBBB.js': js('const u="undefined/repos/undefined/contents"') }],
  ['public-config', { '/assets/index-AAAAAAAA.js': js('import("./ansible-BBBBBBBB.js");const h="https://github.com/undefined"') }],
  ['secrets', { '/assets/ansible-BBBBBBBB.js': js(`const q="${secret}"`) }],
  ['relay', { '/relay.php?path=/health': page('<?php') }],
  ['stale-home', { '/?fresh': page(html('index-CCCCCCCC')), '/assets/index-CCCCCCCC.js': js('') }],
])('%s fails when broken', async (check, overrides) => {
  const found = await failures(overrides);
  expect(found.map(r => r.check)).toContain(check);
  expect(JSON.stringify(found)).not.toContain(secret);
});

test.each(LEAKED_FILES)('leaked-files fails when %s is still served', async file => {
  const found = await failures({ [`/${file}`]: js('x') });
  expect(found.map(r => r.check)).toContain('leaked-files');
});

// The public host serves files only; the backend is checked on the LAN. See docs/ci-workflows.md.
test('the public check never asks for the backend', async () => {
  const asked = [];
  const get = site();
  const results = await liveChecks(path => (asked.push(path), get(path)));
  expect(results.map(r => r.check)).not.toContain('api-ready');
  expect(asked.filter(path => path.startsWith('/api'))).toEqual([]);
});

test('an unreachable site fails rather than throwing', async () => {
  const results = await liveChecks(async () => { throw new Error('offline'); });
  expect(results.some(r => r.status === 'fail')).toBe(true);
});
