// Best-effort error reporting to DataTracker; silently skipped when unconfigured.
function report(env, fetchImpl, message, opts = {}) {
  if (!env.DATATRACKER_URL || !env.DATATRACKER_TOKEN) return;
  Promise.resolve(
    fetchImpl(env.DATATRACKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.DATATRACKER_TOKEN}` },
      body: JSON.stringify({ site: 'resume', level: 'error', message, ...opts }),
    })
  ).catch(() => {});
}

module.exports = { report };
