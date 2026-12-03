<?php
/**
 * Weather and TMDB relay for the public host, which has no Node backend.
 *
 * Call as relay.php?path=/weather, ?path=/tmdb/... or ?path=/health. It mirrors server/routes/proxy.js:
 * fixed, allowlisted lookups only. The keys are read from resume-secrets.php, two folders above this
 * file (outside the public web folder); see public/resume-secrets.example.php.
 *
 * Functions guarded by function_exists() are replaced by the tests (scripts/relay.test.js).
 */

const RELAY_TMDB = 'https://api.themoviedb.org/3';
const RELAY_WEATHER = 'https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/';
const RELAY_CITIES = [
    ['Phoenix,AZ', 'Phoenix', 'AZ'],
    ['Los Angeles,CA', 'Los Angeles', 'CA'],
    ['Houston,TX', 'Houston', 'TX'],
    ['Chicago,IL', 'Chicago', 'IL'],
    ['New York,NY', 'New York', 'NY'],
];
const RELAY_LIMITS = ['weather' => 60, 'tmdb' => 300]; // requests per address per window
const RELAY_WINDOW = 600;
const RELAY_BACKOFF = 30;
const RELAY_WEATHER_BUDGET = 25;
const RELAY_MAX_CACHE_FILES = 500;

if (!function_exists('relay_secrets_path')) {
    function relay_secrets_path()
    {
        return dirname(__DIR__, 2) . '/resume-secrets.php';
    }
}

if (!function_exists('relay_fetch')) {
    /** Returns [status, body]; status 0 means the request itself failed. */
    function relay_fetch($url, $headers, $timeout)
    {
        $curl = curl_init($url);
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        ]);
        $body = curl_exec($curl);
        $status = $body === false ? 0 : curl_getinfo($curl, CURLINFO_HTTP_CODE);
        curl_close($curl);
        return [$status, $body === false ? '' : $body];
    }
}

function relay_request_id()
{
    static $id = null;
    return $id ?? ($id = bin2hex(random_bytes(8)));
}

function relay_send($status, $json)
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Request-Id: ' . relay_request_id());
    echo $json;
}

function relay_error($status, $message)
{
    relay_send($status, json_encode(['error' => $message, 'request_id' => relay_request_id()]));
}

/** One JSON line. Never pass a URL or header here: both can carry a key. */
function relay_log($path, $reason)
{
    error_log(json_encode([
        'timestamp' => gmdate('c'), 'level' => 'error', 'service' => 'resume-relay',
        'request_id' => relay_request_id(), 'path' => $path, 'reason' => $reason,
    ]));
}

function relay_secrets()
{
    $file = relay_secrets_path();
    if (!is_readable($file)) {
        return [];
    }
    // A file without its opening tag would be printed, keys and all, so any output is thrown away.
    ob_start();
    try {
        $values = include $file;
    } catch (Throwable $error) {
        $values = null;
        relay_log('secrets', 'key file does not load');
    } finally {
        ob_end_clean();
    }
    return is_array($values) ? $values : [];
}

/** Private working folder beside the secrets file, never inside the web folder. */
function relay_cache_dir()
{
    $dir = dirname(relay_secrets_path()) . '/resume-relay-cache';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return null;
    }
    return is_writable($dir) ? $dir : null;
}

function relay_allowed($dir, $bucket)
{
    $handle = fopen("$dir/limits.json", 'c+');
    flock($handle, LOCK_EX);
    $all = json_decode(stream_get_contents($handle), true) ?: [];
    $now = time();
    $all = array_filter($all, function ($entry) use ($now) {
        return $now - $entry[0] < RELAY_WINDOW;
    });
    $key = $bucket . ':' . hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '');
    $entry = $all[$key] ?? [$now, 0];
    $entry[1]++;
    $all[$key] = $entry;
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($all));
    fclose($handle);
    return $entry[1] <= RELAY_LIMITS[$bucket];
}

/** Searches make the key space open ended, so the oldest answers are dropped past a fixed count. */
function relay_prune($dir)
{
    $files = glob("$dir/c-*") ?: [];
    if (count($files) <= RELAY_MAX_CACHE_FILES) {
        return;
    }
    usort($files, function ($a, $b) {
        return @filemtime($a) <=> @filemtime($b);
    });
    foreach (array_slice($files, 0, count($files) - RELAY_MAX_CACHE_FILES) as $file) {
        @unlink($file);
    }
}

