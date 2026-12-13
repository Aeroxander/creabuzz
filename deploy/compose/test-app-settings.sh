#!/usr/bin/env bash
# `./run.sh build` and the app the image serves (compose.creaton.yml). No Docker or network needed: `docker` and `curl` are
# stand-ins that record what they were asked.
#   - by default it builds the web app (runtime-web). The web app reads the pot's network (chain id, Launcher, dollar and
#     the page's node) under the phone app's names, so those four are checked as the phone app's are and the node is asked;
#     the phone app's other settings are not checked, and the ones set are named as unused;
# With CREATON_IMAGE_TARGET=runtime-creaton (the phone app, app/):
#   - with no VITE_CREATON_* setting the build goes on and says the app shows no money screens (investing off by default);
#   - a Launcher without its chain, a malformed address, a key in an address, a phone-account switch without its bundler and a
#     CHANGE_ME are each refused before compose is called, and the refusal names the setting;
#   - CREATON_DEPLOYMENTS_FILE fills in the chain id, Launcher and dollar from the deploy script's file, and a value set by hand
#     wins; a file that is not a deployments file is refused;
#   - the page's node is asked for its network and the Launcher's code: another network, no code and no answer are each refused;
#   - the compose file names every setting the Dockerfile's app stage takes, and builds the target the Dockerfile has.
# Run it with: deploy/compose/test-app-settings.sh (just app-deploy-check does).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
TEST_DIR="$(mktemp -d "${TMPDIR:-/tmp}/creaton-app-settings.XXXXXX")"
trap 'rm -rf "${TEST_DIR}"' EXIT

# The copy of the compose folder sits two levels under TEST_DIR, as it does in the checkout.
COMPOSE_DIR="${TEST_DIR}/deploy/compose"
mkdir -p "${COMPOSE_DIR}" "${TEST_DIR}/bin"
cp "${SCRIPT_DIR}/run.sh" "${SCRIPT_DIR}/compose-env.sh" "${SCRIPT_DIR}/compose.creaton.yml" "${COMPOSE_DIR}/"
cat >"${TEST_DIR}/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"${DOCKER_LOG}"
# What the build would be handed for the storage network: compose reads the shell run.sh exports into first, then .env.
setting() {
  local value="${!1:-}"
  [[ -n "$value" ]] || value="$(sed -nE "s/^$1=//p" .env 2>/dev/null | head -n 1)"
  printf '%s' "$value"
}
echo "network=$(setting VITE_CREATON_STORAGE_NETWORK) from=$(setting VITE_CREATON_STORAGE_FROM_BLOCK) rate=$(setting VITE_CREATON_STORAGE_RATE)" >>"${DOCKER_ENV_LOG}"
# IMAGE_MISSING=1: the image was never built.
[[ "$1 $2" == "image inspect" && "${IMAGE_MISSING:-}" == "1" ]] && exit 1
exit 0
STUB
# The page's node: NODE_CHAIN is its network (hex), NODE_CODE the code it holds at the Launcher ("0x" is none), NODE_DOWN=1
# does not answer at all, NODE_NO_CODE_AT an address it holds nothing at.
cat >"${TEST_DIR}/bin/curl" <<'STUB'
#!/usr/bin/env bash
data=""
while (($#)); do
  [[ "$1" == "--data" ]] && data="$2"
  shift
done
echo "$data" >>"${CURL_LOG}"
if [[ "${NODE_DOWN:-}" == "1" ]]; then
  echo "curl: (28) Operation timed out" >&2
  exit 28
fi
case "$data" in
  *eth_chainId*) echo "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"${NODE_CHAIN}\"}" ;;
  *eth_getCode*)
    code="${NODE_CODE:-0x6080}"
    [[ -n "${NODE_NO_CODE_AT:-}" && "$data" == *"${NODE_NO_CODE_AT}"* ]] && code=0x
    echo "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":\"${code}\"}"
    ;;
esac
STUB
chmod +x "${TEST_DIR}/bin/docker" "${TEST_DIR}/bin/curl"
export DOCKER_LOG="${TEST_DIR}/docker.log"
export CURL_LOG="${TEST_DIR}/curl.log"
export DOCKER_ENV_LOG="${TEST_DIR}/docker-env.log"
: >"${CURL_LOG}"
export PATH="${TEST_DIR}/bin:${PATH}"
export NODE_CHAIN=0x7a69

