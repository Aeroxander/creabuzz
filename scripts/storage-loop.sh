#!/usr/bin/env bash
# storage-loop.sh: the storage network end to end on a local chain, with the real bytecode of contracts/pot and
# contracts/stake and the shared package's code for every decision and every call.
#
# It starts anvil on a free port, deploys the money contracts with their own deploy script (contracts/pot/script/
# DeployPot.s.sol: the play dollar and the Launcher), launches Creaton's own pot (its Shares are CREATE) and backs it,
# checks that contracts/stake/script/DeployStorage.s.sol refuses settings that do not fit (and sends nothing), deploys
# the storage network for that pot with it (a period of 60 seconds, a wait of 150), then runs scripts/storage-loop.mjs:
#   a payer builds a small made-up video and opens one deal per file with two seats; two operators stake CREATE, fetch
#   the files from a local folder, check them with fileFitsDeal and take seats; both refuse a deal whose length is not
#   its file's, and a deal longer than MAX_SIZE is refused by the network and never built by the package; operator A
#   asks back stake its seats set aside, the watcher's plan would evict it, its own plan stakes the difference back
#   first and the eviction is refused; they prove period after period (the chain's clock moved with evm_increaseTime and evm_mine); operator B
#   stops proving, the watcher reports each miss, the claims are paid out and the payer receives its penalties; operator
#   A proves to the last period, which leaves its seats, asks its stake back and withdraws it after the wait; the deals
#   are closed and the payer gets back what was not spent; the network sends the pot its fees.
# Each step prints the figures read from the chain and checks them; the first that is wrong stops the run with exit 1.
#
# Needs: anvil, cast, forge (FOUNDRY_BIN, PATH, or ~/.foundry/bin), node 22 or later (type stripping), jq, python3.
# Uses anvil's public development accounts only: the deploy key is derived from the public mnemonic at run time, and
# the driver sends through anvil's unlocked accounts. Writes contracts/pot/deployments/pot-31337.json and the two
# projects' broadcast/ folders (all git-ignored) and a temporary folder, removed at the end. Stops anvil when it ends.
#
# Env: FOUNDRY_BIN (a folder with anvil, cast, forge), PORT (default: a free port), KEEP_STATE=1 (keep the temporary
#      folder and print where it is).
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

"${DRIVER[@]}" run "$STATE"
