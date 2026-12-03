<?php
/**
 * Weather, TMDB and contact-form relay for the public host, which has no Node backend.
 *
 * Call as relay.php?path=/weather, ?path=/tmdb/..., ?path=/contact (POST, JSON) or ?path=/health. It
 * mirrors server/routes/proxy.js (fixed, allowlisted lookups only) and server/routes/contact.js. Keys
 * and mail settings are read from resume-secrets.php, two folders above this file (outside the public
 * web folder); see public/resume-secrets.example.php.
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
// [requests per address, window in seconds]. "mail" counts only messages whose captcha passed.
const RELAY_LIMITS = ['weather' => [60, 600], 'tmdb' => [300, 600], 'attempt' => [30, 3600], 'mail' => [5, 3600]];
const RELAY_MAX_BODY = 16384;
const RELAY_REQUIRED = [
    'WEATHER_API_KEY', 'TMDB_ACCESS_TOKEN', 'RECAPTCHA_SECRET_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'CONTACT_RECIPIENT',
];
const RELAY_MAIL = ['RECAPTCHA_SECRET_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'CONTACT_RECIPIENT'];
const RELAY_INQUIRIES = ['Praise Submission', 'Technical', 'Resume Inquiry', 'General Request'];
const RELAY_FIELDS = ['name' => [1, 100], 'email' => [3, 254], 'phone' => [0, 30], 'subject' => [0, 150], 'message' => [1, 1200]];
const RELAY_BACKOFF = 30;
const RELAY_WEATHER_BUDGET = 25;
const RELAY_MAIL_TIMEOUT = 45; // the mail server has taken more than 30 s to finish TLS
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

if (!function_exists('relay_verify_captcha')) {
    /** Returns [status, body] from Google's verification service. */
    function relay_verify_captcha($secret, $token)
    {
        $curl = curl_init('https://www.google.com/recaptcha/api/siteverify');
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POSTFIELDS => http_build_query(['secret' => $secret, 'response' => $token]),
            CURLOPT_TIMEOUT => 8,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        ]);
        $body = curl_exec($curl);
        $status = $body === false ? 0 : curl_getinfo($curl, CURLINFO_HTTP_CODE);
        curl_close($curl);
        return [$status, $body === false ? '' : $body];
    }
}

if (!function_exists('relay_send_mail')) {
    /** Sends over authenticated SMTP with TLS required. Returns null, or a reason safe to log. */
    function relay_send_mail($config, $message)
    {
        $port = (int) ($config['SMTP_PORT'] ?? 0) ?: 465;
        if (!preg_match('/\A[A-Za-z0-9.-]+\z/', $config['SMTP_HOST'])) {
            return 'invalid mail host';
        }
        $stream = fopen('php://temp', 'r+');
        fwrite($stream, $message);
        rewind($stream);
        $curl = curl_init(($port === 465 ? 'smtps' : 'smtp') . '://' . $config['SMTP_HOST'] . ':' . $port);
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_USERNAME => $config['SMTP_USER'],
            CURLOPT_PASSWORD => $config['SMTP_PASS'],
            CURLOPT_USE_SSL => CURLUSESSL_ALL,
            CURLOPT_MAIL_FROM => '<' . $config['SMTP_USER'] . '>',
            CURLOPT_MAIL_RCPT => ['<' . $config['CONTACT_RECIPIENT'] . '>'],
            CURLOPT_UPLOAD => true,
            CURLOPT_INFILE => $stream,
            CURLOPT_INFILESIZE => strlen($message),
            CURLOPT_CONNECTTIMEOUT => RELAY_MAIL_TIMEOUT,
            CURLOPT_TIMEOUT => RELAY_MAIL_TIMEOUT,
            CURLOPT_PROTOCOLS => CURLPROTO_SMTP | CURLPROTO_SMTPS,
        ]);
        $sent = curl_exec($curl) !== false;
        $reason = $sent ? null : 'smtp error ' . curl_errno($curl);
        curl_close($curl);
        fclose($stream);
        return $reason;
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

/** Returns [values, problem]; problem is null when the file loaded. */
function relay_secrets()
{
    $file = relay_secrets_path();
    if (!file_exists($file)) {
        return [[], 'key_file_not_found'];
    }
    if (!is_readable($file)) {
        return [[], 'key_file_not_readable'];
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
    return is_array($values) ? [$values, null] : [[], 'key_file_does_not_load'];
}

function relay_missing($secrets, $names)
{
    return array_values(array_filter($names, function ($name) use ($secrets) {
        return (string) ($secrets[$name] ?? '') === '';
    }));
}

/** Names the first problem. Setting names are public (see the template); paths and values never appear. */
function relay_health($secrets, $problem)
{
    $missing = relay_missing($secrets, RELAY_REQUIRED);
    if ($problem === null && $missing) {
        $problem = 'key_file_incomplete';
    }
    if ($problem === null && !function_exists('curl_init')) {
        $problem = 'curl_missing';
    }
    if ($problem === null && relay_cache_dir() === null) {
        $problem = 'cache_folder_not_writable';
    }
    if ($problem === null) {
        return relay_send(200, json_encode(['status' => 'ready']));
    }
    $report = ['status' => 'not_ready', 'reason' => $problem];
    if ($problem === 'key_file_incomplete') {
        $report['missing'] = $missing;
    }
    return relay_send(503, json_encode($report));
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
        return $now - $entry[0] < ($entry[2] ?? 0);
    });
    list($limit, $window) = RELAY_LIMITS[$bucket];
    $key = $bucket . ':' . hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '');
    $entry = $all[$key] ?? [$now, 0, $window];
    $entry[1]++;
    $all[$key] = $entry;
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($all));
    fclose($handle);
    return $entry[1] <= $limit;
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