fail() {
  echo "FAIL: $1" >&2
  cat "${TEST_DIR}/out" >&2 || true
  exit 1
}
build() {
  : >"${DOCKER_LOG}"
  : >"${DOCKER_ENV_LOG}"
  (cd "${COMPOSE_DIR}" && ./run.sh build) >"${TEST_DIR}/out" 2>&1
}
refused() {
  if build; then fail "$1"; fi
  [[ ! -s "${DOCKER_LOG}" ]] || fail "compose was called after: $1"
  grep -q "$2" "${TEST_DIR}/out" || fail "the refusal does not say: $2"
}
# The phone app's .env (most of the cases below); web_env_with is the default target's.
env_with() {
  web_env_with "CREATON_IMAGE_TARGET=runtime-creaton" "$@"
}
web_env_with() {
  printf '%s\n' "BUZZ_COMPOSE_CREATON=true" "BUZZ_RELAY_PRIVATE_KEY=CHANGE_ME_generate_once" "$@" >"${COMPOSE_DIR}/.env"
}

LAUNCHER="0x$(printf '9f%.0s' {1..20})"
DOLLAR="0x$(printf '5f%.0s' {1..20})"
OTHER="0x$(printf 'ab%.0s' {1..20})"

# 0. The default target is the web app. The phone app's own settings are not checked (a phone-account switch that is not
#    1 is not refused, the node is not asked), and the ones set are named as unused.
web_env_with "VITE_CREATON_PASSKEY_ACCOUNT=yes" "VITE_CREATON_BUNDLER_URL=https://bundler.example/v1?apikey=abc"
: >"${CURL_LOG}"
build || fail "the web app's build refused a phone-app setting it does not use"
grep -q "This build serves the web app (web/, image target runtime-web)" "${TEST_DIR}/out" || fail "the build did not say it serves the web app"
grep -q "VITE_CREATON_PASSKEY_ACCOUNT VITE_CREATON_BUNDLER_URL are the phone app's settings" "${TEST_DIR}/out" || fail "the unused phone-app settings were not named"
grep -q "Pot network: none" "${TEST_DIR}/out" || fail "the web app's build did not say it has no pot network"
grep -q "This build of the phone app" "${TEST_DIR}/out" && fail "the web app's build reported the phone app's settings"
[[ ! -s "${CURL_LOG}" ]] || fail "the web app's build asked the chain node with no pot network named"
grep -q "build relay" "${DOCKER_LOG}" || fail "the web app's build did not call compose build"
web_env_with "VITE_CREATON_PASSKEY_ACCOUNT=yes" "CREATON_IMAGE_TARGET=runtime-creaton"
refused "the phone app built with a phone-account switch that is not 1" "VITE_CREATON_PASSKEY_ACCOUNT"

# 0b. The web app reads the pot's network under the same names: half-set and malformed ones are refused before compose is
#     called, a whole one is reported (not named as unused) and its node is asked, and a Launcher with no node is refused.
web_env_with "VITE_CREATON_LAUNCHER=${LAUNCHER}"
refused "the web app built with a Launcher and no chain" "VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER go together"
grep -q "Fix the pot's network settings in .env" "${TEST_DIR}/out" || fail "the web app's refusal does not say which settings to fix"
web_env_with "VITE_CREATON_CHAIN_ID=11155111"
refused "the web app built with a chain and no Launcher" "VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER go together"
web_env_with "VITE_CREATON_CHAIN_ID=11155111" "VITE_CREATON_LAUNCHER=0x12"
refused "the web app built with a malformed Launcher" "VITE_CREATON_LAUNCHER is not a 0x address"
# A main network, or any other the play dollar is not on: refused before compose is called, for both apps, even with a real
# token named as the dollar and a node that answers.
for chain in 1 8453 84532; do
  web_env_with "VITE_CREATON_CHAIN_ID=${chain}" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_DOLLAR=${DOLLAR}" "VITE_CREATON_RPC_URL=https://node.example"
  refused "the web app built with its pot on network ${chain}" "VITE_CREATON_CHAIN_ID=${chain} is not a test network the pot's play money runs on"
  web_env_with "VITE_CREATON_CHAIN_ID=${chain}" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_RPC_URL=https://node.example" "CREATON_IMAGE_TARGET=runtime-creaton"
  refused "the phone app built with its pot on network ${chain}" "VITE_CREATON_CHAIN_ID=${chain} is not a test network the pot's play money runs on"
