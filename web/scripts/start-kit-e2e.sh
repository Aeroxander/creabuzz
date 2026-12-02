#!/usr/bin/env bash
#
# web/scripts/start-kit-e2e.sh — the last step of starting a contributor project, in the browser, against a build that
# names a contributor kit on Sepolia and a stand-in chain node (web/tests/e2e/contributor-start-kit.spec.ts).
#
# The default build names no kit, so there the last step can only show a server that cannot start projects. This one is
# built the way a hosted site is, with a kit for the network, so a person signed out or with no wallet meets what a real
# server shows them. It builds into a folder of its own and serves it on a port of its own, so it never replaces web/dist
# and never needs :4173. No chain, server or database needed.
#
# Usage:  web/scripts/start-kit-e2e.sh [playwright args]
# Env:    START_KIT_PORT (default 4187), START_KIT_DIST (default: a temp folder, removed afterwards)

set -euo pipefail
WEB="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${START_KIT_PORT:-4187}"
KIT="0x00000000000000000000000000000000000000c1"

if [[ -n "${START_KIT_DIST:-}" ]]; then
  DIST="$START_KIT_DIST"
else
  DIST="$(mktemp -d)"
  trap 'rm -rf "$DIST"' EXIT
fi

# A server already on the port would be reused by Playwright and serve some other build.
if lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "FAIL: port $PORT is already serving something (lsof -ti tcp:$PORT)" >&2
  exit 1
fi

cd "$WEB"
echo "==> building with a contributor kit on Sepolia into $DIST"
env VITE_CONTRIBUTOR_KITS="{\"11155111\":\"$KIT\"}" node_modules/.bin/vite build --outDir "$DIST" --emptyOutDir >"$DIST.build.log" 2>&1 \
  || { tail -20 "$DIST.build.log"; echo "FAIL: web build failed" >&2; exit 1; }
rm -f "$DIST.build.log"

echo "==> running the spec on :$PORT"
E2E_START_KIT_BUILD=1 E2E_DIST="$DIST" E2E_PORT="$PORT" \
  node_modules/.bin/playwright test tests/e2e/contributor-start-kit.spec.ts --project=start-kit --reporter=list "$@"
