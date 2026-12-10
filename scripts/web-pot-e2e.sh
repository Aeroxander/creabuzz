#!/usr/bin/env bash
#
# scripts/web-pot-e2e.sh — the web app's money steps against a REAL local chain and the REAL server, in a real browser.
#
# The world is the one `scripts/pot-full-loop.sh --serve` leaves (this script starts it and stops it): anvil, contracts/pot
# from its own deploy script, Postgres and Redis (started when they are not running), the relay with investing on and its
# chain reader on that chain (2 confirmations, a pass a second), this run's address as a community, a block mined every two
# seconds, and the demo project "Lantern" with a pot and a first backer's 50 play dollars. This script then builds the web
# app for that network (the deployments file the deploy script wrote, the chain's node and the server's address) into a
# folder of its own, serves it, and runs web/tests/e2e/pot-chain.spec.ts: get play dollars, back 25 (the Shares that land are
# the dialog's quote), take half out (the dollars that land are within the call's guard), and the Money card's figures move
# with each step once the server has read the block.
#
# --serve leaves the same world and the web app running for a person (docs/next-version/TRY-IT.md, part 7) until Ctrl-C.
#
# ⚠️  DEV ONLY. anvil's public development accounts, a local chain, play dollars. Nothing else.
#
# Needs: everything `scripts/pot-full-loop.sh` needs (Foundry, psql, redis-cli, jq, openssl, python3, curl, node, pnpm, the
# app's and web's libraries, the built contracts, and `cargo build -p buzz-relay -p buzz-cli` done once: neither script
# builds the server), and a Chromium for the browser run (PW_CHROMIUM_PATH names one other than Playwright's pinned build).
#
# Usage:  scripts/web-pot-e2e.sh [playwright args]     the browser run
#         scripts/web-pot-e2e.sh --serve               the world and the web app, left running for a person
# Env:    WEB_POT_PORT (the web app's port, default 4191), WORLD_TIMEOUT (seconds to wait for the world, default 1200),
#         PW_CHROMIUM_PATH / PW_CHROMIUM_EXTRA_ARGS, and every setting of scripts/pot-full-loop.sh (POSTGRES_ADMIN_URL,
#         REDIS_URL, RELAY_BIN, FOUNDRY_BIN, ...). The world's own log is printed when it fails.
# Exit:   0 the run passed; 1 the run failed; 2 the world or the build could not be set up (--serve runs until Ctrl-C)

set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
step() { printf '\033[36m[web-pot-e2e]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[web-pot-e2e] %s\033[0m\n' "$*" >&2; exit 2; }

SERVE=""
if [[ "${1:-}" == "--serve" ]]; then SERVE=1; shift; fi

# shellcheck source=/dev/null
. "$REPO_ROOT/bin/activate-hermit" >/dev/null 2>&1 || true
export PATH="${FOUNDRY_BIN:+$FOUNDRY_BIN:}${HOME}/.foundry/bin:${PATH}"
[[ -d web/node_modules ]] || fail "The web app's libraries are not installed: run 'pnpm install' in this folder."
command -v jq >/dev/null 2>&1 || fail "jq is missing: on a Mac 'brew install jq', on Ubuntu 'sudo apt install jq'."

WEB_PORT="${WEB_POT_PORT:-4191}"
WORLD_TIMEOUT="${WORLD_TIMEOUT:-1200}"
# Something answering there would be tested instead of this build (Playwright reuses a server it finds).
if python3 -c 'import socket,sys;sys.exit(0 if socket.socket().connect_ex(("127.0.0.1",int(sys.argv[1])))==0 else 1)' "$WEB_PORT"; then
  fail "port $WEB_PORT is already serving something: an old build would be tested instead (WEB_POT_PORT picks another)"
fi

