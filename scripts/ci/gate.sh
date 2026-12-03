#!/usr/bin/env bash
# Pre-deploy gate. The weekly workflow runs this; run it locally on a branch before asking to merge:
#   scripts/ci/gate.sh
# SKIP_NGINX=1 skips the nginx syntax test on machines without nginx (never set in CI).
set -euo pipefail
cd "$(dirname "$0")/../.."

step() { printf '{"timestamp":"%s","level":"info","service":"resume","check":"%s","status":"start"}\n' "$(date -u +%FT%TZ)" "$1"; }
die() {
  printf '{"timestamp":"%s","level":"error","service":"resume","check":"%s","status":"fail","detail":"%s"}\n' "$(date -u +%FT%TZ)" "$1" "$2" >&2
  exit 1
}
trap 'die gate "command failed on line $LINENO"' ERR

step one-lockfile
locks=$(git ls-files | grep -E '(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$' || true)
[ "$locks" = "package-lock.json" ] || die one-lockfile "the deploy installs only the root lockfile; found: $(echo $locks)"

step install
npm ci --no-fund

step tests
npm test

step build-leaves-tree-clean
before=$(git status --porcelain)
npm run build
after=$(git status --porcelain)
[ "$before" = "$after" ] || die build-leaves-tree-clean "the build changed tracked files, which fails the next deploy: $(echo "$after" | head -5 | tr '\n' ' ')"

step server-syntax
find server -name '*.js' -not -path '*/node_modules/*' -print0 | xargs -0 -n1 node --check

step relay-syntax
command -v php >/dev/null || die relay-syntax "php is not installed"
for f in public/*.php; do php -l "$f" >/dev/null; done

step server-smoke
node scripts/ci/server-smoke.mjs

step nginx-config
if [ "${SKIP_NGINX:-}" = "1" ]; then
  echo "SKIP: nginx syntax test (SKIP_NGINX=1)"
else
  command -v nginx >/dev/null || die nginx-config "nginx is not installed"
  tmp=$(mktemp -d)
  {
    echo "pid $tmp/nginx.pid;"
    echo "error_log stderr;"
    echo "events {}"
    echo "http {"
    echo "  access_log off;"
    # Writable temp paths so the test runs without root.
    for kind in client_body proxy fastcgi uwsgi scgi; do echo "  ${kind}_temp_path $tmp/$kind;"; done
    echo "  include $PWD/deploy/nginx.conf;"
    echo "}"
  } > "$tmp/nginx.conf"
  nginx -t -e stderr -p "$tmp" -c "$tmp/nginx.conf"
fi

step dependency-audit
npm audit --audit-level=low

step lint-ratchet
node scripts/ci/lint-ratchet.mjs

echo "Gate passed. Not covered: type check (no TypeScript) and ESLint (not configured)."
