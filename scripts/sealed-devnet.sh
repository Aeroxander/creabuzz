#!/usr/bin/env bash
# Run three local Creabuzz key servers (2-of-3) against one chain, for trying
# sealed posts end to end with `buzz sealed`.
#
#   CREABUZZ_KS_RPC_URL=https://sepolia.base.org \
#   CREABUZZ_KS_PAYWALLS=0x<paywall> \
#   scripts/sealed-devnet.sh
#
# Seeds are generated once into .sealed-devnet/ and reused, so posts sealed
# to these servers stay unlockable across restarts. Ports 2024-2026.
# Then point the CLI at them:
#
#   export BUZZ_SEALED_OPERATORS=http://127.0.0.1:2024,http://127.0.0.1:2025,http://127.0.0.1:2026
set -euo pipefail

: "${CREABUZZ_KS_RPC_URL:?set CREABUZZ_KS_RPC_URL to the paywall chain RPC}"
: "${CREABUZZ_KS_PAYWALLS:?set CREABUZZ_KS_PAYWALLS to the paywall address}"
export CREABUZZ_KS_CHAIN_ID="${CREABUZZ_KS_CHAIN_ID:-84532}"
# Testnets: read at `latest` so unlocks are immediate. Production uses `safe`.
export CREABUZZ_KS_BLOCK_TAG="${CREABUZZ_KS_BLOCK_TAG:-latest}"

root="$(cd "$(dirname "$0")/.." && pwd)"
state="$root/.sealed-devnet"
mkdir -p "$state"
chmod 700 "$state"

cargo build --release -p creabuzz-key-server --manifest-path "$root/Cargo.toml"
bin="$root/target/release/creabuzz-key-server"

pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

for i in 1 2 3; do
  seed_file="$state/seed-$i"
  if [[ ! -s "$seed_file" ]]; then
    "$bin" generate | sed -n 's/^CREABUZZ_KS_SEED=//p' > "$seed_file"
    chmod 600 "$seed_file"
  fi
  port=$((2023 + i))
  CREABUZZ_KS_SEED="$(cat "$seed_file")" \
  CREABUZZ_KS_SERVICE_ID="0x$(printf '%064x' "$i")" \
  CREABUZZ_KS_BIND="127.0.0.1:$port" \
    "$bin" &
  pids+=("$!")
  echo "key server $i on http://127.0.0.1:$port"
done

echo "BUZZ_SEALED_OPERATORS=http://127.0.0.1:2024,http://127.0.0.1:2025,http://127.0.0.1:2026"
wait
