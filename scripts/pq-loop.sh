#!/usr/bin/env bash
# pq-loop.sh: the agent wallet's whole money path on a local chain, with the real bytecode of contracts/pot and contracts/pq
# (GRIFT's post-quantum account contracts and the ZKNOX verifier, deployed unchanged) and the shared package's code for every
# decision and every call. UNAUDITED, FOR TEST NETWORKS ONLY (docs/next-version/PQ-AGENT-WALLET.md).
#
# It starts anvil on a free port (default block gas limit, 30 million: the biggest transaction here, saving a key, takes
# about 10.4 million, so no --gas-limit is needed; the run checks it again at the end), deploys the pot with its own deploy
# script (contracts/pot/script/DeployPot.s.sol), has the founder launch a project of their own and back it, builds the PQ
# contracts in the pin profile (scripts/pq-pins-check.mjs: their code hashes must be the ones pins.json lists), checks that
# contracts/pq/script/DeployPq.s.sol refuses a missing pin build, a chain that is not a test chain and a pins file whose
# hash does not match (and sends nothing), deploys the PQ contracts with it, and then scripts/pq-loop.mjs plays it out:
#   the founder (the driver, with the shared step planners) makes the agent wallet, and finishes a creation that was cut
#   short without repeating a step; moves the day's allowance into the wallet with the pot's own draw (fundPlan); the agent
#   (the real program, scripts/pq-agent.mjs, a child process with its own key files) pays inside a grant and is refused
#   outside it, by the program before it signs and by the chain when the payment is made by hand; a refused payment becomes
#   a request (a fake buzz command records it); the grant ends; one grant is taken back and then every grant; the founder
#   takes money out (only the owner key can); a recovery is started, cancelled, started again and finished after its wait,
#   after which the old keys and grants are dead; a stolen recovery key is replaced; a node that does not answer is never an
#   empty answer; and no seed or key appears in anything that was printed.
# Each step prints the figures read from the chain and checks them; the first that is wrong stops the run with exit 1.
# Exit 2 is a problem with how it was run (something missing, a port already taken). Ends with "N checks passed, 0 failed".
#
# The program is run against a chain whose clock the loop moves forward; a real computer's clock does not move like that, so
# the loop adds the same offset to the program's own clock (scripts/pq-loop-clock.mjs, node --import) for every run except the
# one that shows the program refusing a network whose clock is far from its own.
#
# Needs: anvil, cast, forge (FOUNDRY_BIN, PATH, or ~/.foundry/bin), node 22 or later (type stripping), jq, python3, and
# solc 0.8.30 for the PQ contracts' pin build (SVM_HOME=$HOME/.local/share/svm scripts/ensure-solc.sh 0.8.30 installs it).
# Uses anvil's public development accounts only: every key is derived from the public mnemonic at run time, kept in files
# of mode 600 and never printed. Writes contracts/pot/deployments/pot-31337.json, contracts/pq/deployments/pq-31337.json,
# contracts/pq/out-pin (the pin build) and the projects' broadcast/ folders (all git-ignored), and a temporary folder (key
# files, the agent's folder, logs), removed at the end. Stops the anvil it started, and no other process.
#
# Env: FOUNDRY_BIN (a folder with anvil, cast, forge), PORT (default: a free port; a port something already listens on is
#      refused), KEEP_STATE=1 (keep the temporary folder and print where it is).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POT="$REPO_ROOT/contracts/pot"
PQ="$REPO_ROOT/contracts/pq"
if [[ -n "${FOUNDRY_BIN:-}" ]]; then
  PATH="$FOUNDRY_BIN:$PATH"
elif ! command -v anvil >/dev/null 2>&1 && [[ -x "$HOME/.foundry/bin/anvil" ]]; then
  PATH="$HOME/.foundry/bin:$PATH"
fi

# ---- what is needed, in one sentence
missing=()
for tool in anvil cast forge node jq python3; do
  command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
done
if command -v node >/dev/null 2>&1 && ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  missing+=("node 22 or later")
fi
solc_found=""
for dir in "${SVM_HOME:-/nonexistent}" "$HOME/.local/share/svm" "$HOME/.svm" "$HOME/Library/Application Support/svm"; do
  [[ -x "$dir/0.8.30/solc-0.8.30" ]] && solc_found=1
