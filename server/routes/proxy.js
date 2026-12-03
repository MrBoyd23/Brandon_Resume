// Fixed, allowlisted lookups only: the keys stay here and callers cannot pick the upstream path.
const express = require('express');
const { createCache } = require('../lib/cache');
const { limiter } = require('../lib/limit');

const MINUTE = 60 * 1000;
const WEATHER_BUDGET = 25 * 1000; // below nginx's 30 s proxy timeout
const FAILURE_BACKOFF = 30 * 1000;
const TMDB = 'https://api.themoviedb.org/3';
const CITIES = [
  { name: 'Phoenix,AZ', display: 'Phoenix', state: 'AZ' },
  { name: 'Los Angeles,CA', display: 'Los Angeles', state: 'CA' },
  { name: 'Houston,TX', display: 'Houston', state: 'TX' },
  { name: 'Chicago,IL', display: 'Chicago', state: 'IL' },
  { name: 'New York,NY', display: 'New York', state: 'NY' },
];

function proxyRouter({ env, fetchImpl, log }) {
  const router = express.Router();
  const cache = createCache(500);
  const tmdbLimit = limiter(300, 10 * MINUTE);
  const weatherLimit = limiter(60, 10 * MINUTE);

  // Upstream errors can quote the URL (which may carry a key), so only a reason code is logged.
  async function getJson(url, init, timeout = 8000) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeout) });
      if (res.ok) return await res.json();
      await res.body?.cancel();
    } catch (err) {
      throw Object.assign(new Error('upstream request failed'), { reason: err.name });
    }
    throw Object.assign(new Error('upstream request failed'), { reason: `status ${res.status}` });
  }

  // One upstream call per key at a time, and a short back-off after a failure,
  // so an outage or an exhausted quota is not hammered by every visitor.
  const pending = new Map();
  const failed = createCache(500);

  function fetchOnce(key, ttl, load) {
    if (!pending.has(key)) {
      pending.set(
        key,
        load()
          .then(value => {
            cache.set(key, value, ttl);
            return value;
          })
          .catch(err => {
            failed.set(key, err, FAILURE_BACKOFF);
            throw err;
          })
          .finally(() => pending.delete(key))
      );
    }
    return pending.get(key);
  }

  async function respond(req, res, key, ttl, load) {
    try {
      const recent = failed.get(key);
      if (recent) throw recent;
      const value = cache.get(key) ?? (await fetchOnce(key, ttl, load));
      res.json(value);
    } catch (err) {
      log('error', err.message, { request_id: req.id, path: req.path, error_type: err.name, reason: err.reason });
      res.status(502).json({ error: 'Upstream service unavailable', request_id: req.id });
    }
  }

  const needs = name => (req, res, next) =>
    env[name] ? next() : res.status(503).json({ error: 'Service not configured', request_id: req.id });

  router.get('/api/weather', weatherLimit, needs('WEATHER_API_KEY'), (req, res) =>
    respond(req, res, 'weather', 30 * MINUTE, async () => {
      // One at a time: the weather provider answers 429 to parallel requests on this plan.
      const cities = [];
      const deadline = Date.now() + WEATHER_BUDGET;
      for (const city of CITIES) {
        const left = deadline - Date.now();
        if (left <= 0) throw Object.assign(new Error('upstream request failed'), { reason: 'weather budget spent' });
        const data = await getJson(
          `https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/${encodeURIComponent(city.name)}/today?unitGroup=us&include=days&contentType=json&key=${encodeURIComponent(env.WEATHER_API_KEY)}`,
          undefined,
          Math.min(8000, left)
        );
        const { tempmax, tempmin, temp, conditions, icon } = data.days?.[0] || {};
        cities.push({ display: city.display, state: city.state, timezone: data.timezone, tempmax, tempmin, temp, conditions, icon });
      }
      return { cities };
    })
  );

  function tmdb(route, build) {
    router.get(`/api/tmdb${route}`, tmdbLimit, needs('TMDB_ACCESS_TOKEN'), (req, res) => {
      const target = build(req);
      if (!target) return res.status(400).json({ error: 'Invalid request', request_id: req.id });
      const url = `${TMDB}${target.path}${target.params ? `?${new URLSearchParams(target.params)}` : ''}`;
      return respond(req, res, url, 10 * MINUTE, () =>
        getJson(url, { headers: { Authorization: `Bearer ${env.TMDB_ACCESS_TOKEN}` } })
      );
    });
  }

  const isId = value => /^\d{1,10}$/.test(value);

  tmdb('/movie/top_rated', () => ({ path: '/movie/top_rated' }));
  tmdb('/tv/top_rated', () => ({ path: '/tv/top_rated' }));
  tmdb('/person/popular', () => ({ path: '/person/popular' }));
  for (const type of ['movie', 'tv', 'person']) {
    tmdb(`/search/${type}`, ({ query: { query } }) =>
      typeof query === 'string' && query.length >= 1 && query.length <= 100
        ? { path: `/search/${type}`, params: { query } }
        : null
    );
  }
  for (const [type, append] of [['movie', 'release_dates,credits'], ['tv', 'content_ratings,credits']]) {
    tmdb(`/${type}/:id`, ({ params: { id } }) =>
      isId(id) ? { path: `/${type}/${id}`, params: { append_to_response: append } } : null
    );
  }
  tmdb('/person/:id/combined_credits', ({ params: { id } }) =>
    isId(id) ? { path: `/person/${id}/combined_credits` } : null
  );

  return router;
}

module.exports = { proxyRouter };