done
# Robinhood's test network (46630): the web app may be built for it (a test dollar made by the deploy), the phone app may not.
web_env_with "VITE_CREATON_CHAIN_ID=46630" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_DOLLAR=${DOLLAR}" "VITE_CREATON_RPC_URL=https://node.example"
NODE_CHAIN=0xb626 build || fail "the web app's build refused the pot on Robinhood's test network"
grep -q "Pot network: 46630, Launcher ${LAUNCHER}" "${TEST_DIR}/out" || fail "the web app's build did not report the Robinhood test network"
web_env_with "VITE_CREATON_CHAIN_ID=46630" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_RPC_URL=https://node.example" "CREATON_IMAGE_TARGET=runtime-creaton"
refused "the phone app built with its pot on network 46630" "VITE_CREATON_CHAIN_ID=46630 is not a test network the pot's play money runs on"
web_env_with "VITE_CREATON_CHAIN_ID=4663" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_DOLLAR=${DOLLAR}" "VITE_CREATON_RPC_URL=https://node.example"
refused "the web app built with its pot on Robinhood Chain's main network" "VITE_CREATON_CHAIN_ID=4663 is not a test network the pot's play money runs on"
web_env_with "VITE_CREATON_CHAIN_ID=11155111" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_RPC_URL=https://node.example/v1?apikey=abc"
refused "the web app built with a key in the pot's node address" "VITE_CREATON_RPC_URL carries a key in its address"
web_env_with "VITE_CREATON_CHAIN_ID=11155111" "VITE_CREATON_LAUNCHER=${LAUNCHER}"
refused "the web app built with a Launcher and no node address" "the page has no node address for network 11155111"
web_env_with "VITE_CREATON_CHAIN_ID=11155111" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_DOLLAR=${DOLLAR}" \
  "VITE_CREATON_RPC_URL=https://node.example" "VITE_CREATON_SPONSOR_URL=https://sponsor.example/sponsor"
: >"${CURL_LOG}"
NODE_CHAIN=0xaa36a7 build || fail "the web app's build refused a whole pot network"
grep -q "Pot network: 11155111, Launcher ${LAUNCHER}, dollar ${DOLLAR}" "${TEST_DIR}/out" || fail "the web app's build did not report the pot's network"
grep -q "\"eth_getCode\",\"params\":\[\"${LAUNCHER}\"" "${CURL_LOG}" || fail "the web app's build did not ask the node for the Launcher's code"
grep -q "VITE_CREATON_SPONSOR_URL are the phone app's settings" "${TEST_DIR}/out" || fail "the phone app's sponsor address was not named as unused"
grep -Eq "VITE_CREATON_(CHAIN_ID|LAUNCHER|DOLLAR|RPC_URL) .*are the phone app's settings" "${TEST_DIR}/out" && fail "a pot network setting the web app reads was named as unused"
grep -q "build relay" "${DOCKER_LOG}" || fail "the web app's build with a pot network did not call compose build"
refused "the web app built with a node on another network" "is on network 31337, but the build is for network 11155111"
NODE_CHAIN=0xaa36a7 NODE_CODE=0x refused "the web app built with nothing at the Launcher" "Nothing is deployed at the Launcher"
# The web app's own node may serve the pot (the image's check decides whether it is the same network): the build goes on
# and says so, without asking a node it was not given for the pot.
web_env_with "VITE_CREATON_CHAIN_ID=11155111" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CHAIN_RPC_URL=https://app-node.example"
: >"${CURL_LOG}"
build || fail "the web app's build refused a pot network read from the web app's own node"
grep -q "the page reads the pot from VITE_CHAIN_RPC_URL" "${TEST_DIR}/out" || fail "the build did not say which node the pot is read from"
[[ ! -s "${CURL_LOG}" ]] || fail "a node was asked although the pot has none of its own"