STATE="$(mktemp -d)"
WORLD_LOG="$STATE/world.log"
WORLD_PID=""
PREVIEW_PID=""
stop_pid() {
  local pid="$1"
  [[ -n "$pid" ]] || return 0
  kill "$pid" 2>/dev/null || return 0
  for _ in $(seq 1 150); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.2; done
  kill -9 "$pid" 2>/dev/null || true
}
cleanup() {
  local code=$?
  trap - EXIT
  stop_pid "$PREVIEW_PID"
  # The world's own script stops the chain, the server and the miner, and drops its database, on TERM.
  stop_pid "$WORLD_PID"
  rm -rf "$STATE"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

world_tail() { grep -v '"level":"DEBUG"' "$WORLD_LOG" 2>/dev/null | tail -30 >&2; }

# ── the world: chain, contracts, server, Lantern ──────────────────────────────────────────────────────────────────────────
step "starting the world (scripts/pot-full-loop.sh --serve on this computer; its log: $WORLD_LOG)"
SERVE_HOST=localhost HOLD_ENV="$STATE/world.env" scripts/pot-full-loop.sh --serve >"$WORLD_LOG" 2>&1 &
WORLD_PID=$!
waited=0
until grep -q 'READY' "$WORLD_LOG" 2>/dev/null && [[ -s "$STATE/world.env" ]]; do
  kill -0 "$WORLD_PID" 2>/dev/null || { world_tail; fail "the world stopped before it was ready"; }
  (( waited >= WORLD_TIMEOUT )) && { world_tail; fail "the world was not ready in ${WORLD_TIMEOUT}s"; }
  sleep 2
  waited=$((waited + 2))
done
set -a
# shellcheck source=/dev/null
. "$STATE/world.env"
set +a
SERVED="$POT_STATE_DIR/serve.json"
[[ -f "$SERVED" ]] || fail "the world left no project ($SERVED)"
for field in id founder key treasury shares dollar; do
  [[ -n "$(jq -r ".$field // empty" "$SERVED")" ]] || fail "the world's project has no $field ($SERVED)"
done
PROJECT_ID="$(jq -r .id "$SERVED")"
FOUNDER="$(jq -r .founder "$SERVED")"
RELAY_WS="ws://${BUZZ_REAL_RELAY_URL#http://}"
step "the world is up: server $BUZZ_REAL_RELAY_URL, chain $POT_RPC_URL, project \"$PROJECT_ID\" by $FOUNDER"

# ── the web app, built for this network and this server ───────────────────────────────────────────────────────────────
DIST="$STATE/web"
step "building the web app for chain $(jq -r .chainId "$POT_DEPLOYMENTS_FILE"), Launcher $(jq -r .launcher "$POT_DEPLOYMENTS_FILE")"
( cd web && env -i PATH="$PATH" HOME="$HOME" CREATON_DEPLOYMENTS_FILE="$POT_DEPLOYMENTS_FILE" \
    VITE_CREATON_RPC_URL="$POT_RPC_URL" VITE_RELAY_URL="$RELAY_WS" \
    node_modules/.bin/vite build --outDir "$DIST" --emptyOutDir >"$STATE/web-build.log" 2>&1 ) \
  || { tail -20 "$STATE/web-build.log" >&2; fail "the web build failed"; }
LAUNCHER="$(jq -r .launcher "$POT_DEPLOYMENTS_FILE" | tr 'A-F' 'a-f')"
grep -rqi "$LAUNCHER" "$DIST/assets" || fail "the web build does not name the Launcher $LAUNCHER"

if [[ -n "$SERVE" ]]; then
  ( cd web && node_modules/.bin/vite preview --port "$WEB_PORT" --strictPort --host 127.0.0.1 --outDir "$DIST" ) \
    >"$STATE/preview.log" 2>&1 &
  PREVIEW_PID=$!
  for _ in $(seq 1 60); do curl -fsS -m 2 "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS -m 2 "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 || { tail -20 "$STATE/preview.log" >&2; fail "the web app did not start"; }
  cat <<EOF

[web-pot-e2e] READY. A local test chain and play money only. Leave this window open; Ctrl-C stops it all.

  The web app, on Lantern's page:     http://127.0.0.1:$WEB_PORT/launchpad/$PROJECT_ID?author=$FOUNDER
  The chain, for the browser wallet:  network "Local test network", RPC $POT_RPC_URL, chain id 31337, symbol ETH
  The phone app, same server:         $BUZZ_REAL_RELAY_URL$(jq -r .link "$SERVED")
  Accounts for the wallet: anvil's public development accounts, counted from 0. Use 2, 3, 6, 8 or 9; leave 0, 1, 4, 5, 7 and 10
      alone. The key of account 2 is printed by
      cast wallet private-key --mnemonic "test test test test test test test test test test test junk" --mnemonic-index 2
  They are public and worth nothing: never import a real account's key anywhere near this.

  The steps, with what working looks like, are in docs/next-version/TRY-IT.md, part 7.

EOF
  while kill -0 "$WORLD_PID" 2>/dev/null && kill -0 "$PREVIEW_PID" 2>/dev/null; do sleep 2; done
  world_tail
  fail "the world or the web app stopped"
fi

# ── the browser run ───────────────────────────────────────────────────────────────────────────────────────────────────
step "running web/tests/e2e/pot-chain.spec.ts against the web app on :$WEB_PORT"
( cd web && E2E_POT_BUILD=1 E2E_POT_CHAIN=1 E2E_DIST="$DIST" E2E_PORT="$WEB_PORT" \
    E2E_ANVIL_URL="$POT_RPC_URL" E2E_PROJECT_ID="$PROJECT_ID" E2E_FOUNDER="$FOUNDER" \
    E2E_TREASURY="$(jq -r .treasury "$SERVED")" E2E_SHARES="$(jq -r .shares "$SERVED")" \
    E2E_DOLLAR="$(jq -r .dollar "$SERVED")" \
    node_modules/.bin/playwright test tests/e2e/pot-chain.spec.ts --project=pot --reporter=list --trace off "$@" )
code=$?
if [[ $code -ne 0 ]]; then
  printf '\033[31m[web-pot-e2e] the browser run failed (exit %s). The world'"'"'s last lines:\033[0m\n' "$code" >&2
  world_tail
  exit 1
fi
step "passed: the web app backed and took out on the real chain, and the server's figures moved with it"
