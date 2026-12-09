#!/usr/bin/env bash
#
# scripts/web-pot-mock-e2e.sh — a project's pot in the browser: the web pot specs against two builds of the web app, a
# stand-in for the pot's network (web/tests/helpers/fake-pot-chain.ts: its node and the wallet in the page) and a stubbed
# server.
#
#   pot    a build that names the pot's network: the chain, the Launcher and the dollar of the one example record the
#          server and the phone app test against (docs/next-version/record-v2-example.json), and a node at
#          http://127.0.0.1:8545 that the stand-in answers. It names a storage network on the same chain too (the
#          address web/tests/helpers/fake-storage-chain.ts answers as STORAGE_NETWORK), at a price high enough that a
#          short clip costs whole dollars to keep. Specs run with E2E_POT_BUILD=1.
#   plain  the same build with no pot network named: the Money card is there for reading, and nothing can be pressed;
#          nothing about keeping a video stored shows. Specs run with E2E_POT_BUILD=0.
#
# Each build goes to a folder of its own and is served on a port of its own (E2E_DIST / E2E_PORT in web/playwright.config.ts),
# so it never replaces web/dist and never needs :4173. No chain, server or database is needed.
#
# Usage:  scripts/web-pot-mock-e2e.sh [playwright args, e.g. -g "Switch network"]
# Env:    POT_PORT (default 4189), POT_PLAIN_PORT (default 4190), PW_CHROMIUM_PATH (a Chromium to use),
#         POT_WORK (a folder to keep the two builds in, and reuse with SKIP_BUILD=1; default: a temp folder removed
#         afterwards), ONLY=pot|plain (run one of the two builds), SPEC (one spec file instead of the pot project's list)

set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POT_PORT="${POT_PORT:-4189}"
PLAIN_PORT="${POT_PLAIN_PORT:-4190}"
step() { printf '\033[36m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[31mFAIL: %s\033[0m\n' "$*" >&2; exit 1; }

for port in "$POT_PORT" "$PLAIN_PORT"; do
  if lsof -ti "tcp:$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "port $port is already serving something: it would be tested instead of this build (lsof -ti tcp:$port)"
  fi
done

if [[ -n "${POT_WORK:-}" ]]; then
  WORK="$POT_WORK"
  mkdir -p "$WORK"
else
  [[ "${SKIP_BUILD:-}" == "1" ]] && fail "SKIP_BUILD=1 needs POT_WORK, the folder holding the builds to reuse"
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
fi

# The network the example record lives on, read from the example itself so the build and the record can never differ.
EXAMPLE="$REPO_ROOT/docs/next-version/record-v2-example.json"
read -r CHAIN_ID LAUNCHER DOLLAR < <(node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const c = r.content ?? r;
  console.log(c.chainId, c.launcher, c.contracts.dollar);
' "$EXAMPLE") || fail "could not read the example record ($EXAMPLE)"
[[ -n "$DOLLAR" ]] || fail "the example record names no dollar"

# The storage network the stand-in answers (STORAGE_NETWORK in web/tests/helpers/fake-storage-chain.ts), and its price in
# dollars per GiB-month per copy: far above the play-money default, so the specs' price is not a rounded-up cent.
STORAGE_NETWORK="0x57042a6e00000000000000000000000000000001"
STORAGE_RATE="500"

cd "$REPO_ROOT/web"
build() { # build <folder> [extra env...]
  local out="$1"
  shift
  env -i PATH="$PATH" HOME="$HOME" "$@" \
    node_modules/.bin/vite build --outDir "$out" --emptyOutDir >"$out.log" 2>&1 || { tail -20 "$out.log"; fail "web build failed"; }
}

ONLY="${ONLY:-}"
if [[ "${SKIP_BUILD:-}" != "1" ]]; then
  if [[ "$ONLY" != "plain" ]]; then
    step "building the pot build (chain $CHAIN_ID, the example's Launcher and dollar)"
    build "$WORK/pot" VITE_CREATON_CHAIN_ID="$CHAIN_ID" VITE_CREATON_LAUNCHER="$LAUNCHER" \
      VITE_CREATON_DOLLAR="$DOLLAR" VITE_CREATON_RPC_URL="http://127.0.0.1:8545" \
      VITE_CREATON_STORAGE_NETWORK="$STORAGE_NETWORK" VITE_CREATON_STORAGE_FROM_BLOCK=1 \
      VITE_CREATON_STORAGE_RATE="$STORAGE_RATE"
  fi
  if [[ "$ONLY" != "pot" ]]; then
    step "building the plain build (no pot network)"
    build "$WORK/plain"
  fi
fi

run() { # run <folder> <port> <E2E_POT_BUILD> [playwright args...]
  local dist="$1" port="$2" flag="$3"
  shift 3
  [[ -f "$dist/index.html" ]] || fail "no build in $dist"
  E2E_POT_BUILD="$flag" E2E_DIST="$dist" E2E_PORT="$port" \
    node_modules/.bin/playwright test ${SPEC:+"$SPEC"} --project=pot --reporter=list "$@"
}

status=0
if [[ "$ONLY" != "plain" ]]; then
  step "running the pot specs against the pot build on :$POT_PORT"
  run "$WORK/pot" "$POT_PORT" 1 "$@" || status=$?
fi
if [[ "$ONLY" != "pot" ]]; then
  step "running the pot specs against the plain build on :$PLAIN_PORT"
  run "$WORK/plain" "$PLAIN_PORT" 0 "$@" || status=$?
fi
exit "$status"
