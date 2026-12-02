// Calls to the Resume backend. REACT_APP_API_BASE is a public hostname (never a key);
// leave it empty when the site and API share an origin.
export function apiUrl(path) {
  return `${(import.meta.env.REACT_APP_API_BASE || '').replace(/\/+$/, '')}${path}`;
}

async function request(path, init) {
  const res = await fetch(apiUrl(path), init);
  // A host without the backend answers with the app's own HTML and status 200.
  if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error(`API request failed (${res.status})`);
  }
  return res.json();
}

export const apiGet = path => request(path);

export const apiPost = (path, body) =>
  request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