/** The cleaned form, or null. Mirrors validate() in server/routes/contact.js. */
function relay_form($body)
{
    $clean = [];
    foreach (RELAY_FIELDS as $field => list($min, $max)) {
        $value = $body[$field] ?? '';
        if (!is_string($value) || ($length = preg_match_all('/./us', $value)) === false) {
            return null;
        }
        // Only the message may span lines; anything else could end up in a mail header.
        if ($length > $max || preg_match_all('/./us', trim($value)) < $min || ($field !== 'message' && preg_match('/[\r\n]/', $value))) {
            return null;
        }
        $clean[$field] = trim($value);
    }
    $token = $body['captchaToken'] ?? null;
    if (!preg_match('/\A[^\s@<>,;\x00-\x1F]+@[^\s@<>,;\x00-\x1F]+\.[^\s@<>,;\x00-\x1F]+\z/u', $clean['email'])
        || !in_array($body['inquiryType'] ?? null, RELAY_INQUIRIES, true)
        || !is_string($token) || $token === '' || strlen($token) > 4096) {
        return null;
    }
    return $clean + ['inquiryType' => $body['inquiryType'], 'captchaToken' => $token];
}

/** Encoded words keep visitor text from being read as header syntax, and keep lines short. */
function relay_header_text($text)
{
    preg_match_all('/.{1,10}/us', $text, $parts);
    return implode("\r\n ", array_map(function ($part) {
        return '=?UTF-8?B?' . base64_encode($part) . '?=';
    }, $parts[0]));
}

function relay_message($config, $form)
{
    $text = "Name: {$form['name']}\nEmail: {$form['email']}\nPhone: {$form['phone']}\nSubject: {$form['subject']}\n\nMessage:\n{$form['message']}";
    $domain = substr(strrchr($config['SMTP_USER'], '@') ?: '@localhost', 1);
    $headers = [
        'Date: ' . gmdate('r'),
        'Message-ID: <' . bin2hex(random_bytes(16)) . '@' . $domain . '>',
        'From: "Contact Form" <' . $config['SMTP_USER'] . '>',
        'To: <' . $config['CONTACT_RECIPIENT'] . '>',
        'Reply-To: <' . $form['email'] . '>',
        'Subject: ' . relay_header_text("New {$form['inquiryType']} Inquiry from {$form['name']}"),
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ];
    return implode("\r\n", $headers) . "\r\n\r\n" . chunk_split(base64_encode($text), 76, "\r\n");
}

function relay_contact($secrets)
{
    // A JSON content type cannot be sent by a plain form on another site.
    if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) {
        return relay_error(415, 'Send JSON');
    }
    $raw = file_get_contents('php://input', false, null, 0, RELAY_MAX_BODY + 1);
    if (strlen($raw) > RELAY_MAX_BODY) {
        return relay_error(413, 'Message too large');
    }
    $dir = relay_cache_dir();
    if (relay_missing($secrets, RELAY_MAIL) || $dir === null) {
        relay_log('/contact', $dir === null ? 'cache folder not writable' : 'mail not configured');
        return relay_error(503, 'Contact form is not configured');
    }
    if (!relay_allowed($dir, 'attempt')) {
        return relay_error(429, 'Too many requests');
    }
    $body = json_decode($raw, true);
    $form = is_array($body) ? relay_form($body) : null;
    if ($form === null) {
        return relay_error(400, 'Please check the form fields');
    }
    list($status, $answer) = relay_verify_captcha($secrets['RECAPTCHA_SECRET_KEY'], $form['captchaToken']);
    if ($status !== 200) {
        relay_log('/contact', "captcha service status $status");
        return relay_error(502, 'CAPTCHA service unavailable');
    }
    if ((json_decode($answer, true)['success'] ?? false) !== true) {
        return relay_error(400, 'CAPTCHA verification failed');
    }
    if (!relay_allowed($dir, 'mail')) {
        return relay_error(429, 'Too many requests');
    }
    @set_time_limit(RELAY_MAIL_TIMEOUT + 15); // some hosts disable this; the wait is network time
    $failure = relay_send_mail($secrets, relay_message($secrets, $form));
    if ($failure !== null) {
        relay_log('/contact', $failure);
        // 28 is curl's "operation timed out".
        return $failure === 'smtp error 28'
            ? relay_error(504, 'The mail server took too long to answer')
            : relay_error(500, 'Failed to send message');
    }
    return relay_send(200, json_encode(['ok' => true]));
}

function relay_run()
{
    ini_set('display_errors', '0'); // a broken secrets file must not print paths to visitors
    $route = $_GET['path'] ?? null;
    if (!is_string($route)) {
        return relay_error(400, 'Invalid request');
    }
    $method = $route === '/contact' ? 'POST' : 'GET';
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
        header("Allow: $method");
        return relay_error(405, 'Method not allowed');
    }
    list($secrets, $problem) = relay_secrets();
    if ($route === '/health') {
        return relay_health($secrets, $problem);
    }
    if ($route === '/contact') {
        return relay_contact($secrets);
    }
    $weather = (string) ($secrets['WEATHER_API_KEY'] ?? '');
    $token = (string) ($secrets['TMDB_ACCESS_TOKEN'] ?? '');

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
