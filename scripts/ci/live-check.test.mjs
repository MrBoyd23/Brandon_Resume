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
    '/api/health/ready': { status: 200, type: 'application/json', body: '{"status":"ready"}' },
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
  ['secrets', { '/assets/ansible-BBBBBBBB.js': js(`const q="${secret}"`) }],
  ['leaked-files', { [`/${LEAKED_FILES[0]}`]: js('x') }],
  ['stale-home', { '/?fresh': page(html('index-CCCCCCCC')), '/assets/index-CCCCCCCC.js': js('') }],
  ['api-ready', { '/api/health/ready': page('<html>') }],
])('%s fails when broken', async (check, overrides) => {
  const found = await failures(overrides);
  expect(found.map(r => r.check)).toContain(check);
  expect(JSON.stringify(found)).not.toContain(secret);
});

test('an unreachable site fails rather than throwing', async () => {
  const results = await liveChecks(async () => { throw new Error('offline'); });
  expect(results.some(r => r.status === 'fail')).toBe(true);
});
