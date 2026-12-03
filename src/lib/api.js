// Calls to the Resume backend. REACT_APP_API_BASE is a public hostname (never a key);
// leave it empty when the site and API share an origin.
export function apiUrl(path) {
  return `${(import.meta.env.REACT_APP_API_BASE || '').replace(/\/+$/, '')}${path}`;
}

const isJson = (res) => (res.headers.get('content-type') || '').includes('application/json');

// public/relay.php answers the weather, TMDB and contact calls on the public host.
function relayUrl(path) {
  const [route, query] = path.replace(/^\/api/, '').split('?');
  return `/relay.php?path=${encodeURIComponent(route)}${query ? `&${query}` : ''}`;
}

async function parse(res) {
  // A host without the backend answers with the app's own HTML and status 200.
  if (!res.ok || !isJson(res))
    throw Object.assign(new Error(`API request failed (${res.status})`), { status: res.status });
  return res.json();
}

export async function apiGet(path) {
  const res = await fetch(apiUrl(path));
  // Anything but JSON means there is no backend here (a backend always answers in JSON).
  if (!isJson(res) && /^\/api\/(weather|tmdb\/)/.test(path))
    return parse(await fetch(relayUrl(path)));
  return parse(res);
}

export async function apiPost(path, body) {
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  const res = await fetch(apiUrl(path), init);
  // As in apiGet. A gateway error page (5xx) is not retried: the backend may still be sending,
  // and a message must never go twice.
  if (!isJson(res) && res.status < 500 && path === '/api/contact')
    return parse(await fetch(relayUrl(path), init));
  return parse(res);
}