/** Serves from cache, else loads once per key at a time and backs off briefly after a failure. */
function relay_cached($dir, $route, $key, $ttl, $load)
{
    $base = "$dir/c-" . hash('sha256', $key);
    $fresh = function ($file, $age) {
        clearstatcache(true, $file);
        return is_file($file) && time() - filemtime($file) < $age;
    };
    $lock = fopen("$base.lock", 'c');
    flock($lock, LOCK_EX);
    try {
        if ($fresh("$base.json", $ttl)) {
            return relay_send(200, file_get_contents("$base.json"));
        }
        if ($fresh("$base.fail", RELAY_BACKOFF)) {
            return relay_error(502, 'Upstream service unavailable');
        }
        try {
            $json = $load();
        } catch (RuntimeException $error) {
            touch("$base.fail");
            relay_log($route, $error->getMessage());
            return relay_error(502, 'Upstream service unavailable');
        }
        file_put_contents("$base.json", $json, LOCK_EX);
        @unlink("$base.fail");
        relay_send(200, $json);
    } finally {
        fclose($lock);
        relay_prune($dir);
    }
}

function relay_get($url, $headers, $timeout)
{
    list($status, $body) = relay_fetch($url, $headers, $timeout);
    if ($status !== 200 || json_decode($body) === null) {
        throw new RuntimeException("upstream status $status");
    }
    return $body;
}

/** One city at a time: the weather provider answers 429 to parallel requests on this plan. */
function relay_weather($key)
{
    $deadline = time() + RELAY_WEATHER_BUDGET;
    $cities = [];
    foreach (RELAY_CITIES as list($name, $display, $state)) {
        $left = $deadline - time();
        if ($left <= 0) {
            throw new RuntimeException('weather budget spent');
        }
        $url = RELAY_WEATHER . rawurlencode($name) . '/today?unitGroup=us&include=days&contentType=json&key=' . rawurlencode($key);
        $data = json_decode(relay_get($url, [], min(8, $left)), true);
        $city = ['display' => $display, 'state' => $state, 'timezone' => $data['timezone'] ?? null];
        foreach (['tempmax', 'tempmin', 'temp', 'conditions', 'icon'] as $field) {
            if (isset($data['days'][0][$field])) {
                $city[$field] = $data['days'][0][$field];
            }
        }
        $cities[] = $city;
    }
    return json_encode(['cities' => $cities]);
}

/** Returns the upstream path for an allowed route, false for bad input, null for an unknown route. */
function relay_tmdb_target($route, $query)
{
    if (preg_match('#\A/tmdb/(movie/top_rated|tv/top_rated|person/popular)\z#', $route, $m)) {
        return "/$m[1]";
    }
    if (preg_match('#\A/tmdb/search/(movie|tv|person)\z#', $route, $m)) {
        if (!is_string($query) || !preg_match('/\A.{1,100}\z/us', $query)) {
            return false;
        }
        return "/search/$m[1]?" . http_build_query(['query' => $query], '', '&', PHP_QUERY_RFC3986);
    }
    if (preg_match('#\A/tmdb/(movie|tv)/(\d{1,10})\z#', $route, $m)) {
        $append = $m[1] === 'movie' ? 'release_dates,credits' : 'content_ratings,credits';
        return "/$m[1]/$m[2]?append_to_response=" . rawurlencode($append);
    }
    if (preg_match('#\A/tmdb/person/(\d{1,10})/combined_credits\z#', $route, $m)) {
        return "/person/$m[1]/combined_credits";
    }
    return null;
}

function relay_run()
{
    ini_set('display_errors', '0'); // a broken secrets file must not print paths to visitors
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
        header('Allow: GET');
        return relay_error(405, 'Method not allowed');
    }
    $route = $_GET['path'] ?? null;
    if (!is_string($route)) {
        return relay_error(400, 'Invalid request');
    }
    $secrets = relay_secrets();
    $weather = (string) ($secrets['WEATHER_API_KEY'] ?? '');
    $token = (string) ($secrets['TMDB_ACCESS_TOKEN'] ?? '');

    if ($route === '/health') {
        $ready = $weather !== '' && $token !== '' && function_exists('curl_init') && relay_cache_dir() !== null;
        return relay_send($ready ? 200 : 503, json_encode(['status' => $ready ? 'ready' : 'not_ready']));
    }

    if ($route === '/weather') {
        $bucket = 'weather';
        $secret = $weather;
        $ttl = 1800;
        $key = 'weather';
        $load = function () use ($weather) {
            return relay_weather($weather);
        };
    } else {
        $target = relay_tmdb_target($route, $_GET['query'] ?? null);
        if ($target === null) {
            return relay_error(404, 'Not found');
        }
        if ($target === false) {
            return relay_error(400, 'Invalid request');
        }
        $bucket = 'tmdb';
        $secret = $token;
        $ttl = 600;
        $key = $target;
        $load = function () use ($target, $token) {
            return relay_get(RELAY_TMDB . $target, ['Authorization: Bearer ' . $token], 8);
        };
    }

    $dir = relay_cache_dir();
    if ($secret === '' || $dir === null) {
        relay_log($route, $dir === null ? 'cache folder not writable' : 'key not configured');
        return relay_error(503, 'Service not configured');
    }
    if (!relay_allowed($dir, $bucket)) {
        return relay_error(429, 'Too many requests');
    }
    return relay_cached($dir, $route, $key, $ttl, $load);
}

relay_run();
