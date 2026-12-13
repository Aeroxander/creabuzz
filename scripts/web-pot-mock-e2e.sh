#!/usr/bin/env bash
#
# scripts/web-pot-mock-e2e.sh — a project's pot in the browser: the web pot specs against two builds of the web app, a
# stand-in for the pot's network (web/tests/helpers/fake-pot-chain.ts: its node and the wallet in the page) and a stubbed
# server.
#
#   pot     a build that names the pot's network: the chain, the Launcher and the dollar of the one example record the
#           server and the phone app test against (docs/next-version/record-v2-example.json), and a node at
#           http://127.0.0.1:8545 that the stand-in answers. It names a storage network on the same chain too (the
#           address web/tests/helpers/fake-storage-chain.ts answers as STORAGE_NETWORK), at a price high enough that a
#           short clip costs whole dollars to keep, and an agent wallet network (the factory the stand-in in
#           web/tests/helpers/fake-pq-chain.ts answers as PQ_FACTORY). The agent wallet's stand-in holds a marker where the
#           contracts' code would be, so this copy of the page is built with the stand-in's own check of that code in place
#           of the real one (CREATON_E2E_PQ_STAND_IN_CHECKER=1, web/vite.config.ts): no other build has it, and the real check
#           is shown to refuse the marker by web/tests/helpers/fake-pq-chain.test.mjs. Specs run with E2E_POT_BUILD=1
#           E2E_PQ_BUILD=1.
#           The site's passkey accounts are named on the same network too (a stand-in fee service project; the passkey spec
#           answers its bundler).
#   potnopq the pot build with no agent wallet network named: nothing about an agent wallet is drawn or loaded. Only the
#           specs that need it run (pq-nothing, and the runner's own, which must hold without it). E2E_POT_BUILD=1
#           E2E_PQ_BUILD=0.
#   sell    the pot build that also names a sales contract (the address web/tests/helpers/fake-sales-chain.ts answers as SALES),
#           and no agent wallet network: the creator's Selling card is drawn, and loaded, only here. Only its own spec runs
#           (selling, which also matches selling-video; buying is run with SPEC=buying). E2E_POT_BUILD=1 E2E_PQ_BUILD=0
#           E2E_SELL_BUILD=1.
#   plain   the same build with no pot network named: the Money card is there for reading, and nothing can be pressed;
#           nothing about keeping a video stored or an agent wallet shows. Specs run with E2E_POT_BUILD=0 E2E_PQ_BUILD=0.
#
# Each build goes to a folder of its own and is served on a port of its own (E2E_DIST / E2E_PORT in web/playwright.config.ts),
# so it never replaces web/dist and never needs :4173. No chain, server or database is needed.
#
# Usage:  scripts/web-pot-mock-e2e.sh [playwright args, e.g. -g "Switch network"]
# Env:    POT_PORT (default 4189), POT_PLAIN_PORT (default 4190), POT_NOPQ_PORT (default 4191), PW_CHROMIUM_PATH (a
#         Chromium to use), POT_WORK (a folder to keep the three builds in, and reuse with SKIP_BUILD=1; default: a temp
#         folder removed afterwards), ONLY=pot|potnopq|sell|plain (run one of the four builds), SPEC (one spec file instead of
#         the build's own list)

set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POT_PORT="${POT_PORT:-4189}"
PLAIN_PORT="${POT_PLAIN_PORT:-4190}"
NOPQ_PORT="${POT_NOPQ_PORT:-4191}"
SELL_PORT="${POT_SELL_PORT:-4192}"
step() { printf '\033[36m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[31mFAIL: %s\033[0m\n' "$*" >&2; exit 1; }

for port in "$POT_PORT" "$PLAIN_PORT" "$NOPQ_PORT" "$SELL_PORT"; do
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

# The agent wallet's factory the stand-in answers (PQ_FACTORY in web/tests/helpers/fake-pq-chain.ts), read from that file so
# the build and the stand-in can never differ.
PQ_FACTORY="$(node -e '
  const t = require("fs").readFileSync(process.argv[1], "utf8");
  const m = /export const PQ_FACTORY = "(0x[0-9a-f]{40})"/.exec(t);
  if (m) console.log(m[1]);
' "$REPO_ROOT/web/tests/helpers/fake-pq-chain.ts")"
[[ -n "$PQ_FACTORY" ]] || fail "could not read PQ_FACTORY from web/tests/helpers/fake-pq-chain.ts"

# The sales contract the stand-in answers (SALES in web/tests/helpers/fake-sales-chain.ts), read from that file likewise.
SALES="$(node -e '
  const t = require("fs").readFileSync(process.argv[1], "utf8");
  const m = /export const SALES = "(0x[0-9a-f]{40})"/.exec(t);
  if (m) console.log(m[1]);
