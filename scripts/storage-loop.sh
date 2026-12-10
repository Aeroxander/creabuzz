#!/usr/bin/env bash
# storage-loop.sh: the storage network end to end on a local chain, with the real bytecode of contracts/pot and
# contracts/stake and the shared package's code for every decision and every call.
#
# It starts anvil on a free port, deploys the money contracts with their own deploy script (contracts/pot/script/
# DeployPot.s.sol: the play dollar and the Launcher), launches Creaton's own pot (its Shares are CREATE) and backs it,
# checks that contracts/stake/script/DeployStorage.s.sol refuses settings that do not fit (and sends nothing), deploys
# the storage network for that pot with it (a period of 60 seconds, a wait of 150), then runs scripts/storage-loop.mjs.
# Operators A and B and the watcher are the program people run (scripts/storage-node.mjs), each with a key file of its
# own (mode 600) derived here from anvil's public mnemonic, reading the files from an HTTP server inside the driver:
#   a payer builds a small made-up video and opens one deal per file with two seats for five periods (sent directly);
#   A and B stake CREATE with the program's stake command; each program fetches the files over HTTP, checks them with
#   fileFitsDeal, takes a seat on each deal and refuses the one deal whose length is not its file's (a deal longer than
#   MAX_SIZE is refused by the network and never built by the package); A asks back stake its seats set aside (sent
#   directly), the watcher's plan would evict it, A's program stakes the difference back first and the eviction is
#   refused. Then period after period (the chain's clock moved with evm_increaseTime and evm_mine): both prove the
#   first; B is offline for the second; in the third the watcher's program reports B's three misses and pays them out
#   to the payer, and B's program comes back and takes the freed seats again; B is offline for the fourth; in the last,
#   B's program runs before the watcher, finds its own seats missed and sends miss for them itself (it is the prover
#   of those claims and gets the prover's part when the watcher pays them out). A proves to the last period, which
#   leaves its seats; the watcher closes the deals and the payer gets back what was not spent; the network sends the
#   pot its fees; A's program asks its stake back (unstake free) and withdraws it after the wait. Last, the watcher's
#   program runs in its loop against a node that does not answer and must stop with exit code 3 within seconds.
# Then scripts/storage-loop-many.mjs, on a second storage network for the same pot with a period of an hour: a payer opens
# 250 deals of one seat (more than the 199 seats one plan carries), operator C's program, in its loop, takes them all, and
# one round of a fresh run of it (--once) proves all 250 in each of two periods, the second of which frees the seats; no
# proof is missed and no claim is made. The run is about a minute and a half in all.
# Then scripts/storage-loop-push.mjs, on a third storage network (a period of an hour): a file is sent straight to an operator
# that cannot reach any server that has it (docs/next-version/STORAGE-DELIVERY.md). Operator D runs with a receiver and
# announces where to a stand-in for the community's server (scripts/storage-loop-community.mjs: it checks the signed
# request and the record as the real one does, and has no files); three hostile pushes to D leave nothing on disk; the driver,
# as the uploader's page, reads the announcement, checks D's stake on the chain, chooses and pushes with the shared code
# (core's choice and push plan); D keeps the file, takes the seat, and proves it in two periods from the pushed bytes, while
# operator E fetches the other seat's file from a file server of the driver's: "Sent to 1 of 2 servers; the rest will
# fetch it themselves."
# No program's output may carry its key.
# Each step prints the figures read from the chain and checks them; the first that is wrong stops the run with exit 1.
#
# Not run here: the real community server (Rust relay, Postgres, Redis) in the middle of it; see STORAGE-DELIVERY.md,
# section 4, for what that leaves open.
#
# Needs: anvil, cast, forge (FOUNDRY_BIN, PATH, or ~/.foundry/bin), node 22 or later (type stripping), jq, python3.
# Uses anvil's public development accounts only: the deploy key and the programs' keys are derived from the public
# mnemonic at run time, and the driver sends the rest through anvil's unlocked accounts. Writes
# contracts/pot/deployments/pot-31337.json, contracts/stake/deployments/storage-31337.json and the two projects'
# broadcast/ folders (all git-ignored), and a temporary folder (the files, the key files and the programs' folders),
# removed at the end. Stops anvil when it ends.
#
# Env: FOUNDRY_BIN (a folder with anvil, cast, forge), PORT (default: a free port), KEEP_STATE=1 (keep the temporary
#      folder and print where it is), ONLY=push (skip the first two runs; only the file sent to an operator, about a minute).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POT="$REPO_ROOT/contracts/pot"
STAKE="$REPO_ROOT/contracts/stake"
if [[ -n "${FOUNDRY_BIN:-}" ]]; then
  PATH="$FOUNDRY_BIN:$PATH"