# 1. Nothing set: it builds, says there are no money screens, and asks nothing of the network.
env_with
build || fail "build refused a .env with no app settings"
grep -q "compose .* build relay" "${DOCKER_LOG}" || fail "build did not call compose build relay"
grep -q "no money screens" "${TEST_DIR}/out" || fail "build did not say the app shows no money screens"
[[ ! -s "${CURL_LOG}" ]] || fail "a node was asked with no network named"

# 2. Half-set and malformed settings are refused before compose is called.
env_with "VITE_CREATON_LAUNCHER=${LAUNCHER}"
refused "a Launcher without its chain was built" "VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER go together"
env_with "VITE_CREATON_CHAIN_ID=31337"
refused "a chain without its Launcher was built" "VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER go together"
env_with "VITE_CREATON_CHAIN_ID=sepolia" "VITE_CREATON_LAUNCHER=${LAUNCHER}"
refused "a chain that is not a number was built" "VITE_CREATON_CHAIN_ID=sepolia is not a network number"
env_with "VITE_CREATON_CHAIN_ID=31337" "VITE_CREATON_LAUNCHER=0x1234"
refused "a short Launcher was built" "VITE_CREATON_LAUNCHER is not a 0x address"
env_with "VITE_CREATON_CHAIN_ID=31337" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_DOLLAR=0xnope"
refused "a malformed dollar was built" "VITE_CREATON_DOLLAR is not a 0x address"
env_with "VITE_CREATON_BUNDLER_URL=https://bundler.example/v1?apikey=abc"
refused "a bundler address with a key in it was built" "VITE_CREATON_BUNDLER_URL carries a key in its address"
env_with "VITE_CREATON_RPC_URL=https://user:pass@node.example"
refused "a node address with a password was built" "VITE_CREATON_RPC_URL must be an http(s) address"
env_with "VITE_CREATON_CHAIN_ID=31337" "VITE_CREATON_LAUNCHER=${LAUNCHER}" "VITE_CREATON_PASSKEY_ACCOUNT=1" "VITE_CREATON_RPC_URL=https://node.example"
refused "the phone-account switch without a bundler was built" "VITE_CREATON_PASSKEY_ACCOUNT=1 needs"
env_with "VITE_CREATON_PASSKEY_ACCOUNT=yes"
refused "a phone-account switch that is not 1 was built" "VITE_CREATON_PASSKEY_ACCOUNT is 1 or left out"
env_with "VITE_CREATON_RPC_URL=CHANGE_ME_a_node"
refused "a CHANGE_ME node was built" "VITE_CREATON_RPC_URL"

# 3. The deploy script's file fills in the three values; a value set by hand wins; a file that is not one is refused.
mkdir -p "${COMPOSE_DIR}/deployments"
cat >"${COMPOSE_DIR}/deployments/pot-31337.json" <<JSON
{
  "admin": "${OTHER}",
  "chainId": 31337,
  "feeBps": 200,
  "launcher": "${LAUNCHER}",
  "parts": "${OTHER}",
  "platform": "${OTHER}",
  "quote": "${DOLLAR}",
  "unit": 604800
}
JSON
env_with "CREATON_DEPLOYMENTS_FILE=deployments/pot-31337.json" "VITE_CREATON_RPC_URL=https://node.example"
: >"${CURL_LOG}"
build || fail "build refused a .env that names the deployments file"
grep -q "Network: 31337, Launcher ${LAUNCHER}, dollar ${DOLLAR}" "${TEST_DIR}/out" || fail "the file's network is not the one the build reports"
grep -q "\"eth_getCode\",\"params\":\[\"${LAUNCHER}\"" "${CURL_LOG}" || fail "the node was not asked for the Launcher's code"
grep -q "The chain node answers on network 31337 and holds the Launcher" "${TEST_DIR}/out" || fail "the build did not say the node holds the Launcher"
env_with "CREATON_DEPLOYMENTS_FILE=deployments/pot-31337.json" "VITE_CREATON_LAUNCHER=${OTHER}"
build || fail "build refused a hand-set Launcher beside the file"
grep -q "Launcher ${OTHER}, dollar ${DOLLAR}" "${TEST_DIR}/out" || fail "a Launcher set by hand did not win over the file"
env_with "CREATON_DEPLOYMENTS_FILE=deployments/nowhere.json"
refused "a deployments file that is not there was built" "no such file"
echo '{"hello": "world"}' >"${COMPOSE_DIR}/deployments/other.json"
env_with "CREATON_DEPLOYMENTS_FILE=deployments/other.json"
refused "a file that is not a deployments file was built" "is not a deployments file"

