#!/usr/bin/env bash
# Dependency, code and secret scans. Needs semgrep 1.187.0 and gitleaks 8.30.1 on PATH.
set -uo pipefail
cd "$(dirname "$0")/../.."
failed=0

run() {
  local check="$1"; shift
  if "$@"; then status=pass level=info; else status=fail level=error; failed=1; fi
  printf '{"timestamp":"%s","level":"%s","service":"resume","check":"%s","status":"%s"}\n' "$(date -u +%FT%TZ)" "$level" "$check" "$status"
}

# Every scan runs, so one failure does not hide another; any failure fails the script.
run dependency-audit npm audit --audit-level=low
# nginx.js is excluded: it is a page that displays sample nginx text, flagged for its `Host $host` line.
run semgrep semgrep scan --config p/javascript --config p/owasp-top-ten --config p/secrets --config p/php --error --metrics=off --exclude build --exclude node_modules --exclude src/components/skills/nginx.js .
run gitleaks gitleaks git --redact --config .gitleaks.toml --no-banner .
exit "$failed"
