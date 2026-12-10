#!/usr/bin/env bash
#
# scripts/web-keep-e2e.sh — keeping a posted video stored, in the web app, against a REAL local chain, the REAL server and
# two real storage operators, in a real browser.
#
# What is real: anvil (a local chain), the pot's and the storage network's own contracts from their own deploy scripts, the
# server (the relay, with Postgres, Redis and its media store) and the web app built for all of it, two storage operators
# (scripts/storage-node.mjs, the program people run) that fetch the video's files from the server, check them and take
# seats, and a browser wallet that signs as one of anvil's public development accounts. What is made up: the money (play
# dollars, a test chain), the clip (a short test video in web/tests/fixtures), the price (a rate set high enough to read
# in dollars), and the period (a day, so nothing here waits for a proof: the operators take their seats, and the first
# proof is due a day later).
#
# The world is the one `scripts/pot-full-loop.sh --serve` leaves (this script starts it and stops it), plus Creaton's own
# pot (its Shares are CREATE, what an operator stakes), the storage network deployed for it, and two operators that have
# staked and run in their loop. The browser run (web/tests/e2e/keep-stored-chain.spec.ts) signs in with a new key, adds
# the clip and posts it (the web app prepares it in the browser and uploads every file to the server), keeps it stored
# for a month with two copies (the wallet signs twice for each file), and waits for both operators' seats: the line under
# the post says "Kept by the storage network until …: 2 copies held now." It checks the chain itself for the deals the page
# opened and for the seats the operators took.
#
# --serve leaves the same world and the web app running for a person (docs/next-version/TRY-IT.md, part 9) until Ctrl-C.
#
# ⚠️  DEV ONLY. anvil's public development accounts, a local chain, play dollars. Nothing else.
#
# Needs: everything `scripts/web-pot-e2e.sh` needs (Foundry, psql, redis-cli, jq, openssl, python3, curl, node, pnpm, the
# app's and web's libraries, the built contracts of contracts/pot and contracts/stake, `cargo build -p buzz-relay -p
# buzz-cli` done once, a Chromium for the browser run), and the server's media store: MinIO on localhost:9000 with the
# buzz-media bucket (`docker compose up -d minio minio-init`, which `just setup` also starts). Without it the server cannot
# keep a video's files, so this script stops first and says so.
#
# Usage:  scripts/web-keep-e2e.sh [playwright args]     the browser run
#         scripts/web-keep-e2e.sh --serve               the world and the web app, left running for a person
# Env:    WEB_KEEP_PORT (the web app's port, default 4192), WORLD_TIMEOUT (seconds to wait for the world, default 1200),
#         BUZZ_S3_ENDPOINT (the media store, default http://localhost:9000), PW_CHROMIUM_PATH / PW_CHROMIUM_EXTRA_ARGS, and
#         every setting of scripts/pot-full-loop.sh (POSTGRES_ADMIN_URL, REDIS_URL, RELAY_BIN, FOUNDRY_BIN, ...). The
#         world's own log and the operators' are printed when a run fails.
# Exit:   0 the run passed; 1 the run failed; 2 the world or the build could not be set up (--serve runs until Ctrl-C)

set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
step() { printf '\033[36m[web-keep-e2e]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[web-keep-e2e] %s\033[0m\n' "$*" >&2; exit 2; }

SERVE=""
if [[ "${1:-}" == "--serve" ]]; then SERVE=1; shift; fi

# shellcheck source=/dev/null
. "$REPO_ROOT/bin/activate-hermit" >/dev/null 2>&1 || true
export PATH="${FOUNDRY_BIN:+$FOUNDRY_BIN:}${HOME}/.foundry/bin:${PATH}"
[[ -d web/node_modules ]] || fail "The web app's libraries are not installed: run 'pnpm install' in this folder."
for tool in jq cast forge node curl python3 openssl; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is missing: see docs/next-version/TRY-IT.md, part 1."
done
[[ -f contracts/stake/out/StorageNetwork.sol/StorageNetwork.json ]] \
  || fail "The storage contracts are not built: run 'forge build' in contracts/stake."

MEDIA_STORE="${BUZZ_S3_ENDPOINT:-http://localhost:9000}"
curl -fsS -o /dev/null -m 5 "${MEDIA_STORE%/}/minio/health/live" \
  || fail "The server's media store is not answering at $MEDIA_STORE: without it the server cannot keep a video's files. Start it with 'docker compose up -d minio minio-init' in this folder (or set BUZZ_S3_ENDPOINT to the one you run)."

WEB_PORT="${WEB_KEEP_PORT:-4192}"
WORLD_TIMEOUT="${WORLD_TIMEOUT:-1200}"
# Something answering there would be tested instead of this build (Playwright reuses a server it finds).
if python3 -c 'import socket,sys;sys.exit(0 if socket.socket().connect_ex(("127.0.0.1",int(sys.argv[1])))==0 else 1)' "$WEB_PORT"; then
  fail "port $WEB_PORT is already serving something: an old build would be tested instead (WEB_KEEP_PORT picks another)"