# 4. The page's node must be on the build's network and hold the Launcher.
env_with "CREATON_DEPLOYMENTS_FILE=deployments/pot-31337.json" "VITE_CREATON_RPC_URL=https://node.example"
NODE_CHAIN=0xaa36a7 refused "a node on another network was built" "is on network 11155111, but the build is for network 31337"
NODE_CODE=0x refused "a node with nothing at the Launcher was built" "Nothing is deployed at the Launcher"
NODE_DOWN=1 refused "a node that does not answer was built" "no answer within 15 seconds"

# 5. A whole phone-account setting builds and is reported.
env_with "CREATON_DEPLOYMENTS_FILE=deployments/pot-31337.json" "VITE_CREATON_RPC_URL=https://node.example" \
  "VITE_CREATON_PASSKEY_ACCOUNT=1" "VITE_CREATON_BUNDLER_URL=https://bundler.example" "VITE_CREATON_SPONSOR_URL=https://sponsor.example/sponsor"
build || fail "build refused a whole phone-account setting"
grep -q "bundler https://bundler.example, fees asked at https://sponsor.example/sponsor" "${TEST_DIR}/out" ||
  fail "the build did not report the bundler and the sponsor"

# 8. The storage network (what keeps a posted video stored) on the web app's build.
STORAGE="0x$(printf 'c3%.0s' {1..20})"
STORAGE_FILE="${COMPOSE_DIR}/deployments/storage-31337.json"
cat >"${STORAGE_FILE}" <<JSON
{
  "block": 10,
  "chainId": 31337,
  "dollar": "${DOLLAR}",
  "feeBps": 1000,
  "network": "${STORAGE}",
  "stake": "${OTHER}"
}
JSON
POT=("CREATON_DEPLOYMENTS_FILE=deployments/pot-31337.json" "VITE_CREATON_RPC_URL=https://node.example")
POT_STORAGE=("${POT[@]}" "CREATON_STORAGE_DEPLOYMENTS_FILE=deployments/storage-31337.json")
# 8a. With no file and no setting nothing is handed to the build and the page says nothing about keeping a video stored.
web_env_with "${POT[@]}"
build || fail "the web app's build refused a pot network with no storage network"
grep -q "Keeping videos stored: none" "${TEST_DIR}/out" || fail "the build did not say it offers no keeping"
grep -q "network= from= rate=" "${DOCKER_ENV_LOG}" || fail "the build was handed a storage setting nothing named"
grep -q "eth_getCode.*${STORAGE}" "${CURL_LOG}" && fail "the node was asked about a storage network nothing named"
# 8b. The file fills in the network and the first block it can be read from, and the node is asked for its code.
web_env_with "${POT_STORAGE[@]}"
: >"${CURL_LOG}"
build || fail "the web app's build refused a .env that names the storage deployments file"
grep -q "network=${STORAGE} from=10 rate=" "${DOCKER_ENV_LOG}" || fail "the file's network and block were not handed to the build"
grep -q "Keeping videos stored (play money): on (network ${STORAGE}, from block 10, the page's usual rate per GiB a month per copy)" "${TEST_DIR}/out" ||
  fail "the build did not report the storage network"
