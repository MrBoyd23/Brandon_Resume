// Checks the public site from outside. Findings name files and rules, never matched values.
// The public host has no backend (that is monitored on the LAN, docs/ci-workflows.md); it runs relay.php.
import { finish, isMain, result } from './report.mjs';

const SITE = process.env.SITE_URL || 'https://resume.brandonaboyd.com';
// Old build files that carried API keys; they must stop being served.
export const LEAKED_FILES = ['assets/api-DrFq09M-.js', 'assets/api-CrSFXI2L.js', 'assets/api-CHNl2cvm.js'];
const SECRET_SHAPES = [
  ['token', /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/],
  ['api-key', /["'`](?:[0-9a-f]{32}|[A-Z0-9]{25})["'`]/],
];
// A build made without its public settings bakes in "undefined": API paths such as "undefined/repos", or
// a link such as "https://github.com/undefined".
const PUBLIC_CONFIG_GAP = /["'`]undefined\/(?:repos|undefined)|https?:\/\/[^"'`\s]+\/undefined(?![\w$])/;
const CHUNK = /(?:assets\/|\.\/)([A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js)/g;
const indexOf = html => html.match(/assets\/(index-[A-Za-z0-9_-]{8}\.js)/)?.[1];
const isScript = res => res.status === 200 && res.type.includes('javascript');

export async function liveChecks(get) {
  const results = [];
  const step = async (check, fn) => {
    try {
      const problems = await fn();
      results.push(result(check, problems.length === 0, problems.join('; ') || 'ok'));
    } catch (err) {
      results.push(result(check, false, `${err.name}: ${err.message}`));
    }
  };
  const fresh = `/?cb=${Date.now()}`;
  const chunks = new Map();

  await step('page-status', async () => {
    const problems = [];
    for (const path of ['/', '/experience']) {
      const res = await get(path);
      if (res.status !== 200) problems.push(`${path} returned ${res.status}`);
    }
    return problems;
  });

  await step('chunks', async () => {
    const entry = indexOf((await get(fresh)).body);
    if (!entry) return ['no entry script found on the home page'];
    const queue = [entry];
    const problems = [];
    while (queue.length && chunks.size < 300) {
      const name = queue.shift();
      if (chunks.has(name)) continue;
      const res = await get(`/assets/${name}`);
      chunks.set(name, res.body);
      if (!isScript(res)) problems.push(`${name} is missing or not a script`);
      else for (const match of res.body.matchAll(CHUNK)) queue.push(match[1]);
    }
    return problems;
  });

  await step('public-config', async () =>
    [...chunks]
      .filter(([, body]) => PUBLIC_CONFIG_GAP.test(body))
      .map(([name]) => `${name} was built without its public settings`)
  );

  await step('secrets', async () => {
    if (!chunks.size) return ['no scripts to scan'];
    return [...chunks].flatMap(([name, body]) =>
      SECRET_SHAPES.filter(([, shape]) => shape.test(body)).map(([rule]) => `${rule} shaped string in ${name}`)
    );
  });

  await step('leaked-files', async () => {
    const problems = [];
    for (const file of LEAKED_FILES) {
      if (isScript(await get(`/${file}`))) problems.push(`${file} is still downloadable`);
    }
    return problems;
  });

  await step('stale-home', async () => {
    const bare = indexOf((await get('/')).body);
    const now = indexOf((await get(fresh)).body);
    return bare && bare === now ? [] : [`/ serves ${bare}, a fresh request serves ${now}`];
  });

  // The public host's weather and TMDB relay; PHP shown as text or missing keys both fail here.
  await step('relay', async () => {
    const res = await get('/relay.php?path=/health');
    return res.status === 200 && res.type.includes('json') && res.body.includes('"status":"ready"')
      ? []
      : [`expected ready JSON, got HTTP ${res.status} ${res.type}`];
  });

  return results;
}

async function httpGet(path) {
  const res = await fetch(`${SITE}${path}`, {
    headers: { 'User-Agent': 'resume-live-check' },
    signal: AbortSignal.timeout(30000),
  });
  return { status: res.status, type: res.headers.get('content-type') || '', body: await res.text() };
}

if (isMain(import.meta.url)) {
  liveChecks(httpGet)
    .then(results => finish('Live site check', results))
    .catch(err => finish('Live site check', [result('live-check', false, `${err.name}: ${err.stack}`)]));
}