elif ! command -v anvil >/dev/null 2>&1 && [[ -x "$HOME/.foundry/bin/anvil" ]]; then
  PATH="$HOME/.foundry/bin:$PATH"
fi
for tool in anvil cast forge node jq python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "storage-loop: $tool is not on PATH" >&2; exit 2; }
done

STATE="$(mktemp -d)"
ANVIL_PID=""
cleanup() {
  local code=$?
  trap - EXIT
  if [[ -n "$ANVIL_PID" ]]; then kill "$ANVIL_PID" 2>/dev/null || true; wait "$ANVIL_PID" 2>/dev/null || true; fi
  if [[ "${KEEP_STATE:-}" == "1" ]]; then echo "storage-loop: state kept in $STATE"; else rm -rf "$STATE"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() { echo "storage-loop: $*" >&2; exit 1; }

PORT="${PORT:-$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')}"
RPC="http://127.0.0.1:$PORT"
export RPC

anvil --port "$PORT" --chain-id 31337 --accounts 10 --silent >"$STATE/anvil.log" 2>&1 &
ANVIL_PID=$!
for _ in $(seq 1 100); do cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break; sleep 0.1; done
cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 || fail "anvil did not start (see $STATE/anvil.log)"
echo "anvil on $RPC"

MNEMONIC="test test test test test test test test test test test junk"
K_DEPLOYER="$(cast wallet private-key --mnemonic "$MNEMONIC" --mnemonic-index 0)"

# the money contracts, with the pot's own deploy script (a test time unit: nothing in this run waits for it)
(cd "$POT" && UNIT=1680 forge script script/DeployPot.s.sol --rpc-url "$RPC" --broadcast --private-key "$K_DEPLOYER" \
  >"$STATE/deploy-pot.log" 2>&1) || { tail -20 "$STATE/deploy-pot.log" >&2; fail "the pot's deploy script failed"; }
cp "$POT/deployments/pot-31337.json" "$STATE/pot-deployment.json"
echo "deployed the play dollar $(jq -r .quote "$STATE/pot-deployment.json") and the Launcher $(jq -r .launcher "$STATE/pot-deployment.json")"

DRIVER=(node --experimental-strip-types --no-warnings "$REPO_ROOT/scripts/storage-loop.mjs")
POT_DEPLOYMENT="$STATE/pot-deployment.json" "${DRIVER[@]}" pot "$STATE"

TREASURY="$(jq -r .treasury "$STATE/pot.json")"
# the deploy script refuses settings that do not fit, without sending anything: a period too big for its field (it is
# not cut short to 60 seconds), and a wait that is not longer than two periods
refused_deploy() { # refused_deploy <what> <env assignments...>
  local what="$1"; shift
  local nonce_before; nonce_before="$(cast nonce --rpc-url "$RPC" "$(cast wallet address --private-key "$K_DEPLOYER")")"
  if (cd "$STAKE" && env TREASURY="$TREASURY" "$@" forge script script/DeployStorage.s.sol --rpc-url "$RPC" --broadcast \
    --private-key "$K_DEPLOYER" >"$STATE/deploy-refused.log" 2>&1); then
    fail "the storage deploy script accepted $what"
  fi
  [[ "$(cast nonce --rpc-url "$RPC" "$(cast wallet address --private-key "$K_DEPLOYER")")" == "$nonce_before" ]] \
    || fail "the storage deploy script sent something for $what"
  echo "  ok     the storage deploy script refuses $what and sends nothing"
}
refused_deploy "a period of 2^64 + 60 seconds" PERIOD=18446744073709551676 WAIT=150
refused_deploy "a wait of two periods" PERIOD=60 WAIT=120

# the storage network for Creaton's pot: a period of 60 seconds, a wait of 150 (longer than two periods)
(cd "$STAKE" && TREASURY="$TREASURY" PERIOD=60 WAIT=150 forge script script/DeployStorage.s.sol --rpc-url "$RPC" \
  --broadcast --private-key "$K_DEPLOYER" >"$STATE/deploy-storage.log" 2>&1) \
  || { tail -20 "$STATE/deploy-storage.log" >&2; fail "the storage network's deploy script failed"; }
grep -o '{"[a-zA-Z]*":.*}' "$STATE/deploy-storage.log" | tail -1 >"$STATE/storage.json"
jq -e '.network and .stake and .payout' "$STATE/storage.json" >/dev/null \
  || { cat "$STATE/deploy-storage.log" >&2; fail "the storage deploy script printed no addresses"; }
echo "deployed the storage network: $(jq -c . "$STATE/storage.json")"

# the programs' keys: anvil's accounts 2 (operator A), 3 (operator B), 4 (the watcher) and 5 (operator C, who holds
# 250 seats), 7 (operator D, which receives files) and 8 (operator E), each in a file only its owner can read; never
# printed
mkdir -m 700 "$STATE/keys"
for pair in a:2 b:3 watcher:4 c:5 d:7 e:8; do
  (umask 077 && cast wallet private-key --mnemonic "$MNEMONIC" --mnemonic-index "${pair#*:}" >"$STATE/keys/${pair%%:*}")
done

if [[ "${ONLY:-}" != "push" ]]; then
  "${DRIVER[@]}" run "$STATE"

  # one operator with more seats than a plan may look at (199): 250 deals, all taken and proven in two periods. A second
  # storage network for the same pot, with a period of an hour: opening and taking 250 deals takes longer than a period
  # of 60 seconds, and the clock of this run only moves when the driver moves it.
  (cd "$STAKE" && TREASURY="$TREASURY" PERIOD=3600 WAIT=8000 forge script script/DeployStorage.s.sol --rpc-url "$RPC" \
  --broadcast --private-key "$K_DEPLOYER" >"$STATE/deploy-storage-many.log" 2>&1) \
  || { tail -20 "$STATE/deploy-storage-many.log" >&2; fail "the second storage network's deploy script failed"; }
  grep -o '{"[a-zA-Z]*":.*}' "$STATE/deploy-storage-many.log" | tail -1 >"$STATE/storage-many.json"
  jq -e '.network and .stake and .payout' "$STATE/storage-many.json" >/dev/null \
  || { cat "$STATE/deploy-storage-many.log" >&2; fail "the second deploy printed no addresses"; }
  MANY=(node --experimental-strip-types --no-warnings "$REPO_ROOT/scripts/storage-loop-many.mjs")
  "${MANY[@]}" "$STATE"
fi

# a third storage network, with a period of an hour, for the operator that is sent its file: it holds no server that has
# the file, and takes its seat, and proves, from what the uploader's page pushed
(cd "$STAKE" && TREASURY="$TREASURY" PERIOD=3600 WAIT=8000 forge script script/DeployStorage.s.sol --rpc-url "$RPC" \
  --broadcast --private-key "$K_DEPLOYER" >"$STATE/deploy-storage-push.log" 2>&1) \
  || { tail -20 "$STATE/deploy-storage-push.log" >&2; fail "the third storage network's deploy script failed"; }
grep -o '{"[a-zA-Z]*":.*}' "$STATE/deploy-storage-push.log" | tail -1 >"$STATE/storage-push.json"
jq -e '.network and .stake and .payout' "$STATE/storage-push.json" >/dev/null \
  || { cat "$STATE/deploy-storage-push.log" >&2; fail "the third deploy printed no addresses"; }
PUSH=(node --experimental-strip-types --no-warnings "$REPO_ROOT/scripts/storage-loop-push.mjs")
"${PUSH[@]}" "$STATE"