grep -q "\"eth_getCode\",\"params\":\[\"${STORAGE}\"" "${CURL_LOG}" || fail "the node was not asked for the storage network's code"
grep -q "The chain node holds the storage network" "${TEST_DIR}/out" || fail "the build did not say the node holds the storage network"
grep -Eq "VITE_CREATON_STORAGE_[A-Z_]* .*are the phone app's settings" "${TEST_DIR}/out" && fail "a storage setting the web app reads was named as unused"
# 8c. A value set by hand wins over the file; the rate is its own setting and is reported.
web_env_with "${POT_STORAGE[@]}" "VITE_CREATON_STORAGE_NETWORK=${OTHER}" "VITE_CREATON_STORAGE_FROM_BLOCK=77" "VITE_CREATON_STORAGE_RATE=0.05"
build || fail "the web app's build refused a hand-set storage network beside the file"
grep -q "network=${OTHER} from=77 rate=" "${DOCKER_ENV_LOG}" || fail "a storage setting made by hand did not win over the file"
grep -q "from block 77, \$0.05 per GiB a month per copy" "${TEST_DIR}/out" || fail "the build did not report the rate"
grep -q "are the phone app's settings" "${TEST_DIR}/out" && fail "a storage setting the web app reads was named as unused"
# 8d. A file that is missing, is not one, or is for another network than the pot's stops the build before compose is called.
web_env_with "${POT[@]}" "CREATON_STORAGE_DEPLOYMENTS_FILE=deployments/nowhere.json"
refused "a storage deployments file that is not there was built" "CREATON_STORAGE_DEPLOYMENTS_FILE=deployments/nowhere.json: no such file"
web_env_with "${POT[@]}" "CREATON_STORAGE_DEPLOYMENTS_FILE=deployments/other.json"
refused "a file that is not a storage deployments file was built" "is not a storage deployments file"
sed 's/"chainId": 31337/"chainId": 11155111/' "${STORAGE_FILE}" >"${COMPOSE_DIR}/deployments/storage-11155111.json"
web_env_with "${POT[@]}" "CREATON_STORAGE_DEPLOYMENTS_FILE=deployments/storage-11155111.json"
refused "a storage network on another network than the pot was built" "is for network 11155111, but the pot is on network 31337"
# 8e. Half-set and malformed settings are refused, naming the one thing to change.
web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_FROM_BLOCK=10"
refused "a first block with no storage network was built" "VITE_CREATON_STORAGE_FROM_BLOCK is set without VITE_CREATON_STORAGE_NETWORK"
grep -q "Fix the storage network's settings in .env" "${TEST_DIR}/out" || fail "the refusal does not say which settings to fix"
web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_RATE=0.05"
refused "a rate with no storage network was built" "VITE_CREATON_STORAGE_RATE is set without VITE_CREATON_STORAGE_NETWORK"
web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_NETWORK=${STORAGE}"
refused "a storage network with no first block was built" "named without VITE_CREATON_STORAGE_FROM_BLOCK"
web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_NETWORK=0x1234" "VITE_CREATON_STORAGE_FROM_BLOCK=10"
refused "a short storage network was built" "VITE_CREATON_STORAGE_NETWORK is not an address"
web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_NETWORK=${STORAGE}" "VITE_CREATON_STORAGE_FROM_BLOCK=ten"
refused "a first block that is not a number was built" "VITE_CREATON_STORAGE_FROM_BLOCK=ten is not a block number"
for rate in 0 0.000 cheap 1.2.3 -1; do
  web_env_with "${POT[@]}" "VITE_CREATON_STORAGE_NETWORK=${STORAGE}" "VITE_CREATON_STORAGE_FROM_BLOCK=10" "VITE_CREATON_STORAGE_RATE=${rate}"
  refused "a rate of ${rate} was built" "VITE_CREATON_STORAGE_RATE=${rate} is not a dollar amount above nothing"
done
web_env_with "VITE_CREATON_STORAGE_NETWORK=${STORAGE}" "VITE_CREATON_STORAGE_FROM_BLOCK=10"
refused "a storage network with no pot network was built" "the pot's network is not on"
# 8f. The page's node must hold the storage network, not only the Launcher.
web_env_with "${POT_STORAGE[@]}"
NODE_NO_CODE_AT="${STORAGE}" refused "a node with nothing at the storage network was built" "Nothing is deployed at the storage network ${STORAGE}"
# 8g. The phone app does not keep videos stored: it says so and builds.
web_env_with "${POT_STORAGE[@]}" "CREATON_IMAGE_TARGET=runtime-creaton"
build || fail "the phone app's build refused a storage network it does not use"
grep -q "the phone app does not use it" "${TEST_DIR}/out" || fail "the phone app's build did not say the storage network is not used"