fi

STATE="$(mktemp -d)"
WORLD_LOG="$STATE/world.log"
WORLD_PID=""
PREVIEW_PID=""
OPERATOR_PIDS=()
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
  # An operator's program lets the send in flight finish on TERM.
  for pid in ${OPERATOR_PIDS[@]+"${OPERATOR_PIDS[@]}"}; do stop_pid "$pid"; done
  # The world's own script stops the chain, the server and the miner, and drops its database, on TERM.
  stop_pid "$WORLD_PID"
  rm -rf "$STATE"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

world_tail() { grep -v '"level":"DEBUG"' "$WORLD_LOG" 2>/dev/null | tail -30 >&2; }
operators_tail() {
  for name in a b; do
    [[ -f "$STATE/operator-$name.log" ]] && { echo "--- operator $name's last lines" >&2; tail -15 "$STATE/operator-$name.log" >&2; }
  done
}

# ── the world: chain, pot contracts, server, Lantern ──────────────────────────────────────────────────────────────────────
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
RELAY_WS="ws://${BUZZ_REAL_RELAY_URL#http://}"
step "the world is up: server $BUZZ_REAL_RELAY_URL, chain $POT_RPC_URL"

# ── Creaton's own pot and the storage network for it ──────────────────────────────────────────────────────────────────────
MNEMONIC="test test test test test test test test test test test junk"
K_DEPLOYER="$(cast wallet private-key --mnemonic "$MNEMONIC" --mnemonic-index 0)"
cp "$POT_DEPLOYMENTS_FILE" "$STATE/pot-deployment.json"
step "Creaton's own pot, backed by the two operators (anvil's accounts 11 and 12)"
RPC="$POT_RPC_URL" POT_DEPLOYMENT="$STATE/pot-deployment.json" \
  node --experimental-strip-types --no-warnings scripts/web-keep-world.mjs pot "$STATE" >"$STATE/keep-world.log" 2>&1 \
  || { cat "$STATE/keep-world.log" >&2; fail "could not launch Creaton's pot"; }
TREASURY="$(jq -r .treasury "$STATE/keep-pot.json")"

step "the storage network for that pot (a period of a day, the least stake and wait the deploy script defaults to)"
( cd contracts/stake && TREASURY="$TREASURY" forge script script/DeployStorage.s.sol --rpc-url "$POT_RPC_URL" \
    --broadcast --private-key "$K_DEPLOYER" >"$STATE/deploy-storage.log" 2>&1 ) \
  || { tail -20 "$STATE/deploy-storage.log" >&2; fail "the storage network's deploy script failed"; }
# The file is shared by every run on this machine and is git-ignored: take our copy at once and read only that.
cp contracts/stake/deployments/storage-31337.json "$STATE/storage-deployment.json" \
  || fail "the storage deploy script wrote no deployments file"
STORAGE="$(jq -r .network "$STATE/storage-deployment.json" | tr 'A-F' 'a-f')"
STORAGE_BLOCK="$(jq -r .block "$STATE/storage-deployment.json")"
[[ "$(jq -r .treasury "$STATE/storage-deployment.json" | tr 'A-F' 'a-f')" == "$(echo "$TREASURY" | tr 'A-F' 'a-f')" ]] \
  || fail "the storage deployments file is for another pot than this run's (a stale file?)"
[[ "$(cast code --rpc-url "$POT_RPC_URL" "$STORAGE" | wc -c)" -gt 10 ]] || fail "no code at the storage network $STORAGE"
step "storage network $STORAGE (block $STORAGE_BLOCK)"

# ── two operators: each stakes, then runs in its loop, reading the files from the server ────────────────────────────────
# Keys: anvil's accounts 11 and 12 for the chain, and one made-up Nostr key for reading the server's files (a key that
# belongs to nobody and signs reads only). Each in a file only its owner can read, never printed.
mkdir -m 700 "$STATE/keys"
for pair in a:11 b:12; do
  (umask 077 && cast wallet private-key --mnemonic "$MNEMONIC" --mnemonic-index "${pair#*:}" >"$STATE/keys/${pair%%:*}")
  (umask 077 && openssl rand -hex 32 >"$STATE/keys/${pair%%:*}.nostr")
done
# One of the operators' programs, with its keys. It replaces the shell that runs it (exec), so call it in a subshell: run in
# the background, the process started is then the program itself, and stopping it stops the program, not a shell around it.
node_program() { # node_program <name> <args...>
  local name="$1"; shift
  exec env STORAGE_NODE_KEY_FILE="$STATE/keys/$name" STORAGE_NODE_NOSTR_KEY_FILE="$STATE/keys/$name.nostr" \
    STORAGE_NODE_LOCK_DIR="$STATE" node --experimental-strip-types --no-warnings scripts/storage-node.mjs "$@"
}
for name in a b; do
  step "operator $name stakes 10,000 CREATE"
  ( node_program "$name" stake 10000 --rpc "$POT_RPC_URL" --network "$STORAGE" ) >"$STATE/stake-$name.log" 2>&1 \
    || { cat "$STATE/stake-$name.log" >&2; fail "operator $name could not stake"; }