done
if [[ -z "$solc_found" ]]; then
  missing+=("solc 0.8.30 for the PQ contracts' pin build (run scripts/ensure-solc.sh 0.8.30)")
fi
if (( ${#missing[@]} )); then
  joined="$(printf '%s, ' "${missing[@]}")"
  echo "pq-loop: cannot run, missing: ${joined%, }." >&2
  exit 2
fi

STATE="$(mktemp -d)"
ANVIL_PID=""
DRIVER_PID=""
# The two deploy scripts write a record for chain 31337 into their ignored deployments folders. A record this run made
# points at an anvil that is gone, so it is removed with the rest; one that was there before is left alone.
MADE_RECORDS=()
for rec in "$POT/deployments/pot-31337.json" "$PQ/deployments/pq-31337.json"; do
  [[ -e "$rec" ]] || MADE_RECORDS+=("$rec")
done
cleanup() {
  local code=$?
  trap - EXIT
  if [[ -n "$DRIVER_PID" ]]; then kill "$DRIVER_PID" 2>/dev/null || true; wait "$DRIVER_PID" 2>/dev/null || true; fi
  if [[ -n "$ANVIL_PID" ]]; then kill "$ANVIL_PID" 2>/dev/null || true; wait "$ANVIL_PID" 2>/dev/null || true; fi
  if [[ "${KEEP_STATE:-}" == "1" ]]; then echo "pq-loop: state kept in $STATE"; else rm -rf "$STATE" "${MADE_RECORDS[@]}"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() { echo "pq-loop: $*" >&2; exit 1; }
setup_fail() { echo "pq-loop: $*" >&2; exit 2; }
SHELL_CHECKS=0
pass() { SHELL_CHECKS=$((SHELL_CHECKS + 1)); echo "  ok     $*"; }

# ---- anvil, on a port nothing listens on yet
PORT="${PORT:-$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')}"
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  setup_fail "something already listens on port $PORT, and it is not an anvil this run started (an earlier run that did not clean up? look with: ps aux | grep anvil). Stop it yourself, or give another PORT."
fi
RPC="http://127.0.0.1:$PORT"
export RPC

anvil --port "$PORT" --chain-id 31337 --accounts 10 --silent >"$STATE/anvil.log" 2>&1 &
ANVIL_PID=$!
for _ in $(seq 1 100); do cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break; sleep 0.1; done
cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 || setup_fail "anvil did not start (see $STATE/anvil.log)"
kill -0 "$ANVIL_PID" 2>/dev/null || setup_fail "anvil is not running (see $STATE/anvil.log)"
echo "anvil on $RPC"

# ---- keys: anvil's public development accounts, each in a file only its owner can read; never printed
MNEMONIC="test test test test test test test test test test test junk"
mkdir -m 700 "$STATE/keys"
for pair in deployer:0 founder:1 backer-a:2 backer-b:3 gas-payer:9; do
  (umask 077 && cast wallet private-key --mnemonic "$MNEMONIC" --mnemonic-index "${pair#*:}" >"$STATE/keys/${pair%%:*}")
done
K_DEPLOYER="$(cat "$STATE/keys/deployer")"
DEPLOYER_ADDRESS="$(cast wallet address --private-key "$K_DEPLOYER")"

# ---- the pot, with its own deploy script (a test time unit: nothing in this run waits for it)
(cd "$POT" && UNIT=1680 forge script script/DeployPot.s.sol --rpc-url "$RPC" --broadcast --private-key "$K_DEPLOYER" \
  >"$STATE/deploy-pot.log" 2>&1) || { tail -20 "$STATE/deploy-pot.log" >&2; fail "the pot's deploy script failed"; }
cp "$POT/deployments/pot-31337.json" "$STATE/pot-deployment.json"
DOLLAR="$(jq -r .quote "$STATE/pot-deployment.json")"
echo "deployed the play dollar $DOLLAR and the Launcher $(jq -r .launcher "$STATE/pot-deployment.json")"

DRIVER=(node --experimental-strip-types --no-warnings "$REPO_ROOT/scripts/pq-loop.mjs")
POT_DEPLOYMENT="$STATE/pot-deployment.json" "${DRIVER[@]}" pot "$STATE"

# ---- the PQ contracts: the pin build must be the code pins.json lists
echo "SETUP  the PQ contracts' pin build (solc 0.8.30, via IR, 1,000,000 runs, cancun) against pins.json and the copied files"
(cd "$REPO_ROOT" && node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin >"$STATE/pins-check.log" 2>&1) \
  || { tail -25 "$STATE/pins-check.log" >&2; setup_fail "the PQ contracts' pin build failed or does not match pins.json (see above; it needs solc 0.8.30: scripts/ensure-solc.sh 0.8.30)"; }
pass "the pin build's code hashes, sizes and immutable slots are the ones pins.json lists, and every copied file is as copied"

# the deploy script refuses what it must, and sends nothing
nonce_of_deployer() { cast nonce --rpc-url "$RPC" "$DEPLOYER_ADDRESS"; }
refused_deploy() { # refused_deploy <what> <error name the refusal must carry> <env assignments...>
  local what="$1" want="$2" before
  shift 2
  before="$(nonce_of_deployer)"
  if (cd "$PQ" && env DEPLOYMENTS_DIR="deployments/refused" "$@" forge script script/DeployPq.s.sol --rpc-url "$RPC" \
    --broadcast --private-key "$K_DEPLOYER" >"$STATE/deploy-pq-refused.log" 2>&1); then
    fail "the PQ deploy script accepted $what"
  fi
  grep -q "$want" "$STATE/deploy-pq-refused.log" || { tail -15 "$STATE/deploy-pq-refused.log" >&2; fail "the PQ deploy script refused $what, but not with $want"; }
  [[ "$(nonce_of_deployer)" == "$before" ]] || fail "the PQ deploy script sent something for $what"
  [[ ! -e "$PQ/deployments/refused" ]] || { rm -rf "$PQ/deployments/refused"; fail "the PQ deploy script wrote a record for $what"; }
  pass "the PQ deploy script refuses $what ($want), sends nothing and writes no record"
}
refused_deploy "a missing pin build" "PinBuildMissing" PQ_PIN_OUT=out-pin/not-built
refused_deploy "a pins file whose code hash is not the built code's" "WrongCode" PQ_PINS_FILE=test/fixtures/pins-bad-hash.json
cast rpc --rpc-url "$RPC" anvil_setChainId 1 >/dev/null
refused_deploy "a chain that is not a test chain (chain id 1)" "NotATestChain"
cast rpc --rpc-url "$RPC" anvil_setChainId 31337 >/dev/null
[[ "$(cast chain-id --rpc-url "$RPC")" == "31337" ]] || fail "the chain id was not put back"

# the real deployment: the helper, the verifier, the registry and the factory (which makes the account implementation)
(cd "$PQ" && PLAY_DOLLAR="$DOLLAR" forge script script/DeployPq.s.sol --rpc-url "$RPC" --broadcast --private-key "$K_DEPLOYER" \
  >"$STATE/deploy-pq.log" 2>&1) || { tail -25 "$STATE/deploy-pq.log" >&2; fail "the PQ deploy script failed"; }
cp "$PQ/deployments/pq-31337.json" "$STATE/pq-deployment.json"
jq -e '.factory and .registry and .verifier and .helper and .implementation and .chainId == 31337' "$STATE/pq-deployment.json" >/dev/null \
  || fail "the PQ deploy script wrote no addresses"
echo "deployed the agent wallet's contracts: $(jq -c . "$STATE/pq-deployment.json")"
for name in implementation factory verifier registry helper; do
  [[ "$(cast code --rpc-url "$RPC" "$(jq -r ".$name" "$STATE/pq-deployment.json")" | wc -c)" -gt 10 ]] || fail "no code at the deployed $name"
done
pass "there is code at the deployed helper, verifier, registry, factory and implementation"
echo "$SHELL_CHECKS" >"$STATE/shell-checks"

# ---- the run
"${DRIVER[@]}" run "$STATE" &
DRIVER_PID=$!
code=0
wait "$DRIVER_PID" || code=$?
DRIVER_PID=""
echo "pq-loop: finished in ${SECONDS} s (exit $code)"
exit "$code"