# 6. The compose file names every setting the Dockerfile's app stage takes, builds a target the Dockerfile has, and the
#    app stage and the server's list agree (an argument missing from either is dropped silently).
for name in VITE_CREATON_CHAIN_ID VITE_CREATON_LAUNCHER VITE_CREATON_DOLLAR VITE_CREATON_RPC_URL \
            VITE_CREATON_STORAGE_NETWORK VITE_CREATON_STORAGE_FROM_BLOCK VITE_CREATON_STORAGE_RATE \
            VITE_CREATON_PASSKEY_ACCOUNT VITE_CREATON_BUNDLER_URL VITE_CREATON_SPONSOR_URL; do
  grep -q "^        ${name}: \${${name}:-}\$" "${SCRIPT_DIR}/compose.creaton.yml" || fail "compose.creaton.yml has no build argument line for ${name}"
  grep -q "^ARG ${name}=\$" "${REPO_ROOT}/Dockerfile" || fail "the Dockerfile has no ARG ${name}="
  grep -q "[ ]${name}[ ;]" "${REPO_ROOT}/Dockerfile" || fail "the Dockerfile's unset-if-empty loop does not name ${name}"
done
target="$(sed -nE 's/^ *target: [$][{]CREATON_IMAGE_TARGET:-([a-z-]+)[}]$/\1/p' "${SCRIPT_DIR}/compose.creaton.yml")"
[[ "${target}" == runtime-web ]] || fail "compose.creaton.yml's default target is not runtime-web (got: ${target:-none})"
grep -q "^FROM .* AS runtime-creaton\$" "${REPO_ROOT}/Dockerfile" || fail "the Dockerfile has no stage runtime-creaton"
grep -q "^FROM .* AS ${target}\$" "${REPO_ROOT}/Dockerfile" || fail "the Dockerfile has no stage ${target}"
grep -q "^FROM .* AS runtime\$" "${REPO_ROOT}/Dockerfile" || fail "the Dockerfile has no stage runtime"
# `runtime` stays the Dockerfile's last stage and is the web app: docker build with no --target (and the published image)
# get the same app as the compose default.
[[ "$(grep '^FROM ' "${REPO_ROOT}/Dockerfile" | tail -n 1)" == "FROM runtime-web AS runtime" ]] ||
  fail "runtime is no longer the Dockerfile's last stage, or is not the web app"

# 7. A start with no built image is refused (compose would build it itself and skip the checks above) and does not call
#    compose up; with the image there it goes on to the usual checks.
env_with
: >"${DOCKER_LOG}"
if (cd "${COMPOSE_DIR}" && IMAGE_MISSING=1 ./run.sh start) >"${TEST_DIR}/out" 2>&1; then fail "start went on with no image built"; fi
grep -q "Build it first with ./run.sh build" "${TEST_DIR}/out" || fail "start does not say to build first"
if grep -q " up " "${DOCKER_LOG}"; then fail "compose up was called with no image built"; fi
: >"${DOCKER_LOG}"
(cd "${COMPOSE_DIR}" && ./run.sh start) >"${TEST_DIR}/out" 2>&1 || true
if grep -q "Build it first" "${TEST_DIR}/out"; then fail "start refused although the image is there"; fi

echo "PASS: run.sh build builds the web app by default, checking the pot's network (half-set, malformed, keyed, no node, a network the play dollar is not on: refused; a whole one reported and its node asked) and none of the phone app's other settings;"
echo "      with runtime-creaton it checks the phone app's settings before compose is called (none set: no money screens; half-set, malformed,"
echo "      keyed and CHANGE_ME settings refused), reads the deploy script's file, asks the page's node for its network and the Launcher;"
echo "      the storage network (the file named by CREATON_STORAGE_DEPLOYMENTS_FILE fills in its address and first block, a hand-set value wins, a file for another network or half-set and malformed settings are refused, the node is asked for its code, none named: nothing about keeping is offered);"
echo "      a start with no built image is refused; compose.creaton.yml and the Dockerfile agree on the app's settings and on runtime-web as the default"
