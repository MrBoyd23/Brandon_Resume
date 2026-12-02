// One JSON object per line; errors go to STDERR, everything else to STDOUT.
function log(level, message, fields = {}) {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'resume',
    request_id: null,
    message,
    ...fields,
  });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}

module.exports = { log };