' "$REPO_ROOT/web/tests/helpers/fake-sales-chain.ts")"
[[ -n "$SALES" ]] || fail "could not read SALES from web/tests/helpers/fake-sales-chain.ts"

# The key servers the buying specs ask (web/tests/helpers/fake-buy-chain.ts answers them on these ports): the three of the
# sealed-key test vectors, each by its id, on this machine.
KEY_SERVERS="$(node -e '
  const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  console.log(v.servers.map((s, i) => `${s.id}@http://127.0.0.1:${9101 + i}`).join(","));
' "$REPO_ROOT/packages/creaton-core/test-fixtures/seal-vectors.json")"
[[ -n "$KEY_SERVERS" ]] || fail "could not read the key servers from seal-vectors.json"

cd "$REPO_ROOT/web"
build() { # build <folder> [extra env...]
  local out="$1"
  shift
  env -i PATH="$PATH" HOME="$HOME" "$@" \
    node_modules/.bin/vite build --outDir "$out" --emptyOutDir >"$out.log" 2>&1 || { tail -20 "$out.log"; fail "web build failed"; }
}

ONLY="${ONLY:-}"
[[ -z "$ONLY" || "$ONLY" == "pot" || "$ONLY" == "potnopq" || "$ONLY" == "sell" || "$ONLY" == "plain" ]] || fail "ONLY is pot, potnopq, sell or plain"
wants() { [[ -z "$ONLY" || "$ONLY" == "$1" ]]; }

POT_ENV=(VITE_CREATON_CHAIN_ID="$CHAIN_ID" VITE_CREATON_LAUNCHER="$LAUNCHER"
  VITE_CREATON_DOLLAR="$DOLLAR" VITE_CREATON_RPC_URL="http://127.0.0.1:8545"
  VITE_CREATON_STORAGE_NETWORK="$STORAGE_NETWORK" VITE_CREATON_STORAGE_FROM_BLOCK=1
  VITE_CREATON_STORAGE_RATE="$STORAGE_RATE"
  VITE_ZERODEV_PROJECT_ID="e2e-pot" VITE_ZERODEV_CHAIN_ID="$CHAIN_ID")

if [[ "${SKIP_BUILD:-}" != "1" ]]; then
  if wants pot; then
    step "building the pot build (chain $CHAIN_ID, the example's Launcher and dollar, an agent wallet network)"
    build "$WORK/pot" "${POT_ENV[@]}" VITE_CREATON_PQ_FACTORY="$PQ_FACTORY" VITE_CREATON_PQ_FROM_BLOCK=1 \
      CREATON_E2E_PQ_STAND_IN_CHECKER=1
  fi
  if wants potnopq; then
    step "building the pot build with no agent wallet network"
    build "$WORK/potnopq" "${POT_ENV[@]}"
  fi
  if wants sell; then
    step "building the sales build (the pot build with a sales contract and no agent wallet network)"
    build "$WORK/sell" "${POT_ENV[@]}" VITE_CREATON_ACCESS_SALES="$SALES" VITE_CREATON_ACCESS_SALES_FROM_BLOCK=1 \
      VITE_CREATON_KEY_SERVERS="$KEY_SERVERS"
  fi
  if wants plain; then
    step "building the plain build (no pot network)"
    build "$WORK/plain"
  fi
fi

run() { # run <folder> <port> <E2E_POT_BUILD> <E2E_PQ_BUILD> <E2E_SELL_BUILD> <specs...> -- [playwright args...]
  local dist="$1" port="$2" pot="$3" pq="$4" sell="$5"
  shift 5
  [[ -f "$dist/index.html" ]] || fail "no build in $dist"
  E2E_POT_BUILD="$pot" E2E_PQ_BUILD="$pq" E2E_SELL_BUILD="$sell" E2E_DIST="$dist" E2E_PORT="$port" \
    node_modules/.bin/playwright test "$@" --project=pot --reporter=list
}

status=0
if wants pot; then
  step "running the pot specs against the pot build on :$POT_PORT"
  run "$WORK/pot" "$POT_PORT" 1 1 0 ${SPEC:+"$SPEC"} "$@" || status=$?
fi
if wants potnopq; then
  step "running the specs that need no agent wallet network against the pot build without one on :$NOPQ_PORT"
  run "$WORK/potnopq" "$NOPQ_PORT" 1 0 0 ${SPEC:-pq-nothing pot-runner} "$@" || status=$?
fi
if wants sell; then
  step "running the Selling card's specs against the sales build on :$SELL_PORT"
  run "$WORK/sell" "$SELL_PORT" 1 0 1 ${SPEC:-selling} "$@" || status=$?
fi
if wants plain; then
  step "running the pot specs against the plain build on :$PLAIN_PORT"
  run "$WORK/plain" "$PLAIN_PORT" 0 0 0 ${SPEC:+"$SPEC"} "$@" || status=$?
fi
exit "$status"