done
for name in a b; do
  mkdir -p "$STATE/files-$name"
  node_program "$name" --rpc "$POT_RPC_URL" --network "$STORAGE" --from-block "$STORAGE_BLOCK" \
    --media "$BUZZ_REAL_RELAY_URL" --data-dir "$STATE/files-$name" --every 3 >"$STATE/operator-$name.log" 2>&1 &
  OPERATOR_PIDS+=("$!")
done
sleep 3
for i in 0 1; do
  kill -0 "${OPERATOR_PIDS[$i]}" 2>/dev/null || { operators_tail; fail "an operator's program stopped as it started"; }
done
step "both operators are running, looking for videos to keep"

# ── the web app, built for this network, this server and this storage network ──────────────────────────────────────────────
DIST="$STATE/web"
# The storage network is read from its deploy script's file, the way a hosted build does it (CREATON_STORAGE_DEPLOYMENTS_FILE).
# The rate is a setting of its own: 50 play dollars per GiB a month per copy, so a short clip's price reads in cents.
step "building the web app for chain $(jq -r .chainId "$POT_DEPLOYMENTS_FILE"), Launcher $(jq -r .launcher "$POT_DEPLOYMENTS_FILE"), storage network $STORAGE"
( cd web && env -i PATH="$PATH" HOME="$HOME" CREATON_DEPLOYMENTS_FILE="$POT_DEPLOYMENTS_FILE" \
    CREATON_STORAGE_DEPLOYMENTS_FILE="$STATE/storage-deployment.json" VITE_CREATON_STORAGE_RATE=50 \
    VITE_CREATON_RPC_URL="$POT_RPC_URL" VITE_RELAY_URL="$RELAY_WS" \
    node_modules/.bin/vite build --outDir "$DIST" --emptyOutDir >"$STATE/web-build.log" 2>&1 ) \
  || { tail -20 "$STATE/web-build.log" >&2; fail "the web build failed"; }
grep -rqi "${STORAGE#0x}" "$DIST/assets" || fail "the web build does not name the storage network $STORAGE"

if [[ -n "$SERVE" ]]; then
  ( cd web && node_modules/.bin/vite preview --port "$WEB_PORT" --strictPort --host 127.0.0.1 --outDir "$DIST" ) \
    >"$STATE/preview.log" 2>&1 &
  PREVIEW_PID=$!
  for _ in $(seq 1 60); do curl -fsS -m 2 "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS -m 2 "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 || { tail -20 "$STATE/preview.log" >&2; fail "the web app did not start"; }
  cat <<EOF

[web-keep-e2e] READY. A local test chain and play money only. Leave this window open; Ctrl-C stops it all.

  The web app:                        http://127.0.0.1:$WEB_PORT/?tab=everyone
  The chain, for the browser wallet:  network "Local test network", RPC $POT_RPC_URL, chain id 31337, symbol ETH
  Two storage operators are running here and take seats a few seconds after a video is kept. Their logs:
      $STATE/operator-a.log
      $STATE/operator-b.log
  Accounts for the wallet: anvil's public development accounts, counted from 0. Use 2, 3, 6, 8 or 9; leave 0, 1, 4, 5, 7, 10, 11
      and 12 alone. The key of account 2 is printed by
      cast wallet private-key --mnemonic "test test test test test test test test test test test junk" --mnemonic-index 2
  They are public and worth nothing: never import a real account's key anywhere near this.

  The steps, with what working looks like, are in docs/next-version/TRY-IT.md, part 9.

EOF
  while kill -0 "$WORLD_PID" 2>/dev/null && kill -0 "$PREVIEW_PID" 2>/dev/null; do sleep 2; done
  world_tail
  fail "the world or the web app stopped"
fi

# ── the browser run ───────────────────────────────────────────────────────────────────────────────────────────────────
step "running web/tests/e2e/keep-stored-chain.spec.ts against the web app on :$WEB_PORT"
( cd web && E2E_POT_BUILD=1 E2E_KEEP_CHAIN=1 E2E_DIST="$DIST" E2E_PORT="$WEB_PORT" \
    E2E_ANVIL_URL="$POT_RPC_URL" E2E_STORAGE_NETWORK="$STORAGE" E2E_DOLLAR="$(jq -r .dollar "$STATE/keep-pot.json")" \
    node_modules/.bin/playwright test tests/e2e/keep-stored-chain.spec.ts --project=pot --reporter=list --trace off "$@" )
code=$?
if [[ $code -ne 0 ]]; then
  printf '\033[31m[web-keep-e2e] the browser run failed (exit %s). The operators'"'"' and the world'"'"'s last lines:\033[0m\n' "$code" >&2
  operators_tail
  world_tail
  exit 1
fi
step "passed: a video posted from the web app was kept stored on the real chain, and both operators took their seats"
